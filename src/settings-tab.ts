import { Notice, PluginSettingTab } from "obsidian";
import {
  cloneSnapshot,
  cssVarFor,
  normalizeHex,
  slugifyId,
  uniqueId,
  type PaletteDraft,
  type PaletteSnapshot,
} from "./palettes";

export interface PaletteStoreLike {
  state:
    | { kind: "missing"; snapshot: PaletteSnapshot }
    | { kind: "ready"; snapshot: PaletteSnapshot; sourceText: string }
    | { kind: "invalid"; snapshot: PaletteSnapshot; issues: readonly string[] };
  snapshot: PaletteSnapshot;
  path: string;
  subscribe(fn: (s: any) => void): () => void;
  load(): Promise<any>;
  initializeFile(): Promise<any>;
  save(draft: PaletteDraft): Promise<any>;
}

export function isConflictError(err: unknown): boolean {
  const e = err as any;
  const message =
    typeof err === "string" ? err : typeof e?.message === "string" ? e.message : "";
  return e?.name === "PaletteConflictError" || /changed on disk/i.test(message);
}

export function moveItem<T>(arr: T[], index: number, dir: -1 | 1): T[] {
  const next = [...arr];
  const target = index + dir;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length) {
    return next;
  }
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export function draftFromSnapshot(snapshot: PaletteSnapshot): PaletteDraft {
  return cloneSnapshot(snapshot);
}

function clearElement(el: HTMLElement): void {
  const anyEl = el as any;
  if (typeof anyEl.empty === "function") {
    anyEl.empty();
    return;
  }
  if (typeof anyEl.replaceChildren === "function") {
    anyEl.replaceChildren();
    return;
  }
  el.innerHTML = "";
}

function addManageClass(el: HTMLElement): void {
  const anyEl = el as any;
  if (typeof anyEl.addClass === "function") {
    try {
      anyEl.addClass("manage-color-palettes");
    } catch {
      // Fall through to classList below.
    }
  }
  try {
    el.classList?.add("manage-color-palettes");
  } catch {
    // Ignore in non-DOM environments.
  }
}

let renderDoc: Document | null = null;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const doc = renderDoc ?? document;
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buttonEl(
  text: string,
  opts: { className?: string; ariaLabel?: string; disabled?: boolean; title?: string } = {},
): HTMLButtonElement {
  const btn = el("button", opts.className, text);
  btn.type = "button";
  if (opts.ariaLabel) btn.setAttribute("aria-label", opts.ariaLabel);
  if (opts.title) btn.title = opts.title;
  if (opts.disabled) btn.disabled = true;
  return btn;
}

function textInput(
  value: string,
  opts: { className?: string; placeholder?: string; ariaLabel?: string; disabled?: boolean } = {},
): HTMLInputElement {
  const input = el("input", opts.className);
  input.type = "text";
  input.value = value;
  if (opts.placeholder) input.placeholder = opts.placeholder;
  if (opts.ariaLabel) input.setAttribute("aria-label", opts.ariaLabel);
  if (opts.disabled) input.disabled = true;
  return input;
}

export class PaletteSettingsTab extends PluginSettingTab {
  store: PaletteStoreLike;
  draft: PaletteDraft | null = null;
  unsubscribe: (() => void) | null = null;
  _visible = false;
  private lastPersistedJson: string | null = null;
  private openPaletteIds: Set<string> | null = null;

  constructor(app: any, plugin: any, store: PaletteStoreLike) {
    super(app, plugin);
    this.store = store;
  }

  display(): void {
    this._visible = true;
    const container = this.containerEl as unknown as HTMLElement;
    if (container) {
      clearElement(container);
      addManageClass(container);
    }
    try {
      this.unsubscribe?.();
    } catch {
      // Ignore a stale unsubscribe.
    }
    this.unsubscribe = null;
    if (typeof this.store?.subscribe === "function") {
      try {
        this.unsubscribe = this.store.subscribe(() => {
          this.onStoreChange();
        }) ?? null;
      } catch {
        this.unsubscribe = null;
      }
    }
    if (typeof this.store?.load === "function") {
      void this.store.load();
    }
    this.render();
  }

