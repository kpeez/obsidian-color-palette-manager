import { beforeEach, describe, expect, it, vi } from "vitest";
import { Menu, Notice } from "obsidian";
import type { PaletteSnapshot } from "../src/palettes";
import { PaletteViewChild } from "../src/palette-view";
import {
  ColorChipWidget,
  InlineChipsManager,
  advanceFence,
  createInlineChipsEditorExtension,
  createInlineChipsPostProcessor,
  findInlineColorTokens,
} from "../src/inline-chips";
import { EditorState } from "@codemirror/state";

const SNAPSHOT: PaletteSnapshot = {
  version: 1,
  palettes: [
    {
      id: "personal",
      name: "Personal picks",
      colors: [
        { id: "klein-blue", name: "Klein blue", hex: "#002FA7" },
        { id: "paper-white", name: "Paper white", hex: "#FFFFFF" },
      ],
    },
  ],
};

function fakeStore(snapshot: PaletteSnapshot = SNAPSHOT) {
  return {
    snapshot,
    subscribe(fn: (s: { kind: string; snapshot: PaletteSnapshot }) => void) {
      fn({ kind: "ready", snapshot });
      return () => {};
    },
  };
}

const noticeMessages = (): string[] =>
  (Notice as unknown as { messages: string[] }).messages;

async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  await Promise.resolve();
}

function installClipboard() {
  const writeText = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  return writeText;
}

beforeEach(() => {
  noticeMessages().length = 0;
  document.body.innerHTML = "";
});

describe("findInlineColorTokens", () => {
  it("finds a known CSS variable token with enrichment and offsets", () => {
    const text = "a --palette-personal-klein-blue b";
    const tokens = findInlineColorTokens(text, SNAPSHOT);
    expect(tokens).toHaveLength(1);
    const token = tokens[0];
    expect(token.kind).toBe("var");
    expect(token.text).toBe("--palette-personal-klein-blue");
    expect(token.start).toBe(2);
    expect(token.end).toBe(2 + "--palette-personal-klein-blue".length);
    expect(text.slice(token.start, token.end)).toBe(token.text);
    expect(token.hex).toBe("#002FA7");
    expect(token.name).toBe("Klein blue");
    expect(token.paletteName).toBe("Personal picks");
    expect(token.paletteId).toBe("personal");
    expect(token.colorId).toBe("klein-blue");
    expect(token.cssVar).toBe("--palette-personal-klein-blue");
  });

  it("skips unknown CSS variables", () => {
    const tokens = findInlineColorTokens(
      "--palette-personal-nope --palette-nope-klein-blue --palette-personal-klein-blue",
      SNAPSHOT,
    );
    expect(tokens).toHaveLength(1);
    expect(tokens[0].cssVar).toBe("--palette-personal-klein-blue");
  });

  it("finds a bare hex token and enriches it from the snapshot", () => {
    const tokens = findInlineColorTokens("color #002fa7 here", SNAPSHOT);
    expect(tokens).toHaveLength(1);
    expect(tokens[0].kind).toBe("hex");
    expect(tokens[0].hex).toBe("#002FA7");
    expect(tokens[0].text).toBe("#002fa7");
    expect(tokens[0].name).toBe("Klein blue");
    expect(tokens[0].paletteName).toBe("Personal picks");
    expect(tokens[0].paletteId).toBe("personal");
    expect(tokens[0].colorId).toBe("klein-blue");
    expect(tokens[0].cssVar).toBe("--palette-personal-klein-blue");
  });

  it("finds a bare hex token with no snapshot match", () => {
    const tokens = findInlineColorTokens("color #123abc here", SNAPSHOT);
    expect(tokens).toHaveLength(1);
    expect(tokens[0].kind).toBe("hex");
    expect(tokens[0].hex).toBe("#123ABC");
    expect(tokens[0].name).toBeUndefined();
    expect(tokens[0].cssVar).toBeUndefined();
  });

  it("excludes hexes preceded by a word character or an ampersand", () => {
    expect(findInlineColorTokens("foo#123456", SNAPSHOT)).toEqual([]);
    expect(findInlineColorTokens("&#123456;", SNAPSHOT)).toEqual([]);
    expect(findInlineColorTokens("bar_#123456", SNAPSHOT)).toEqual([]);
    expect(findInlineColorTokens("9#123456", SNAPSHOT)).toEqual([]);
  });

  it("excludes a 7-digit hex run", () => {
    expect(findInlineColorTokens("#1234567", SNAPSHOT)).toEqual([]);
  });

  it("returns non-overlapping tokens sorted by start", () => {
    const tokens = findInlineColorTokens(
      "#FFFFFF then --palette-personal-klein-blue then #002FA7",
      SNAPSHOT,
    );
    expect(tokens.map((t) => t.kind)).toEqual(["hex", "var", "hex"]);
    expect(tokens[0].start).toBeLessThan(tokens[1].start);
    expect(tokens[1].start).toBeLessThan(tokens[2].start);
  });

  it("finds the variable inside var(...) without the parentheses", () => {
    const tokens = findInlineColorTokens(
      "background: var(--palette-personal-klein-blue);",
      SNAPSHOT,
    );
    expect(tokens).toHaveLength(1);
    expect(tokens[0].text).toBe("--palette-personal-klein-blue");
  });

  it("rejects a variable glued to a preceding identifier character", () => {
    expect(
      findInlineColorTokens("x--palette-personal-klein-blue", SNAPSHOT),
    ).toHaveLength(0);
  });

  it("resolves a snapshot variable whose color id ends in a hyphen", () => {
    const snap: PaletteSnapshot = {
      version: 1,
      palettes: [
        {
          id: "a",
          name: "A",
          colors: [{ id: "b-", name: "B dash", hex: "#112233" }],
        },
      ],
    };
    const tokens = findInlineColorTokens("use --palette-a-b- here", snap);
    expect(tokens).toHaveLength(1);
    expect(tokens[0].cssVar).toBe("--palette-a-b-");
    expect(tokens[0].hex).toBe("#112233");
  });

  it("still resolves when prose appends a dash after the token", () => {
    const tokens = findInlineColorTokens(
      "--palette-personal-klein-blue-",
      SNAPSHOT,
    );
    expect(tokens).toHaveLength(1);
    expect(tokens[0].text).toBe("--palette-personal-klein-blue");
  });
});

