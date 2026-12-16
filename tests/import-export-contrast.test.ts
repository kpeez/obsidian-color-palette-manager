import { describe, expect, it } from "vitest";
import {
  bestTextContrast,
  contrastRatio,
  relativeLuminance,
  wcagGrade,
} from "../src/contrast";
import {
  exportAsCss,
  exportAsDesignTokens,
  exportAsExcalidrawPalette,
  exportAsPythonDict,
} from "../src/exporters";
import { detectImportFormat, parsePaletteImport } from "../src/importers";
import type { PaletteSnapshot } from "../src/palettes";

describe("contrast", () => {
  it("luminance of black is 0 and white is 1", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#FFFFFF")).toBeCloseTo(1, 10);
  });

  it("luminance uses linearized channels and accepts 3-digit hex", () => {
    expect(relativeLuminance("#FF0000")).toBeCloseTo(0.2126, 10);
    expect(relativeLuminance("#fff")).toBeCloseTo(1, 10);
    expect(relativeLuminance("#000")).toBe(0);
  });

  it("contrast ratio black/white is 21 and symmetric", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 8);
    expect(contrastRatio("#FFFFFF", "#000000")).toBeCloseTo(21, 8);
    expect(contrastRatio("#002FA7", "#002FA7")).toBeCloseTo(1, 10);
  });

  it("wcagGrade boundaries", () => {
    expect(wcagGrade(7)).toBe("AAA");
    expect(wcagGrade(21)).toBe("AAA");
    expect(wcagGrade(6.999)).toBe("AA");
    expect(wcagGrade(4.5)).toBe("AA");
    expect(wcagGrade(4.499)).toBe("AA Large");
    expect(wcagGrade(3.0)).toBe("AA Large");
    expect(wcagGrade(2.9)).toBe("Fail");
    expect(wcagGrade(1)).toBe("Fail");
  });

  it("bestTextContrast on white", () => {
    const result = bestTextContrast("#FFFFFF");
    expect(result.onWhite).toBeCloseTo(1, 8);
    expect(result.onBlack).toBeCloseTo(21, 8);
    expect(result.bestOn).toBe("black");
    expect(result.bestRatio).toBeCloseTo(21, 8);
    expect(result.grade).toBe("AAA");
  });

  it("bestTextContrast on black", () => {
    const result = bestTextContrast("#000000");
    expect(result.onWhite).toBeCloseTo(21, 8);
    expect(result.onBlack).toBeCloseTo(1, 8);
    expect(result.bestOn).toBe("white");
    expect(result.bestRatio).toBeCloseTo(21, 8);
    expect(result.grade).toBe("AAA");
  });

  it("bestTextContrast on a mid color picks the stronger side", () => {
    const result = bestTextContrast("#777777");
    expect(result.bestOn).toBe("black");
    expect(result.onBlack).toBeGreaterThan(result.onWhite);
    expect(result.bestRatio).toBeCloseTo(result.onBlack, 10);
    expect(result.grade).toBe("AA");
    expect(result.onWhite).toBeGreaterThan(4);
    expect(result.onWhite).toBeLessThan(4.6);
  });

  it("rejects invalid hex", () => {
    expect(() => relativeLuminance("#002FA780")).toThrow();
    expect(() => contrastRatio("red", "#FFFFFF")).toThrow();
  });
});