  hide(): void {
    this._visible = false;
    try {
      this.unsubscribe?.();
    } catch {
      // Ignore a failing unsubscribe on hide.
    }
    this.unsubscribe = null;
  }

  private storeSnapshot(): PaletteSnapshot {
    const store: any = this.store as any;
    return (
      store?.snapshot ??
      store?.state?.snapshot ?? { version: 1, palettes: [] }
    ) as PaletteSnapshot;
  }

  private storePath(): string {
    const path = (this.store as any)?.path;
    return typeof path === "string" && path ? path : ".obsidian/palettes.yaml";
  }

  private onStoreChange(): void {
    if (!this._visible) return;
    if (this.draft) {
      const storeJson = JSON.stringify(this.storeSnapshot());
      const draftJson = JSON.stringify(this.draft);
      // Echo of our own save keeps the draft; a different snapshot is external.
      if (storeJson !== draftJson && storeJson !== this.lastPersistedJson) {
        this.draft = null;
        this.lastPersistedJson = null;
      }
    }
    this.render();
  }

  private ensureDraft(): PaletteDraft {
    const snapshot = this.storeSnapshot();
    const snapshotJson = JSON.stringify(snapshot);
    if (this.draft) {
      const draftJson = JSON.stringify(this.draft);
      if (snapshotJson !== draftJson && snapshotJson !== this.lastPersistedJson) {
        this.draft = draftFromSnapshot(snapshot);
        this.lastPersistedJson = snapshotJson;
      }
      return this.draft;
    }
    this.draft = draftFromSnapshot(snapshot);
    this.lastPersistedJson = snapshotJson;
    return this.draft;
  }

  async persistDraft(): Promise<void> {
    if (!this.draft) return;
    const toSave = cloneSnapshot(this.draft);
    for (const palette of toSave.palettes) {
      for (const color of palette.colors) {
        try {
          color.hex = normalizeHex(color.hex);
        } catch {
          // Leave hex as-is so the store surfaces the validation error.
        }
      }
    }
    // Record before awaiting so a synchronous echo is recognised as ours.
    this.lastPersistedJson = JSON.stringify(toSave);
    try {
      await this.store.save(cloneSnapshot(toSave));
    } catch (e) {
      if (isConflictError(e)) {
        new Notice("palettes.yaml changed on disk. Reloaded latest version.");
      } else {
        new Notice((e as Error)?.message ?? String(e));
      }
      this.draft = null;
      this.lastPersistedJson = null;
      this.render();
    }
  }

  async persist(): Promise<void> {
    return this.persistDraft();
  }