describe("advanceFence", () => {
  it("handles tilde fences and mismatched fence lengths", () => {
    let r = advanceFence(null, "~~~ts");
    expect(r.isFence).toBe(true);
    r = advanceFence(r.state, "```");
    expect(r.isFence).toBe(false);
    expect(r.state).not.toBeNull();
    r = advanceFence(r.state, "~~~~");
    expect(r.isFence).toBe(true);
    expect(r.state).toBeNull();
  });

  it("requires a clean closing fence and tolerates longer closers", () => {
    let r = advanceFence(null, "````markdown");
    expect(r.isFence).toBe(true);
    r = advanceFence(r.state, "```");
    expect(r.isFence).toBe(false);
    r = advanceFence(r.state, "```` info");
    expect(r.isFence).toBe(false);
    r = advanceFence(r.state, "`````");
    expect(r.isFence).toBe(true);
    expect(r.state).toBeNull();
  });
});

describe("createInlineChipsPostProcessor", () => {
  function buildDom(): HTMLElement {
    const el = document.createElement("div");
    const p1 = document.createElement("p");
    p1.append("Use ");
    const code = document.createElement("code");
    code.textContent = "--palette-personal-klein-blue";
    p1.append(code, " and #002fa7 here");
    el.appendChild(p1);

    const pre = document.createElement("pre");
    pre.textContent = "--palette-personal-klein-blue #002FA7";
    el.appendChild(pre);

    const p2 = document.createElement("p");
    const a = document.createElement("a");
    a.href = "#002FA7";
    a.textContent = "link #002FA7";
    p2.append(a, " plain #002FA7");
    el.appendChild(p2);

    const pv = document.createElement("div");
    pv.className = "palette-view";
    pv.textContent = "#002FA7";
    el.appendChild(pv);

    document.body.appendChild(el);
    return el;
  }

  it("inserts no chips when disabled", () => {
    const el = buildDom();
    const process = createInlineChipsPostProcessor(
      { snapshot: SNAPSHOT },
      () => false,
    );
    process(el);
    expect(el.querySelectorAll(".cpm-inline-chip")).toHaveLength(0);
  });

  it("inserts chips for variables and hexes, skipping pre, anchors and palette-view", () => {
    const el = buildDom();
    const process = createInlineChipsPostProcessor(
      { snapshot: SNAPSHOT },
      () => true,
    );
    process(el);

    const chips = el.querySelectorAll<HTMLElement>(".cpm-inline-chip");
    // var in <code>, hex in first <p>, hex after the anchor paragraph = 3.
    expect(chips).toHaveLength(3);

    const varChip = el.querySelector<HTMLElement>("code .cpm-inline-chip");
    expect(varChip).not.toBeNull();
    // Var-token chips resolve through the live CSS variable so palette
    // edits recolor already-rendered chips.
    expect(varChip!.style.getPropertyValue("--cpm-chip")).toBe(
      "var(--palette-personal-klein-blue, #002FA7)",
    );
    expect(varChip!.dataset.copy).toBe("var(--palette-personal-klein-blue)");
    expect(varChip!.title).toBe(
      "Klein blue · #002FA7 · var(--palette-personal-klein-blue)",
    );
    // Token text stays after the chip.
    expect(varChip!.nextSibling?.textContent).toBe(
      "--palette-personal-klein-blue",
    );

    const hexChip = chips[1];
    expect(hexChip.dataset.copy).toBe("#002FA7");
    expect(hexChip.title).toBe("Klein blue · #002FA7");
    expect(hexChip.style.getPropertyValue("--cpm-chip")).toBe(
      "var(--palette-personal-klein-blue, #002FA7)",
    );

    expect(el.querySelector("pre .cpm-inline-chip")).toBeNull();
    expect(el.querySelector("pre")!.textContent).toContain(
      "--palette-personal-klein-blue #002FA7",
    );
    expect(el.querySelector("a .cpm-inline-chip")).toBeNull();
    expect(el.querySelector(".palette-view .cpm-inline-chip")).toBeNull();
  });

  it("skips external anchors entirely", () => {
    const el = document.createElement("div");
    const p = document.createElement("p");
    const a = document.createElement("a");
    a.href = "https://example.com/#002FA7";
    a.textContent = "#002FA7";
    p.appendChild(a);
    el.appendChild(p);
    document.body.appendChild(el);
    createInlineChipsPostProcessor({ snapshot: SNAPSHOT }, () => true)(el);
    expect(el.querySelectorAll(".cpm-inline-chip")).toHaveLength(0);
  });

  it("copies the chip value on click with a Notice", async () => {
    const writeText = installClipboard();
    const el = buildDom();
    const process = createInlineChipsPostProcessor(
      { snapshot: SNAPSHOT },
      () => true,
    );
    process(el);
    const chip = el.querySelector<HTMLElement>("code .cpm-inline-chip");
    expect(chip).not.toBeNull();
    chip!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    expect(writeText).toHaveBeenCalledWith(
      "var(--palette-personal-klein-blue)",
    );
    expect(noticeMessages().join("\n")).toContain(
      "Copied var(--palette-personal-klein-blue)",
    );
  });
});

