import { Notice, Plugin } from "obsidian";
import type { EditorView } from "@codemirror/view";
import defaultsYaml from "./defaults.yaml";
import { cssVarFor } from "./palettes";
import type { PaletteSnapshot } from "./palettes";
import { PaletteStore } from "./store";
import type { StorageAdapter } from "./store";
import { StyleSettingsBridge } from "./style-settings-bridge";
import { registerPaletteView } from "./palette-view";
import { ColorPickerModal, insertColorChoice } from "./color-modal";
import { PaletteSettingsTab } from "./settings-tab";
import {
  ExportPaletteModal,
  ImportPaletteModal,
} from "./import-export-modals";
import {
  InlineChipsManager,
  createInlineChipsPostProcessor,
} from "./inline-chips";

export interface PluginSettings {
  inlineChips: boolean;
}

export const DEFAULT_SETTINGS: PluginSettings = { inlineChips: true };

export default class ColorPaletteManagerPlugin extends Plugin {
  store!: PaletteStore;
  settings: PluginSettings = { ...DEFAULT_SETTINGS };
  private inlineChipsManager: InlineChipsManager | null = null;

  async persistSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  onInlineChipsChange(enabled: boolean): void {
    this.applyChipsVisibilityClass(enabled);
    this.refreshEditors();
  }

  private applyChipsVisibilityClass(enabled: boolean): void {
    const docs = new Set<Document>([window.document, ...this.trackedDocs]);
    for (const doc of docs) {
      try {
        doc.body?.classList.toggle("cpm-inline-chips-off", !enabled);
      } catch {
        // Document without a body (early unload); ignore.
      }
    }
  }

  private refreshEditors(): void {
    if (!this.inlineChipsManager) return;
    try {
      this.app.workspace.iterateAllLeaves((leaf) => {
        // Per-leaf guard: one dead editor must not abort the others.
        try {
          const view = leaf.view as unknown as {
            editor?: { cm?: EditorView };
          } | null;
          const cm = view?.editor?.cm;
          if (cm && typeof cm.dispatch === "function") {
            this.inlineChipsManager?.refresh(cm);
          }
        } catch {
          // Editor was destroyed mid-iteration; skip it.
        }
      });
    } catch {
      // No active editors (e.g. during tests or shutdown).
    }
  }
  private bridge: StyleSettingsBridge | null = null;
  private trackedDocs = new Set<Document>();
  private appliedVars = new Map<string, string>();
  private unsubscribe: (() => void) | null = null;
  private focusTimer: number | null = null;
  private restoreSettingHooks: (() => void) | null = null;
  private settingPopoutDoc: Document | null = null;
  private onFocus = (): void => {
    if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
    this.focusTimer = window.setTimeout(() => {
      void this.store.load();
    }, 300);
  };

