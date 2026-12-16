import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Notice } from "obsidian";
import type { PaletteSnapshot } from "../src/palettes";
import {
  StyleSettingsBridge,
  applySwatch,
  computeTargetHex,
  hexToRgb,
  isOpacityEnabled,
  parsePcrAlpha,
  parseRgbChannels,
  rgbMatches,
  type SnapshotSource,
} from "../src/style-settings-bridge";

function noticeMessages(): string[] {
  return (Notice as unknown as { messages: string[] }).messages;
}

function makeSnapshot(): PaletteSnapshot {
  return {
    version: 1,
    palettes: [
      {
        id: "coastal",
        name: "Coastal",
        colors: [
          { id: "harbor-ink", name: "Harbor Ink", hex: "#112233" },
          { id: "sea-foam", name: "Sea Foam", hex: "#AABBCC" },
        ],
      },
      {
        id: "desert",
        name: "Desert",
        colors: [
          { id: "sand", name: "Sand", hex: "#CCBB99" },
          { id: "cactus-green", name: "Cactus Green", hex: "#227722" },
        ],
      },
    ],
  };
}

type Listener = (state: { kind: string; snapshot: PaletteSnapshot }) => void;

class FakeStore implements SnapshotSource {
  snapshot: PaletteSnapshot;
  listeners = new Set<Listener>();
  constructor(snapshot: PaletteSnapshot) {
    this.snapshot = snapshot;
  }
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  notify(): void {
    for (const fn of [...this.listeners]) {
      fn({ kind: "update", snapshot: this.snapshot });
    }
  }
}

function hexChannels(hex: string): [number, number, number] {
  const v = hex.replace("#", "");
  return [
    Number.parseInt(v.slice(0, 2), 16),
    Number.parseInt(v.slice(2, 4), 16),
    Number.parseInt(v.slice(4, 6), 16),
  ];
}

interface PickrDom {
  app: HTMLElement;
  currentColor: HTMLElement;
  opacity: HTMLElement;
  result: HTMLInputElement;
  save: HTMLButtonElement;
  interaction: HTMLElement;
  button: HTMLButtonElement;
  saveClicks: () => number;
}

function buildPickrDom(opts?: {
  simulator?: boolean;
  opacityHidden?: boolean;
  initialStyle?: string;
}): PickrDom {
  let clicks = 0;
  document.body.innerHTML = `
    <div class="style-settings-container">
      <button type="button" class="pcr-button">pick</button>
    </div>
    <div class="pcr-app visible">
      <div class="pcr-current-color" style="${opts?.initialStyle ?? "--pcr-color: rgb(0,0,0)"}"></div>
      <div class="pcr-color-opacity"${opts?.opacityHidden ? " hidden" : ""}></div>
      <input class="pcr-result" value="#000000">
      <button type="button" class="pcr-save">Save</button>
      <div class="pcr-interaction"></div>
    </div>`;
  const app = document.querySelector(".pcr-app.visible") as HTMLElement;
  const currentColor = app.querySelector(
    ".pcr-current-color",
  ) as HTMLElement;
  const opacity = app.querySelector(".pcr-color-opacity") as HTMLElement;
  const result = app.querySelector(".pcr-result") as HTMLInputElement;
  const save = app.querySelector(".pcr-save") as HTMLButtonElement;
  const interaction = app.querySelector(".pcr-interaction") as HTMLElement;
  const button = document.querySelector(".pcr-button") as HTMLButtonElement;
  save.addEventListener("click", () => {
    clicks++;
  });
  if (opts?.simulator) {
    // Simulate Pickr: reading the result input updates the current color.
    result.addEventListener("input", () => {
      const value = result.value.trim();
      if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value)) {
        const [r, g, b] = hexChannels(value.slice(0, 7));
        if (value.length === 9) {
          const alpha = Number.parseInt(value.slice(7), 16) / 255;
          currentColor.style.setProperty(
            "--pcr-color",
            `rgba(${r},${g},${b},${alpha})`,
          );
        } else {
          currentColor.style.setProperty(
            "--pcr-color",
            `rgb(${r},${g},${b})`,
          );
        }
      }
    });
  }
  return {
    app,
    currentColor,
    opacity,
    result,
    save,
    interaction,
    button,
    saveClicks: () => clicks,
  };
}

const liveBridges = new Set<StyleSettingsBridge>();

function makeBridge(store: SnapshotSource): StyleSettingsBridge {
  const bridge = new StyleSettingsBridge(store, {
    document: document,
    schedule: (cb) => cb(),
  });
  liveBridges.add(bridge);
  return bridge;
}

