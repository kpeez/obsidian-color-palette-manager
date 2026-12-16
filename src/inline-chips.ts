import { Notice } from "obsidian";
import { Compartment, RangeSetBuilder } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import {
  Decoration,
  ViewPlugin,
  WidgetType,
} from "@codemirror/view";
import type { DecorationSet, EditorView, ViewUpdate } from "@codemirror/view";
import { cssVarFor } from "./palettes";
import type { PaletteSnapshot } from "./palettes";

export interface InlineChipsStore {
  snapshot: PaletteSnapshot;
}

export interface InlineColorToken {
  start: number;
  end: number;
  text: string;
  kind: "var" | "hex";
  hex: string;
  name?: string;
  paletteName?: string;
  paletteId?: string;
  colorId?: string;
  cssVar?: string;
}

const VAR_PATTERN = /--palette-[a-z][a-z0-9-]*-[a-z][a-z0-9-]*/g;
const HEX_PATTERN = /#[0-9a-fA-F]{6}(?![0-9a-fA-F])/g;
const SKIP_SELECTOR =
  "pre, .palette-view, .manage-color-palettes, a, .mcp-inline-chip";

interface SnapshotColor {
  name: string;
  hex: string;
  paletteName: string;
  paletteId: string;
  colorId: string;
  cssVar: string;
}

export interface InlineSnapshotIndex {
  byCssVar: Map<string, SnapshotColor>;
  byHex: Map<string, SnapshotColor>;
}

export function buildInlineIndex(snapshot: PaletteSnapshot): InlineSnapshotIndex {
  const byCssVar = new Map<string, SnapshotColor>();
  const byHex = new Map<string, SnapshotColor>();
  for (const palette of snapshot.palettes) {
    for (const color of palette.colors) {
      const cssVar = cssVarFor(palette.id, color.id);
      const entry: SnapshotColor = {
        name: color.name,
        hex: color.hex.toUpperCase(),
        paletteName: palette.name,
        paletteId: palette.id,
        colorId: color.id,
        cssVar,
      };
      byCssVar.set(cssVar, entry);
      const hexKey = entry.hex.toUpperCase();
      if (!byHex.has(hexKey)) byHex.set(hexKey, entry);
    }
  }
  return { byCssVar, byHex };
}

export function findInlineColorTokens(
  text: string,
  snapshot: PaletteSnapshot,
  index?: InlineSnapshotIndex,
): InlineColorToken[] {
  if (!text) return [];
  const { byCssVar, byHex } = index ?? buildInlineIndex(snapshot);
  const tokens: InlineColorToken[] = [];

  VAR_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(VAR_PATTERN)) {
    const start0 = match.index;
    const prev = start0 > 0 ? text[start0 - 1] : "";
    // Left boundary: do not match inside a longer identifier such as
    // `x--palette-...`.
    if (prev && /[A-Za-z0-9_-]/.test(prev)) continue;
    // A color id may legally end in `-`, and prose may append a dash after
    // a token. Prefer the longest candidate that resolves in the snapshot,
    // then progressively shorter candidates (dropping trailing hyphens).
    let trimmed: string | null = null;
    let entry: SnapshotColor | undefined;
    let candidate = match[0];
    while (candidate.length > "--palette-".length) {
      const hit = byCssVar.get(candidate);
      if (hit) {
        trimmed = candidate;
        entry = hit;
        break;
      }
      if (!candidate.endsWith("-")) break;
      candidate = candidate.slice(0, -1);
    }
    if (!trimmed || !entry) continue;
    tokens.push({
      start: match.index,
      end: match.index + trimmed.length,
      text: trimmed,
      kind: "var",
      hex: entry.hex,
      name: entry.name,
      paletteName: entry.paletteName,
      paletteId: entry.paletteId,
      colorId: entry.colorId,
      cssVar: entry.cssVar,
    });
  }

  HEX_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(HEX_PATTERN)) {
    const start = match.index;
    const prev = start > 0 ? text[start - 1] : "";
    if (prev && /[A-Za-z0-9_&#]/.test(prev)) continue;
    const hex = match[0].toUpperCase();
    const entry = byHex.get(hex);
    tokens.push({
      start,
      end: start + match[0].length,
      text: match[0],
      kind: "hex",
      hex,
      ...(entry
        ? {
            name: entry.name,
            paletteName: entry.paletteName,
            paletteId: entry.paletteId,
            colorId: entry.colorId,
            cssVar: entry.cssVar,
          }
        : {}),
    });
  }

  tokens.sort((a, b) => a.start - b.start || a.end - b.end);
  const result: InlineColorToken[] = [];
  let lastEnd = -1;
  for (const token of tokens) {
    if (token.start < lastEnd) continue;
    result.push(token);
    lastEnd = token.end;
  }
  return result;
}

export async function copyChipText(
  text: string,
  ownerDoc?: Document,
): Promise<boolean> {
  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard?.writeText
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the textarea fallback.
  }
  try {
    const doc = ownerDoc ?? (typeof document !== "undefined" ? document : null);
    if (!doc) return false;
    const textarea = doc.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    doc.body.appendChild(textarea);
    try {
      textarea.select();
      return typeof document.execCommand === "function"
        ? document.execCommand("copy")
        : false;
    } catch {
      return false;
    } finally {
      textarea.remove();
    }
  } catch {
    return false;
  }
}