describe("inline chips CM6 helpers", () => {
  it("manager refresh reconfigures a real EditorState without duplicate-compartment errors", () => {
    const manager = new InlineChipsManager({ snapshot: SNAPSHOT }, () => true);
    expect(manager.compartment).toBeDefined();
    expect(manager.extension).toBeDefined();
    expect(
      createInlineChipsEditorExtension({ snapshot: SNAPSHOT }, () => true),
    ).toBeDefined();

    // Apply the reconfigure effect to a real CM6 state: nesting the same
    // compartment twice (compartment.of(inner) passed to reconfigure)
    // throws "Duplicate use of compartment in extensions" here.
    let state = EditorState.create({
      doc: "#002FA7",
      extensions: [manager.extension],
    });
    const fakeView = {
      dispatch: (spec: { effects?: unknown }) => {
        state = state.update({ effects: spec.effects as never }).state;
      },
    };
    expect(() => manager.refresh(fakeView as never)).not.toThrow();
    // Refreshing twice must stay valid too.
    expect(() => manager.refresh(fakeView as never)).not.toThrow();
  });

  it("ColorChipWidget compares by hex, copy text and title, and renders a chip span", () => {
    const a = new ColorChipWidget("#002FA7", "#002FA7", "Klein blue");
    const b = new ColorChipWidget("#002FA7", "#002FA7", "Other title");
    const c = new ColorChipWidget("#FFFFFF", "#FFFFFF", "Klein blue");
    const same = new ColorChipWidget("#002FA7", "#002FA7", "Klein blue");
    expect(a.eq(b)).toBe(false);
    expect(a.eq(c)).toBe(false);
    expect(a.eq(same)).toBe(true);

    const dom = a.toDOM({ dom: document.createElement("div") } as never);
    expect(dom.className).toContain("cpm-inline-chip");
    expect(dom.className).toContain("cm-chip");
    expect(dom.style.getPropertyValue("--cpm-chip")).toBe("#002FA7");
    expect(dom.title).toBe("Klein blue");
  });
});

