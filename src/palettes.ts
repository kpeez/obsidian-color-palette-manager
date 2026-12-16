import {
  Scalar,
  YAMLMap,
  YAMLSeq,
  isMap,
  isSeq,
  parseDocument,
} from "yaml";
import type { Document } from "yaml";

export interface ColorEntry {
  id: string;
  name: string;
  hex: string;
}

export interface Palette {
  id: string;
  name: string;
  url?: string;
  colors: ColorEntry[];
}

export interface PaletteSnapshot {
  version: number;
  palettes: Palette[];
}

export type ColorDraft = ColorEntry;
export type PaletteDraft = PaletteSnapshot;

export type ParseOutcome =
  | { ok: true; snapshot: PaletteSnapshot }
  | { ok: false; issues: string[] };

export const ID_PATTERN = /^[a-z][a-z0-9-]*$/;

export function slugifyId(label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  if (!slug) return "item";
  if (/^[0-9]/.test(slug)) return `c-${slug}`;
  return slug;
}

export function cssVarFor(paletteId: string, colorId: string): string {
  return `--palette-${paletteId}-${colorId}`;
}

export function normalizeHex(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error('Quote hex values in YAML (e.g. "#576E79")');
  }
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{8}$/.test(trimmed) || /^#[0-9a-fA-F]{4}$/.test(trimmed)) {
    throw new Error(
      `${trimmed}: v1 supports opaque 6-digit hex colors only`,
    );
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  throw new Error(
    `Invalid hex "${value}": expected #RGB or #RRGGBB (Quote hex values in YAML (e.g. "#576E79"))`,
  );
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parsePalettesYaml(source: string): ParseOutcome {
  const issues: string[] = [];
  if (!source || !source.trim()) {
    return { ok: false, issues: ["palettes.yaml is empty"] };
  }
  let doc: Document;
  try {
    doc = parseDocument(source);
  } catch (e) {
    return { ok: false, issues: [`YAML parse error: ${(e as Error).message}`] };
  }
  if (doc.errors.length > 0) {
    return {
      ok: false,
      issues: doc.errors.map((err) => `YAML parse error: ${err.message}`),
    };
  }
  const data = doc.toJS() as unknown;
  if (!isPlainObject(data)) {
    return { ok: false, issues: ["Top level must be a mapping with version and palettes"] };
  }
  if (data.version !== 1) {
    issues.push(`version must be 1 (got ${JSON.stringify(data.version)})`);
  }
  if (!Array.isArray(data.palettes)) {
    issues.push("palettes must be a list");
    return { ok: false, issues };
  }

  const palettes: Palette[] = [];
  const seenPaletteIds = new Set<string>();
  const seenCssVars = new Set<string>();

  data.palettes.forEach((rawPalette, pi) => {
    const pLabel = isPlainObject(rawPalette) && typeof rawPalette.id === "string"
      ? `palette "${rawPalette.id}"`
      : `palettes[${pi}]`;
    if (!isPlainObject(rawPalette)) {
      issues.push(`${pLabel}: must be a mapping`);
      return;
    }
    const id = rawPalette.id;
    const name = rawPalette.name;
    const url = rawPalette.url;
    let idOk = true;
    if (typeof id !== "string" || !ID_PATTERN.test(id)) {
      issues.push(`${pLabel}: id must match ${ID_PATTERN} (got ${JSON.stringify(id)})`);
      idOk = false;
    } else if (seenPaletteIds.has(id)) {
      issues.push(`Duplicate palette id "${id}"`);
      idOk = false;
    }
    if (typeof name !== "string" || !name.trim()) {
      issues.push(`${pLabel}: name must be a non-empty string`);
    }
    if (url !== undefined && (typeof url !== "string" || !url.trim())) {
      issues.push(`${pLabel}: url must be a non-empty string when present`);
    } else if (typeof url === "string" && url.trim()) {
      try {
        const parsed = new URL(url.trim());
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          issues.push(`${pLabel}: url must use http or https (got ${url.trim()})`);
        }
      } catch {
        issues.push(`${pLabel}: url is not a valid URL (got ${url.trim()})`);
      }
    }
    if (!Array.isArray(rawPalette.colors)) {
      issues.push(`${pLabel}: colors must be a list`);
      return;
    }
    if (idOk && typeof id === "string") seenPaletteIds.add(id);

    const colors: ColorEntry[] = [];
    const seenColorIds = new Set<string>();
    rawPalette.colors.forEach((rawColor: unknown, ci: number) => {
      const cLabel =
        isPlainObject(rawColor) && typeof rawColor.id === "string"
          ? `${pLabel} color "${rawColor.id}"`
          : `${pLabel} colors[${ci}]`;
      if (!isPlainObject(rawColor)) {
        issues.push(`${cLabel}: must be a mapping`);
        return;
      }
      const cid = rawColor.id;
      const cname = rawColor.name;
      let cidOk = true;
      if (typeof cid !== "string" || !ID_PATTERN.test(cid)) {
        issues.push(`${cLabel}: id must match ${ID_PATTERN} (got ${JSON.stringify(cid)})`);
        cidOk = false;
      } else if (seenColorIds.has(cid)) {
        issues.push(`${pLabel}: duplicate color id "${cid}"`);
        cidOk = false;
      }
      if (typeof cname !== "string" || !cname.trim()) {
        issues.push(`${cLabel}: name must be a non-empty string`);
      }
      let hex: string | null = null;
      try {
        hex = normalizeHex(rawColor.hex);
      } catch (e) {
        issues.push(`${cLabel}: ${(e as Error).message}`);
      }
      if (cidOk && typeof cid === "string") seenColorIds.add(cid);
      if (cidOk && hex && typeof id === "string") {
        const cssVar = cssVarFor(id, cid as string);
        if (seenCssVars.has(cssVar)) {
          issues.push(`Duplicate CSS variable "${cssVar}"`);
        } else {
          seenCssVars.add(cssVar);
        }
      }
      if (
        typeof cid === "string" &&
        typeof cname === "string" &&
        hex
      ) {
        colors.push({ id: cid, name: cname, hex });
      }
    });

    if (typeof id === "string" && typeof name === "string") {
      const palette: Palette = { id, name, colors };
      if (typeof url === "string" && url.trim()) palette.url = url.trim();
      palettes.push(palette);
    }
  });

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, snapshot: { version: 1, palettes } };
}

