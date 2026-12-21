import { beforeEach, describe, expect, it, vi } from "vitest";
import { parsePalettesYaml, updateYamlDocument } from "../src/palettes";
import { PaletteStore } from "../src/store";
import type { StorageAdapter } from "../src/store";
import { PaletteViewChild } from "../src/palette-view";
import { ColorPickerModal, buildColorChoices } from "../src/color-modal";
import { PaletteSettingsTab } from "../src/settings-tab";
import {
  ExportPaletteModal,
  ImportPaletteModal,
} from "../src/import-export-modals";
import { StyleSettingsBridge } from "../src/style-settings-bridge";
import { createInlineChipsPostProcessor } from "../src/inline-chips";
import { Notice, type App } from "obsidian";
import type { PalettePluginLike } from "../src/settings-tab";
import type { PaletteSnapshot } from "../src/palettes";

const SNAPSHOT: PaletteSnapshot = {
  version: 1,
  palettes: [
    {
      id: "personal",
      name: "Personal picks",
      colors: [{ id: "klein-blue", name: "Klein blue", hex: "#002FA7" }],
    },
  ],
};

function fakeStore(snapshot = SNAPSHOT) {
  return {
    snapshot,
    subscribe(fn: (s: { kind: string; snapshot: PaletteSnapshot }) => void) {
      fn({ kind: "ready", snapshot });
      return () => {};
    },
  };
}

class SlowAdapter implements StorageAdapter {
  files = new Map<string, string>();
  constructor(initial: Record<string, string>) {
    for (const [p, d] of Object.entries(initial)) this.files.set(p, d);
  }
  async exists(path: string) {
    return this.files.has(path);
  }
  async read(path: string) {
    const d = this.files.get(path);
    if (d === undefined) throw new Error(`ENOENT ${path}`);
    return d;
  }
  async write(path: string, data: string) {
    this.files.set(path, data);
  }
  async process(path: string, fn: (c: string) => string) {
    await new Promise((r) => setTimeout(r, 10));
    const current = this.files.get(path) ?? "";
    const next = fn(current);
    this.files.set(path, next);
    return next;
  }
}

const noticeMessages = (): string[] =>
  (Notice as unknown as { messages: string[] }).messages;

beforeEach(() => {
  noticeMessages().length = 0;
  document.body.innerHTML = "";
});

describe("review fixes: palettes", () => {
  it("preserves comments on the hex line", () => {
    const prev = `version: 1\npalettes:\n  - id: personal\n    name: Personal picks\n    colors:\n      - id: klein-blue\n        name: Klein blue\n        hex: "#002FA7" # brand blue\n`;
    const out = updateYamlDocument(prev, {
      version: 1,
      palettes: [
        {
          id: "personal",
          name: "Personal picks",
          colors: [{ id: "klein-blue", name: "Klein blue", hex: "#0033BB" }],
        },
      ],
    });
    expect(out).toContain("# brand blue");
    expect(out).toContain('"#0033BB"');
  });

  it("rejects non-http(s) palette urls", () => {
    const src = `version: 1\npalettes:\n  - id: a\n    name: A\n    url: javascript:alert(1)\n    colors: [{id: x, name: X, hex: "#111111"}]\n`;
    const o = parsePalettesYaml(src);
    expect(o.ok).toBe(false);
    if (!o.ok) expect(o.issues.join(" ")).toMatch(/http or https/);
  });
});

describe("review fixes: store serialization", () => {
  it("serializes overlapping saves without a false conflict", async () => {
    const initial = `version: 1\npalettes:\n  - id: alpha\n    name: Alpha\n    colors: [{id: red, name: Red, hex: "#FF0000"}]\n`;
    const adapter = new SlowAdapter({ ".obsidian/palettes.yaml": initial });
    const store = new PaletteStore(adapter, { configDir: ".obsidian" });
    await store.load();

    const draft1 = {
      version: 1,
      palettes: [
        {
          id: "alpha",
          name: "Alpha one",
          colors: [{ id: "red", name: "Red", hex: "#FF0000" }],
        },
      ],
    };
    const draft2 = {
      version: 1,
      palettes: [
        {
          id: "alpha",
          name: "Alpha two",
          colors: [{ id: "red", name: "Red", hex: "#FF0000" }],
        },
      ],
    };
    const [s1, s2] = await Promise.all([store.save(draft1), store.save(draft2)]);
    expect(s1.kind).toBe("ready");
    expect(s2.kind).toBe("ready");
    const finalText = adapter.files.get(".obsidian/palettes.yaml") ?? "";
    expect(finalText).toContain("Alpha two");
    expect(store.snapshot.palettes[0].name).toBe("Alpha two");
  });
});

