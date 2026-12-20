import { describe, expect, it, vi } from "vitest";
import {
  PaletteConflictError,
  PaletteStore,
} from "../src/store";
import type { StorageAdapter, StoreState } from "../src/store";
import type { PaletteDraft } from "../src/palettes";

const CONFIG_DIR = ".obsidian";
const PATH = ".obsidian/palettes.yaml";
const BACKUP_PATH = ".obsidian/palettes.yaml.bak";

function makeStore(
  adapter: StorageAdapter,
  opts?: { configDir?: string; defaultsText?: string },
): PaletteStore {
  return new PaletteStore(adapter, { configDir: CONFIG_DIR, ...opts });
}

const VALID_A = `version: 1
palettes:
  - id: alpha
    name: Alpha
    colors:
      - id: red
        name: Red
        hex: "#FF0000"
      - id: blue
        name: Blue
        hex: "#0000FF"
`;

const VALID_B = `version: 1
palettes:
  - id: beta
    name: Beta
    colors:
      - id: green
        name: Green
        hex: "#00FF00"
`;

const DEFAULTS = `version: 1
palettes:
  - id: starter
    name: Starter
    colors:
      - id: ink
        name: Ink
        hex: "#111111"
`;

const CORRUPT = `version: 1
palettes:
  - id: BAD_ID
    name: Broken
    colors:
      - id: x
        name: X
        hex: "#AABBCCDD"
`;

const DRAFT_A_RENAMED: PaletteDraft = {
  version: 1,
  palettes: [
    {
      id: "alpha",
      name: "Alpha renamed",
      colors: [
        { id: "red", name: "Red", hex: "#FF0000" },
        { id: "blue", name: "Blue", hex: "#0000FF" },
        { id: "gold", name: "Gold", hex: "#FFD700" },
      ],
    },
  ],
};

class FakeAdapter implements StorageAdapter {
  files = new Map<string, string>();
  readError: Error | null = null;
  processCalls: Array<{ path: string; result: string }> = [];
  writeCalls: Array<{ path: string; data: string }> = [];

  constructor(initial: Record<string, string> = {}) {
    for (const [path, data] of Object.entries(initial)) this.files.set(path, data);
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path);
  }

  async read(path: string): Promise<string> {
    if (this.readError) throw this.readError;
    const data = this.files.get(path);
    if (data === undefined) throw new Error(`ENOENT: no such file: ${path}`);
    return data;
  }

  async write(path: string, data: string): Promise<void> {
    this.writeCalls.push({ path, data });
    this.files.set(path, data);
  }

  async process(
    path: string,
    fn: (current: string) => string,
  ): Promise<string> {
    const current = this.files.get(path);
    if (current === undefined) throw new Error(`ENOENT: no such file: ${path}`);
    const next = fn(current);
    this.files.set(path, next);
    this.processCalls.push({ path, result: next });
    return next;
  }

  /** Simulate an external edit on disk. */
  setExternal(path: string, data: string): void {
    this.files.set(path, data);
  }

  deleteExternal(path: string): void {
    this.files.delete(path);
  }
}

describe("paths", () => {
  it("resolves configDir/palettes.yaml and vault root when configDir is empty", () => {
    const store = makeStore(new FakeAdapter());
    expect(store.path).toBe(PATH);
    expect(store.backupPath).toBe(BACKUP_PATH);
    const rootStore = new PaletteStore(new FakeAdapter());
    expect(rootStore.path).toBe("palettes.yaml");
    expect(rootStore.backupPath).toBe("palettes.yaml.bak");
  });

  it("strips trailing slashes and backslashes from configDir", () => {
    expect(new PaletteStore(new FakeAdapter(), { configDir: ".obsidian/" }).path).toBe(PATH);
    expect(new PaletteStore(new FakeAdapter(), { configDir: ".obsidian\\" }).path).toBe(PATH);
    expect(new PaletteStore(new FakeAdapter(), { configDir: "vault\\.obsidian\\" }).path).toBe(
      "vault/.obsidian/palettes.yaml",
    );
    expect(new PaletteStore(new FakeAdapter(), { configDir: "custom" }).backupPath).toBe(
      "custom/palettes.yaml.bak",
    );
  });
});