describe("PaletteViewChild upgrades", () => {
  function render(source: string): HTMLElement {
    const el = document.createElement("div");
    const child = new PaletteViewChild(el, source, fakeStore());
    child.onload();
    return el;
  }

  it("renders cards by default with count badge and Copy CSS button", async () => {
    const writeText = installClipboard();
    const el = render("palettes: [personal]");
    expect(el.querySelectorAll(".cpm-view-swatch")).toHaveLength(2);
    expect(el.querySelector(".cpm-view-strip")).toBeNull();

    const badge = el.querySelector(".cpm-palette-count");
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toBe("2");

    const copyCss = el.querySelector<HTMLButtonElement>(".cpm-copy-css-btn");
    expect(copyCss).not.toBeNull();
    expect(copyCss!.type).toBe("button");
    expect(copyCss!.textContent).toBe("Copy CSS");
    expect(copyCss!.getAttribute("aria-label")).toBe(
      "Copy CSS for Personal picks",
    );

    copyCss!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    const copied = String(writeText.mock.calls[0]?.[0] ?? "");
    expect(copied).toContain("--palette-personal-klein-blue");
    expect(copied).toContain("#002FA7");
    expect(noticeMessages().join("\n")).toContain("Copied CSS");
  });

  it("card click copies hex and shows a Copied hex badge (one at a time)", async () => {
    const writeText = installClipboard();
    const el = render("palettes: [personal]");
    const swatch = el.querySelector<HTMLElement>(".cpm-view-swatch");
    expect(swatch).not.toBeNull();

    swatch!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    const badge = swatch!.querySelector(".cpm-copied-badge");
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toBe("Copied hex");
    expect(writeText).toHaveBeenCalledWith("#002FA7");
    expect(noticeMessages().join("\n")).toContain("Copied #002FA7 (Klein blue)");

    swatch!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(swatch!.querySelectorAll(".cpm-copied-badge")).toHaveLength(1);
    await flush();
  });

  it("var pill click copies var(...) only, shows Copied var badge, and does not copy hex", async () => {
    const writeText = installClipboard();
    const el = render("palettes: [personal]");
    const swatch = el.querySelector<HTMLElement>(".cpm-view-swatch");
    const varCode = swatch!.querySelector<HTMLElement>(".cpm-view-var");
    expect(varCode).not.toBeNull();

    varCode!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    const badge = swatch!.querySelector(".cpm-copied-badge");
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toBe("Copied var");
    expect(writeText).toHaveBeenCalledWith(
      "var(--palette-personal-klein-blue)",
    );
    expect(writeText).not.toHaveBeenCalledWith("#002FA7");
    expect(noticeMessages().join("\n")).toContain(
      "Copied var(--palette-personal-klein-blue) (Klein blue)",
    );
  });

  it("contrast:true adds a contrast pill per card", () => {
    const el = render("contrast: true\npalettes: [personal]");
    const pills = el.querySelectorAll(".cpm-view-contrast");
    expect(pills).toHaveLength(2);
    for (const row of pills) {
      const chips = row.querySelectorAll(".cpm-contrast-pill");
      expect(chips).toHaveLength(2);
      expect(chips[0].textContent).toMatch(/^W \d+\.\d (AAA|AA|AA Large|Fail)$/);
      expect(chips[1].textContent).toMatch(/^B \d+\.\d (AAA|AA|AA Large|Fail)$/);
    }
    // Paper white is certain: 1.0 on white, 21.0 on black.
    const paperChips = pills[1].querySelectorAll(".cpm-contrast-pill");
    expect(paperChips[0].textContent).toBe("W 1.0 Fail");
    expect(paperChips[1].textContent).toBe("B 21.0 AAA");
    const kleinChips = pills[0].querySelectorAll(".cpm-contrast-pill");
    expect(kleinChips[0].textContent).toMatch(/^W \d+\.\d AAA$/);
    expect(kleinChips[1].textContent).toMatch(/^B \d+\.\d Fail$/);
  });

  it("no contrast pill by default", () => {
    const el = render("palettes: [personal]");
    expect(el.querySelector(".cpm-view-contrast")).toBeNull();
  });

  it("layout strip renders segments with title, caption and hex copy on click", async () => {
    const writeText = installClipboard();
    const el = render("layout: strip\npalettes: [personal]");
    const strip = el.querySelector(".cpm-view-strip");
    expect(strip).not.toBeNull();
    expect(el.querySelector(".cpm-view-grid")).toBeNull();
    expect(el.querySelector(".cpm-view-swatch")).toBeNull();

    const segments =
      strip!.querySelectorAll<HTMLButtonElement>(".cpm-strip-segment");
    expect(segments).toHaveLength(2);
    const first = segments[0];
    expect(first.type).toBe("button");
    expect(first.title).toBe(
      "Klein blue · #002FA7 · --palette-personal-klein-blue",
    );
    expect(first.getAttribute("aria-label")).toBe(first.title);
    expect(first.dataset.hex).toBe("#002FA7");
    const fill = first.querySelector<HTMLElement>(".cpm-strip-fill");
    expect(fill).not.toBeNull();
    expect(fill!.style.background).toContain(
      "var(--palette-personal-klein-blue, #002FA7)",
    );
    const caption = first.querySelector(".cpm-strip-caption");
    expect(caption).not.toBeNull();
    expect(caption!.textContent).toContain("Klein blue");
    expect(caption!.textContent).toContain("#002FA7");

    first.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    expect(writeText).toHaveBeenCalledWith("#002FA7");
    expect(noticeMessages().join("\n")).toContain("Copied #002FA7 (Klein blue)");
  });

  it("layout strip with contrast:true annotates segment titles", () => {
    const el = render("layout: strip\ncontrast: true\npalettes: [personal]");
    const segment = el.querySelector<HTMLElement>(".cpm-strip-segment");
    expect(segment).not.toBeNull();
    expect(segment!.title).toMatch(/W [\d.]+ (AAA|AA|AA Large|Fail)/);
    expect(segment!.title).toMatch(/B [\d.]+ (AAA|AA|AA Large|Fail)/);
  });

  it("strip context menu offers Copy hex and Copy CSS variable", async () => {
    const writeText = installClipboard();
    const el = render("layout: strip\npalettes: [personal]");
    const segment = el.querySelector<HTMLElement>(".cpm-strip-segment");
    expect(segment).not.toBeNull();

    const mockMenu = Menu as unknown as {
      lastShown: { items: Array<{ title: string; _fn?: () => void }> } | null;
    };
    mockMenu.lastShown = null;
    segment!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
    expect(mockMenu.lastShown).not.toBeNull();
    const items = mockMenu.lastShown!.items;
    const titles = items.map((i) => i.title);
    expect(titles).toContain("Copy hex (#002FA7)");
    expect(titles).toContain(
      "Copy CSS variable (var(--palette-personal-klein-blue))",
    );
    const varItem = items.find((i) =>
      i.title.includes("Copy CSS variable"),
    );
    varItem?._fn?.();
    await flush();
    expect(writeText).toHaveBeenCalledWith(
      "var(--palette-personal-klein-blue)",
    );
  });

  it("cards context menu still offers Copy hex and Copy CSS variable", () => {
    const el = render("palettes: [personal]");
    const swatch = el.querySelector<HTMLElement>(".cpm-view-swatch");
    expect(swatch).not.toBeNull();
    const mockMenu = Menu as unknown as {
      lastShown: { items: Array<{ title: string }> } | null;
    };
    mockMenu.lastShown = null;
    swatch!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
    expect(mockMenu.lastShown).not.toBeNull();
    const items = mockMenu.lastShown!.items;
    const titles = items.map((i) => i.title);
    expect(titles).toContain("Copy hex (#002FA7)");
    expect(titles).toContain(
      "Copy CSS variable (var(--palette-personal-klein-blue))",
    );
  });

  it("shows an error block for an invalid layout", () => {
    const el = render("layout: grid\npalettes: [personal]");
    const errorEl = el.querySelector(".cpm-error");
    expect(errorEl).not.toBeNull();
    expect(errorEl!.textContent).toContain("Invalid palette-view block");
    expect(el.querySelector(".cpm-view-swatch")).toBeNull();
    expect(el.querySelector(".cpm-view-strip")).toBeNull();
  });
});
