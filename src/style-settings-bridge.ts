import { Menu, Notice } from "obsidian";
import { cssVarFor, type PaletteSnapshot } from "./palettes";

export interface SnapshotSource {
  snapshot: PaletteSnapshot;
  subscribe(
    fn: (state: { kind: string; snapshot: PaletteSnapshot }) => void,
  ): () => void;
}

const APPLY_FAILURE = "Could not apply swatch to Style Settings picker.";
const HOVER_HINT = "Click swatch to apply";

function clampAlpha(alpha: number): number {
  if (!Number.isFinite(alpha)) return 1;
  if (alpha < 0) return 0;
  if (alpha > 1) return 1;
  return alpha;
}

function parseAlphaToken(token: string): number {
  const trimmed = token.trim();
  if (!trimmed) return 1;
  if (trimmed.endsWith("%")) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(pct) ? clampAlpha(pct / 100) : 1;
  }
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) ? clampAlpha(value) : 1;
}

/** Extract the `--pcr-color` declaration value from a style text, if present. */
function pcrColorValue(styleText: string): string | null {
  const idx = styleText.indexOf("--pcr-color");
  if (idx < 0) return null;
  const colon = styleText.indexOf(":", idx);
  if (colon < 0) return null;
  const rest = styleText.slice(colon + 1);
  const semi = rest.indexOf(";");
  return (semi >= 0 ? rest.slice(0, semi) : rest).trim();
}

export function parsePcrAlpha(
  styleText: string | null | undefined,
): number {
  if (!styleText || !styleText.trim()) return 1;
  const declared = pcrColorValue(styleText);
  const value = declared ?? styleText;
  const match = value.match(/rgba?\(([^)]*)\)/i);
  if (!match) return 1;
  const inner = match[1].trim();
  if (!inner) return 1;
  const slashParts = inner.split("/");
  if (slashParts.length > 1) {
    return parseAlphaToken(slashParts.slice(1).join("/"));
  }
  if (inner.includes(",")) {
    const tokens = inner.split(",").map((t) => t.trim());
    if (tokens.length >= 4) return parseAlphaToken(tokens[3]);
    return 1;
  }
  const tokens = inner.split(/\s+/).filter(Boolean);
  if (tokens.length >= 4) return parseAlphaToken(tokens[3]);
  return 1;
}

export function computeTargetHex(
  swatchHex: string,
  alpha: number,
  opacityEnabled: boolean,
): string {
  let hex = (swatchHex ?? "").trim();
  if (hex.startsWith("#")) hex = hex.slice(1);
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  } else if (/^[0-9a-fA-F]{8}$/.test(hex)) {
    hex = hex.slice(0, 6);
  }
  const base = `#${hex.toUpperCase()}`;
  const a = clampAlpha(alpha);
  if (opacityEnabled && a < 1) {
    const suffix = Math.round(a * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
    return `${base}${suffix}`;
  }
  return base;
}

function parseChannelToken(token: string): number | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  let value: number;
  if (trimmed.endsWith("%")) {
    const pct = Number.parseFloat(trimmed.slice(0, -1));
    if (!Number.isFinite(pct)) return null;
    value = Math.round((pct / 100) * 255);
  } else {
    const num = Number.parseFloat(trimmed);
    if (!Number.isFinite(num)) return null;
    value = Math.round(num);
  }
  if (value < 0) return 0;
  if (value > 255) return 255;
  return value;
}

export function parseRgbChannels(
  css: string | null | undefined,
): [number, number, number] | null {
  if (!css || !css.trim()) return null;
  const fnMatch = css.match(/rgba?\(([^)]*)\)/i);
  if (fnMatch) {
    const inner = fnMatch[1].split("/")[0].trim();
    const tokens = inner.includes(",")
      ? inner.split(",").map((t) => t.trim())
      : inner.split(/\s+/).filter(Boolean);
    if (tokens.length < 3) return null;
    const channels = tokens
      .slice(0, 3)
      .map(parseChannelToken);
    if (channels.some((c) => c === null)) return null;
    return channels as [number, number, number];
  }
  const hexMatch = css.match(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/);
  if (hexMatch) {
    try {
      return hexToRgb(`#${hexMatch[1]}`);
    } catch {
      return null;
    }
  }
  return null;
}