describe("load: missing", () => {
  it("reports missing with defaults and does not auto-create the file", async () => {
    const adapter = new FakeAdapter();
    const store = makeStore(adapter, { defaultsText: DEFAULTS });

    const state = await store.load();

    expect(state.kind).toBe("missing");
    expect(state.snapshot.palettes.map((p) => p.id)).toEqual(["starter"]);
    expect(store.state).toBe(state);
    expect(store.snapshot).toEqual(state.snapshot);
    expect(adapter.files.has(PATH)).toBe(false);
    expect(adapter.files.size).toBe(0);
    expect(adapter.writeCalls).toEqual([]);
  });

  it("falls back to an empty snapshot when no defaultsText is given", async () => {
    const adapter = new FakeAdapter();
    const store = makeStore(adapter);

    const state = await store.load();

    expect(state.kind).toBe("missing");
    expect(state.snapshot).toEqual({ version: 1, palettes: [] });
  });

  it("falls back to an empty snapshot when defaultsText is invalid", async () => {
    const adapter = new FakeAdapter();
    const store = makeStore(adapter, { defaultsText: "version: 2\npalettes: []\n" });

    const state = await store.load();

    expect(state.kind).toBe("missing");
    expect(state.snapshot).toEqual({ version: 1, palettes: [] });
  });

  it("has missing state before load", () => {
    const store = makeStore(new FakeAdapter(), { defaultsText: DEFAULTS });
    expect(store.state.kind).toBe("missing");
    expect(store.snapshot.palettes.map((p) => p.id)).toEqual(["starter"]);
  });
});

describe("load: valid, empty, corrupt, read error", () => {
  it("loads a valid file as ready with sourceText", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);

    const state = await store.load();

    expect(state.kind).toBe("ready");
    if (state.kind !== "ready") return;
    expect(state.sourceText).toBe(VALID_A);
    expect(state.snapshot.palettes[0].id).toBe("alpha");
    expect(state.snapshot.palettes[0].colors).toHaveLength(2);
  });

  it("empty file becomes invalid and preserves the last valid snapshot", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    const ready = await store.load();
    expect(ready.kind).toBe("ready");

    adapter.setExternal(PATH, "");
    const state = await store.load();

    expect(state.kind).toBe("invalid");
    if (state.kind !== "invalid") return;
    expect(state.issues.join(" ")).toMatch(/empty/);
    expect(state.snapshot).toEqual(ready.snapshot);
    expect(store.snapshot.palettes[0].id).toBe("alpha");
  });

  it("corrupt file becomes invalid and preserves the last valid snapshot", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    const ready = await store.load();

    adapter.setExternal(PATH, CORRUPT);
    const state = await store.load();

    expect(state.kind).toBe("invalid");
    if (state.kind !== "invalid") return;
    expect(state.issues.length).toBeGreaterThan(0);
    expect(state.snapshot).toEqual(ready.snapshot);
  });

  it("corrupt file on first load preserves the defaults snapshot", async () => {
    const adapter = new FakeAdapter({ [PATH]: CORRUPT });
    const store = makeStore(adapter, { defaultsText: DEFAULTS });

    const state = await store.load();

    expect(state.kind).toBe("invalid");
    expect(state.snapshot.palettes.map((p) => p.id)).toEqual(["starter"]);
  });

  it("read error becomes invalid (never missing) and preserves last valid", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    const ready = await store.load();
    expect(ready.kind).toBe("ready");

    adapter.readError = new Error("disk exploded");
    const state = await store.load();

    expect(state.kind).toBe("invalid");
    if (state.kind !== "invalid") return;
    expect(state.issues).toEqual(["disk exploded"]);
    expect(state.snapshot).toEqual(ready.snapshot);

    adapter.readError = null;
    const recovered = await store.load();
    expect(recovered.kind).toBe("ready");
    if (recovered.kind === "ready") expect(recovered.sourceText).toBe(VALID_A);
  });

  it("read error on first load is invalid with the defaults snapshot, not missing", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    adapter.readError = new Error("cannot read");
    const store = makeStore(adapter, { defaultsText: DEFAULTS });

    const state = await store.load();

    expect(state.kind).toBe("invalid");
    if (state.kind !== "invalid") return;
    expect(state.issues).toEqual(["cannot read"]);
    expect(state.snapshot.palettes.map((p) => p.id)).toEqual(["starter"]);
  });

  it("file deleted after being ready loads as missing with defaults", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter, { defaultsText: DEFAULTS });
    await store.load();

    adapter.deleteExternal(PATH);
    const state = await store.load();

    expect(state.kind).toBe("missing");
    expect(state.snapshot.palettes.map((p) => p.id)).toEqual(["starter"]);
  });
});

