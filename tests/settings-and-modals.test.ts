import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PaletteSettingsTab,
  type PalettePluginLike,
  type PaletteStoreLike,
  type PaletteStoreStateLike,
} from "../src/settings-tab";
import {
  ExportPaletteModal,
  ImportPaletteModal,
} from "../src/import-export-modals";
import type { PaletteSnapshot } from "../src/palettes";
import { Notice, type App } from "obsidian";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const baseSnapshot = (): PaletteSnapshot => ({
  version: 1,
  palettes: [
    {
      id: "personal",
      name: "Personal picks",
      colors: [
        { id: "klein-blue", name: "Klein blue", hex: "#002FA7" },
        { id: "punch", name: "Punch", hex: "#FF3355" },
        { id: "cream", name: "Cream", hex: "#FFF6E5" },
      ],
    },
    {
      id: "garden",
      name: "Garden",
      colors: [{ id: "sage", name: "Sage", hex: "#9CAF88" }],
    },
  ],
});

interface MockStore extends PaletteStoreLike {
  save: ReturnType<typeof vi.fn<(draft: PaletteSnapshot) => Promise<PaletteStoreStateLike>>>;
}

function fakeStore(snapshot: PaletteSnapshot): MockStore {
  const store: MockStore = {
    snapshot: clone(snapshot),
    state: { kind: "ready", snapshot: clone(snapshot), sourceText: "" },
    path: ".obsidian/palettes.yaml",
    subscribe: vi.fn(() => () => {}),
    load: vi.fn(() => Promise.resolve(store.state)),
    initializeFile: vi.fn(() => Promise.resolve()),
    save: vi.fn((draft: PaletteSnapshot) => {
      store.snapshot = clone(draft);
      store.state = { kind: "ready", snapshot: clone(draft), sourceText: "" };
      return Promise.resolve(store.state);
    }),
  };
  return store;
}

function lastSaved(store: MockStore): PaletteSnapshot {
  const calls = store.save.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return calls[calls.length - 1][0];
}

function makeTab(snapshot: PaletteSnapshot, plugin: Partial<PalettePluginLike> = {}) {
  const store = fakeStore(snapshot);
  const tab = new PaletteSettingsTab({} as App, plugin as PalettePluginLike, store);
  tab.containerEl = document.createElement("div");
  document.body.appendChild(tab.containerEl);
  tab.display();
  return { tab, store };
}

beforeEach(() => {
  (Notice as unknown as { messages: string[] }).messages.length = 0;
  document.body.innerHTML = "";
});

describe("settings tab: summary dots", () => {
  it("renders one dot per color", () => {
    const { tab } = makeTab(baseSnapshot());
    const dots = tab.containerEl.querySelectorAll(".cpm-summary-dot");
    // First palette has 3 colors, second has 1.
    const firstDots = tab.containerEl.querySelectorAll(
      ".cpm-palette-block .cpm-summary-dots .cpm-summary-dot",
    );
    expect(firstDots.length).toBe(4);
    expect(dots.length).toBeGreaterThanOrEqual(3);
    const firstPaletteDots =
      tab.containerEl.querySelectorAll(".cpm-palette-block")[0].querySelectorAll(".cpm-summary-dot");
    expect(firstPaletteDots.length).toBe(3);
    expect((firstPaletteDots[0] as HTMLElement).title).toBe("Klein blue");
  });

  it("caps dots at 12", () => {
    const snapshot: PaletteSnapshot = {
      version: 1,
      palettes: [
        {
          id: "many",
          name: "Many",
          colors: Array.from({ length: 13 }, (_, i) => ({
            id: `c-${i + 1}`,
            name: `Color ${i + 1}`,
            hex: "#112233",
          })),
        },
      ],
    };
    const { tab } = makeTab(snapshot);
    const dots = tab.containerEl.querySelectorAll(".cpm-summary-dot");
    expect(dots.length).toBe(12);
  });
});

describe("settings tab: open state", () => {
  it("opens the first palette by default and keeps others closed", () => {
    const { tab } = makeTab(baseSnapshot());
    const blocks = tab.containerEl.querySelectorAll<HTMLDetailsElement>(
      ".cpm-palette-block",
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0].open).toBe(true);
    expect(blocks[1].open).toBe(false);
  });

  it("a newly added palette renders open after re-render", async () => {
    const { tab } = makeTab(baseSnapshot());
    const nameInput = tab.containerEl.querySelector<HTMLInputElement>(
      ".cpm-new-palette-name",
    )!;
    nameInput.value = "Fresh palette";
    tab.containerEl
      .querySelector<HTMLButtonElement>(".cpm-add-palette-button")!
      .click();
    await Promise.resolve();
    const blocks = tab.containerEl.querySelectorAll<HTMLDetailsElement>(
      ".cpm-palette-block",
    );
    expect(blocks).toHaveLength(3);
    expect(blocks[2].open).toBe(true);
    // Open state survives a further full re-render.
    tab.render();
    expect(
      tab.containerEl.querySelectorAll<HTMLDetailsElement>(
        ".cpm-palette-block",
      )[2].open,
    ).toBe(true);
  });
});