describe("review fixes: palette-view and modal", () => {
  it("renders swatches and copies hex on click", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const el = document.createElement("div");
    const child = new PaletteViewChild(el, "palettes: [personal]", fakeStore());
    child.onload();
    expect(el.textContent).toContain("Klein blue");
    expect(el.textContent).toContain("#002FA7");
    expect(el.textContent).toContain("--palette-personal-klein-blue");
    const swatch = el.querySelector(".cpm-view-swatch");
    expect(swatch).not.toBeNull();
    swatch!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(writeText).toHaveBeenCalledWith("#002FA7");
    expect(noticeMessages().join("\n")).toContain("Copied #002FA7 (Klein blue)");
  });

  it("shows an error for unknown palettes", () => {
    const el = document.createElement("div");
    const child = new PaletteViewChild(el, "palettes: [nope]", fakeStore());
    child.onload();
    expect(el.textContent).toContain("Unknown palette");
    expect(el.textContent).toContain("nope");
  });

  it("modal carries the scoped class and builds choices", () => {
    const modal = new ColorPickerModal({} as App, fakeStore(), "hex");
    const choices = buildColorChoices(SNAPSHOT);
    expect(choices).toHaveLength(1);
    expect(choices[0].cssVar).toBe("--palette-personal-klein-blue");
    expect(modal.getItems()).toHaveLength(1);
    expect(modal.containerEl.classList.contains("color-palette-manager")).toBe(true);
  });

  it("reports clipboard failure instead of false success", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
      configurable: true,
    });
    // Make the textarea fallback fail too.
    Object.defineProperty(document, "execCommand", {
      value: vi.fn(() => false),
      configurable: true,
    });
    const el = document.createElement("div");
    const child = new PaletteViewChild(el, "", fakeStore());
    child.onload();
    const swatch = el.querySelector(".cpm-view-swatch");
    swatch!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(noticeMessages().join("\n")).toContain("Could not copy #002FA7");
    vi.restoreAllMocks();
  });
});

describe("independent review fixes: settings tab", () => {
  it("persists native color picker changes after drag input followed by change", async () => {
    const initial = `version: 1\npalettes:\n  - id: personal\n    name: Personal\n    colors:\n      - id: klein-blue\n        name: Klein blue\n        hex: "#002FA7"\n`;
    const adapter = new SlowAdapter({ ".obsidian/palettes.yaml": initial });
    const store = new PaletteStore(adapter, { configDir: ".obsidian" });
    await store.load();

    const tab = new PaletteSettingsTab({} as App, {} as PalettePluginLike, store);
    tab.containerEl = document.createElement("div");
    tab.display();

    const colorInput = tab.containerEl.querySelector<HTMLInputElement>(".cpm-color-input");
    expect(colorInput).not.toBeNull();
    colorInput!.value = "#123456";
    colorInput!.dispatchEvent(new Event("input", { bubbles: true }));
    expect(adapter.files.get(".obsidian/palettes.yaml")).toContain("#002FA7");

    colorInput!.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(adapter.files.get(".obsidian/palettes.yaml")).toContain("#123456");
  });

  it("requires two clicks for inline color deletion and reloads on display", async () => {
    const initial = `version: 1\npalettes:\n  - id: personal\n    name: Personal\n    colors:\n      - id: klein-blue\n        name: Klein blue\n        hex: "#002FA7"\n      - id: meta-blue\n        name: Meta blue\n        hex: "#0081FB"\n`;
    const adapter = new SlowAdapter({ ".obsidian/palettes.yaml": initial });
    const store = new PaletteStore(adapter, { configDir: ".obsidian" });
    await store.load();
    const loadSpy = vi.spyOn(store, "load");

    const tab = new PaletteSettingsTab({} as App, {} as PalettePluginLike, store);
    tab.containerEl = document.createElement("div");
    tab.display();
    expect(loadSpy).toHaveBeenCalledTimes(1);

    const delBtn = tab.containerEl.querySelector<HTMLButtonElement>(".cpm-delete-color-button");
    expect(delBtn).not.toBeNull();
    delBtn!.click();
    expect(delBtn!.textContent).toBe("Confirm?");
    expect(store.snapshot.palettes[0].colors).toHaveLength(2);

    delBtn!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(store.snapshot.palettes[0].colors).toHaveLength(1);
    expect(store.snapshot.palettes[0].colors[0].id).toBe("meta-blue");
  });
});