  render(): void {
    const container = this.containerEl as unknown as HTMLElement;
    if (!container) return;
    renderDoc = container.ownerDocument ?? document;
    clearElement(container);
    addManageClass(container);

    const state: any = (this.store as any)?.state;
    const kind: string = typeof state?.kind === "string" ? state.kind : "ready";
    const editable = kind === "ready";
    const snapshot = this.storeSnapshot();
    let source: PaletteSnapshot;
    if (editable) {
      source = this.ensureDraft();
    } else {
      this.draft = null;
      this.lastPersistedJson = null;
      source = snapshot;
    }

    container.appendChild(el("h2", undefined, "Manage Color Palettes"));

    if (kind === "missing") {
      const banner = el("div", "mcp-banner mcp-banner-info");
      banner.appendChild(
        el(
          "p",
          "mcp-banner-text",
          "Showing bundled defaults active in memory, file not created yet.",
        ),
      );
      const createBtn = buttonEl(`Create ${this.storePath()}`, {
        className: "mcp-create-button",
      });
      createBtn.addEventListener("click", () => {
        void (async () => {
          try {
            if (typeof this.store.initializeFile === "function") {
              await this.store.initializeFile();
            }
            new Notice("Created palettes.yaml with bundled defaults.");
            if (this._visible) this.render();
          } catch (e) {
            new Notice((e as Error)?.message ?? String(e));
            if (this._visible) this.render();
          }
        })();
      });
      const reloadBtn = buttonEl("Reload palettes.yaml", {
        className: "mcp-reload-button",
      });
      reloadBtn.addEventListener("click", () => {
        void this.reload();
      });
      banner.appendChild(createBtn);
      banner.appendChild(reloadBtn);
      container.appendChild(banner);
    } else if (kind === "invalid") {
      const banner = el("div", "mcp-banner mcp-banner-error");
      banner.setAttribute("role", "alert");
      banner.appendChild(
        el("h3", "mcp-banner-heading", "palettes.yaml is invalid — editing disabled"),
      );
      const issues: readonly string[] = Array.isArray(state?.issues)
        ? state.issues
        : [];
      if (issues.length > 0) {
        const list = el("ul", "mcp-banner-issues");
        for (const issue of issues) {
          list.appendChild(el("li", undefined, String(issue)));
        }
        banner.appendChild(list);
      }
      const reloadBtn = buttonEl("Reload palettes.yaml", {
        className: "mcp-reload-button",
      });
      reloadBtn.addEventListener("click", () => {
        void this.reload();
      });
      banner.appendChild(reloadBtn);
      container.appendChild(banner);
    } else {
      const banner = el("div", "mcp-banner mcp-banner-info");
      banner.appendChild(el("p", "mcp-banner-text", `File: ${this.storePath()}`));
      banner.appendChild(
        el(
          "p",
          "mcp-banner-note",
          "Style Settings picks copy hex values (e.g. #002FA7), while var(--palette-*) references in your CSS update live when you edit palettes.yaml.",
        ),
      );
      const actions = el("div", "mcp-banner-actions");
      const addPaletteBtn = buttonEl("Add palette", {
        className: "mcp-add-palette-button",
      });
      addPaletteBtn.addEventListener("click", () => {
        const draft = this.ensureDraft();
        const takenPaletteIds = new Set(draft.palettes.map((p) => p.id));
        const newId = uniqueId(slugifyId("New palette"), takenPaletteIds);
        draft.palettes.push({
          id: newId,
          name: "New palette",
          colors: [
            {
              id: uniqueId(slugifyId("New color"), new Set()),
              name: "New color",
              hex: "#000000",
            },
          ],
        });
        this.openPaletteIds?.add(newId);
        this.render();
        void this.persistDraft();
      });
      const reloadBtn = buttonEl("Reload", { className: "mcp-reload-button" });
      reloadBtn.addEventListener("click", () => {
        void this.reload();
      });
      actions.appendChild(addPaletteBtn);
      actions.appendChild(reloadBtn);
      banner.appendChild(actions);
      container.appendChild(banner);
    }

    if (this.openPaletteIds === null) {
      this.openPaletteIds = new Set(
        source.palettes.length > 0 ? [source.palettes[0].id] : [],
      );
    }
    const palettesWrap = el("div", "mcp-palettes");
    source.palettes.forEach((palette, paletteIndex) => {
      palettesWrap.appendChild(
        this.renderPalette(palette, paletteIndex, source.palettes.length, editable),
      );
    });
    container.appendChild(palettesWrap);
  }

  private async reload(): Promise<void> {
    try {
      if (typeof this.store.load === "function") {
        await this.store.load();
      }
    } catch (e) {
      new Notice((e as Error)?.message ?? String(e));
    }
    if (this._visible) this.render();
  }

