import type { ColorEntry } from "./palettes";
import { normalizeHex, slugifyId, uniqueId } from "./palettes";

export type ImportFormat = "coolors" | "css" | "json" | "list" | "unknown";

export interface ImportPreview {
  format: ImportFormat;
  colors: ColorEntry[];
  skippedLines: number;
  warnings: string[];
}

interface CollectedColor {
  name: string;
  hexToken: string;
}

const VALID_HASH_HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const VALID_BARE_HEX = /^[0-9a-fA-F]{6}$/;
const HASH_HEX_ATTEMPT = /^#[0-9a-fA-F]+$/;

function tryNormalizeHexToken(token: string): string | null {
  const trimmed = token.trim();
  if (VALID_HASH_HEX.test(trimmed)) {
    try {
      return normalizeHex(trimmed);
    } catch {
      return null;
    }
  }
  if (VALID_BARE_HEX.test(trimmed)) {
    try {
      return normalizeHex(`#${trimmed}`);
    } catch {
      return null;
    }
  }
  return null;
}

function isValidHexString(value: unknown): value is string {
  return typeof value === "string" && tryNormalizeHexToken(value) !== null;
}

function looksLikeHexAttempt(value: string): boolean {
  const trimmed = value.trim();
  return HASH_HEX_ATTEMPT.test(trimmed);
}

function makeColor(
  name: string,
  hex: string,
  taken: Set<string>,
  baseId?: string,
): ColorEntry {
  const id = baseId
    ? uniqueId(baseId, taken)
    : uniqueId(slugifyId(name), taken);
  taken.add(id);
  return { id, name, hex };
}

function collectedToColors(
  collected: CollectedColor[],
  taken: Set<string>,
): ColorEntry[] {
  const colors: ColorEntry[] = [];
  collected.forEach((entry, index) => {
    const hex = tryNormalizeHexToken(entry.hexToken);
    if (!hex) return;
    const name = entry.name.trim() || `Color ${index + 1}`;
    colors.push(makeColor(name, hex, taken));
  });
  return colors;
}