  async onload(): Promise<void> {
    const saved = (await this.loadData()) as Partial<PluginSettings> | null;
    if (saved && typeof saved.inlineChips === "boolean") {
      this.settings.inlineChips = saved.inlineChips;
    }
    const vaultAdapter = this.app.vault.adapter;
    const adapter: StorageAdapter = {
      exists: (path) => vaultAdapter.exists(path),
      read: (path) => vaultAdapter.read(path),
      write: (path, data) => vaultAdapter.write(path, data),
      process: (path, fn) => vaultAdapter.process(path, fn),
    };

    this.store = new PaletteStore(adapter, {
      configDir: this.app.vault.configDir,
      defaultsText: defaultsYaml,
    });
    await this.store.load();

    this.attachVarsDoc(window.document);
    this.applyChipsVisibilityClass(this.settings.inlineChips);

    this.unsubscribe = this.store.subscribe((state) => {
      this.applyCss(state.snapshot);
      // Name-only edits change chip tooltips even when the CSS text is
      // unchanged, so refresh editors on every snapshot change.
      this.refreshEditors();
    });

    this.bridge = new StyleSettingsBridge(this.store);
    this.bridge.attach();
    this.attachAllOpenWindows();
    this.installSettingWindowHooks();
    this.registerEvent(
      this.app.workspace.on("window-open", (_workspaceWindow, win) => {
        this.attachVarsDoc(win.document);
        this.bridge?.attachDocument(win.document);
      }),
    );
    this.registerEvent(
      this.app.workspace.on("window-close", (_workspaceWindow, win) => {
        this.bridge?.detachDocument(win.document);
        this.detachVarsDoc(win.document);
      }),
    );

    registerPaletteView(this, this.store);

    const isChipsEnabled = () => this.settings.inlineChips;
    this.inlineChipsManager = new InlineChipsManager(
      this.store,
      isChipsEnabled,
    );
    this.registerMarkdownPostProcessor(
      createInlineChipsPostProcessor(this.store, isChipsEnabled),
    );
    this.registerEditorExtension(this.inlineChipsManager.extension);

    this.addSettingTab(new PaletteSettingsTab(this.app, this, this.store));

    this.addCommand({
      id: "copy-color-hex",
      name: "Copy named color (hex)",
      callback: () => {
        new ColorPickerModal(this.app, this.store, "hex").open();
      },
    });
    this.addCommand({
      id: "copy-color-var",
      name: "Copy named color (CSS variable)",
      callback: () => {
        new ColorPickerModal(this.app, this.store, "var").open();
      },
    });
    this.addCommand({
      id: "insert-color-hex",
      name: "Insert named color (hex)",
      editorCallback: (editor) => {
        new ColorPickerModal(this.app, this.store, "hex", {
          onChoose: (choice) => insertColorChoice(editor, choice, "hex"),
        }).open();
      },
    });
    this.addCommand({
      id: "insert-color-var",
      name: "Insert named color (CSS variable)",
      editorCallback: (editor) => {
        new ColorPickerModal(this.app, this.store, "var", {
          onChoose: (choice) => insertColorChoice(editor, choice, "var"),
        }).open();
      },
    });
    this.addCommand({
      id: "import-palette",
      name: "Import color palette…",
      callback: () => {
        new ImportPaletteModal(this.app, this.store).open();
      },
    });
    this.addCommand({
      id: "export-palettes",
      name: "Export color palettes…",
      callback: () => {
        new ExportPaletteModal(this.app, this.store).open();
      },
    });
    this.addCommand({
      id: "reload-palettes",
      name: "Reload palettes from YAML",
      callback: () => {
        void (async () => {
          const next = await this.store.load();
          if (next.kind === "ready") {
            new Notice("Reloaded palettes.yaml.");
          } else if (next.kind === "missing") {
            new Notice("palettes.yaml not found; using bundled defaults.");
          } else {
            new Notice(
              `palettes.yaml has ${next.issues.length} validation error(s); keeping previous palettes.`,
            );
          }
        })();
      },
    });

    window.addEventListener("focus", this.onFocus);
  }

  private attachAllOpenWindows(): void {
    if (typeof activeDocument !== "undefined") {
      this.bridge?.attachDocument(activeDocument);
    }
    this.attachSettingWindow();
    this.app.workspace.iterateAllLeaves((leaf) => {
      const leafDoc = leaf.view?.containerEl?.ownerDocument;
      if (leafDoc) {
        this.attachVarsDoc(leafDoc);
        this.bridge?.attachDocument(leafDoc);
      }
    });
  }

  private getSettingPopoutDoc(): Document | null {
    const setting = (
      this.app as unknown as {
        setting?: { win?: Window | null; modalEl?: HTMLElement | null };
      }
    ).setting;
    return setting?.win?.document ?? setting?.modalEl?.ownerDocument ?? null;
  }

  private attachSettingWindow(): void {
    const doc = this.getSettingPopoutDoc();
    if (!doc) return;
    const mainDoc = window.document;
    if (this.settingPopoutDoc && this.settingPopoutDoc !== doc && this.settingPopoutDoc !== mainDoc) {
      this.bridge?.detachDocument(this.settingPopoutDoc);
    }
    this.settingPopoutDoc = doc !== mainDoc ? doc : null;
    this.attachVarsDoc(doc);
    this.bridge?.attachDocument(doc);
  }

  private detachSettingWindow(): void {
    if (this.settingPopoutDoc && this.settingPopoutDoc !== window.document) {
      this.bridge?.detachDocument(this.settingPopoutDoc);
      this.detachVarsDoc(this.settingPopoutDoc);
    }
    this.settingPopoutDoc = null;
  }

