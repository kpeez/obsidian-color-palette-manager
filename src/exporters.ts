import type { Palette, PaletteSnapshot } from "./palettes";
import { cssVarFor } from "./palettes";

function selectPalettes(
  snapshot: PaletteSnapshot,
  paletteIds?: string[] | null,
): Palette[] {
  if (paletteIds === null || paletteIds === undefined) {
    return snapshot.palettes;
  }
  const wanted = new Set(paletteIds);
  return snapshot.palettes.filter((palette) => wanted.has(palette.id));
}

export function exportAsCss(
  snapshot: PaletteSnapshot,
  paletteIds?: string[] | null,
): string {
  const palettes = selectPalettes(snapshot, paletteIds);
  const totalColors = palettes.reduce(
    (sum, palette) => sum + palette.colors.length,
    0,
  );
  if (totalColors === 0) return ":root {\n}\n";

  const lines: string[] = [":root {"];
  for (const palette of palettes) {
    if (palette.colors.length === 0) continue;
    const commentName = palette.name.replace(/\*\//g, "* /");
    lines.push(`  /* ${commentName} */`);
    for (const color of palette.colors) {
      lines.push(`  ${cssVarFor(palette.id, color.id)}: ${color.hex};`);
    }
  }
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

export function exportAsExcalidrawPalette(
  snapshot: PaletteSnapshot,
  paletteIds?: string[] | null,
): string {
  const palettes = selectPalettes(snapshot, paletteIds);
  const hexes: string[] = [];
  for (const palette of palettes) {
    for (const color of palette.colors) hexes.push(color.hex);
  }
  const paletteRows: string[][] = [];
  for (let i = 0; i < hexes.length; i += 5) {
    paletteRows.push(hexes.slice(i, i + 5));
  }
  const obj = {
    type: "excalidraw-palette",
    topPicks: hexes.slice(0, 5),
    palette: paletteRows,
  };
  return `${JSON.stringify(obj, null, 2)}\n`;
}

export function exportAsDesignTokens(
  snapshot: PaletteSnapshot,
  paletteIds?: string[] | null,
): string {
  const palettes = selectPalettes(snapshot, paletteIds);
  type DesignTokenEntry = { $type: string; $value: string; $description: string };
  type DesignTokenGroup = Record<string, DesignTokenEntry>;
  const obj = Object.create(null) as Record<string, DesignTokenGroup>;
  for (const palette of palettes) {
    const group = Object.create(null) as DesignTokenGroup;
    for (const color of palette.colors) {
      group[color.id] = {
        $type: "color",
        $value: color.hex,
        $description: color.name,
      };
    }
    obj[palette.id] = group;
  }
  return `${JSON.stringify(obj, null, 2)}\n`;
}

export function exportAsPythonDict(
  snapshot: PaletteSnapshot,
  paletteIds?: string[] | null,
): string {
  const palettes = selectPalettes(snapshot, paletteIds);
  const lines: string[] = ["PALETTES = {"];
  for (const palette of palettes) {
    lines.push(`    ${JSON.stringify(palette.id)}: {`);
    for (const color of palette.colors) {
      lines.push(
        `        ${JSON.stringify(color.id)}: ${JSON.stringify(color.hex)},`,
      );
    }
    lines.push("    },");
  }
  lines.push("}");
  return `${lines.join("\n")}\n`;
}