function parseCoolors(raw: string, taken: Set<string>): ColorEntry[] | null {
  const match = raw.match(
    /(?:^|[\s"'(=]|https?:\/\/)(?:www\.)?coolors\.co\/(?:palette\/)?([0-9a-fA-F]{6}(?:-[0-9a-fA-F]{6})+)/i,
  );
  if (!match) return null;
  const codes = match[1].split("-");
  return codes.map((code, index) => {
    const name = `Color ${index + 1}`;
    return makeColor(name, normalizeHex(`#${code}`), taken);
  });
}

const CSS_PREFIXES = ["ds-color-", "palette-", "color-"] as const;

function humanizeCssId(id: string): string {
  return id
    .split("-")
    .filter((token) => token.length > 0)
    .map((token) => {
      if (/^[0-9]+$/.test(token)) return token;
      const first = token.charAt(0).toUpperCase();
      const rest = token.slice(1).toLowerCase();
      return /^[0-9]/.test(token) ? token : `${first}${rest}`;
    })
    .join(" ");
}

function parseCss(
  raw: string,
  taken: Set<string>,
  warnings: string[],
): { found: boolean; colors: ColorEntry[] } {
  const colors: ColorEntry[] = [];
  let found = false;
  // Ignore commented-out declarations, and capture the whole token so a
  // malformed value like #abcxyz is rejected instead of truncated to #abc.
  const uncommented = raw.replace(/\/\*[\s\S]*?\*\//g, " ");
  const regex = /--([a-zA-Z0-9_-]+)\s*:\s*(#[0-9a-zA-Z_-]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(uncommented)) !== null) {
    found = true;
    const varName = match[1];
    const token = match[2];
    const digits = token.slice(1);
    if (digits.length !== 3 && digits.length !== 6) {
      warnings.push(
        `Skipped CSS variable --${varName}: "${token}" is not a 3- or 6-digit hex color`,
      );
      continue;
    }
    const hex = tryNormalizeHexToken(token);
    if (!hex) {
      warnings.push(
        `Skipped CSS variable --${varName}: "${token}" is not a valid hex color`,
      );
      continue;
    }
    let baseId = varName;
    const lower = varName.toLowerCase();
    for (const prefix of CSS_PREFIXES) {
      if (lower.startsWith(prefix)) {
        baseId = varName.slice(prefix.length);
        break;
      }
    }
    if (!baseId) {
      const fallbackName = `Color ${colors.length + 1}`;
      colors.push(makeColor(fallbackName, hex, taken, fallbackName));
      continue;
    }
    const name = humanizeCssId(baseId) || `Color ${colors.length + 1}`;
    colors.push(makeColor(name, hex, taken, baseId));
  }
  return { found, colors };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function directToken(
  obj: Record<string, unknown>,
): { name: string | null; token: string } | null {
  const token =
    typeof obj.hex === "string"
      ? obj.hex
      : typeof obj.value === "string"
        ? obj.value
        : typeof obj.$value === "string"
          ? obj.$value
          : null;
  if (token === null) return null;
  const name =
    typeof obj.$description === "string" && obj.$description.trim()
      ? obj.$description.trim()
      : typeof obj.name === "string" && obj.name.trim()
        ? obj.name.trim()
        : null;
  return { name, token };
}

function pushCollected(
  out: CollectedColor[],
  name: string,
  token: string,
  warnings: string[],
  context: string,
): void {
  if (isValidHexString(token)) {
    out.push({ name, hexToken: token.trim() });
    return;
  }
  if (looksLikeHexAttempt(token)) {
    warnings.push(
      `Skipped "${token}" (${context}): expected a 3- or 6-digit hex color`,
    );
  }
}

function collectJson(
  node: unknown,
  path: string[],
  out: CollectedColor[],
  warnings: string[],
): void {
  if (typeof node === "string") {
    const text = node.trim();
    if (isValidHexString(text)) {
      out.push({ name: path.join(" "), hexToken: text });
    } else if (looksLikeHexAttempt(text)) {
      warnings.push(
        `Skipped "${text}": expected a 3- or 6-digit hex color`,
      );
    }
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) {
      if (typeof item === "string") {
        const text = item.trim();
        if (isValidHexString(text)) {
          out.push({ name: path.join(" "), hexToken: text });
        } else if (looksLikeHexAttempt(text)) {
          warnings.push(
            `Skipped "${text}": expected a 3- or 6-digit hex color`,
          );
        }
        continue;
      }
      if (isPlainObject(item)) {
        const direct = directToken(item);
        if (direct) {
          pushCollected(
            out,
            direct.name ?? path.join(" "),
            direct.token,
            warnings,
            direct.name ?? path.join(" "),
          );
          continue;
        }
        collectJson(item, path, out, warnings);
        continue;
      }
      collectJson(item, path, out, warnings);
    }
    return;
  }

  if (isPlainObject(node)) {
    const direct = directToken(node);
    // A node carrying $value/value/hex at this level is a leaf color token,
    // unless it only carries metadata keys. Flat objects reached here with a
    // direct token are colour nodes; nested groups recurse below.
    if (direct && (path.length > 0 || "$value" in node || "value" in node || "hex" in node)) {
      // Avoid treating an arbitrary mapping that merely contains a "value"
      // string among sibling colour groups as a leaf when it also has nested
      // object/array children other than metadata.
      const hasNestedGroups = Object.entries(node).some(
        ([key, value]) =>
          !key.startsWith("$") &&
          key !== "name" &&
          key !== "description" &&
          (isPlainObject(value) || Array.isArray(value)),
      );
      if (!hasNestedGroups) {
        const fallbackName =
          typeof node.$description === "string" && node.$description.trim()
            ? node.$description.trim()
            : typeof node.name === "string" && node.name.trim()
              ? node.name.trim()
              : path.join(" ");
        pushCollected(out, fallbackName, direct.token, warnings, fallbackName);
        return;
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key.startsWith("$")) continue;
      // Our own Excalidraw export mirrors the first five colors in
      // topPicks; skip it when the full palette rows are present so a
      // round-trip does not duplicate them.
      if (key === "topPicks" && "palette" in node) continue;
      collectJson(value, [...path, key], out, warnings);
    }
  }
}

function cleanListName(before: string): string {
  let text = before.trim();
  text = text.replace(/^[-*•·]\s+/, "");
  text = text.replace(/^\d+[.)]\s+/, "");
  text = text.replace(/\*\*/g, "").replace(/`/g, "");
  text = text.replace(/[\s:\-,;]+$/, "");
  text = text.replace(/\s+/g, " ").trim();
  text = text.replace(/[\s:\-,;]+$/, "");
  return text;
}

function parseList(
  raw: string,
  taken: Set<string>,
  warnings: string[],
): { colors: ColorEntry[]; skippedLines: number } {
  const colors: ColorEntry[] = [];
  let skippedLines = 0;
  const lines = raw.split(/\r?\n/);

  for (const line of lines) {
    if (!line.trim()) continue;

    let hex: string | null = null;
    let matchIndex = -1;
    let matchLength = 0;

    const hashMatch = line.match(/#([0-9a-fA-F]+)(?![0-9a-zA-Z])/);
    if (hashMatch && hashMatch.index !== undefined) {
      const token = hashMatch[0];
      const digits = hashMatch[1];
      if (digits.length === 3 || digits.length === 6) {
        hex = tryNormalizeHexToken(token);
        matchIndex = hashMatch.index;
        matchLength = token.length;
      } else {
        warnings.push(
          `Skipped "${token}": expected a 3- or 6-digit hex color`,
        );
        skippedLines++;
        continue;
      }
    } else {
      const bareMatch = line.match(
        /\b([0-9a-fA-F]{6})\b(?=\s*[,;.]*\s*$)/,
      );
      if (bareMatch && bareMatch.index !== undefined) {
        const token = bareMatch[1];
        const stripped = line
          .trim()
          .replace(/^[-*•·]\s+/, "")
          .replace(/^\d+[.)]\s+/, "")
          .trim();
        const isWholeLine = stripped === token;
        const hasDigit = /[0-9]/.test(token);
        // Bare tokens without a digit are only accepted as a whole line in
        // uniform case, so title-case words like "Facade"/"Decade" (valid
        // hex letters, but English words) are not mistaken for colors.
        const uniformCase =
          /^[0-9a-f]{6}$/.test(token) || /^[0-9A-F]{6}$/.test(token);
        if (hasDigit || (isWholeLine && uniformCase)) {
          hex = tryNormalizeHexToken(token);
          matchIndex = bareMatch.index;
          matchLength = token.length;
        }
      }
    }

    if (!hex || matchIndex < 0) {
      skippedLines++;
      continue;
    }

    void matchLength;
    const cleaned = cleanListName(line.slice(0, matchIndex));
    const name = cleaned || `Color ${colors.length + 1}`;
    colors.push(makeColor(name, hex, taken));
  }

  return { colors, skippedLines };
}

export function parsePaletteImport(
  rawInput: string,
  existingIds?: ReadonlySet<string>,
): ImportPreview {
  const raw = rawInput ?? "";
  const taken = new Set<string>(existingIds ?? []);
  const warnings: string[] = [];

  if (!raw.trim()) {
    return { format: "unknown", colors: [], skippedLines: 0, warnings };
  }

  const trimmed = raw.trim();
  // JSON-shaped input first: a JSON payload may legitimately contain
  // Coolors URLs or CSS-like strings in descriptions, and must not be
  // misclassified by the Coolors/CSS scanners below.
  const jsonShaped = trimmed.startsWith("{") || trimmed.startsWith("[");
  if (!jsonShaped) {
    const coolorsColors = parseCoolors(raw, taken);
    if (coolorsColors) {
      return { format: "coolors", colors: coolorsColors, skippedLines: 0, warnings };
    }

    const css = parseCss(raw, taken, warnings);
    if (css.found) {
      return { format: "css", colors: css.colors, skippedLines: 0, warnings };
    }
  }

  if (jsonShaped) {
    try {
      const data = JSON.parse(trimmed) as unknown;
      const collected: CollectedColor[] = [];
      collectJson(data, [], collected, warnings);
      const colors = collectedToColors(collected, taken);
      if (colors.length === 0) {
        warnings.push("No colors found in JSON input");
      }
      return { format: "json", colors, skippedLines: 0, warnings };
    } catch (e) {
      warnings.push(
        `JSON parse failed: ${(e as Error).message}; falling back to plain-text list`,
      );
    }
  }

  const list = parseList(raw, taken, warnings);
  return {
    format: list.colors.length >= 1 ? "list" : "unknown",
    colors: list.colors,
    skippedLines: list.skippedLines,
    warnings,
  };
}

export function detectImportFormat(raw: string): ImportFormat {
  return parsePaletteImport(raw).format;
}