export function hexToRgb(hex: string): [number, number, number] {
  let value = (hex ?? "").trim();
  if (value.startsWith("#")) value = value.slice(1);
  if (/^[0-9a-fA-F]{3}$/.test(value)) {
    value = value
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (!/^[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`Invalid hex color "${hex}": expected #RGB or #RRGGBB`);
  }
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

export function rgbMatches(
  actualCss: string | null | undefined,
  expectedHex: string,
  tolerance = 1,
): boolean {
  const actual = parseRgbChannels(actualCss);
  if (!actual) return false;
  let expected: [number, number, number];
  try {
    expected = hexToRgb(expectedHex);
  } catch {
    return false;
  }
  return actual.every(
    (channel, i) => Math.abs(channel - expected[i]) <= tolerance,
  );
}

function rgbToHex(channels: [number, number, number]): string {
  const part = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${part(channels[0])}${part(channels[1])}${part(channels[2])}`;
}

/** Normalize a #RGB / #RRGGBB / #RRGGBBAA value to uppercase #RRGGBB, or null. */
function normalizeActiveHex(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match3 = trimmed.match(/^#([0-9a-fA-F]{3})$/);
  if (match3) {
    const expanded = match3[1]
      .split("")
      .map((c) => c + c)
      .join("");
    return `#${expanded.toUpperCase()}`;
  }
  const match6 = trimmed.match(/^#([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/);
  if (match6) return `#${match6[1].toUpperCase()}`;
  return null;
}

/**
 * Read the Pickr app's currently active color as uppercase #RRGGBB.
 * Prefers the `.pcr-result` input value; falls back to the
 * `.pcr-current-color` `--pcr-color` custom property.
 */
export function readActiveHex(
  appEl: Element,
  buttonEl?: Element | null,
): string | null {
  if (!appEl || typeof appEl.querySelector !== "function") return null;
  try {
    const result = appEl.querySelector(".pcr-result") as unknown as
      | HTMLInputElement
      | null;
    const fromResult = normalizeActiveHex(result?.value);
    if (fromResult) return fromResult;
  } catch {
    // fall through to current-color
  }
  const colorEls = [
    appEl.querySelector(".pcr-current-color") as HTMLElement | null,
    (buttonEl as HTMLElement | null) ?? null,
  ];
  for (const el of colorEls) {
    if (!el) continue;
    const candidates: string[] = [];
    try {
      const inline = el.style?.getPropertyValue("--pcr-color") ?? "";
      if (inline.trim()) candidates.push(inline);
    } catch {
      // ignore
    }
    try {
      const styleAttr = el.getAttribute?.("style") ?? "";
      const declared = styleAttr ? pcrColorValue(styleAttr) : null;
      if (declared) candidates.push(declared);
      else if (styleAttr) candidates.push(styleAttr);
    } catch {
      // ignore
    }
    for (const candidate of candidates) {
      const channels = parseRgbChannels(candidate);
      if (channels) return rgbToHex(channels);
      const hex = normalizeActiveHex(candidate);
      if (hex) return hex;
    }
  }
  return null;
}

export async function copyTrayText(
  text: string,
  doc?: Document,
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
    const ownerDoc = doc ?? globalThis.document;
    if (!ownerDoc) return false;
    const textarea = ownerDoc.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    ownerDoc.body.appendChild(textarea);
    try {
      textarea.select();
      return typeof ownerDoc.execCommand === "function"
        ? ownerDoc.execCommand("copy")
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

function computedStyleOf(el: Element): CSSStyleDeclaration | null {
  try {
    const view = el.ownerDocument?.defaultView;
    if (view && typeof view.getComputedStyle === "function") {
      return view.getComputedStyle(el);
    }
    if (typeof globalThis.getComputedStyle === "function") {
      return globalThis.getComputedStyle(el);
    }
  } catch {
    return null;
  }
  return null;
}

export function isOpacityEnabled(
  opacityEl: Element | null,
  getStyle?: (el: Element) => { display: string },
): boolean {
  if (!opacityEl) return false;
  try {
    if (typeof opacityEl.hasAttribute === "function" && opacityEl.hasAttribute("hidden")) {
      return false;
    }
  } catch {
    // ignore
  }
  try {
    if ((opacityEl as HTMLElement).hidden === true) return false;
  } catch {
    // ignore
  }
  let display: string | undefined;
  if (getStyle) {
    try {
      display = getStyle(opacityEl)?.display;
    } catch {
      return true;
    }
  } else {
    display = computedStyleOf(opacityEl)?.display;
  }
  return display !== "none";
}

function defaultNotice(message: string): void {
  new Notice(message);
}

export function applySwatch(
  appEl: Element,
  swatchHex: string,
  opts?: { notice?: (msg: string) => void },
): boolean {
  const notice = opts?.notice ?? defaultNotice;
  const fail = (): boolean => {
    notice(APPLY_FAILURE);
    return false;
  };
  if (!appEl || typeof appEl.querySelector !== "function") return fail();

  const currentColor = appEl.querySelector(".pcr-current-color");
  const opacityEl = appEl.querySelector(".pcr-color-opacity");
  const result = appEl.querySelector(".pcr-result") as unknown as
    | HTMLInputElement
    | null;
  const save = appEl.querySelector(".pcr-save") as unknown as
    | HTMLElement
    | null;
  if (!currentColor || !result || !save) return fail();

  const styleDecl = (currentColor as HTMLElement).style as
    | CSSStyleDeclaration
    | undefined;
  let inlineValue = "";
  try {
    inlineValue = styleDecl?.getPropertyValue("--pcr-color") ?? "";
  } catch {
    inlineValue = "";
  }
  let styleAttr = "";
  try {
    styleAttr = currentColor.getAttribute?.("style") ?? "";
  } catch {
    styleAttr = "";
  }

  let alpha = 1;
  for (const candidate of [inlineValue, styleAttr]) {
    if (!candidate) continue;
    const parsed = parsePcrAlpha(candidate);
    if (parsed < 1) {
      alpha = parsed;
      break;
    }
  }

  const opacityEnabled = isOpacityEnabled(opacityEl);
  const target = computeTargetHex(swatchHex, alpha, opacityEnabled);
  const EventCtor = appEl.ownerDocument?.defaultView?.Event ?? Event;
  result.value = target;
  result.dispatchEvent(new EventCtor("input", { bubbles: true }));

  // Verify after the input event (the picker may have updated its color):
  // prefer the --pcr-color custom property from the inline style, then the
  // style attribute, then backgroundColor (inline, then computed).
  let verifyInline = "";
  try {
    verifyInline = styleDecl?.getPropertyValue("--pcr-color") ?? "";
  } catch {
    verifyInline = "";
  }
  let verifyAttr = "";
  try {
    verifyAttr = currentColor.getAttribute?.("style") ?? "";
  } catch {
    verifyAttr = "";
  }
  const candidates: string[] = [];
  if (verifyInline.trim()) candidates.push(verifyInline);
  const declaredInAttr = verifyAttr ? pcrColorValue(verifyAttr) : null;
  if (declaredInAttr) candidates.push(declaredInAttr);
  try {
    const bg = styleDecl?.backgroundColor ?? "";
    if (bg.trim()) candidates.push(bg);
  } catch {
    // ignore
  }
  if (candidates.length === 0 || parseRgbChannels(candidates[0]) === null) {
    try {
      const computedBg = computedStyleOf(currentColor)?.backgroundColor ?? "";
      if (computedBg.trim()) candidates.push(computedBg);
    } catch {
      // ignore
    }
  }
  const verifyCss =
    candidates.find((c) => parseRgbChannels(c) !== null) ??
    candidates[0] ??
    null;
  if (!rgbMatches(verifyCss, swatchHex)) return fail();

  if (typeof save.click === "function") {
    save.click();
  } else {
    save.dispatchEvent(new EventCtor("click", { bubbles: true }));
  }
  return true;
}

function defaultSchedule(cb: () => void): void {
  const raf = (globalThis as { requestAnimationFrame?: unknown })
    .requestAnimationFrame;
  if (typeof raf === "function") {
    (raf as (cb: () => void) => void)(cb);
    return;
  }
  setTimeout(cb, 0);
}

export function resolvePickrApp(doc: Document, button: Element): Element | null {
  const scope: ParentNode & Element =
    button.closest(".style-settings-container") ?? (doc as unknown as Element);
  const buttons = Array.from(scope.querySelectorAll(".pcr-button"));
  const index = buttons.indexOf(button);
  if (index >= 0) {
    const apps = scope.querySelectorAll(".pcr-app");
    const candidate = apps[index];
    if (candidate?.classList.contains("visible")) return candidate;
  }
  return (
    scope.querySelector(".pcr-app.visible") ??
    doc.querySelector(".pcr-app.visible")
  );
}

interface TrayNodes {
  trayEl: HTMLDivElement;
  selectEl: HTMLSelectElement;
  searchEl: HTMLInputElement;
  hoverLabelEl: HTMLDivElement;
  gridEl: HTMLDivElement;
  activeHex: string | null;
  selectedPaletteId: string;
  searchText: string;
  onSelectChange: () => void;
  onSearchInput: () => void;
  onSearchKeydown: (event: Event) => void;
  onGridHover: (event: Event) => void;
  onGridLeave: (event: Event) => void;
  onGridClick: (event: Event) => void;
  onGridContextMenu: (event: Event) => void;
}

export class StyleSettingsBridge {
  private readonly store: SnapshotSource;
  private readonly defaultDoc: Document;
  private readonly scheduleFn: (cb: () => void, doc?: Document) => void;
  private attached = false;
  private unsubscribe: (() => void) | null = null;
  private readonly docs = new Set<Document>();
  private readonly trays = new Map<Document, TrayNodes>();
  // Per-tray selection/search state lives on TrayNodes (see below), so
  // windows do not leak filter state into each other.

  constructor(
    store: SnapshotSource,
    opts?: {
      document?: Document;
      schedule?: (cb: () => void) => void;
    },
  ) {
    this.store = store;
    this.defaultDoc = opts?.document ?? globalThis.document;
    this.scheduleFn = opts?.schedule
      ? (cb) => opts.schedule!(cb)
      : (cb, doc) => {
          const st = doc?.defaultView?.setTimeout;
          if (typeof st === "function") {
            st.call(doc!.defaultView, cb, 0);
            return;
          }
          setTimeout(cb, 0);
        };
  }

  private readonly onDocumentClick = (event: Event): void => {
    const target = event.target as unknown as Element | null;
    if (!target || typeof target.closest !== "function") return;
    const button = target.closest(".pcr-button");
    if (!button) return;
    if (!button.closest(".style-settings-container")) return;
    const doc = button.ownerDocument ?? this.defaultDoc;
    this.scheduleFn(() => {
      if (!this.attached || !this.docs.has(doc)) return;
      const app = resolvePickrApp(doc, button);
      if (!app) return;
      const nodes = this.ensureTray(doc);
      nodes.activeHex = readActiveHex(app, button);
      const interaction = app.querySelector(".pcr-interaction");
      if (interaction) {
        app.insertBefore(nodes.trayEl, interaction);
      } else {
        app.appendChild(nodes.trayEl);
      }
      this.renderTrayFor(doc, nodes);
      // Keep the active highlight in sync when the user edits the color
      // through Pickr itself. One watcher per app element.
      const appEl = app as unknown as HTMLElement;
      if (appEl.dataset && !appEl.dataset.cpmActiveWatched) {
        appEl.dataset.cpmActiveWatched = "true";
        app.addEventListener(
          "input",
          () => {
            if (!this.attached || !this.docs.has(doc)) return;
            if (this.trays.get(doc) !== nodes) return;
            const next = readActiveHex(app);
            if (next !== nodes.activeHex) {
              nodes.activeHex = next;
              this.renderGridFor(doc, nodes);
            }
          },
          true,
        );
      }
      const EventCtor = doc.defaultView?.Event ?? Event;
      app.dispatchEvent(new EventCtor("scroll", { bubbles: true }));
    }, doc);
  };

  private readonly onTrayWheel = (event: WheelEvent): void => {
    event.stopPropagation();
  };

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    this.attachDocument(this.defaultDoc);
    try {
      this.unsubscribe =
        this.store.subscribe(() => {
          if (!this.attached) return;
          this.renderAllTrays();
        }) ?? null;
    } catch {
      this.unsubscribe = null;
      this.attached = false;
      this.detachDocument(this.defaultDoc);
    }
  }

  attachDocument(doc: Document | null | undefined): void {
    if (!doc || this.docs.has(doc)) return;
    this.docs.add(doc);
    try {
      doc.addEventListener("click", this.onDocumentClick);
    } catch {
      // no document available
    }
  }

  detachDocument(doc: Document | null | undefined): void {
    if (!doc) return;
    this.docs.delete(doc);
    try {
      doc.removeEventListener("click", this.onDocumentClick);
    } catch {
      // ignore
    }
    const nodes = this.trays.get(doc);
    if (nodes) {
      this.teardownTray(nodes);
      this.trays.delete(doc);
    }
  }

  destroy(): void {
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = null;
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {
        // ignore
      }
    }
    for (const doc of [...this.docs]) {
      this.detachDocument(doc);
    }
    for (const [doc, nodes] of [...this.trays.entries()]) {
      this.teardownTray(nodes);
      this.trays.delete(doc);
    }
    this.attached = false;
  }

  private teardownTray(nodes: TrayNodes): void {
    try {
      nodes.trayEl.removeEventListener("wheel", this.onTrayWheel);
    } catch {
      // ignore
    }
    try {
      nodes.selectEl.removeEventListener("change", nodes.onSelectChange);
    } catch {
      // ignore
    }
    try {
      nodes.searchEl.removeEventListener("input", nodes.onSearchInput);
      nodes.searchEl.removeEventListener("keydown", nodes.onSearchKeydown);
    } catch {
      // ignore
    }
    try {
      nodes.gridEl.removeEventListener("mouseover", nodes.onGridHover);
      nodes.gridEl.removeEventListener("mouseenter", nodes.onGridHover, true);
      nodes.gridEl.removeEventListener("focusin", nodes.onGridHover);
      nodes.gridEl.removeEventListener("mouseout", nodes.onGridLeave);
      nodes.gridEl.removeEventListener("mouseleave", nodes.onGridLeave, true);
      nodes.gridEl.removeEventListener("focusout", nodes.onGridLeave);
      nodes.gridEl.removeEventListener("click", nodes.onGridClick);
      nodes.gridEl.removeEventListener("contextmenu", nodes.onGridContextMenu);
    } catch {
      // ignore
    }
    try {
      nodes.trayEl.remove();
    } catch {
      try {
        nodes.trayEl.parentNode?.removeChild(nodes.trayEl);
      } catch {
        // ignore
      }
    }
  }

  private ensureTray(doc: Document): TrayNodes {
    const existing = this.trays.get(doc);
    if (existing) return existing;

    const tray = doc.createElement("div");
    tray.className = "cpm-pickr-tray";

    const header = doc.createElement("div");
    header.className = "cpm-tray-header";

    const select = doc.createElement("select");
    select.className = "cpm-palette-select";

    const search = doc.createElement("input");
    search.className = "cpm-search";
    search.type = "text";
    search.placeholder = "Filter...";
    // Never autofocus the search input.

    header.appendChild(select);
    header.appendChild(search);

    const hoverLabel = doc.createElement("div");
    hoverLabel.className = "cpm-hover-label";
    hoverLabel.textContent = HOVER_HINT;

    const grid = doc.createElement("div");
    grid.className = "cpm-swatch-grid";

    tray.appendChild(header);
    tray.appendChild(hoverLabel);
    tray.appendChild(grid);

    const nodes: TrayNodes = {
      trayEl: tray,
      selectEl: select,
      searchEl: search,
      hoverLabelEl: hoverLabel,
      gridEl: grid,
      activeHex: null,
      selectedPaletteId: "",
      searchText: "",
      onSelectChange: () => {
        nodes.selectedPaletteId = select.value;
        this.renderGridFor(doc, nodes);
      },
      onSearchInput: () => {
        nodes.searchText = search.value;
        this.renderGridFor(doc, nodes);
      },
      onSearchKeydown: (event: Event) => {
        const key = (event as KeyboardEvent).key;
        if (key === "Enter") {
          const first = nodes.gridEl.querySelector(
            "button.cpm-swatch",
          ) as HTMLElement | null;
          const hex = first?.dataset.hex;
          if (!first || !hex) return;
          event.preventDefault();
          event.stopPropagation();
          const appEl =
            (first.closest(".pcr-app") as Element | null) ??
            doc.querySelector(".pcr-app.visible");
          if (!appEl) {
            defaultNotice(APPLY_FAILURE);
            return;
          }
          if (applySwatch(appEl, hex)) {
            nodes.activeHex = hex.toUpperCase();
            this.renderGridFor(doc, nodes);
          }
        } else if (key === "Escape") {
          if (!search.value) return;
          event.preventDefault();
          event.stopPropagation();
          search.value = "";
          nodes.searchText = "";
          this.renderGridFor(doc, nodes);
        }
      },
      onGridHover: (event: Event) => {
        const target = event.target as Element | null;
        const swatch = target?.closest?.("button.cpm-swatch") as HTMLElement | null;
        if (swatch) {
          hoverLabel.textContent = swatch.dataset.label ?? HOVER_HINT;
        }
      },
      onGridLeave: (event: Event) => {
        const target = event.target as Element | null;
        if (target?.closest?.("button.cpm-swatch")) {
          hoverLabel.textContent = this.defaultHoverLabel(nodes.activeHex);
        }
      },
      onGridClick: (event: Event) => {
        const target = event.target as Element | null;
        const swatch = target?.closest?.("button.cpm-swatch") as HTMLElement | null;
        const hex = swatch?.dataset.hex;
        if (!swatch || !hex) return;
        const appEl =
          (swatch.closest(".pcr-app") as Element | null) ??
          doc.querySelector(".pcr-app.visible");
        if (!appEl) {
          defaultNotice(APPLY_FAILURE);
          return;
        }
        if (applySwatch(appEl, hex)) {
          nodes.activeHex = hex.toUpperCase();
          this.renderGridFor(doc, nodes);
        }
      },
      onGridContextMenu: (event: Event) => {
        const target = event.target as Element | null;
        const swatch = target?.closest?.("button.cpm-swatch") as HTMLElement | null;
        if (!swatch) return;
        const hex = swatch.dataset.hex;
        if (!hex) return;
        event.preventDefault();
        const cssVar = cssVarFor(
          swatch.dataset.paletteId ?? "",
          swatch.dataset.colorId ?? "",
        );
        const cssText = `var(${cssVar})`;
        const menu = new Menu();
        menu.addItem((item) => {
          item
            .setTitle(`Copy hex (${hex})`)
            .setIcon("copy")
            .onClick(async () => {
              const ok = await copyTrayText(hex, doc);
              new Notice(ok ? `Copied ${hex}` : `Could not copy ${hex}`);
            });
        });
        menu.addItem((item) => {
          item
            .setTitle(`Copy CSS variable (${cssText})`)
            .setIcon("copy")
            .onClick(async () => {
              const ok = await copyTrayText(cssText, doc);
              new Notice(
                ok ? `Copied ${cssText}` : `Could not copy ${cssText}`,
              );
            });
        });
        menu.showAtMouseEvent(event as MouseEvent);
      },
    };

    tray.addEventListener("wheel", this.onTrayWheel, { passive: true });
    select.addEventListener("change", nodes.onSelectChange);
    search.addEventListener("input", nodes.onSearchInput);
    search.addEventListener("keydown", nodes.onSearchKeydown);
    grid.addEventListener("mouseover", nodes.onGridHover);
    grid.addEventListener("mouseenter", nodes.onGridHover, true);
    grid.addEventListener("focusin", nodes.onGridHover);
    grid.addEventListener("mouseout", nodes.onGridLeave);
    grid.addEventListener("mouseleave", nodes.onGridLeave, true);
    grid.addEventListener("focusout", nodes.onGridLeave);
    grid.addEventListener("click", nodes.onGridClick);
    grid.addEventListener("contextmenu", nodes.onGridContextMenu);

    this.trays.set(doc, nodes);
    return nodes;
  }

  renderTray(): void {
    const nodes = this.ensureTray(this.defaultDoc);
    this.renderTrayFor(this.defaultDoc, nodes);
  }

  private renderAllTrays(): void {
    for (const [doc, nodes] of this.trays.entries()) {
      this.renderTrayFor(doc, nodes);
    }
  }

  private renderTrayFor(doc: Document, nodes: TrayNodes): void {
    nodes.selectedPaletteId = nodes.selectEl.value || nodes.selectedPaletteId;
    nodes.searchText = nodes.searchEl.value;
    this.rebuildPaletteOptionsFor(doc, nodes);
    this.renderGridFor(doc, nodes);
  }

  private rebuildPaletteOptionsFor(doc: Document, nodes: TrayNodes): void {
    const select = nodes.selectEl;
    const palettes = this.store.snapshot?.palettes ?? [];
    const wanted = palettes.some((p) => p.id === nodes.selectedPaletteId)
      ? nodes.selectedPaletteId
      : "";
    while (select.firstChild) select.removeChild(select.firstChild);
    const allOption = doc.createElement("option");
    allOption.value = "";
    allOption.textContent = "All palettes";
    select.appendChild(allOption);
    for (const palette of palettes) {
      const option = doc.createElement("option");
      option.value = palette.id;
      option.textContent = palette.name || palette.id;
      select.appendChild(option);
    }
    select.value = wanted;
    nodes.selectedPaletteId = wanted;
  }

  private defaultHoverLabel(activeHex: string | null): string {
    if (!activeHex) return HOVER_HINT;
    const wanted = activeHex.toUpperCase();
    for (const palette of this.store.snapshot?.palettes ?? []) {
      for (const color of palette.colors ?? []) {
        if (color.hex.toUpperCase() === wanted) {
          return `Active: ${color.name} · ${color.hex}`;
        }
      }
    }
    return HOVER_HINT;
  }

  private renderGridFor(doc: Document, nodes: TrayNodes): void {
    const { gridEl: grid, hoverLabelEl: hoverLabel, selectEl, searchEl } = nodes;
    nodes.selectedPaletteId = selectEl.value;
    nodes.searchText = searchEl.value;
    hoverLabel.textContent = this.defaultHoverLabel(nodes.activeHex);

    while (grid.firstChild) grid.removeChild(grid.firstChild);

    const palettes = this.store.snapshot?.palettes ?? [];
    const query = nodes.searchText.trim().toLowerCase();

    for (const palette of palettes) {
      if (
        nodes.selectedPaletteId &&
        palette.id !== nodes.selectedPaletteId
      ) {
        continue;
      }
      for (const color of palette.colors ?? []) {
        if (query) {
          const haystacks = [
            color.name,
            color.hex,
            palette.name,
            palette.id,
          ];
          const matched = haystacks.some((h) =>
            (h ?? "").toLowerCase().includes(query),
          );
          if (!matched) continue;
        }
        const swatch = doc.createElement("button");
        swatch.type = "button";
        swatch.className = "cpm-swatch";
        swatch.style.setProperty("--cpm-swatch", color.hex);
        const label = `${color.name} · ${color.hex}`;
        swatch.title = label;
        swatch.setAttribute("aria-label", `${color.name} ${color.hex}`);
        swatch.dataset.paletteId = palette.id;
        swatch.dataset.colorId = color.id;
        swatch.dataset.hex = color.hex;
        swatch.dataset.label = label;
        if (
          nodes.activeHex &&
          color.hex.toUpperCase() === nodes.activeHex.toUpperCase()
        ) {
          swatch.classList.add("is-active");
          swatch.dataset.active = "true";
        }

        grid.appendChild(swatch);
      }
    }
  }
}