describe("detached popout document ownership", () => {
  it("creates settings tab, modals, palette view, inline chips, and Pickr tray in the target ownerDocument", async () => {
    const popoutDoc = document.implementation.createHTMLDocument("popout");
    expect(popoutDoc).not.toBe(document);

    const initial = `version: 1\npalettes:\n  - id: personal\n    name: Personal\n    colors:\n      - id: klein-blue\n        name: Klein blue\n        hex: "#002FA7"\n`;
    const adapter = new SlowAdapter({ ".obsidian/palettes.yaml": initial });
    const store = new PaletteStore(adapter, { configDir: ".obsidian" });
    await store.load();

    // Settings tab in detached Settings popout window
    const tab = new PaletteSettingsTab({} as App, {} as PalettePluginLike, store);
    tab.containerEl = popoutDoc.body.createDiv();
    tab.display();
    const filterEl = tab.containerEl.querySelector(".cpm-settings-filter");
    const colorInput = tab.containerEl.querySelector(".cpm-color-input");
    expect(filterEl?.ownerDocument).toBe(popoutDoc);
    expect(colorInput?.ownerDocument).toBe(popoutDoc);

    // Import & Export modals in popout document
    const importModal = new ImportPaletteModal({} as App, store);
    importModal.contentEl = popoutDoc.body.createDiv();
    importModal.open();
    expect(
      importModal.contentEl.querySelector(".cpm-import-textarea")?.ownerDocument,
    ).toBe(popoutDoc);
    importModal.close();

    const exportModal = new ExportPaletteModal({} as App, store);
    exportModal.contentEl = popoutDoc.body.createDiv();
    exportModal.open();
    expect(
      exportModal.contentEl.querySelector(".cpm-export-preview")?.ownerDocument,
    ).toBe(popoutDoc);
    exportModal.close();

    // Palette view in popout document
    const pvHost = popoutDoc.body.createDiv();
    const pvChild = new PaletteViewChild(pvHost, "", store);
    pvChild.onload();
    expect(pvHost.querySelector(".cpm-view-swatch")?.ownerDocument).toBe(
      popoutDoc,
    );

    // Inline chips post-processor in popout document
    const noteEl = popoutDoc.body.createDiv();
    noteEl.createEl("p", { text: "Color #002FA7 here" });
    createInlineChipsPostProcessor(store, () => true)(noteEl);
    expect(noteEl.querySelector(".cpm-inline-chip")?.ownerDocument).toBe(
      popoutDoc,
    );

    // Style Settings Pickr tray in popout document
    const container = popoutDoc.body.createDiv({
      cls: "style-settings-container",
    });
    const pcrBtn = container.createEl("button", { cls: "pcr-button" });
    const pcrApp = popoutDoc.body.createDiv({ cls: "pcr-app visible" });
    pcrApp.createDiv({ cls: "pcr-interaction" });
    const bridge = new StyleSettingsBridge(store, {
      document: popoutDoc,
      schedule: (cb) => cb(),
    });
    bridge.attach();
    pcrBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const tray = pcrApp.querySelector(".cpm-pickr-tray");
    const swatch = pcrApp.querySelector(".cpm-swatch");
    expect(tray?.ownerDocument).toBe(popoutDoc);
    expect(swatch?.ownerDocument).toBe(popoutDoc);
    bridge.destroy();
  });
});