  private renderPalette(
    palette: PaletteSnapshot["palettes"][number],
    paletteIndex: number,
    paletteCount: number,
    editable: boolean,
  ): HTMLElement {
    const details = el("details", "mcp-palette-block");
    const isOpen = this.openPaletteIds?.has(palette.id) ?? paletteIndex === 0;
    details.open = isOpen;
    if (isOpen) details.setAttribute("open", "");
    details.addEventListener("toggle", () => {
      if (!this.openPaletteIds) this.openPaletteIds = new Set();
      if (details.open) {
        this.openPaletteIds.add(palette.id);
      } else {
        this.openPaletteIds.delete(palette.id);
      }
    });

    const summary = el("summary", "mcp-palette-summary");
    const summaryNameEl = el("span", "mcp-palette-name", palette.name);
    summary.appendChild(summaryNameEl);
    summary.appendChild(
      el("span", "mcp-palette-count", `(${palette.colors.length})`),
    );
    summary.appendChild(el("code", "mcp-palette-id", palette.id));
    details.appendChild(summary);

    const controls = el("div", "mcp-palette-controls");

    const nameInput = textInput(palette.name, {
      className: "mcp-palette-name-input",
      placeholder: "Palette name",
      ariaLabel: "Palette name",
      disabled: !editable,
    });
    if (editable) {
      nameInput.addEventListener("input", () => {
        palette.name = nameInput.value;
        summaryNameEl.textContent = nameInput.value;
      });
      nameInput.addEventListener("change", () => {
        palette.name = nameInput.value;
        summaryNameEl.textContent = nameInput.value;
        void this.persistDraft();
      });
    }
    controls.appendChild(nameInput);

    const urlInput = textInput(palette.url ?? "", {
      className: "mcp-palette-url-input",
      placeholder: "URL (optional)",
      ariaLabel: "Palette URL",
      disabled: !editable,
    });
    if (editable) {
      const applyUrl = () => {
        const value = urlInput.value.trim();
        if (value) {
          palette.url = value;
        } else {
          delete palette.url;
        }
      };
      urlInput.addEventListener("input", applyUrl);
      urlInput.addEventListener("change", () => {
        applyUrl();
        void this.persistDraft();
      });
    }
    controls.appendChild(urlInput);

    const movePalette = (dir: -1 | 1) => {
      if (!editable) return;
      const draft = this.ensureDraft();
      draft.palettes = moveItem(draft.palettes, paletteIndex, dir);
      this.render();
      void this.persistDraft();
    };
    const upBtn = buttonEl("↑", {
      className: "mcp-move-up-button",
      ariaLabel: "Move palette up",
      disabled: !editable || paletteIndex === 0,
    });
    upBtn.addEventListener("click", () => movePalette(-1));
    const downBtn = buttonEl("↓", {
      className: "mcp-move-down-button",
      ariaLabel: "Move palette down",
      disabled: !editable || paletteIndex === paletteCount - 1,
    });
    downBtn.addEventListener("click", () => movePalette(1));
    const deleteBtn = buttonEl("Delete palette", {
      className: "mcp-delete-palette-button",
      disabled: !editable,
    });
    let armedPaletteDelete = false;
    let armPaletteTimer: ReturnType<typeof setTimeout> | null = null;
    deleteBtn.addEventListener("click", () => {
      if (!editable) return;
      if (!armedPaletteDelete) {
        armedPaletteDelete = true;
        deleteBtn.textContent = "Confirm delete?";
        deleteBtn.classList.add("mod-warning");
        armPaletteTimer = setTimeout(() => {
          armedPaletteDelete = false;
          deleteBtn.textContent = "Delete palette";
          deleteBtn.classList.remove("mod-warning");
        }, 3000);
        return;
      }
      if (armPaletteTimer) clearTimeout(armPaletteTimer);
      const draft = this.ensureDraft();
      draft.palettes.splice(paletteIndex, 1);
      this.openPaletteIds?.delete(palette.id);
      this.render();
      void this.persistDraft();
    });
    controls.appendChild(upBtn);
    controls.appendChild(downBtn);
    controls.appendChild(deleteBtn);
    details.appendChild(controls);

    const colorsWrap = el("div", "mcp-color-list");
    palette.colors.forEach((color, colorIndex) => {
      colorsWrap.appendChild(
        this.renderColorRow(palette, paletteIndex, color, colorIndex, editable),
      );
    });
    details.appendChild(colorsWrap);

    if (editable) {
      const addColorBtn = buttonEl("Add color", {
        className: "mcp-add-color-button",
      });
      addColorBtn.addEventListener("click", () => {
        const draft = this.ensureDraft();
        const draftPalette = draft.palettes[paletteIndex];
        if (!draftPalette) return;
        const taken = new Set(draftPalette.colors.map((c) => c.id));
        draftPalette.colors.push({
          id: uniqueId(slugifyId("New color"), taken),
          name: "New color",
          hex: "#000000",
        });
        this.render();
        void this.persistDraft();
      });
      details.appendChild(addColorBtn);
      details.appendChild(
        el(
          "p",
          "mcp-hint",
          "Rename freely — the id (and CSS variable) stays fixed.",
        ),
      );
    }

    return details;
  }