describe("initializeFile", () => {
  it("writes defaultsText, becomes ready, and notifies", async () => {
    const adapter = new FakeAdapter();
    const store = makeStore(adapter, { defaultsText: DEFAULTS });
    await store.load();

    const seen: StoreState[] = [];
    store.subscribe((s) => seen.push(s));

    const state = await store.initializeFile();

    expect(state.kind).toBe("ready");
    if (state.kind !== "ready") return;
    expect(state.sourceText).toBe(DEFAULTS);
    expect(state.snapshot.palettes.map((p) => p.id)).toEqual(["starter"]);
    expect(adapter.files.get(PATH)).toBe(DEFAULTS);
    // immediate subscribe call (missing) + ready notification
    expect(seen.map((s) => s.kind)).toEqual(["missing", "ready"]);
  });

  it("refuses to overwrite an existing file", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter, { defaultsText: DEFAULTS });
    await store.load();

    await expect(store.initializeFile()).rejects.toThrow(/already exists/);
    expect(adapter.files.get(PATH)).toBe(VALID_A);
    expect(store.state.kind).toBe("ready");
  });

  it("refuses a second initialize after a successful one", async () => {
    const adapter = new FakeAdapter();
    const store = makeStore(adapter, { defaultsText: DEFAULTS });

    await store.initializeFile();
    await expect(store.initializeFile()).rejects.toThrow(/already exists/);
    expect(adapter.files.get(PATH)).toBe(DEFAULTS);
  });

  it("throws when no defaultsText was provided and creates nothing", async () => {
    const adapter = new FakeAdapter();
    const store = makeStore(adapter);

    await expect(store.initializeFile()).rejects.toThrow(/defaultsText/);
    expect(adapter.files.has(PATH)).toBe(false);
  });

  it("throws when defaultsText is invalid and creates nothing", async () => {
    const adapter = new FakeAdapter();
    const store = makeStore(adapter, {
      defaultsText: "version: 99\npalettes: []\n",
    });

    await expect(store.initializeFile()).rejects.toThrow(/invalid/);
    expect(adapter.files.has(PATH)).toBe(false);
    expect(store.state.kind).toBe("missing");
  });
});