describe("importers: coolors", () => {
  it("parses a coolors URL with /palette/", () => {
    const preview = parsePaletteImport(
      "https://coolors.co/palette/002fa7-7bc4c4-656ef2",
    );
    expect(preview.format).toBe("coolors");
    expect(preview.colors).toEqual([
      { id: "color-1", name: "Color 1", hex: "#002FA7" },
      { id: "color-2", name: "Color 2", hex: "#7BC4C4" },
      { id: "color-3", name: "Color 3", hex: "#656EF2" },
    ]);
    expect(preview.skippedLines).toBe(0);
    expect(preview.warnings).toEqual([]);
  });

  it("parses a coolors URL without /palette/ anywhere in the text", () => {
    const preview = parsePaletteImport(
      "See coolors.co/002fa7-ffffff for this palette",
    );
    expect(preview.format).toBe("coolors");
    expect(preview.colors.map((c) => c.hex)).toEqual(["#002FA7", "#FFFFFF"]);
    expect(preview.colors.map((c) => c.id)).toEqual(["color-1", "color-2"]);
  });

  it("makes coolors ids unique against existing ids", () => {
    const preview = parsePaletteImport("coolors.co/002fa7-ffffff", new Set(["color-1"]));
    expect(preview.colors.map((c) => c.id)).toEqual(["color-1-2", "color-2"]);
  });

  it("JSON containing a coolors URL is parsed as JSON, not coolors", () => {
    const preview = parsePaletteImport(
      JSON.stringify({
        source: "https://coolors.co/002fa7-ffffff",
        name: "Klein blue",
        hex: "#002FA7",
      }),
    );
    expect(preview.format).toBe("json");
    expect(preview.colors).toHaveLength(1);
    expect(preview.colors[0].hex).toBe("#002FA7");
    expect(preview.colors[0].name).toBe("Klein blue");
  });

  it("malformed CSS hex tokens are rejected, not truncated", () => {
    const preview = parsePaletteImport(
      ":root { --bad-one: #abcxyz; --bad-two: #1234567; --good: #112233; }",
    );
    expect(preview.format).toBe("css");
    expect(preview.colors.map((c) => c.hex)).toEqual(["#112233"]);
    expect(preview.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it("commented-out CSS declarations are ignored", () => {
    const preview = parsePaletteImport(
      "/* --old: #FF0000; */\n:root { --live: #00FF00; }",
    );
    expect(preview.colors.map((c) => c.hex)).toEqual(["#00FF00"]);
  });

  it("lookalike coolors domains are not treated as coolors", () => {
    const preview = parsePaletteImport("notcoolors.co/002fa7-ffffff");
    expect(preview.format).not.toBe("coolors");
  });

  it("title-case English words ending a line are not bare hex colors", () => {
    const preview = parsePaletteImport("The building Facade\nPaint the Decade");
    expect(preview.colors).toHaveLength(0);
  });

  it("JSON containing a CSS-like string is parsed as JSON, not css", () => {
    const preview = parsePaletteImport(
      JSON.stringify({ note: "--color-red: #FF0000", hex: "#00FF00" }),
    );
    expect(preview.format).toBe("json");
    expect(preview.colors.map((c) => c.hex)).toEqual(["#00FF00"]);
  });
});

describe("importers: css custom properties", () => {
  it("strips prefixes, humanizes names, expands 3-digit hex", () => {
    const preview = parsePaletteImport(
      [
        ":root {",
        "  --ds-color-chicago-45: #a1b2c3;",
        "  --color-klein-blue: #002FA7;",
        "  --palette-plotly-purple: #656ef2;",
        "  --accent: #abc;",
        "}",
      ].join("\n"),
    );
    expect(preview.format).toBe("css");
    expect(preview.colors).toEqual([
      { id: "chicago-45", name: "Chicago 45", hex: "#A1B2C3" },
      { id: "klein-blue", name: "Klein Blue", hex: "#002FA7" },
      { id: "plotly-purple", name: "Plotly Purple", hex: "#656EF2" },
      { id: "accent", name: "Accent", hex: "#AABBCC" },
    ]);
  });

  it("strips only one prefix and deduplicates ids", () => {
    const preview = parsePaletteImport(
      "--color-color-red: #FF0000;\n--ds-color-red: #00FF00;\n--color-red: #0000FF;",
    );
    expect(preview.format).toBe("css");
    expect(preview.colors.map((c) => c.id)).toEqual([
      "color-red",
      "red",
      "red-2",
    ]);
    expect(preview.colors[0].name).toBe("Color Red");
  });

  it("skips 8-digit CSS values with a warning", () => {
    const preview = parsePaletteImport(
      "--good: #002FA7;\n--bad: #002FA780;",
    );
    expect(preview.format).toBe("css");
    expect(preview.colors).toEqual([
      { id: "good", name: "Good", hex: "#002FA7" },
    ]);
    expect(preview.warnings).toHaveLength(1);
    expect(preview.warnings[0]).toContain("--bad");
    expect(preview.warnings[0]).toContain("#002FA780");
  });
});

describe("importers: json", () => {
  it("parses a flat map", () => {
    const preview = parsePaletteImport(
      JSON.stringify({ "Klein blue": "#002FA7", "Plotly purple": "#656ef2" }),
    );
    expect(preview.format).toBe("json");
    expect(preview.colors).toEqual([
      { id: "klein-blue", name: "Klein blue", hex: "#002FA7" },
      { id: "plotly-purple", name: "Plotly purple", hex: "#656EF2" },
    ]);
  });

  it("walks nested DTCG groups and honours $description", () => {
    const preview = parsePaletteImport(
      JSON.stringify({
        brand: {
          red: { $value: "#e3120b", $type: "color" },
          blue: { $value: "#002FA7", $description: "Klein Blue" },
        },
        plain: { value: "#7BC4C4" },
      }),
    );
    expect(preview.format).toBe("json");
    expect(preview.colors).toEqual([
      { id: "brand-red", name: "brand red", hex: "#E3120B" },
      { id: "klein-blue", name: "Klein Blue", hex: "#002FA7" },
      { id: "plain", name: "plain", hex: "#7BC4C4" },
    ]);
  });

  it("parses an array of {name, hex} and {name, value} objects", () => {
    const preview = parsePaletteImport(
      JSON.stringify([
        { name: "Klein blue", hex: "#002FA7" },
        { name: "Aqua", value: "#7bc4c4" },
      ]),
    );
    expect(preview.format).toBe("json");
    expect(preview.colors).toEqual([
      { id: "klein-blue", name: "Klein blue", hex: "#002FA7" },
      { id: "aqua", name: "Aqua", hex: "#7BC4C4" },
    ]);
  });

  it("parses an array of hex strings with default names", () => {
    const preview = parsePaletteImport(JSON.stringify(["#002FA7", "abcdef"]));
    expect(preview.format).toBe("json");
    expect(preview.colors).toEqual([
      { id: "color-1", name: "Color 1", hex: "#002FA7" },
      { id: "color-2", name: "Color 2", hex: "#ABCDEF" },
    ]);
  });

  it("returns json format with a warning when no colors are found", () => {
    const preview = parsePaletteImport(JSON.stringify({ foo: "bar" }));
    expect(preview.format).toBe("json");
    expect(preview.colors).toEqual([]);
    expect(preview.warnings.join(" ")).toContain("No colors");
  });

  it("falls through to list parsing when JSON fails, keeping the warning", () => {
    const preview = parsePaletteImport("{not valid json #002FA7");
    expect(preview.format).toBe("list");
    expect(preview.colors).toHaveLength(1);
    expect(preview.colors[0].hex).toBe("#002FA7");
    expect(preview.warnings.join(" ")).toContain("JSON parse failed");
  });
});

describe("importers: plain list", () => {
  it("parses the documented line shapes", () => {
    const preview = parsePaletteImport(
      [
        "- Klein blue: 002FA7",
        "Plotly purple: #656ef2",
        "- 2027: Aqua Blue: 7BC4C4",
        "#002FA7",
      ].join("\n"),
    );
    expect(preview.format).toBe("list");
    expect(preview.colors).toEqual([
      { id: "klein-blue", name: "Klein blue", hex: "#002FA7" },
      { id: "plotly-purple", name: "Plotly purple", hex: "#656EF2" },
      { id: "c-2027-aqua-blue", name: "2027: Aqua Blue", hex: "#7BC4C4" },
      { id: "color-4", name: "Color 4", hex: "#002FA7" },
    ]);
    expect(preview.skippedLines).toBe(0);
  });

  it("counts non-empty lines without hex as skipped and ignores blank lines", () => {
    const preview = parsePaletteImport(
      "Some heading\n\n- Klein blue: #002FA7\n\nTrailing prose",
    );
    expect(preview.format).toBe("list");
    expect(preview.colors).toHaveLength(1);
    expect(preview.skippedLines).toBe(2);
  });

  it("skips 8-digit hex with a warning", () => {
    const preview = parsePaletteImport(
      "- Alpha: #002FA780\n- Klein blue: #002FA7",
    );
    expect(preview.format).toBe("list");
    expect(preview.colors).toEqual([
      { id: "klein-blue", name: "Klein blue", hex: "#002FA7" },
    ]);
    expect(preview.skippedLines).toBe(1);
    expect(preview.warnings).toHaveLength(1);
    expect(preview.warnings[0]).toContain("#002FA780");
  });

  it("does not treat a plain word ending a line as a bare hex", () => {
    const preview = parsePaletteImport(
      "Please paint the facade\n- Klein blue: #002FA7",
    );
    expect(preview.colors).toHaveLength(1);
    expect(preview.skippedLines).toBe(1);
  });

  it("assigns a bare hex line a default name", () => {
    const preview = parsePaletteImport("#002FA7");
    expect(preview.format).toBe("list");
    expect(preview.colors).toEqual([
      { id: "color-1", name: "Color 1", hex: "#002FA7" },
    ]);
  });
});

describe("importers: ids and empty input", () => {
  it("suffixes duplicate names and respects existing ids", () => {
    const preview = parsePaletteImport(
      "- Klein blue: #002FA7\n- Klein blue: #003FA7\n- Klein blue: #004FA7",
      new Set(["klein-blue"]),
    );
    expect(preview.colors.map((c) => c.id)).toEqual([
      "klein-blue-2",
      "klein-blue-3",
      "klein-blue-4",
    ]);
  });

  it("empty and whitespace input is unknown with nothing skipped", () => {
    expect(parsePaletteImport("")).toEqual({
      format: "unknown",
      colors: [],
      skippedLines: 0,
      warnings: [],
    });
    expect(parsePaletteImport("  \n\t\n")).toEqual({
      format: "unknown",
      colors: [],
      skippedLines: 0,
      warnings: [],
    });
  });

  it("detectImportFormat mirrors parsePaletteImport", () => {
    expect(detectImportFormat("coolors.co/002fa7-ffffff")).toBe("coolors");
    expect(detectImportFormat("--color-red: #FF0000;")).toBe("css");
    expect(detectImportFormat('{"Red": "#FF0000"}')).toBe("json");
    expect(detectImportFormat("- Red: #FF0000")).toBe("list");
    expect(detectImportFormat("")).toBe("unknown");
    expect(detectImportFormat("no colors here")).toBe("unknown");
  });
});

const snapshot: PaletteSnapshot = {
  version: 1,
  palettes: [
    {
      id: "personal",
      name: "Personal",
      colors: [
        { id: "klein-blue", name: "Klein blue", hex: "#002FA7" },
        { id: "plotly-purple", name: "Plotly purple", hex: "#656EF2" },
      ],
    },
    {
      id: "eds",
      name: "EDS",
      colors: [
        { id: "aqua", name: "Aqua", hex: "#7BC4C4" },
        { id: "c-2027-aqua-blue", name: "2027: Aqua Blue", hex: "#7BC4C4" },
      ],
    },
  ],
};

describe("exporters: css", () => {
  it("groups variables per palette with comments", () => {
    expect(exportAsCss(snapshot)).toBe(
      [
        ":root {",
        "  /* Personal */",
        "  --palette-personal-klein-blue: #002FA7;",
        "  --palette-personal-plotly-purple: #656EF2;",
        "  /* EDS */",
        "  --palette-eds-aqua: #7BC4C4;",
        "  --palette-eds-c-2027-aqua-blue: #7BC4C4;",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("filters by palette ids and ignores unknown ids", () => {
    const css = exportAsCss(snapshot, ["eds", "does-not-exist"]);
    expect(css).toContain("/* EDS */");
    expect(css).toContain("--palette-eds-aqua: #7BC4C4;");
    expect(css).not.toContain("Personal");
    expect(css).not.toContain("klein-blue");
    expect(css.endsWith("\n")).toBe(true);
  });

  it("returns an empty :root block when there are no colors", () => {
    expect(exportAsCss({ version: 1, palettes: [] })).toBe(":root {\n}\n");
    expect(exportAsCss(snapshot, [])).toBe(":root {\n}\n");
    expect(exportAsCss(snapshot, ["nope"])).toBe(":root {\n}\n");
  });
});

describe("exporters: excalidraw palette", () => {
  const manyColors: PaletteSnapshot = {
    version: 1,
    palettes: [
      {
        id: "many",
        name: "Many",
        colors: [
          "#000001",
          "#000002",
          "#000003",
          "#000004",
          "#000005",
          "#000006",
          "#000007",
        ].map((hex, i) => ({ id: `c${i + 1}`, name: `Color ${i + 1}`, hex })),
      },
    ],
  };

  it("emits topPicks (first five) and palette rows of five", () => {
    const parsed = JSON.parse(exportAsExcalidrawPalette(manyColors)) as {
      type: string;
      topPicks: string[];
      palette: string[][];
    };
    expect(parsed.type).toBe("excalidraw-palette");
    expect(parsed.topPicks).toEqual([
      "#000001",
      "#000002",
      "#000003",
      "#000004",
      "#000005",
    ]);
    expect(parsed.palette).toEqual([
      ["#000001", "#000002", "#000003", "#000004", "#000005"],
      ["#000006", "#000007"],
    ]);
  });

  it("combines selected palettes in order and ends with a newline", () => {
    const out = exportAsExcalidrawPalette(snapshot, ["personal"]);
    const parsed = JSON.parse(out) as {
      topPicks: string[];
      palette: string[][];
    };
    expect(parsed.topPicks).toEqual(["#002FA7", "#656EF2"]);
    expect(parsed.palette).toEqual([["#002FA7", "#656EF2"]]);
    expect(out.endsWith("\n")).toBe(true);
    expect(out).toContain('\n  "topPicks"');
  });

  it("emits empty topPicks and palette for no colors", () => {
    const parsed = JSON.parse(
      exportAsExcalidrawPalette({ version: 1, palettes: [] }),
    ) as { topPicks: string[]; palette: string[][] };
    expect(parsed.topPicks).toEqual([]);
    expect(parsed.palette).toEqual([]);
  });
});

describe("exporters: design tokens", () => {
  it("emits DTCG-shaped tokens grouped by palette and color id", () => {
    const out = exportAsDesignTokens(snapshot, ["personal"]);
    expect(out.endsWith("\n")).toBe(true);
    expect(JSON.parse(out)).toEqual({
      personal: {
        "klein-blue": {
          $type: "color",
          $value: "#002FA7",
          $description: "Klein blue",
        },
        "plotly-purple": {
          $type: "color",
          $value: "#656EF2",
          $description: "Plotly purple",
        },
      },
    });
  });

  it("exports all palettes when ids are omitted", () => {
    const parsed = JSON.parse(exportAsDesignTokens(snapshot)) as Record<
      string,
      Record<string, unknown>
    >;
    expect(Object.keys(parsed)).toEqual(["personal", "eds"]);
  });
});

describe("exporters: python dict", () => {
  it("emits a valid-looking PALETTES dict with JSON quoting", () => {
    expect(exportAsPythonDict(snapshot, ["personal"])).toBe(
      [
        "PALETTES = {",
        '    "personal": {',
        '        "klein-blue": "#002FA7",',
        '        "plotly-purple": "#656EF2",',
        "    },",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("exports all palettes and handles the empty case", () => {
    const out = exportAsPythonDict(snapshot);
    expect(out).toContain('"eds": {');
    expect(out).toContain('"c-2027-aqua-blue": "#7BC4C4",');
    expect(out.endsWith("\n")).toBe(true);
    expect(exportAsPythonDict({ version: 1, palettes: [] })).toBe(
      "PALETTES = {\n}\n",
    );
  });
});