describe("settings tab: filter", () => {
  it("filters palettes by color and keeps the filter input node", () => {
    const { tab } = makeTab(baseSnapshot());
    const filterBefore = tab.containerEl.querySelector<HTMLInputElement>(
      ".cpm-settings-filter",
    );
    expect(filterBefore).not.toBeNull();

    filterBefore!.value = "klein";
    filterBefore!.dispatchEvent(new Event("input", { bubbles: true }));

    const filterAfter = tab.containerEl.querySelector<HTMLInputElement>(
      ".cpm-settings-filter",
    );
    expect(filterAfter).toBe(filterBefore);
    expect(filterAfter!.value).toBe("klein");

    const blocks = tab.containerEl.querySelectorAll(".cpm-palette-block");
    expect(blocks.length).toBe(1);
    const visibleNames = Array.from(
      tab.containerEl.querySelectorAll<HTMLInputElement>(".cpm-color-name-input"),
    ).map((el) => el.value);
    expect(visibleNames).toEqual(["Klein blue"]);
    expect((blocks[0] as HTMLDetailsElement).open).toBe(true);
  });

  it("shows all colors when the palette name matches", () => {
    const { tab } = makeTab(baseSnapshot());
    const filter = tab.containerEl.querySelector<HTMLInputElement>(
      ".cpm-settings-filter",
    )!;
    filter.value = "personal";
    filter.dispatchEvent(new Event("input", { bubbles: true }));
    const visibleNames = Array.from(
      tab.containerEl.querySelectorAll<HTMLInputElement>(".cpm-color-name-input"),
    ).map((el) => el.value);
    expect(visibleNames).toEqual(["Klein blue", "Punch", "Cream"]);
  });
});

describe("settings tab: inline chips toggle", () => {
  it("persists the toggle through the plugin contract", () => {
    const persistSettings = vi.fn(() => Promise.resolve());
    const onInlineChipsChange = vi.fn();
    const plugin: Partial<PalettePluginLike> = {
      settings: { inlineChips: true },
      persistSettings,
      onInlineChipsChange,
    };
    const { tab } = makeTab(baseSnapshot(), plugin);
    const toggle = tab.containerEl.querySelector<HTMLInputElement>(
      ".cpm-inline-chips-toggle",
    );
    expect(toggle).not.toBeNull();
    expect(toggle!.checked).toBe(true);

    toggle!.checked = false;
    toggle!.dispatchEvent(new Event("change", { bubbles: true }));

    expect(plugin.settings?.inlineChips).toBe(false);
    expect(persistSettings).toHaveBeenCalledTimes(1);
    expect(onInlineChipsChange).toHaveBeenCalledWith(false);
  });
});

describe("settings tab: add palette form", () => {
  it("creates a palette with a slugified id from the typed name", async () => {
    const { tab, store } = makeTab(baseSnapshot());
    const nameInput = tab.containerEl.querySelector<HTMLInputElement>(
      ".cpm-new-palette-name",
    );
    expect(nameInput).not.toBeNull();
    nameInput!.value = "My Cool Palette";

    const addBtn = tab.containerEl.querySelector<HTMLButtonElement>(
      ".cpm-add-palette-button",
    );
    expect(addBtn).not.toBeNull();
    addBtn!.click();
    await new Promise((r) => setTimeout(r, 0));

    const saved = lastSaved(store);
    const created = saved.palettes.find((p) => p.name === "My Cool Palette");
    expect(created).toBeDefined();
    expect(created!.id).toBe("my-cool-palette");
    expect(created!.colors.length).toBeGreaterThanOrEqual(1);
  });

  it("defaults to New palette when the name is empty", async () => {
    const { tab, store } = makeTab(baseSnapshot());
    tab.containerEl
      .querySelector<HTMLButtonElement>(".cpm-add-palette-button")!
      .click();
    await new Promise((r) => setTimeout(r, 0));
    const saved = lastSaved(store);
    const created = saved.palettes.find((p) => p.name === "New palette");
    expect(created).toBeDefined();
    expect(created!.id).toBe("new-palette");
  });
});