describe("save", () => {
  it("writes .bak with previous text, processes the file, updates state and notifies", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    const seen: StoreState[] = [];
    store.subscribe((s) => seen.push(s));

    const state = await store.save(DRAFT_A_RENAMED);

    expect(state.kind).toBe("ready");
    if (state.kind !== "ready") return;
    expect(state.snapshot.palettes[0].name).toBe("Alpha renamed");
    expect(state.snapshot.palettes[0].colors.map((c) => c.id)).toEqual([
      "red",
      "blue",
      "gold",
    ]);
    // backup holds the exact previous text
    expect(adapter.files.get(BACKUP_PATH)).toBe(VALID_A);
    // main file holds the new yaml and matches state sourceText
    const onDisk = adapter.files.get(PATH);
    expect(onDisk).toBeTruthy();
    expect(onDisk).toContain("Alpha renamed");
    expect(onDisk).toContain('"#FFD700"');
    expect(state.sourceText).toBe(onDisk);
    // process() was used exactly once, for the main path
    expect(adapter.processCalls).toHaveLength(1);
    expect(adapter.processCalls[0].path).toBe(PATH);
    expect(adapter.processCalls[0].result).toBe(onDisk);
    // write() was used for the backup only (main goes through process)
    expect(adapter.writeCalls).toEqual([{ path: BACKUP_PATH, data: VALID_A }]);
    // subscriber got immediate ready + one ready update
    expect(seen.map((s) => s.kind)).toEqual(["ready", "ready"]);
    expect(seen[1].snapshot.palettes[0].name).toBe("Alpha renamed");
    expect(store.snapshot.palettes[0].name).toBe("Alpha renamed");
  });

  it("after save, load of the saved file stays ready and identical", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();
    const saved = await store.save(DRAFT_A_RENAMED);

    const reloaded = await store.load();
    expect(reloaded.kind).toBe("ready");
    if (saved.kind === "ready" && reloaded.kind === "ready") {
      expect(reloaded.sourceText).toBe(saved.sourceText);
    }
  });

  it("is blocked when missing", async () => {
    const adapter = new FakeAdapter();
    const store = makeStore(adapter, { defaultsText: DEFAULTS });
    await store.load();
    expect(store.state.kind).toBe("missing");

    await expect(store.save(DRAFT_A_RENAMED)).rejects.toThrow(/ready|reload/);
    expect(adapter.files.size).toBe(0);
    expect(adapter.processCalls).toEqual([]);
    expect(adapter.writeCalls).toEqual([]);
  });

  it("is blocked when invalid", async () => {
    const adapter = new FakeAdapter({ [PATH]: CORRUPT });
    const store = makeStore(adapter, { defaultsText: DEFAULTS });
    await store.load();
    expect(store.state.kind).toBe("invalid");

    await expect(store.save(DRAFT_A_RENAMED)).rejects.toThrow(/ready|reload/);
    expect(adapter.files.get(PATH)).toBe(CORRUPT);
    expect(adapter.files.has(BACKUP_PATH)).toBe(false);
    expect(adapter.processCalls).toEqual([]);
  });

  it("throws PaletteConflictError on external change and refreshes state to disk content", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    const seen: StoreState[] = [];
    store.subscribe((s) => seen.push(s));

    adapter.setExternal(PATH, VALID_B);

    let thrown: unknown = null;
    try {
      await store.save(DRAFT_A_RENAMED);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(PaletteConflictError);
    expect((thrown as Error).name).toBe("PaletteConflictError");
    expect((thrown as Error).message).toMatch(/changed on disk/);

    // state refreshed to the external content
    expect(store.state.kind).toBe("ready");
    if (store.state.kind !== "ready") return;
    expect(store.state.sourceText).toBe(VALID_B);
    expect(store.state.snapshot.palettes.map((p) => p.id)).toEqual(["beta"]);

    // external file was not overwritten; backup holds the previously loaded text
    expect(adapter.files.get(PATH)).toBe(VALID_B);
    expect(adapter.files.get(BACKUP_PATH)).toBe(VALID_A);
    expect(adapter.processCalls).toEqual([]);

    // subscriber saw the refresh (immediate ready A, then ready B)
    expect(seen.map((s) => s.kind)).toEqual(["ready", "ready"]);
    expect(seen[1].snapshot.palettes.map((p) => p.id)).toEqual(["beta"]);
  });

  it("after a conflict, a fresh save against the refreshed text succeeds", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    adapter.setExternal(PATH, VALID_B);
    await expect(store.save(DRAFT_A_RENAMED)).rejects.toThrow(PaletteConflictError);

    const state = await store.save({
      version: 1,
      palettes: [
        {
          id: "beta",
          name: "Beta edited",
          colors: [{ id: "green", name: "Green", hex: "#00FF00" }],
        },
      ],
    });
    expect(state.kind).toBe("ready");
    expect(store.snapshot.palettes[0].name).toBe("Beta edited");
    expect(adapter.files.get(PATH)).toContain("Beta edited");
    expect(adapter.files.get(BACKUP_PATH)).toBe(VALID_B);
  });

  it("rejects an invalid draft without writing the file or the backup", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    await expect(
      store.save({
        version: 1,
        palettes: [
          { id: "BAD_ID", name: "X", colors: [{ id: "x", name: "X", hex: "#111111" }] },
        ],
      }),
    ).rejects.toThrow();

    expect(adapter.files.get(PATH)).toBe(VALID_A);
    expect(adapter.files.has(BACKUP_PATH)).toBe(false);
    expect(adapter.processCalls).toEqual([]);
    expect(store.state.kind).toBe("ready");
  });
});