function clickButton(button: HTMLButtonElement): void {
  button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function openTray(dom: PickrDom): HTMLElement {
  clickButton(dom.button);
  const tray = dom.app.querySelector(".mcp-pickr-tray") as HTMLElement | null;
  expect(tray).not.toBeNull();
  return tray as HTMLElement;
}

function swatches(tray: HTMLElement): HTMLButtonElement[] {
  return [...tray.querySelectorAll(".mcp-swatch")] as HTMLButtonElement[];
}

beforeEach(() => {
  document.body.innerHTML = "";
  noticeMessages().length = 0;
});

afterEach(() => {
  for (const bridge of liveBridges) bridge.destroy();
  liveBridges.clear();
  document.body.innerHTML = "";
});

// ---------- pure helpers ----------

describe("parsePcrAlpha", () => {
  it("defaults to 1 when absent or unparseable", () => {
    expect(parsePcrAlpha(null)).toBe(1);
    expect(parsePcrAlpha(undefined)).toBe(1);
    expect(parsePcrAlpha("")).toBe(1);
    expect(parsePcrAlpha("garbage")).toBe(1);
    expect(parsePcrAlpha("--pcr-color: red;")).toBe(1);
  });

  it("extracts rgba alpha", () => {
    expect(parsePcrAlpha("rgba(1,2,3,0.5)")).toBe(0.5);
    expect(parsePcrAlpha("--pcr-color: rgba(1, 2, 3, 0.25);")).toBe(0.25);
    expect(parsePcrAlpha("rgba(1,2,3,50%)")).toBe(0.5);
    expect(parsePcrAlpha("rgb(1 2 3 / 0.5)")).toBe(0.5);
  });

  it("returns 1 for rgb()", () => {
    expect(parsePcrAlpha("rgb(1,2,3)")).toBe(1);
    expect(parsePcrAlpha("--pcr-color: rgb(1,2,3);")).toBe(1);
  });
});

describe("computeTargetHex", () => {
  it("uppercases 6-digit and appends alpha only when enabled and < 1", () => {
    expect(computeTargetHex("#aabbcc", 1, true)).toBe("#AABBCC");
    expect(computeTargetHex("#AABBCC", 0.5, true)).toBe("#AABBCC80");
    expect(computeTargetHex("#AABBCC", 0.5, false)).toBe("#AABBCC");
    expect(computeTargetHex("#AABBCC", 0.25, true)).toBe("#AABBCC40");
  });

  it("expands 3-digit and handles alpha 0", () => {
    expect(computeTargetHex("#abc", 0, true)).toBe("#AABBCC00");
    expect(computeTargetHex("#abc", 1, true)).toBe("#AABBCC");
  });
});

describe("parseRgbChannels / hexToRgb / rgbMatches", () => {
  it("parses rgb() and rgba()", () => {
    expect(parseRgbChannels("rgb(1,2,3)")).toEqual([1, 2, 3]);
    expect(parseRgbChannels("rgba(17, 34, 51, 0.5)")).toEqual([17, 34, 51]);
    expect(parseRgbChannels("rgb(1 2 3 / 0.5)")).toEqual([1, 2, 3]);
  });

  it("parses #RGB and #RRGGBB", () => {
    expect(parseRgbChannels("#abc")).toEqual([170, 187, 204]);
    expect(parseRgbChannels("#112233")).toEqual([17, 34, 51]);
  });

  it("returns null for absent/garbage", () => {
    expect(parseRgbChannels(null)).toBeNull();
    expect(parseRgbChannels(undefined)).toBeNull();
    expect(parseRgbChannels("")).toBeNull();
    expect(parseRgbChannels("not-a-color")).toBeNull();
  });

  it("hexToRgb parses 3- and 6-digit", () => {
    expect(hexToRgb("#112233")).toEqual([17, 34, 51]);
    expect(hexToRgb("#abc")).toEqual([170, 187, 204]);
    expect(() => hexToRgb("#xyz")).toThrow();
  });

  it("rgbMatches honours tolerance", () => {
    expect(rgbMatches("rgb(17,34,51)", "#112233")).toBe(true);
    expect(rgbMatches("rgba(17,34,51,0.5)", "#112233")).toBe(true);
    expect(rgbMatches("rgb(18,34,51)", "#112233")).toBe(true);
    expect(rgbMatches("rgb(18,34,51)", "#112233", 0)).toBe(false);
    expect(rgbMatches("rgb(0,0,0)", "#112233")).toBe(false);
    expect(rgbMatches(null, "#112233")).toBe(false);
  });
});

describe("isOpacityEnabled", () => {
  it("false for null, hidden attribute, and display:none", () => {
    expect(isOpacityEnabled(null)).toBe(false);
    const hidden = document.createElement("div");
    hidden.setAttribute("hidden", "");
    document.body.appendChild(hidden);
    expect(isOpacityEnabled(hidden)).toBe(false);
    const none = document.createElement("div");
    none.style.display = "none";
    document.body.appendChild(none);
    expect(isOpacityEnabled(none)).toBe(false);
  });

  it("true for a normal element and respects a custom getStyle", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    expect(isOpacityEnabled(el)).toBe(true);
    expect(isOpacityEnabled(el, () => ({ display: "none" }))).toBe(false);
    expect(isOpacityEnabled(el, () => ({ display: "block" }))).toBe(true);
  });
});