describe("settings tab: add color row", () => {
  it("adds a color with a slugified id from the typed name and hex", async () => {
    const { tab, store } = makeTab(baseSnapshot());
    const nameInput = tab.containerEl.querySelector<HTMLInputElement>(
      ".cpm-add-color-name",
    )!;
    const hexInput = tab.containerEl.querySelector<HTMLInputElement>(
      ".cpm-add-color-hex",
    )!;
    expect(nameInput).not.toBeNull();
    expect(hexInput).not.toBeNull();
    nameInput.value = "Sunset Orange";
    hexInput.value = "#FF6600";

    tab.containerEl
      .querySelector<HTMLButtonElement>(".cpm-add-color-button")!
      .click();
    await new Promise((r) => setTimeout(r, 0));

    const saved = lastSaved(store);
    const palette = saved.palettes.find((p) => p.id === "personal")!;
    const added = palette.colors.find((c) => c.name === "Sunset Orange");
    expect(added).toBeDefined();
    expect(added!.id).toBe("sunset-orange");
    expect(added!.hex).toBe("#FF6600");
  });

  it("creates a New color when the name is empty", async () => {
    const { tab, store } = makeTab(baseSnapshot());
    tab.containerEl
      .querySelector<HTMLButtonElement>(".cpm-add-color-button")!
      .click();
    await new Promise((r) => setTimeout(r, 0));
    const saved = lastSaved(store);
    const palette = saved.palettes.find((p) => p.id === "personal")!;
    expect(palette.colors.some((c) => c.name === "New color")).toBe(true);
  });
});

describe("import modal", () => {
  it("previews a Coolors URL and imports into a new palette", async () => {
    const store = fakeStore(baseSnapshot());
    const modal = new ImportPaletteModal({} as App, store);
    modal.open();

    const textarea = modal.contentEl.querySelector<HTMLTextAreaElement>(
      ".cpm-import-textarea",
    )!;
    expect(textarea).not.toBeNull();
    textarea.value = "https://coolors.co/002fa7-ff6600-ffffff";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));

    const pill = modal.contentEl.querySelector(".cpm-import-format");
    expect(pill?.textContent).toBe("coolors");
    expect(modal.contentEl.querySelectorAll(".cpm-import-swatch").length).toBe(3);

    const nameInput = modal.contentEl.querySelector<HTMLInputElement>(
      ".cpm-import-name",
    )!;
    nameInput.value = "Coolors Pick";
    const importBtn = modal.contentEl.querySelector<HTMLButtonElement>(
      ".cpm-import-confirm",
    )!;
    expect(importBtn.disabled).toBe(false);
    importBtn.click();
    await new Promise((r) => setTimeout(r, 0));

    const saved = lastSaved(store);
    const created = saved.palettes.find((p) => p.name === "Coolors Pick");
    expect(created).toBeDefined();
    expect(created!.id).toBe("coolors-pick");
    expect(created!.colors.map((c) => c.hex)).toEqual([
      "#002FA7",
      "#FF6600",
      "#FFFFFF",
    ]);
  });

  it("previews JSON input", () => {
    const store = fakeStore(baseSnapshot());
    const modal = new ImportPaletteModal({} as App, store);
    modal.open();
    const textarea = modal.contentEl.querySelector<HTMLTextAreaElement>(
      ".cpm-import-textarea",
    )!;
    textarea.value = '[{"name": "Klein blue", "hex": "#002FA7"}]';
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    expect(
      modal.contentEl.querySelector(".cpm-import-format")?.textContent,
    ).toBe("json");
    expect(modal.contentEl.querySelectorAll(".cpm-import-swatch").length).toBe(1);
  });

  it("keeps Import disabled for empty or invalid input", () => {
    const store = fakeStore(baseSnapshot());
    const modal = new ImportPaletteModal({} as App, store);
    modal.open();
    const importBtn = modal.contentEl.querySelector<HTMLButtonElement>(
      ".cpm-import-confirm",
    )!;
    expect(importBtn.disabled).toBe(true);

    const textarea = modal.contentEl.querySelector<HTMLTextAreaElement>(
      ".cpm-import-textarea",
    )!;
    textarea.value = "no colors here at all";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    expect(importBtn.disabled).toBe(true);
  });
});

describe("export modal", () => {
  it("shows CSS by default and switches formats", () => {
    const store = fakeStore(baseSnapshot());
    const modal = new ExportPaletteModal({} as App, store);
    modal.open();

    const preview = modal.contentEl.querySelector<HTMLElement>(
      ".cpm-export-preview",
    )!;
    expect(preview.textContent).toContain("--palette-");

    const formatSelect = modal.contentEl.querySelector<HTMLSelectElement>(
      ".cpm-export-format-select",
    )!;
    formatSelect.value = "python";
    formatSelect.dispatchEvent(new Event("change", { bubbles: true }));
    expect(preview.textContent).toContain("PALETTES");
  });

  it("filters the export to the selected palette", () => {
    const store = fakeStore(baseSnapshot());
    const modal = new ExportPaletteModal({} as App, store);
    modal.open();

    const paletteSelect = modal.contentEl.querySelector<HTMLSelectElement>(
      ".cpm-export-palette-select",
    )!;
    paletteSelect.value = "garden";
    paletteSelect.dispatchEvent(new Event("change", { bubbles: true }));

    const preview = modal.contentEl.querySelector<HTMLElement>(
      ".cpm-export-preview",
    )!;
    expect(preview.textContent).toContain("--palette-garden-");
    expect(preview.textContent).not.toContain("--palette-personal-");
  });
});
