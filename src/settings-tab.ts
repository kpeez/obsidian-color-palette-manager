import {
  Notice,
  PluginSettingTab,
  Setting,
  type App,
  type Plugin,
  type SettingDefinitionItem,
} from "obsidian";
import {
  cloneSnapshot,
  cssVarFor,
  normalizeHex,
  slugifyId,
  uniqueId,
  type PaletteDraft,
  type PaletteSnapshot,
} from "./palettes";
import { ExportPaletteModal, ImportPaletteModal } from "./import-export-modals";

export type PaletteStoreStateLike =
  | { kind: "missing"; snapshot: PaletteSnapshot }
  | { kind: "ready"; snapshot: PaletteSnapshot; sourceText: string }
  | { kind: "invalid"; snapshot: PaletteSnapshot; issues: readonly string[] };

export interface PaletteStoreLike {
  state: PaletteStoreStateLike;
  snapshot: PaletteSnapshot;
  path: string;
  subscribe(fn: (s: PaletteStoreStateLike) => void): () => void;
  load(): Promise<unknown>;
  initializeFile(): Promise<unknown>;
  save(draft: PaletteDraft): Promise<unknown>;
}

export interface PalettePluginLike extends Plugin {
  settings?: { inlineChips?: boolean };
  persistSettings?: () => Promise<void>;
  onInlineChipsChange?: (enabled: boolean) => void;
}

interface ObsidianDomHelpers {
  empty?: () => void;
  addClass?: (cls: string) => void;
}