  /**
   * Reversible wrapper around `app.setting.onOpen`/`onClose`.
   * Obsidian 1.15 detached Settings popout windows do not emit
   * `workspace.on("window-open")`, so without this hook the live CSS variables
   * and Style Settings swatch tray would never attach to a detached Settings
   * window. Both original methods are restored in `onunload()`.
   */
  private installSettingWindowHooks(): void {
    const setting = (
      this.app as unknown as {
        setting?: {
          onOpen?: (...args: unknown[]) => unknown;
          onClose?: (...args: unknown[]) => unknown;
        };
      }
    ).setting;
    if (!setting || typeof setting.onOpen !== "function" || typeof setting.onClose !== "function") {
      return;
    }
    const origOnOpen = setting.onOpen;
    const origOnClose = setting.onClose;
    const attachSetting = (): void => this.attachSettingWindow();
    const detachSetting = (): void => this.detachSettingWindow();

    const wrappedOnOpen = function (this: unknown, ...args: unknown[]) {
      const result = origOnOpen.apply(this, args);
      attachSetting();
      return result;
    };
    const wrappedOnClose = function (this: unknown, ...args: unknown[]) {
      detachSetting();
      return origOnClose.apply(this, args);
    };

    setting.onOpen = wrappedOnOpen;
    setting.onClose = wrappedOnClose;

    this.restoreSettingHooks = () => {
      if (setting.onOpen === wrappedOnOpen) setting.onOpen = origOnOpen;
      if (setting.onClose === wrappedOnClose) setting.onClose = origOnClose;
    };
  }

  private attachVarsDoc(doc: Document): void {
    if (this.trackedDocs.has(doc)) return;
    this.trackedDocs.add(doc);
    const rootStyle = doc.documentElement?.style;
    if (rootStyle) {
      for (const [name, value] of this.appliedVars) {
        rootStyle.setProperty(name, value);
      }
    }
    try {
      doc.body?.classList.toggle(
        "cpm-inline-chips-off",
        !this.settings.inlineChips,
      );
    } catch {
      // Document without a body yet; ignore.
    }
  }

  private detachVarsDoc(doc: Document): void {
    if (!this.trackedDocs.has(doc)) return;
    const rootStyle = doc.documentElement?.style;
    if (rootStyle) {
      for (const name of this.appliedVars.keys()) {
        rootStyle.removeProperty(name);
      }
    }
    try {
      doc.body?.classList.remove("cpm-inline-chips-off");
    } catch {
      // Ignore if document is already torn down.
    }
    this.trackedDocs.delete(doc);
  }

  private applyCss(snapshot: PaletteSnapshot): boolean {
    const nextVars = new Map<string, string>();
    for (const palette of snapshot.palettes) {
      for (const color of palette.colors) {
        nextVars.set(cssVarFor(palette.id, color.id), color.hex);
      }
    }
    if (nextVars.size === this.appliedVars.size) {
      let identical = true;
      for (const [name, value] of nextVars) {
        if (this.appliedVars.get(name) !== value) {
          identical = false;
          break;
        }
      }
      if (identical) return false;
    }

    for (const doc of this.trackedDocs) {
      const rootStyle = doc.documentElement?.style;
      if (!rootStyle) continue;
      for (const name of this.appliedVars.keys()) {
        if (!nextVars.has(name)) {
          rootStyle.removeProperty(name);
        }
      }
      for (const [name, value] of nextVars) {
        if (this.appliedVars.get(name) !== value) {
          rootStyle.setProperty(name, value);
        }
      }
    }

    this.appliedVars = nextVars;
    this.app.workspace.trigger("css-change");
    return true;
  }

  onunload(): void {
    window.removeEventListener("focus", this.onFocus);
    if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
    this.restoreSettingHooks?.();
    this.restoreSettingHooks = null;
    this.settingPopoutDoc = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.bridge?.destroy();
    this.bridge = null;
    if (this.trackedDocs.size > 0) {
      for (const doc of [...this.trackedDocs]) {
        this.detachVarsDoc(doc);
      }
      this.appliedVars.clear();
      this.app.workspace.trigger("css-change");
    }
  }
}