describe("subscribe / dedupe / reloadIfChanged", () => {
  it("calls the subscriber immediately with the current state", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    const fn = vi.fn<(state: StoreState) => void>();
    store.subscribe(fn);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][0].kind).toBe("ready");
    expect(fn.mock.calls[0][0]).toBe(store.state);
  });

  it("unsubscribe stops further notifications", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    const fn = vi.fn();
    const unsubscribe = store.subscribe(fn);
    expect(fn).toHaveBeenCalledTimes(1);

    unsubscribe();
    adapter.setExternal(PATH, VALID_B);
    await store.load();

    expect(fn).toHaveBeenCalledTimes(1);
    expect(store.snapshot.palettes[0].id).toBe("beta");
  });

  it("load does not notify when nothing changed (ready)", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    const fn = vi.fn();
    store.subscribe(fn);
    expect(fn).toHaveBeenCalledTimes(1);

    await store.load();
    await store.load();
    await store.reloadIfChanged();

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("load does not notify when still missing", async () => {
    const adapter = new FakeAdapter();
    const store = makeStore(adapter, { defaultsText: DEFAULTS });
    await store.load();

    const fn = vi.fn();
    store.subscribe(fn);
    expect(fn).toHaveBeenCalledTimes(1);

    await store.load();
    await store.reloadIfChanged();

    expect(fn).toHaveBeenCalledTimes(1);
    expect(store.state.kind).toBe("missing");
  });

  it("load does not notify again for the same invalid result", async () => {
    const adapter = new FakeAdapter({ [PATH]: CORRUPT });
    const store = makeStore(adapter, { defaultsText: DEFAULTS });
    await store.load();
    expect(store.state.kind).toBe("invalid");

    const fn = vi.fn();
    store.subscribe(fn);
    expect(fn).toHaveBeenCalledTimes(1);

    await store.load();
    await store.load();

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("notifies when the file changes externally, via load and reloadIfChanged", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    const seen: StoreState[] = [];
    store.subscribe((s) => seen.push(s));

    adapter.setExternal(PATH, VALID_B);
    const state = await store.reloadIfChanged();

    expect(state.kind).toBe("ready");
    expect(store.snapshot.palettes[0].id).toBe("beta");
    expect(seen.map((s) => s.snapshot.palettes[0].id)).toEqual(["alpha", "beta"]);

    // no further change -> no further notification
    await store.reloadIfChanged();
    expect(seen).toHaveLength(2);
  });

  it("notifies on transition ready -> invalid -> ready", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    const kinds: string[] = [];
    store.subscribe((s) => kinds.push(s.kind));

    adapter.setExternal(PATH, CORRUPT);
    await store.load();
    adapter.setExternal(PATH, VALID_B);
    await store.load();

    expect(kinds).toEqual(["ready", "invalid", "ready"]);
    expect(store.snapshot.palettes[0].id).toBe("beta");
  });

  it("supports multiple subscribers independently", async () => {
    const adapter = new FakeAdapter({ [PATH]: VALID_A });
    const store = makeStore(adapter);
    await store.load();

    const a = vi.fn();
    const b = vi.fn();
    const unsubA = store.subscribe(a);
    store.subscribe(b);
    unsubA();

    adapter.setExternal(PATH, VALID_B);
    await store.load();

    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });
});

describe("PaletteConflictError", () => {
  it("is an Error with the right name", () => {
    const error = new PaletteConflictError("changed");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("PaletteConflictError");
    expect(error.message).toBe("changed");
  });
});
