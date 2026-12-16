import {
  cloneSnapshot,
  parsePalettesYaml,
  updateYamlDocument,
} from "./palettes";
import type {
  PaletteDraft,
  PaletteSnapshot,
} from "./palettes";

export interface StorageAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  process(path: string, fn: (current: string) => string): Promise<string>;
}

export class PaletteConflictError extends Error {
  constructor(message = "palettes.yaml changed on disk since it was loaded") {
    super(message);
    this.name = "PaletteConflictError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export type StoreState =
  | { kind: "missing"; snapshot: PaletteSnapshot }
  | { kind: "ready"; snapshot: PaletteSnapshot; sourceText: string }
  | { kind: "invalid"; snapshot: PaletteSnapshot; issues: readonly string[] };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function snapshotEquals(a: PaletteSnapshot, b: PaletteSnapshot): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function issuesEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((issue, i) => issue === b[i]);
}

function statesEqual(a: StoreState, b: StoreState): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "missing") return true;
  if (a.kind === "ready" && b.kind === "ready") {
    return a.sourceText === b.sourceText;
  }
  if (a.kind === "invalid" && b.kind === "invalid") {
    return issuesEqual(a.issues, b.issues) && snapshotEquals(a.snapshot, b.snapshot);
  }
  return false;
}

function normalizeConfigDir(configDir: string): string {
  let dir = configDir.replace(/\\/g, "/").replace(/\/+$/g, "");
  while (dir.startsWith("./")) dir = dir.slice(2);
  dir = dir.replace(/\/{2,}/g, "/");
  return dir;
}

function emptySnapshot(): PaletteSnapshot {
  return { version: 1, palettes: [] };
}

export class PaletteStore {
  private readonly adapter: StorageAdapter;
  private readonly configDir: string;
  private readonly defaultsText?: string;

  private cachedDefaultsSnapshot: PaletteSnapshot | null = null;
  private lastValidSnapshotValue: PaletteSnapshot | null = null;
  private currentState: StoreState | null = null;
  private readonly listeners = new Set<(state: StoreState) => void>();
  private queue: Promise<unknown> = Promise.resolve();

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  constructor(
    adapter: StorageAdapter,
    opts?: { configDir?: string; defaultsText?: string },
  ) {
    this.adapter = adapter;
    this.configDir = normalizeConfigDir(opts?.configDir ?? ".obsidian");
    this.defaultsText = opts?.defaultsText;
  }

  private ensureState(): StoreState {
    if (this.currentState === null) {
      this.currentState = { kind: "missing", snapshot: this.defaultsSnapshot() };
    }
    return this.currentState;
  }

  private lastValidSnapshot(): PaletteSnapshot {
    if (this.lastValidSnapshotValue === null) {
      this.lastValidSnapshotValue = this.defaultsSnapshot();
    }
    return this.lastValidSnapshotValue;
  }

  private setLastValid(snapshot: PaletteSnapshot): void {
    this.lastValidSnapshotValue = cloneSnapshot(snapshot);
  }

  get path(): string {
    return this.configDir
      ? `${this.configDir}/palettes.yaml`
      : "palettes.yaml";
  }

  get backupPath(): string {
    return this.configDir
      ? `${this.configDir}/palettes.yaml.bak`
      : "palettes.yaml.bak";
  }

  get state(): StoreState {
    return this.ensureState();
  }

  get snapshot(): PaletteSnapshot {
    return this.ensureState().snapshot;
  }

  private defaultsSnapshot(): PaletteSnapshot {
    if (this.cachedDefaultsSnapshot === null) {
      let parsed: PaletteSnapshot = emptySnapshot();
      if (this.defaultsText !== undefined) {
        const outcome = parsePalettesYaml(this.defaultsText);
        if (outcome.ok) parsed = outcome.snapshot;
      }
      this.cachedDefaultsSnapshot = parsed;
    }
    return cloneSnapshot(this.cachedDefaultsSnapshot);
  }

  subscribe(fn: (state: StoreState) => void): () => void {
    this.listeners.add(fn);
    try {
      fn(this.ensureState());
    } catch (error) {
      this.listeners.delete(fn);
      throw error;
    }
    return () => {
      this.listeners.delete(fn);
    };
  }

