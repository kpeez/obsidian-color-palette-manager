import { Notice, Plugin } from "obsidian";
import defaultsYaml from "./defaults.yaml";
import { compileCssVars } from "./palettes";
import type { PaletteSnapshot } from "./palettes";
import { PaletteStore } from "./store";
import type { StorageAdapter } from "./store";
import { StyleSettingsBridge } from "./style-settings-bridge";
import { registerPaletteView } from "./palette-view";
import { ColorPickerModal } from "./color-modal";
import { PaletteSettingsTab } from "./settings-tab";

export default class ManageColorPalettesPlugin extends Plugin {
  store!: PaletteStore;
  private bridge: StyleSettingsBridge | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private lastCssText = "";
  private unsubscribe: (() => void) | null = null;
  private focusTimer: ReturnType<typeof setTimeout> | null = null;
  private restoreSettingHooks: (() => void) | null = null;
  private settingPopoutDoc: Document | null = null;
  private onFocus = (): void => {
    if (this.focusTimer) clearTimeout(this.focusTimer);
    this.focusTimer = setTimeout(() => {
      void this.store.load();
    }, 300);
  };

  async onload(): Promise<void> {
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

    this.styleEl = document.createElement("style");
    this.styleEl.id = "manage-color-palettes-vars";
    document.head.appendChild(this.styleEl);

    this.unsubscribe = this.store.subscribe((state) => {
      this.applyCss(state.snapshot);
    });

    this.bridge = new StyleSettingsBridge(this.store);
    this.bridge.attach();
    this.attachAllOpenWindows();
    this.installSettingWindowHooks();
    this.registerEvent(
      this.app.workspace.on("window-open", (_workspaceWindow, win) => {
        this.bridge?.attachDocument(win.document);
      }),
    );
    this.registerEvent(
      this.app.workspace.on("window-close", (_workspaceWindow, win) => {
        this.bridge?.detachDocument(win.document);
      }),
    );

    registerPaletteView(this, this.store);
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
    const activeDoc = (globalThis as { activeDocument?: Document }).activeDocument;
    if (activeDoc) this.bridge?.attachDocument(activeDoc);
    this.attachSettingWindow();
    this.app.workspace.iterateAllLeaves((leaf) => {
      const leafDoc = leaf.view?.containerEl?.ownerDocument;
      if (leafDoc) this.bridge?.attachDocument(leafDoc);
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
    if (this.settingPopoutDoc && this.settingPopoutDoc !== doc && this.settingPopoutDoc !== document) {
      this.bridge?.detachDocument(this.settingPopoutDoc);
    }
    this.settingPopoutDoc = doc !== document ? doc : null;
    this.bridge?.attachDocument(doc);
  }

  private detachSettingWindow(): void {
    if (this.settingPopoutDoc && this.settingPopoutDoc !== document) {
      this.bridge?.detachDocument(this.settingPopoutDoc);
    }
    this.settingPopoutDoc = null;
  }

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
    const plugin = this;

    const wrappedOnOpen = function (this: unknown, ...args: unknown[]) {
      const result = origOnOpen.apply(this, args);
      plugin.attachSettingWindow();
      return result;
    };
    const wrappedOnClose = function (this: unknown, ...args: unknown[]) {
      plugin.detachSettingWindow();
      return origOnClose.apply(this, args);
    };

    setting.onOpen = wrappedOnOpen;
    setting.onClose = wrappedOnClose;

    this.restoreSettingHooks = () => {
      if (setting.onOpen === wrappedOnOpen) setting.onOpen = origOnOpen;
      if (setting.onClose === wrappedOnClose) setting.onClose = origOnClose;
    };
  }

  private applyCss(snapshot: PaletteSnapshot): void {
    const css = compileCssVars(snapshot);
    if (css === this.lastCssText) return;
    this.lastCssText = css;
    if (this.styleEl) {
      this.styleEl.textContent = css;
    }
    this.app.workspace.trigger("css-change");
  }

  onunload(): void {
    window.removeEventListener("focus", this.onFocus);
    if (this.focusTimer) clearTimeout(this.focusTimer);
    this.restoreSettingHooks?.();
    this.restoreSettingHooks = null;
    this.settingPopoutDoc = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.bridge?.destroy();
    this.bridge = null;
    if (this.styleEl) {
      this.styleEl.remove();
      this.styleEl = null;
      this.app.workspace.trigger("css-change");
    }
  }
}