describe("applySwatch", () => {
  it("fails with notice when elements are missing", () => {
    const app = document.createElement("div");
    document.body.appendChild(app);
    const messages: string[] = [];
    expect(applySwatch(app, "#112233", { notice: (m) => messages.push(m) })).toBe(false);
    expect(messages).toEqual(["Could not apply swatch to Style Settings picker."]);
  });

  it("applies, verifies, and clicks save", () => {
    const dom = buildPickrDom({ simulator: true });
    expect(applySwatch(dom.app, "#112233")).toBe(true);
    expect(dom.result.value).toBe("#112233");
    expect(dom.saveClicks()).toBe(1);
  });
});

// ---------- bridge integration ----------

describe("StyleSettingsBridge", () => {
  it("inserts tray before interaction on pcr-button click", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({ simulator: true });
    const bridge = makeBridge(store);
    bridge.attach();
    const tray = openTray(dom);

    const children = [...dom.app.children];
    expect(children.indexOf(tray)).toBeGreaterThanOrEqual(0);
    expect(children.indexOf(tray)).toBeLessThan(children.indexOf(dom.interaction));

    const select = tray.querySelector(".mcp-palette-select") as HTMLSelectElement;
    expect(select).not.toBeNull();
    const options = [...select.options].map((o) => [o.value, o.textContent]);
    expect(options[0]).toEqual(["", "All palettes"]);
    expect(options).toContainEqual(["coastal", "Coastal"]);
    expect(options).toContainEqual(["desert", "Desert"]);

    const search = tray.querySelector(".mcp-search") as HTMLInputElement;
    expect(search.type).toBe("text");
    expect(search.placeholder).toBe("Filter...");
    expect(document.activeElement).not.toBe(search);

    expect(tray.querySelector(".mcp-hover-label")?.textContent).toBe(
      "Click swatch to apply",
    );
    expect(swatches(tray)).toHaveLength(4);

    const first = swatches(tray)[0];
    expect(first.type).toBe("button");
    expect(first.style.getPropertyValue("--mcp-swatch")).toBe("#112233");
    expect(first.title).toBe("Harbor Ink · #112233");
    expect(first.getAttribute("aria-label")).toBe("Harbor Ink #112233");
    expect(first.dataset.paletteId).toBe("coastal");
    expect(first.dataset.colorId).toBe("harbor-ink");

    first.dispatchEvent(new Event("mouseenter"));
    expect(tray.querySelector(".mcp-hover-label")?.textContent).toBe(
      "Harbor Ink · #112233",
    );
    first.dispatchEvent(new Event("mouseleave"));
    expect(tray.querySelector(".mcp-hover-label")?.textContent).toBe(
      "Click swatch to apply",
    );
    bridge.destroy();
  });

  it("attach is idempotent", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({ simulator: true });
    const bridge = makeBridge(store);
    bridge.attach();
    bridge.attach();
    expect(store.listeners.size).toBe(1);
    openTray(dom);
    expect(dom.app.querySelectorAll(".mcp-pickr-tray")).toHaveLength(1);
    bridge.destroy();
  });

  it("filters by palette and search, preserving values", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({ simulator: true });
    const bridge = makeBridge(store);
    bridge.attach();
    const tray = openTray(dom);
    const select = tray.querySelector(".mcp-palette-select") as HTMLSelectElement;
    const search = tray.querySelector(".mcp-search") as HTMLInputElement;

    select.value = "desert";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(swatches(tray)).toHaveLength(2);
    expect(swatches(tray)[0].dataset.paletteId).toBe("desert");

    search.value = "sand";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    expect(swatches(tray)).toHaveLength(1);
    expect(swatches(tray)[0].dataset.colorId).toBe("sand");
    expect(select.value).toBe("desert");
    expect(search.value).toBe("sand");

    // Case-insensitive match on palette name.
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    search.value = "COASTAL";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    expect(swatches(tray)).toHaveLength(2);

    // Hex match.
    search.value = "#aabbcc";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    expect(swatches(tray)).toHaveLength(1);
    expect(swatches(tray)[0].dataset.colorId).toBe("sea-foam");

    bridge.destroy();
  });

  it("swatch click with alpha < 1 and opacity enabled appends alpha and clicks save", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({
      simulator: true,
      initialStyle: "--pcr-color: rgba(0,0,0,0.5)",
    });
    const bridge = makeBridge(store);
    bridge.attach();
    const tray = openTray(dom);
    swatches(tray)[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(dom.result.value).toBe("#11223380");
    expect(dom.saveClicks()).toBe(1);
    bridge.destroy();
  });

  it("swatch click with alpha = 1 does not append alpha", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({ simulator: true });
    const bridge = makeBridge(store);
    bridge.attach();
    const tray = openTray(dom);
    swatches(tray)[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(dom.result.value).toBe("#112233");
    expect(dom.saveClicks()).toBe(1);
    bridge.destroy();
  });

  it("opacity hidden => no alpha appended even when alpha < 1", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({
      simulator: true,
      opacityHidden: true,
      initialStyle: "--pcr-color: rgba(0,0,0,0.5)",
    });
    const bridge = makeBridge(store);
    bridge.attach();
    const tray = openTray(dom);
    swatches(tray)[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(dom.result.value).toBe("#112233");
    expect(dom.saveClicks()).toBe(1);
    bridge.destroy();
  });

  it("verification failure (no simulator) => save NOT clicked and Notice recorded", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({ simulator: false });
    const bridge = makeBridge(store);
    bridge.attach();
    const tray = openTray(dom);
    swatches(tray)[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(dom.result.value).toBe("#112233");
    expect(dom.saveClicks()).toBe(0);
    expect(noticeMessages()).toContain(
      "Could not apply swatch to Style Settings picker.",
    );
    bridge.destroy();
  });

  it("wheel over tray does not propagate; wheel elsewhere does", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({ simulator: true });
    const bridge = makeBridge(store);
    bridge.attach();
    const tray = openTray(dom);

    let docWheelCount = 0;
    const onDocWheel = () => {
      docWheelCount++;
    };
    document.addEventListener("wheel", onDocWheel);

    const wheelEvent = () =>
      typeof WheelEvent !== "undefined"
        ? new WheelEvent("wheel", { bubbles: true, cancelable: true })
        : new Event("wheel", { bubbles: true, cancelable: true });

    tray.dispatchEvent(wheelEvent());
    expect(docWheelCount).toBe(0);

    // Control: wheel outside the tray still reaches the document.
    dom.app.dispatchEvent(wheelEvent());
    expect(docWheelCount).toBe(1);

    document.removeEventListener("wheel", onDocWheel);
    bridge.destroy();
  });

  it("store refresh re-renders the tray", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({ simulator: true });
    const bridge = makeBridge(store);
    bridge.attach();
    const tray = openTray(dom);
    expect(swatches(tray)).toHaveLength(4);

    store.snapshot = {
      version: 1,
      palettes: [
        {
          id: "coastal",
          name: "Coastal",
          colors: [{ id: "new-ink", name: "New Ink", hex: "#445566" }],
        },
      ],
    };
    store.notify();
    expect(swatches(tray)).toHaveLength(1);
    expect(swatches(tray)[0].dataset.colorId).toBe("new-ink");
    bridge.destroy();
  });

  it("destroy removes tray and listener; safe to call twice", () => {
    const store = new FakeStore(makeSnapshot());
    const dom = buildPickrDom({ simulator: true });
    const bridge = makeBridge(store);
    bridge.attach();
    openTray(dom);
    expect(document.querySelector(".mcp-pickr-tray")).not.toBeNull();

    bridge.destroy();
    expect(document.querySelector(".mcp-pickr-tray")).toBeNull();
    expect(store.listeners.size).toBe(0);

    // Clicking the button after destroy does nothing.
    clickButton(dom.button);
    expect(document.querySelector(".mcp-pickr-tray")).toBeNull();

    // Store notifications after destroy do not recreate the tray.
    store.notify();
    expect(document.querySelector(".mcp-pickr-tray")).toBeNull();

    expect(() => bridge.destroy()).not.toThrow();
  });
});