  private setState(next: StoreState): boolean {
    if (statesEqual(this.ensureState(), next)) return false;
    this.currentState = next;
    for (const fn of [...this.listeners]) {
      try {
        fn(next);
      } catch {
        // One bad listener must not skip the others or reject load/save.
      }
    }
    return true;
  }

  load(): Promise<StoreState> {
    return this.enqueue(() => this.loadLocked());
  }

  private async loadLocked(): Promise<StoreState> {
    let exists: boolean;
    try {
      exists = await this.adapter.exists(this.path);
    } catch (error) {
      this.setState({
        kind: "invalid",
        snapshot: cloneSnapshot(this.lastValidSnapshot()),
        issues: [errorMessage(error)],
      });
      return this.ensureState();
    }

    if (!exists) {
      this.setState({ kind: "missing", snapshot: this.defaultsSnapshot() });
      return this.ensureState();
    }

    let text: string;
    try {
      text = await this.adapter.read(this.path);
    } catch (error) {
      this.setState({
        kind: "invalid",
        snapshot: cloneSnapshot(this.lastValidSnapshot()),
        issues: [errorMessage(error)],
      });
      return this.ensureState();
    }

    const outcome = parsePalettesYaml(text);
    if (!outcome.ok) {
      this.setState({
        kind: "invalid",
        snapshot: cloneSnapshot(this.lastValidSnapshot()),
        issues: [...outcome.issues],
      });
      return this.ensureState();
    }

    this.setLastValid(outcome.snapshot);
    this.setState({
      kind: "ready",
      snapshot: outcome.snapshot,
      sourceText: text,
    });
    return this.ensureState();
  }

  initializeFile(): Promise<StoreState> {
    return this.enqueue(() => this.initializeFileLocked());
  }

  private async initializeFileLocked(): Promise<StoreState> {
    if (await this.adapter.exists(this.path)) {
      throw new Error(
        `palettes.yaml already exists at ${this.path}; refusing to overwrite it`,
      );
    }
    if (this.defaultsText === undefined) {
      throw new Error(
        "Cannot initialize palettes.yaml: no defaultsText was provided to PaletteStore",
      );
    }
    const outcome = parsePalettesYaml(this.defaultsText);
    if (!outcome.ok) {
      throw new Error(
        `Cannot initialize palettes.yaml: defaultsText is invalid: ${outcome.issues.join("; ")}`,
      );
    }
    await this.adapter.write(this.path, this.defaultsText);
    this.setLastValid(outcome.snapshot);
    this.setState({
      kind: "ready",
      snapshot: outcome.snapshot,
      sourceText: this.defaultsText,
    });
    return this.ensureState();
  }

  save(draft: PaletteDraft): Promise<StoreState> {
    return this.enqueue(() => this.saveLocked(draft));
  }

  private async saveLocked(draft: PaletteDraft): Promise<StoreState> {
    const current = this.ensureState();
    if (current.kind !== "ready") {
      throw new Error(
        `Cannot save palettes: store is "${current.kind}", not "ready"; reload palettes.yaml before saving`,
      );
    }
    const expected = current.sourceText;
    const nextYaml = updateYamlDocument(expected, draft);
    const outcome = parsePalettesYaml(nextYaml);
    if (!outcome.ok) {
      throw new Error(
        `Updated palettes.yaml failed validation: ${outcome.issues.join("; ")}`,
      );
    }

    await this.adapter.write(this.backupPath, expected);
    try {
      await this.adapter.process(this.path, (current) => {
        if (current !== expected) {
          throw new PaletteConflictError(
            "palettes.yaml changed on disk since it was loaded; reload before saving",
          );
        }
        return nextYaml;
      });
    } catch (error) {
      if (
        error instanceof PaletteConflictError ||
        (error instanceof Error && error.name === "PaletteConflictError")
      ) {
        await this.loadLocked();
        throw error;
      }
      throw error;
    }

    this.setLastValid(outcome.snapshot);
    this.setState({
      kind: "ready",
      snapshot: outcome.snapshot,
      sourceText: nextYaml,
    });
    return this.ensureState();
  }

  async reloadIfChanged(): Promise<StoreState> {
    return this.load();
  }
}