export function isConflictError(err: unknown): boolean {
  const errObj =
    typeof err === "object" && err !== null
      ? (err as { name?: unknown; message?: unknown })
      : null;
  const message =
    typeof err === "string"
      ? err
      : typeof errObj?.message === "string"
        ? errObj.message
        : "";
  return errObj?.name === "PaletteConflictError" || /changed on disk/i.test(message);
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

function clearElement(elm: HTMLElement): void {
  const helper = elm as HTMLElement & ObsidianDomHelpers;
  if (typeof helper.empty === "function") {
    helper.empty();
    return;
  }
  elm.replaceChildren();
}

function addScopeClass(elm: HTMLElement): void {
  const helper = elm as HTMLElement & ObsidianDomHelpers;
  if (typeof helper.addClass === "function") {
    try {
      helper.addClass("color-palette-manager");
    } catch {
      // Fall through to classList below.
    }
  }
  try {
    elm.classList?.add("color-palette-manager");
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
  const doc = renderDoc ?? activeDocument;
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
  private pluginArg: PalettePluginLike;
  draft: PaletteDraft | null = null;
  unsubscribe: (() => void) | null = null;
  _visible = false;
  filterText = "";
  private lastPersistedJson: string | null = null;
  private pendingPersistedJsons = new Set<string>();
  // In-progress "Add color" form values per palette, so a filter or store
  // re-render does not destroy what the user typed but has not added yet.
  private addColorDrafts = new Map<
    string,
    { name: string; hex: string; picker: string }
  >();
  private openPaletteIds: Set<string> | null = null;

  constructor(app: App, plugin: PalettePluginLike, store: PaletteStoreLike) {
    super(app, plugin);
    this.pluginArg = plugin;
    this.store = store;
  }

  /**
   * Return no declarative definitions so Obsidian 1.13+ falls back to `display()`,
   * which renders the interactive YAML palette editor consistently across
   * Obsidian 1.6+.
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [];
  }

  private isOwnEcho(storeJson: string): boolean {
    return (
      storeJson === this.lastPersistedJson ||
      this.pendingPersistedJsons.has(storeJson)
    );
  }

  private pluginObject(): PalettePluginLike | null {
    return this.pluginArg ?? null;
  }

  display(): void {
    this._visible = true;
    const container = this.containerEl;
    if (container) {
      clearElement(container);
      addScopeClass(container);
    }
    try {
      this.unsubscribe?.();
    } catch {
      // Ignore a stale unsubscribe.
    }
    this.unsubscribe = null;
    if (typeof this.store?.subscribe === "function") {
      try {
        this.unsubscribe =
          this.store.subscribe(() => {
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
    return (
      this.store?.snapshot ??
      this.store?.state?.snapshot ?? { version: 1, palettes: [] }
    );
  }

  private storePath(): string {
    if (typeof this.store?.path === "string" && this.store.path) {
      return this.store.path;
    }
    const configDir = this.app?.vault?.configDir;
    return configDir ? `${configDir}/palettes.yaml` : "palettes.yaml";
  }

  private onStoreChange(): void {
    if (!this._visible) return;
    if (this.draft) {
      const storeJson = JSON.stringify(this.storeSnapshot());
      const draftJson = JSON.stringify(this.draft);
      // Echo of our own save keeps the draft; a different snapshot is external.
      if (storeJson !== draftJson && !this.isOwnEcho(storeJson)) {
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
      if (snapshotJson !== draftJson && !this.isOwnEcho(snapshotJson)) {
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
    // Track every in-flight save: overlapping persistDraft() calls must not
    // let an earlier save's echo look like an external change.
    const persistedJson = JSON.stringify(toSave);
    this.lastPersistedJson = persistedJson;
    this.pendingPersistedJsons.add(persistedJson);
    try {
      await this.store.save(cloneSnapshot(toSave));
    } catch (e) {
      if (isConflictError(e)) {
        new Notice("palettes.yaml changed on disk. Reloaded latest version.");
        this.draft = null;
        this.lastPersistedJson = null;
        this.render();
      } else {
        // Keep the draft so in-progress edits survive a validation error.
        new Notice(e instanceof Error ? e.message : String(e));
      }
    } finally {
      this.pendingPersistedJsons.delete(persistedJson);
    }
  }

  async persist(): Promise<void> {
    return this.persistDraft();
  }

  private renderTopControls(): HTMLElement {
    const controls = el("div", "cpm-settings-controls");

    const plugin = this.pluginObject();
    const toggleRow = el("label", "cpm-inline-chips-toggle-row");
    const toggle = el("input", "cpm-inline-chips-toggle");
    toggle.type = "checkbox";
    toggle.checked = plugin?.settings?.inlineChips ?? true;
    toggle.addEventListener("change", () => {
      const value = toggle.checked;
      const p = this.pluginObject();
      if (p) {
        if (!p.settings || typeof p.settings !== "object") p.settings = {};
        p.settings.inlineChips = value;
        try {
          const result = p.persistSettings?.();
          if (result && typeof result.catch === "function") {
            result.catch(() => {
              new Notice("Could not save the inline chips setting.");
            });
          }
        } catch {
          new Notice("Could not save the inline chips setting.");
        }
        try {
          p.onInlineChipsChange?.(value);
        } catch {
          // Ignore handler failures.
        }
      }
    });
    toggleRow.appendChild(
      el("span", "cpm-inline-chips-label", "Inline color chips in notes"),
    );
    toggleRow.appendChild(toggle);
    controls.appendChild(toggleRow);

    const filter = el("input", "cpm-settings-filter");
    filter.type = "text";
    filter.placeholder = "Filter palettes and colors...";
    filter.setAttribute("aria-label", "Filter palettes and colors");
    filter.value = this.filterText ?? "";
    filter.addEventListener("input", () => {
      this.filterText = filter.value;
      const palettesWrap = this.containerEl?.querySelector<HTMLElement>(
        ".cpm-palettes",
      );
      if (palettesWrap) {
        clearElement(palettesWrap);
        this.renderPaletteList(palettesWrap);
      }
    });
    controls.appendChild(filter);

    return controls;
  }

  private renderAddPaletteForm(): HTMLElement {
    const form = el("div", "cpm-add-palette-form");
    const nameInput = textInput("", {
      className: "cpm-new-palette-name",
      placeholder: "Palette name",
      ariaLabel: "New palette name",
    });
    const urlInput = textInput("", {
      className: "cpm-new-palette-url",
      placeholder: "URL (optional)",
      ariaLabel: "New palette URL",
    });
    const addBtn = buttonEl("Add palette", { className: "cpm-add-palette-button" });
    addBtn.addEventListener("click", () => {
      const name = nameInput.value.trim() || "New palette";
      const url = urlInput.value.trim();
      const draft = this.ensureDraft();
      const takenPaletteIds = new Set(draft.palettes.map((p) => p.id));
      const newId = uniqueId(slugifyId(name), takenPaletteIds);
      draft.palettes.push({
        id: newId,
        name,
        ...(url ? { url } : {}),
        colors: [
          {
            id: uniqueId(slugifyId("New color"), new Set()),
            name: "New color",
            hex: "#000000",
          },
        ],
      });
      if (!this.openPaletteIds) this.openPaletteIds = new Set();
      this.openPaletteIds.add(newId);
      this.render();
      void this.persistDraft();
    });
    form.appendChild(nameInput);
    form.appendChild(urlInput);
    form.appendChild(addBtn);
    return form;
  }

  private renderPaletteList(palettesWrap: HTMLElement): void {
    const kind = this.store?.state?.kind ?? "ready";
    const editable = kind === "ready";
    const source: PaletteSnapshot = editable ? this.ensureDraft() : this.storeSnapshot();
    if (this.openPaletteIds === null) {
      this.openPaletteIds = new Set(
        source.palettes.length > 0 ? [source.palettes[0].id] : [],
      );
    }
    const filter = (this.filterText ?? "").trim().toLowerCase();
    source.palettes.forEach((palette, paletteIndex) => {
      let visibleColorIndices: Set<number> | null = null;
      let forceOpen = false;
      if (filter) {
        const paletteMatches =
          palette.name.toLowerCase().includes(filter) ||
          palette.id.toLowerCase().includes(filter);
        if (!paletteMatches) {
          const matching = new Set<number>();
          palette.colors.forEach((color, colorIndex) => {
            if (
              color.name.toLowerCase().includes(filter) ||
              color.hex.toLowerCase().includes(filter) ||
              color.id.toLowerCase().includes(filter)
            ) {
              matching.add(colorIndex);
            }
          });
          if (matching.size === 0) return;
          visibleColorIndices = matching;
        }
        forceOpen = true;
      }
      palettesWrap.appendChild(
        this.renderPalette(palette, paletteIndex, source.palettes.length, editable, {
          visibleColorIndices,
          forceOpen,
        }),
      );
    });
  }

  render(): void {
    const container = this.containerEl;
    if (!container) return;
    renderDoc = container.ownerDocument ?? activeDocument;
    // Preserve filter focus/caret across a full rebuild (e.g. a store
    // notification while the user is typing in the filter).
    const activeFilter = container.querySelector<HTMLInputElement>(
      ".cpm-settings-filter",
    );
    const filterWasFocused =
      !!activeFilter &&
      activeFilter.ownerDocument?.activeElement === activeFilter;
    const filterCaret = filterWasFocused ? activeFilter.selectionStart : null;
    clearElement(container);
    addScopeClass(container);

    const state = this.store?.state;
    const kind = state?.kind ?? "ready";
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

    container.appendChild(this.renderTopControls());

    if (kind === "missing") {
      const banner = el("div", "cpm-banner cpm-banner-info");
      banner.appendChild(
        el(
          "p",
          "cpm-banner-text",
          "Showing bundled defaults active in memory, file not created yet.",
        ),
      );
      const createBtn = buttonEl(`Create ${this.storePath()}`, {
        className: "cpm-create-button",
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
            new Notice(e instanceof Error ? e.message : String(e));
            if (this._visible) this.render();
          }
        })();
      });
      const reloadBtn = buttonEl("Reload palettes.yaml", {
        className: "cpm-reload-button",
      });
      reloadBtn.addEventListener("click", () => {
        void this.reload();
      });
      banner.appendChild(createBtn);
      banner.appendChild(reloadBtn);
      container.appendChild(banner);
    } else if (state?.kind === "invalid") {
      const banner = el("div", "cpm-banner cpm-banner-error");
      banner.setAttribute("role", "alert");
      new Setting(banner)
        .setName("Invalid palettes.yaml — editing disabled")
        .setHeading();
      const issues: readonly string[] = Array.isArray(state.issues)
        ? state.issues
        : [];
      if (issues.length > 0) {
        const list = el("ul", "cpm-banner-issues");
        for (const issue of issues) {
          list.appendChild(el("li", undefined, String(issue)));
        }
        banner.appendChild(list);
      }
      const reloadBtn = buttonEl("Reload palettes.yaml", {
        className: "cpm-reload-button",
      });
      reloadBtn.addEventListener("click", () => {
        void this.reload();
      });
      banner.appendChild(reloadBtn);
      container.appendChild(banner);
    } else {
      const banner = el("div", "cpm-banner cpm-banner-info");
      banner.appendChild(el("p", "cpm-banner-text", `File: ${this.storePath()}`));
      banner.appendChild(
        el(
          "p",
          "cpm-banner-note",
          "Style Settings picks copy hex values (e.g. #002FA7), while var(--palette-*) references in your CSS update live when you edit palettes.yaml.",
        ),
      );
      const actions = el("div", "cpm-banner-actions");
      const importBtn = buttonEl("Import palette…", {
        className: "cpm-import-button",
      });
      importBtn.addEventListener("click", () => {
        new ImportPaletteModal(this.app, this.store).open();
      });
      const exportBtn = buttonEl("Export…", {
        className: "cpm-export-button",
      });
      exportBtn.addEventListener("click", () => {
        new ExportPaletteModal(this.app, this.store).open();
      });
      const reloadBtn = buttonEl("Reload", { className: "cpm-reload-button" });
      reloadBtn.addEventListener("click", () => {
        void this.reload();
      });
      actions.appendChild(importBtn);
      actions.appendChild(exportBtn);
      actions.appendChild(reloadBtn);
      banner.appendChild(actions);
      container.appendChild(banner);
    }

    new Setting(container).setName("Palettes").setHeading();

    if (editable) {
      container.appendChild(this.renderAddPaletteForm());
    }

    if (this.openPaletteIds === null) {
      this.openPaletteIds = new Set(
        source.palettes.length > 0 ? [source.palettes[0].id] : [],
      );
    }
    const palettesWrap = el("div", "cpm-palettes");
    this.renderPaletteList(palettesWrap);
    container.appendChild(palettesWrap);

    if (filterWasFocused) {
      const newFilter = container.querySelector<HTMLInputElement>(
        ".cpm-settings-filter",
      );
      if (newFilter) {
        newFilter.focus();
        try {
          if (filterCaret !== null) {
            newFilter.setSelectionRange(filterCaret, filterCaret);
          }
        } catch {
          // Selection was not applicable; focus alone still helps.
        }
      }
    }
  }

  private async reload(): Promise<void> {
    try {
      if (typeof this.store.load === "function") {
        await this.store.load();
      }
    } catch (e) {
      new Notice(e instanceof Error ? e.message : String(e));
    }
    if (this._visible) this.render();
  }

  private renderPalette(
    palette: PaletteSnapshot["palettes"][number],
    paletteIndex: number,
    paletteCount: number,
    editable: boolean,
    opts: { visibleColorIndices?: Set<number> | null; forceOpen?: boolean } = {},
  ): HTMLElement {
    const details = el("details", "cpm-palette-block");
    const isOpen =
      opts.forceOpen ||
      (this.openPaletteIds?.has(palette.id) ?? paletteIndex === 0);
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

    const summary = el("summary", "cpm-palette-summary");
    const summaryNameEl = el("span", "cpm-palette-name", palette.name);
    summary.appendChild(summaryNameEl);
    summary.appendChild(
      el("span", "cpm-palette-count", `(${palette.colors.length})`),
    );
    summary.appendChild(el("code", "cpm-palette-id", palette.id));
    const dots = el("span", "cpm-summary-dots");
    for (const color of palette.colors.slice(0, 12)) {
      const dot = el("span", "cpm-summary-dot");
      dot.style.background = color.hex;
      dot.title = color.name;
      dots.appendChild(dot);
    }
    summary.appendChild(dots);
    details.appendChild(summary);

    const controls = el("div", "cpm-palette-controls");

    const nameInput = textInput(palette.name, {
      className: "cpm-palette-name-input",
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
      className: "cpm-palette-url-input",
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
      className: "cpm-move-up-button",
      ariaLabel: "Move palette up",
      disabled: !editable || paletteIndex === 0,
    });
    upBtn.addEventListener("click", () => movePalette(-1));
    const downBtn = buttonEl("↓", {
      className: "cpm-move-down-button",
      ariaLabel: "Move palette down",
      disabled: !editable || paletteIndex === paletteCount - 1,
    });
    downBtn.addEventListener("click", () => movePalette(1));
    const deleteBtn = buttonEl("Delete palette", {
      className: "cpm-delete-palette-button",
      disabled: !editable,
    });
    let armedPaletteDelete = false;
    let armPaletteTimer: number | null = null;
    deleteBtn.addEventListener("click", () => {
      if (!editable) return;
      if (!armedPaletteDelete) {
        armedPaletteDelete = true;
        deleteBtn.textContent = "Confirm delete?";
        deleteBtn.classList.add("mod-warning");
        armPaletteTimer = window.setTimeout(() => {
          armedPaletteDelete = false;
          deleteBtn.textContent = "Delete palette";
          deleteBtn.classList.remove("mod-warning");
        }, 3000);
        return;
      }
      if (armPaletteTimer !== null) window.clearTimeout(armPaletteTimer);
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

    const colorsWrap = el("div", "cpm-color-list");
    palette.colors.forEach((color, colorIndex) => {
      if (opts.visibleColorIndices && !opts.visibleColorIndices.has(colorIndex)) {
        return;
      }
      colorsWrap.appendChild(
        this.renderColorRow(palette, paletteIndex, color, colorIndex, editable),
      );
    });

    if (editable) {
      colorsWrap.appendChild(this.renderAddColorRow(paletteIndex, palette.id));
    }
    details.appendChild(colorsWrap);

    if (editable) {
      details.appendChild(
        el(
          "p",
          "cpm-hint",
          "Rename freely — the ID (and CSS variable) stays fixed.",
        ),
      );
    }

    return details;
  }

  private renderAddColorRow(paletteIndex: number, paletteId: string): HTMLElement {
    const row = el("div", "cpm-add-color-row");
    const saved = this.addColorDrafts.get(paletteId);
    const remember = (name: string, hex: string, pickerValue: string) => {
      this.addColorDrafts.set(paletteId, { name, hex, picker: pickerValue });
    };

    const picker = el("input", "cpm-add-color-picker");
    picker.type = "color";
    picker.value = saved?.picker ?? "#000000";
    picker.setAttribute("aria-label", "New color");

    const hexInput = textInput(saved?.hex ?? "#000000", {
      className: "cpm-add-color-hex",
      placeholder: "#RRGGBB",
      ariaLabel: "New color hex",
    });

    picker.addEventListener("input", () => {
      try {
        const normalized = normalizeHex(picker.value);
        picker.value = normalized;
        hexInput.value = normalized;
      } catch {
        hexInput.value = picker.value;
      }
      remember(nameInput.value, hexInput.value, picker.value);
    });
    hexInput.addEventListener("input", () => {
      try {
        picker.value = normalizeHex(hexInput.value);
      } catch {
        // Keep the typed text; Add reports the error.
      }
      remember(nameInput.value, hexInput.value, picker.value);
    });

    const nameInput = textInput(saved?.name ?? "", {
      className: "cpm-add-color-name",
      placeholder: "Color name",
      ariaLabel: "New color name",
    });
    nameInput.addEventListener("input", () => {
      remember(nameInput.value, hexInput.value, picker.value);
    });

    const addBtn = buttonEl("Add color", { className: "cpm-add-color-button" });
    addBtn.addEventListener("click", () => {
      const name = nameInput.value.trim() || "New color";
      let hex: string;
      try {
        hex = normalizeHex(hexInput.value);
      } catch (e) {
        new Notice(e instanceof Error ? e.message : String(e));
        return;
      }
      const draft = this.ensureDraft();
      const draftPalette = draft.palettes[paletteIndex];
      if (!draftPalette) return;
      const taken = new Set(draftPalette.colors.map((c) => c.id));
      draftPalette.colors.push({
        id: uniqueId(slugifyId(name), taken),
        name,
        hex,
      });
      this.addColorDrafts.delete(paletteId);
      this.render();
      void this.persistDraft();
    });

    row.appendChild(picker);
    row.appendChild(hexInput);
    row.appendChild(nameInput);
    row.appendChild(addBtn);
    return row;
  }

  private renderColorRow(
    palette: PaletteSnapshot["palettes"][number],
    paletteIndex: number,
    color: PaletteSnapshot["palettes"][number]["colors"][number],
    colorIndex: number,
    editable: boolean,
  ): HTMLElement {
    const row = el("div", "cpm-color-row");

    const hexInput = textInput(color.hex, {
      className: "cpm-hex-input",
      placeholder: "#000000",
      ariaLabel: "Hex value",
      disabled: !editable,
    });

    const colorInput = el("input", "cpm-color-input");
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
          new Notice(e instanceof Error ? e.message : String(e));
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
      className: "cpm-color-name-input",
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
      el("code", "cpm-cssvar", cssVarFor(palette.id, color.id)),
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
      className: "cpm-move-up-button",
      ariaLabel: "Move color up",
      disabled: !editable || colorIndex === 0,
    });
    upBtn.addEventListener("click", () => moveColor(-1));
    const downBtn = buttonEl("↓", {
      className: "cpm-move-down-button",
      ariaLabel: "Move color down",
      disabled: !editable || colorIndex === palette.colors.length - 1,
    });
    downBtn.addEventListener("click", () => moveColor(1));
    const deleteBtn = buttonEl("Delete", {
      className: "cpm-delete-color-button",
      ariaLabel: `Delete color ${color.name}`,
      disabled: !editable,
    });
    let armedColorDelete = false;
    let armColorTimer: number | null = null;
    deleteBtn.addEventListener("click", () => {
      if (!editable) return;
      if (!armedColorDelete) {
        armedColorDelete = true;
        deleteBtn.textContent = "Confirm?";
        deleteBtn.classList.add("mod-warning");
        armColorTimer = window.setTimeout(() => {
          armedColorDelete = false;
          deleteBtn.textContent = "Delete";
          deleteBtn.classList.remove("mod-warning");
        }, 3000);
        return;
      }
      if (armColorTimer !== null) window.clearTimeout(armColorTimer);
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