async function copyChipWithNotice(
  text: string,
  ownerDoc?: Document,
): Promise<void> {
  const ok = await copyChipText(text, ownerDoc);
  new Notice(ok ? `Copied ${text}` : `Could not copy ${text}`);
}

function chipTitle(token: InlineColorToken): string {
  if (token.kind === "var") {
    const parts: string[] = [];
    if (token.name) parts.push(token.name);
    if (token.hex) parts.push(token.hex);
    if (token.cssVar) parts.push(`var(${token.cssVar})`);
    return parts.join(" · ");
  }
  return token.name ? `${token.name} · ${token.hex}` : token.hex;
}

function chipCopyText(token: InlineColorToken): string {
  if (token.kind === "var") {
    return `var(${token.cssVar ?? token.text})`;
  }
  return token.hex;
}

export function createInlineChipsPostProcessor(
  store: InlineChipsStore,
  isEnabled: () => boolean,
): (el: HTMLElement) => void {
  return (el: HTMLElement): void => {
    if (!isEnabled()) return;
    const doc = el.ownerDocument ?? document;
    const index = buildInlineIndex(store.snapshot);
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let node: Node | null;
    while ((node = walker.nextNode()) !== null) {
      textNodes.push(node as Text);
    }

    for (const textNode of textNodes) {
      if (!textNode.parentNode) continue;
      const parentEl = textNode.parentElement;
      if (!parentEl) continue;
      if (parentEl.closest(SKIP_SELECTOR)) continue;
      const text = textNode.nodeValue ?? "";
      if (!text) continue;
      const tokens = findInlineColorTokens(text, store.snapshot, index);
      if (tokens.length === 0) continue;

      const fragment = doc.createDocumentFragment();
      let cursor = 0;
      for (const token of tokens) {
        if (token.start > cursor) {
          fragment.appendChild(
            doc.createTextNode(text.slice(cursor, token.start)),
          );
        }
        const chip = doc.createElement("span");
        chip.className = "mcp-inline-chip";
        chip.style.setProperty(
          "--mcp-chip",
          token.cssVar ? `var(${token.cssVar}, ${token.hex})` : token.hex,
        );
        chip.title = chipTitle(token);
        const copyTextValue = chipCopyText(token);
        chip.dataset.copy = copyTextValue;
        chip.addEventListener("click", (event: MouseEvent) => {
          event.preventDefault();
          event.stopPropagation();
          void copyChipWithNotice(copyTextValue, doc);
        });
        fragment.appendChild(chip);
        fragment.appendChild(doc.createTextNode(token.text));
        cursor = token.end;
      }
      if (cursor < text.length) {
        fragment.appendChild(doc.createTextNode(text.slice(cursor)));
      }
      textNode.parentNode.replaceChild(fragment, textNode);
    }
  };
}

export class ColorChipWidget extends WidgetType {
  readonly hex: string;
  readonly copyText: string;
  readonly title: string;

  constructor(hex: string, copyText: string, title: string) {
    super();
    this.hex = hex;
    this.copyText = copyText;
    this.title = title;
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof ColorChipWidget &&
      other.hex === this.hex &&
      other.copyText === this.copyText &&
      other.title === this.title
    );
  }

  toDOM(_view: EditorView): HTMLElement {
    const doc = _view.dom.ownerDocument ?? document;
    const chip = doc.createElement("span");
    chip.className = "mcp-inline-chip cm-chip";
    chip.style.setProperty("--mcp-chip", this.hex);
    chip.title = this.title;
    chip.dataset.copy = this.copyText;
    chip.addEventListener("click", (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      void copyChipWithNotice(this.copyText, doc);
    });
    return chip;
  }
}

export interface FenceState {
  char: "`" | "~";
  len: number;
}