  private renderColorRow(
    palette: PaletteSnapshot["palettes"][number],
    paletteIndex: number,
    color: PaletteSnapshot["palettes"][number]["colors"][number],
    colorIndex: number,
    editable: boolean,
  ): HTMLElement {
    const row = el("div", "mcp-color-row");

    const hexInput = textInput(color.hex, {
      className: "mcp-hex-input",
      placeholder: "#000000",
      ariaLabel: "Hex value",
      disabled: !editable,
    });

    const colorInput = el("input", "mcp-color-input");
    colorInput.type = "color";
    colorInput.value = color.hex;
    colorInput.setAttribute("aria-label", "Color");
    if (!editable) colorInput.disabled = true;

    if (editable) {
      let dirtyFromPicker = false;
      const applyColor = (persist: boolean) => {
        let normalized: string;
        try {
          normalized = normalizeHex(colorInput.value);
        } catch {
          return;
        }
        if (normalized !== color.hex) {
          color.hex = normalized;
          hexInput.value = normalized;
          dirtyFromPicker = true;
        } else {
          hexInput.value = normalized;
        }
        // Persist only on change so dragging the native picker does not re-render mid-drag,
        // while still persisting when input already updated color.hex before change fired.
        if (persist && dirtyFromPicker) {
          dirtyFromPicker = false;
          void this.persistDraft();
        }
      };
      colorInput.addEventListener("input", () => applyColor(false));
      colorInput.addEventListener("change", () => applyColor(true));

      hexInput.addEventListener("change", () => {
        let normalized: string;
        try {
          normalized = normalizeHex(hexInput.value);
        } catch (e) {
          new Notice((e as Error)?.message ?? String(e));
          this.render();
          return;
        }
        color.hex = normalized;
        hexInput.value = normalized;
        colorInput.value = normalized;
        void this.persistDraft();
      });
    }
    row.appendChild(colorInput);
    row.appendChild(hexInput);

    const nameInput = textInput(color.name, {
      className: "mcp-color-name-input",
      placeholder: "Color name",
      ariaLabel: "Color name",
      disabled: !editable,
    });
    if (editable) {
      nameInput.addEventListener("input", () => {
        color.name = nameInput.value;
      });
      nameInput.addEventListener("change", () => {
        color.name = nameInput.value;
        void this.persistDraft();
      });
    }
    row.appendChild(nameInput);

    row.appendChild(
      el("code", "mcp-cssvar", cssVarFor(palette.id, color.id)),
    );

    const moveColor = (dir: -1 | 1) => {
      if (!editable) return;
      const draft = this.ensureDraft();
      const draftPalette = draft.palettes[paletteIndex];
      if (!draftPalette) return;
      draftPalette.colors = moveItem(draftPalette.colors, colorIndex, dir);
      this.render();
      void this.persistDraft();
    };
    const upBtn = buttonEl("↑", {
      className: "mcp-move-up-button",
      ariaLabel: "Move color up",
      disabled: !editable || colorIndex === 0,
    });
    upBtn.addEventListener("click", () => moveColor(-1));
    const downBtn = buttonEl("↓", {
      className: "mcp-move-down-button",
      ariaLabel: "Move color down",
      disabled: !editable || colorIndex === palette.colors.length - 1,
    });
    downBtn.addEventListener("click", () => moveColor(1));
    const deleteBtn = buttonEl("Delete", {
      className: "mcp-delete-color-button",
      ariaLabel: `Delete color ${color.name}`,
      disabled: !editable,
    });
    let armedColorDelete = false;
    let armColorTimer: ReturnType<typeof setTimeout> | null = null;
    deleteBtn.addEventListener("click", () => {
      if (!editable) return;
      if (!armedColorDelete) {
        armedColorDelete = true;
        deleteBtn.textContent = "Confirm?";
        deleteBtn.classList.add("mod-warning");
        armColorTimer = setTimeout(() => {
          armedColorDelete = false;
          deleteBtn.textContent = "Delete";
          deleteBtn.classList.remove("mod-warning");
        }, 3000);
        return;
      }
      if (armColorTimer) clearTimeout(armColorTimer);
      const draft = this.ensureDraft();
      const draftPalette = draft.palettes[paletteIndex];
      if (!draftPalette) return;
      draftPalette.colors.splice(colorIndex, 1);
      this.render();
      void this.persistDraft();
    });
    row.appendChild(upBtn);
    row.appendChild(downBtn);
    row.appendChild(deleteBtn);

    return row;
  }
}