export function compileCssVars(snapshot: PaletteSnapshot): string {
  const lines: string[] = [];
  for (const palette of snapshot.palettes) {
    for (const color of palette.colors) {
      lines.push(`  ${cssVarFor(palette.id, color.id)}: ${color.hex};`);
    }
  }
  if (lines.length === 0) return ":root {\n}\n";
  return `:root {\n${lines.join("\n")}\n}\n`;
}

function quotedScalar(value: string): Scalar {
  const scalar = new Scalar(value);
  scalar.type = Scalar.QUOTE_DOUBLE;
  return scalar;
}

function nodeId(node: unknown): string | null {
  if (isMap(node)) {
    const v = node.get("id");
    return typeof v === "string" ? v : null;
  }
  return null;
}

function findById(seq: YAMLSeq, id: string): YAMLMap | null {
  for (const item of seq.items) {
    if (nodeId(item) === id && isMap(item)) return item;
  }
  return null;
}

function buildColorNode(
  existing: YAMLMap | null,
  color: ColorDraft,
): YAMLMap {
  const map = existing ?? new YAMLMap();
  const hex = normalizeHex(color.hex);
  map.set("id", color.id);
  map.set("name", color.name);
  const existingHex = map.get("hex", true);
  if (existingHex instanceof Scalar) {
    // Mutate in place so comments on the hex scalar survive.
    existingHex.value = hex;
    existingHex.type = Scalar.QUOTE_DOUBLE;
  } else {
    map.set("hex", quotedScalar(hex));
  }
  return map;
}

function buildPaletteNode(existing: YAMLMap | null, palette: Palette): YAMLMap {
  const map = existing ?? new YAMLMap();
  // Rebuild colors first so ordering follows the draft.
  const existingColorsSeq =
    existing && isSeq(existing.get("colors", true))
      ? (existing.get("colors", true) as unknown as YAMLSeq)
      : null;
  const colorSeq = existingColorsSeq ?? new YAMLSeq();
  colorSeq.items = palette.colors.map((color) => {
    const existingColor = existingColorsSeq
      ? findById(existingColorsSeq, color.id)
      : null;
    return buildColorNode(existingColor, color);
  });
  map.set("id", palette.id);
  map.set("name", palette.name);
  if (palette.url) {
    map.set("url", palette.url);
  } else if (map.has("url")) {
    map.delete("url");
  }
  map.set("colors", colorSeq);
  return map;
}