export function fenceDelimiter(lineText: string): FenceState | null {
  const m = lineText.match(/^\s{0,3}(`{3,}|~{3,})/);
  if (!m) return null;
  return { char: m[1][0] as "`" | "~", len: m[1].length };
}

/** Advance fence state for one line. Returns the new state and whether the line is a fence delimiter. */
export function advanceFence(
  state: FenceState | null,
  lineText: string,
): { state: FenceState | null; isFence: boolean } {
  const delim = fenceDelimiter(lineText);
  if (!delim) return { state, isFence: false };
  if (!state) {
    // Opening fence: a backtick fence's info string may not contain backticks.
    if (delim.char === "`" && lineText.includes("`", lineText.indexOf(delim.char) + delim.len)) {
      return { state, isFence: false };
    }
    return { state: delim, isFence: true };
  }
  if (delim.char === state.char && delim.len >= state.len) {
    // Closing fence: nothing but whitespace after the delimiter run.
    const rest = lineText.slice(lineText.indexOf(delim.char) + delim.len).trim();
    if (rest === "") return { state: null, isFence: true };
  }
  return { state, isFence: false };
}

function buildDecorations(
  view: EditorView,
  store: InlineChipsStore,
  isEnabled: () => boolean,
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  if (!isEnabled()) return builder.finish();
  const ranges = view.visibleRanges;
  if (ranges.length === 0) return builder.finish();

  const doc = view.state.doc;
  const firstLine = doc.lineAt(ranges[0].from);
  const index = buildInlineIndex(store.snapshot);

  let fence: FenceState | null = null;
  for (let n = 1; n < firstLine.number; n++) {
    fence = advanceFence(fence, doc.line(n).text).state;
  }

  let scannedUpTo = firstLine.number - 1;
  for (const range of ranges) {
    const fromLine = doc.lineAt(range.from).number;
    let toPos = range.to;
    if (toPos > range.from && toPos <= doc.length) {
      const toLineObj = doc.lineAt(toPos);
      if (toLineObj.from === toPos) toPos -= 1;
    }
    const toLine = doc.lineAt(Math.max(range.from, toPos)).number;

    // Advance fence state across any gap between visible ranges.
    for (let n = scannedUpTo + 1; n < fromLine; n++) {
      fence = advanceFence(fence, doc.line(n).text).state;
    }

    for (let n = fromLine; n <= toLine; n++) {
      const line = doc.line(n);
      const adv = advanceFence(fence, line.text);
      fence = adv.state;
      if (adv.isFence || fence) continue;
      const tokens = findInlineColorTokens(line.text, store.snapshot, index);
      for (const token of tokens) {
        const widget = new ColorChipWidget(
          token.hex,
          chipCopyText(token),
          chipTitle(token),
        );
        builder.add(
          line.from + token.start,
          line.from + token.start,
          Decoration.widget({ widget, side: -1 }),
        );
      }
    }
    scannedUpTo = toLine;
  }
  return builder.finish();
}

class InlineChipsPlugin {
  decorations: DecorationSet;

  constructor(
    view: EditorView,
    private readonly store: InlineChipsStore,
    private readonly isEnabled: () => boolean,
  ) {
    this.decorations = buildDecorations(view, store, isEnabled);
  }

  update(update: ViewUpdate): void {
    if (update.docChanged || update.viewportChanged) {
      this.decorations = buildDecorations(
        update.view,
        this.store,
        this.isEnabled,
      );
    }
  }
}

export function createInlineChipsEditorExtension(
  store: InlineChipsStore,
  isEnabled: () => boolean,
): Extension {
  try {
    const plugin = ViewPlugin.define(
      (view) => new InlineChipsPlugin(view, store, isEnabled),
      {
        decorations: (value) => value.decorations,
      },
    );
    return plugin.extension as Extension;
  } catch {
    return [];
  }
}

export class InlineChipsManager {
  readonly compartment = new Compartment();

  constructor(
    private readonly store: InlineChipsStore,
    private readonly isEnabled: () => boolean,
  ) {}

  get extension(): Extension {
    return this.compartment.of(
      createInlineChipsEditorExtension(this.store, this.isEnabled),
    );
  }

  refresh(view: EditorView): void {
    // reconfigure() takes the compartment's inner extension. Passing
    // this.extension (compartment.of(inner)) would nest the same
    // compartment twice and throw "Duplicate use of compartment".
    view.dispatch({
      effects: this.compartment.reconfigure(
        createInlineChipsEditorExtension(this.store, this.isEnabled),
      ),
    });
  }
}
