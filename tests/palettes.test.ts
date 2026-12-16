import { describe, expect, it } from "vitest";
import {
  compileCssVars,
  cssVarFor,
  normalizeHex,
  parsePaletteViewQuery,
  parsePalettesYaml,
  slugifyId,
  updateYamlDocument,
  uniqueId,
} from "../src/palettes";
import defaultsYaml from "../src/defaults.yaml";

describe("normalizeHex", () => {
  it("uppercases 6-digit", () => {
    expect(normalizeHex("#abcdef")).toBe("#ABCDEF");
  });
  it("expands 3-digit", () => {
    expect(normalizeHex("#abc")).toBe("#AABBCC");
  });
  it("rejects alpha", () => {
    expect(() => normalizeHex("#AABBCCDD")).toThrow(/opaque 6-digit/);
  });
  it("rejects non-string with quote message", () => {
    expect(() => normalizeHex(123)).toThrow(/Quote hex values/);
    expect(() => normalizeHex(null)).toThrow(/Quote hex values/);
  });
  it("rejects named colors", () => {
    expect(() => normalizeHex("red")).toThrow();
  });
});

describe("slugifyId", () => {
  it("slugifies", () => {
    expect(slugifyId("Klein Blue")).toBe("klein-blue");
    expect(slugifyId("  Pantone 2027 Aqua Blue ")).toBe("pantone-2027-aqua-blue");
    expect(slugifyId("2027 Aqua")).toBe("c-2027-aqua");
    expect(slugifyId("!!!")).toBe("item");
  });
  it("uniqueId increments", () => {
    expect(uniqueId("Blue", new Set(["blue"]))).toBe("blue-2");
  });
});

describe("parsePalettesYaml defaults", () => {
  const outcome = parsePalettesYaml(defaultsYaml);
  it("parses bundled defaults", () => {
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.snapshot.palettes.map((p) => p.id)).toEqual([
      "personal",
      "flexoki",
      "eds",
      "econ-2017",
    ]);
    const personal = outcome.snapshot.palettes[0];
    expect(personal.colors.find((c) => c.id === "klein-blue")?.hex).toBe("#002FA7");
    expect(personal.colors).toHaveLength(11);
    const flexoki = outcome.snapshot.palettes[1];
    expect(flexoki.url).toBe("https://stephango.com/flexoki");
    expect(flexoki.colors).toHaveLength(31);
    const eds = outcome.snapshot.palettes[2];
    expect(eds.colors.find((c) => c.id === "economist-red")?.hex).toBe("#E3120B");
    expect(eds.colors).toHaveLength(38);
    const econ = outcome.snapshot.palettes[3];
    expect(econ.colors).toHaveLength(14);
    expect(econ.colors.find((c) => c.id === "black")?.hex).toBe("#0C0C0C");
  });
  it("compileCssVars emits vars", () => {
    if (!outcome.ok) throw new Error("bad defaults");
    const css = compileCssVars(outcome.snapshot);
    expect(css).toContain("--palette-personal-klein-blue: #002FA7;");
    expect(css).toContain(cssVarFor("flexoki", "paper"));
    expect(css.startsWith(":root")).toBe(true);
    // total colors 11+31+38+14=94
    expect(css.match(/--palette-/g)).toHaveLength(94);
  });
});

describe("parsePalettesYaml validation", () => {
  it("rejects duplicate palette id", () => {
    const src = `version: 1\npalettes:\n  - id: a\n    name: A\n    colors: [{id: x, name: X, hex: "#111111"}]\n  - id: a\n    name: B\n    colors: [{id: y, name: Y, hex: "#222222"}]\n`;
    const o = parsePalettesYaml(src);
    expect(o.ok).toBe(false);
    if (!o.ok) expect(o.issues.join(" ")).toMatch(/Duplicate palette/);
  });
  it("rejects bad ids and alpha and unquoted hex", () => {
    const src = `version: 1\npalettes:\n  - id: Bad_ID\n    name: A\n    colors: [{id: x, name: X, hex: "#AABBCCDD"}]\n`;
    const o = parsePalettesYaml(src);
    expect(o.ok).toBe(false);
    if (!o.ok) {
      expect(o.issues.join(" ")).toMatch(/opaque 6-digit/);
    }
    const src2 = `version: 1\npalettes:\n  - id: a\n    name: A\n    colors:\n      - id: x\n        name: X\n        hex: 576E79\n`;
    const o2 = parsePalettesYaml(src2);
    expect(o2.ok).toBe(false);
    if (!o2.ok) expect(o2.issues.join(" ")).toMatch(/Quote hex values/);
  });
  it("normalizes #RGB in parse", () => {
    const src = `version: 1\npalettes:\n  - id: a\n    name: A\n    colors: [{id: x, name: X, hex: "#abc"}]\n`;
    const o = parsePalettesYaml(src);
    expect(o.ok).toBe(true);
    if (o.ok) expect(o.snapshot.palettes[0].colors[0].hex).toBe("#AABBCC");
  });
});

describe("updateYamlDocument", () => {
  it("preserves comments, double-quotes hex, reorders/updates", () => {
    const prev = `# top comment\nversion: 1 # inline\npalettes:\n  # personal comment\n  - id: personal\n    name: Personal picks\n    colors:\n      - id: klein-blue # kewl\n        name: Klein blue\n        hex: "#002FA7"\n`;
    const out = updateYamlDocument(prev, {
      version: 1,
      palettes: [
        {
          id: "personal",
          name: "My picks",
          colors: [
            { id: "klein-blue", name: "Klein blue", hex: "#002fa7" },
            { id: "new-red", name: "New Red", hex: "#FF0000" },
          ],
        },
      ],
    });
    expect(out).toContain("# top comment");
    expect(out).toContain('"#002FA7"');
    expect(out).toContain('"#FF0000"');
    expect(out).not.toContain("#002fa7");
    const parsed = parsePalettesYaml(out);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.snapshot.palettes[0].name).toBe("My picks");
      expect(parsed.snapshot.palettes[0].colors).toHaveLength(2);
    }
  });
  it("throws on invalid draft", () => {
    expect(() =>
      updateYamlDocument("version: 1\npalettes: []\n", {
        version: 1,
        palettes: [
          { id: "BAD", name: "X", colors: [{ id: "x", name: "X", hex: "#111111" }] },
        ],
      }),
    ).toThrow();
  });
});

describe("parsePaletteViewQuery", () => {
  it("empty means all", () => {
    expect(parsePaletteViewQuery("")).toEqual({ paletteIds: null, layout: "cards", contrast: false });
    expect(parsePaletteViewQuery("  \n")).toEqual({ paletteIds: null, layout: "cards", contrast: false });
  });
  it("parses list", () => {
    expect(parsePaletteViewQuery("palettes: [personal, eds]")).toEqual({
      paletteIds: ["personal", "eds"],
      layout: "cards",
      contrast: false,
    });
  });
  it("errors on bad yaml shape", () => {
    expect(parsePaletteViewQuery("palettes: 42").error).toBeTruthy();
  });
  it("parses layout and contrast", () => {
    expect(parsePaletteViewQuery("palettes: [a]\nlayout: strip\ncontrast: true")).toEqual({
      paletteIds: ["a"],
      layout: "strip",
      contrast: true,
    });
    expect(parsePaletteViewQuery("layout: bogus").error).toBeTruthy();
    expect(parsePaletteViewQuery("contrast: yesno").error).toBeTruthy();
    // YAML booleans: true/false only; string "true" is an error.
    expect(parsePaletteViewQuery('contrast: "true"').error).toBeTruthy();
  });
});