export function updateYamlDocument(
  previousSource: string,
  nextDraft: PaletteDraft,
): string {
  let doc: Document;
  try {
    doc = parseDocument(previousSource ?? "");
  } catch {
    doc = parseDocument("");
  }
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    // Start clean if the previous source was not a usable mapping.
    if (!isMap(doc.contents)) {
      doc = parseDocument("version: 1\npalettes: []\n");
    }
  }

  const contents = doc.contents as YAMLMap;
  contents.set("version", 1);

  const existingSeq =
    contents.get("palettes", true) instanceof YAMLSeq
      ? (contents.get("palettes", true) as unknown as YAMLSeq)
      : null;
  const seq = existingSeq ?? new YAMLSeq();
  seq.items = nextDraft.palettes.map((palette) => {
    const existing = existingSeq ? findById(existingSeq, palette.id) : null;
    return buildPaletteNode(existing, palette);
  });
  contents.set("palettes", seq);

  const out = doc.toString();
  const outcome = parsePalettesYaml(out);
  if (!outcome.ok) {
    throw new Error(
      `Updated YAML failed validation: ${outcome.issues.join("; ")}`,
    );
  }
  return out;
}

export function parsePaletteViewQuery(source: string): {
  paletteIds: string[] | null;
  layout: "cards" | "strip";
  contrast: boolean;
  error?: string;
} {
  const trimmed = (source ?? "").trim();
  if (!trimmed) return { paletteIds: null, layout: "cards", contrast: false };
  let doc: Document;
  try {
    doc = parseDocument(trimmed);
  } catch (e) {
    return { paletteIds: null, layout: "cards", contrast: false, error: `YAML parse error: ${(e as Error).message}` };
  }
  if (doc.errors.length > 0) {
    return {
      paletteIds: null,
      layout: "cards",
      contrast: false,
      error: `YAML parse error: ${doc.errors[0].message}`,
    };
  }
  const data = doc.toJS() as unknown;
  if (data === null || data === undefined) return { paletteIds: null, layout: "cards", contrast: false };
  if (!isPlainObject(data)) {
    return { paletteIds: null, layout: "cards", contrast: false, error: "palette-view block must be empty or a mapping with a palettes list" };
  }
  let layout: "cards" | "strip" = "cards";
  if (data.layout !== undefined && data.layout !== null) {
    if (data.layout !== "cards" && data.layout !== "strip") {
      return { paletteIds: null, layout: "cards", contrast: false, error: 'layout must be "cards" or "strip"' };
    }
    layout = data.layout;
  }
  let contrast = false;
  if (data.contrast !== undefined && data.contrast !== null) {
    if (typeof data.contrast !== "boolean") {
      return { paletteIds: null, layout, contrast: false, error: "contrast must be a boolean" };
    }
    contrast = data.contrast;
  }
  const raw = data.palettes;
  if (raw === undefined || raw === null) return { paletteIds: null, layout, contrast };
  if (typeof raw === "string") return { paletteIds: [raw], layout, contrast };
  if (!Array.isArray(raw)) {
    return { paletteIds: null, layout, contrast, error: "palettes must be a list of palette ids" };
  }
  const ids: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      return { paletteIds: null, layout, contrast, error: "palettes must be a list of palette ids" };
    }
    ids.push(entry);
  }
  return { paletteIds: ids, layout, contrast };
}

export function cloneSnapshot(snapshot: PaletteSnapshot): PaletteSnapshot {
  return {
    version: snapshot.version,
    palettes: snapshot.palettes.map((p) => ({
      ...p,
      colors: p.colors.map((c) => ({ ...c })),
    })),
  };
}

export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  let candidate = slugifyId(base);
  if (!taken.has(candidate)) return candidate;
  let n = 2;
  while (taken.has(`${candidate}-${n}`)) n++;
  return `${candidate}-${n}`;
}
