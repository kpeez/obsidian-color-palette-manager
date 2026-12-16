import { MarkdownRenderChild, Menu, Notice } from "obsidian";
import {
  cssVarFor,
  parsePaletteViewQuery,
  type Palette,
  type PaletteSnapshot,
} from "./palettes";
import { contrastRatio, wcagGrade } from "./contrast";
import { exportAsCss } from "./exporters";

export interface PaletteStoreLike {
  snapshot: PaletteSnapshot;
  subscribe(
    fn: (s: { kind: string; snapshot: PaletteSnapshot }) => void,
  ): () => void;
}

export function filterPalettes(
  snapshot: PaletteSnapshot,
  paletteIds: string[] | null,
): Palette[] {
  if (paletteIds === null) return [...snapshot.palettes];
  const wanted = new Set(paletteIds);
  return snapshot.palettes.filter((palette) => wanted.has(palette.id));
}

export async function copyText(text: string): Promise<boolean> {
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
    if (typeof document === "undefined") return false;
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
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

async function copyWithNotice(text: string, message: string): Promise<void> {
  const ok = await copyText(text);
  new Notice(ok ? message : `Could not copy ${text}`);
}

function showCopiedBadge(container: HTMLElement, text: string): void {
  const doc = container.ownerDocument ?? document;
  container.querySelector(".mcp-copied-badge")?.remove();
  const badge = doc.createElement("span");
  badge.className = "mcp-copied-badge";
  badge.textContent = text;
  container.appendChild(badge);
  setTimeout(() => {
    badge.remove();
  }, 1200);
}

function attachColorContextMenu(
  el: HTMLElement,
  hex: string,
  cssVar: string,
  name: string,
): void {
  el.addEventListener("contextmenu", (event: MouseEvent) => {
    event.preventDefault();
    const menu = new Menu();
    menu.addItem((item) => {
      item
        .setTitle(`Copy hex (${hex})`)
        .setIcon("copy")
        .onClick(() => {
          void copyWithNotice(hex, `Copied ${hex} (${name})`);
        });
    });
    menu.addItem((item) => {
      item
        .setTitle(`Copy CSS variable (var(${cssVar}))`)
        .setIcon("copy")
        .onClick(() => {
          void copyWithNotice(
            `var(${cssVar})`,
            `Copied var(${cssVar}) (${name})`,
          );
        });
    });
    menu.showAtMouseEvent(event);
  });
}

export class PaletteViewChild extends MarkdownRenderChild {
  private readonly source: string;
  private readonly store: PaletteStoreLike;

  constructor(el: HTMLElement, source: string, store: PaletteStoreLike) {
    super(el);
    this.source = source;
    this.store = store;
  }

  onload(): void {
    this.register(
      this.store.subscribe(() => {
        this.render();
      }),
    );
    // Subscribe emits immediately in the real store; rendering again is
    // idempotent and covers stores that only emit on later changes.
    this.render();
  }

  onunload(): void {
    // this.register(...) handles unsubscribing; DOM listeners die with
    // the rendered children.
  }

  render(): void {
    const host = this.containerEl;
    host.replaceChildren();
    const doc = host.ownerDocument ?? document;
    const wrapper = doc.createElement("div");
    wrapper.className = "manage-color-palettes palette-view";
    host.appendChild(wrapper);

    const snapshot = this.store.snapshot;
    const { paletteIds, layout, contrast, error } =
      parsePaletteViewQuery(this.source);

    if (error) {
      const errorEl = doc.createElement("div");
      errorEl.className = "mcp-error";
      errorEl.textContent = `Invalid palette-view block: ${error}`;
      wrapper.appendChild(errorEl);
      return;
    }

    if (paletteIds !== null) {
      const known = new Set(snapshot.palettes.map((palette) => palette.id));
      const unknown = paletteIds.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        const errorEl = doc.createElement("div");
        errorEl.className = "mcp-error";
        errorEl.textContent = `Unknown palette(s): ${unknown.join(", ")}`;
        wrapper.appendChild(errorEl);
      }
    }

    for (const palette of filterPalettes(snapshot, paletteIds)) {
      const section = doc.createElement("section");
      section.className = "mcp-palette";
      wrapper.appendChild(section);

      const header = doc.createElement("header");
      header.className = "mcp-palette-header";
      section.appendChild(header);

      const nameEl = doc.createElement("span");
      nameEl.className = "mcp-palette-name";
      nameEl.textContent = palette.name;
      header.appendChild(nameEl);

      if (palette.url) {
        const link = doc.createElement("a");
        link.className = "mcp-palette-link";
        link.href = palette.url;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "↗";
        const label = `Open ${palette.name} palette`;
        link.setAttribute("aria-label", label);
        link.title = label;
        header.appendChild(link);
      }

      const countEl = doc.createElement("span");
      countEl.className = "mcp-palette-count";
      countEl.textContent = String(palette.colors.length);
      header.appendChild(countEl);

      const copyCssBtn = doc.createElement("button");
      copyCssBtn.type = "button";
      copyCssBtn.className = "mcp-copy-css-btn";
      copyCssBtn.setAttribute("aria-label", `Copy CSS for ${palette.name}`);
      copyCssBtn.textContent = "Copy CSS";
      copyCssBtn.addEventListener("click", () => {
        const css = exportAsCss(this.store.snapshot, [palette.id]);
        void copyWithNotice(css, `Copied CSS for ${palette.name}`);
      });
      header.appendChild(copyCssBtn);

      if (layout === "strip") {
        const strip = doc.createElement("div");
        strip.className = "mcp-view-strip";
        section.appendChild(strip);

        for (const color of palette.colors) {
          const cssVar = cssVarFor(palette.id, color.id);
          const hex = color.hex;
          const name = color.name;
          const label = `${name} · ${hex} · ${cssVar}`;

          const segment = doc.createElement("button");
          segment.type = "button";
          segment.className = "mcp-strip-segment";
          segment.title = label;
          segment.setAttribute("aria-label", label);
          segment.dataset.hex = hex;
          segment.dataset.cssVar = cssVar;
          segment.dataset.paletteId = palette.id;
          segment.dataset.colorId = color.id;
          strip.appendChild(segment);

          const fill = doc.createElement("span");
          fill.className = "mcp-strip-fill";
          fill.style.background = `var(${cssVar}, ${hex})`;
          segment.appendChild(fill);

          const caption = doc.createElement("span");
          caption.className = "mcp-strip-caption";
          caption.textContent = `${name} ${hex}`;
          segment.appendChild(caption);

          segment.addEventListener("click", () => {
            void copyWithNotice(hex, `Copied ${hex} (${name})`);
          });

          attachColorContextMenu(segment, hex, cssVar, name);
        }
        continue;
      }

      const grid = doc.createElement("div");
      grid.className = "mcp-view-grid";
      section.appendChild(grid);

      for (const color of palette.colors) {
        const cssVar = cssVarFor(palette.id, color.id);
        const hex = color.hex;
        const name = color.name;

        const swatch = doc.createElement("button");
        swatch.type = "button";
        swatch.className = "mcp-view-swatch";
        swatch.setAttribute("aria-label", `${name} ${hex}`);
        grid.appendChild(swatch);

        const fill = doc.createElement("div");
        fill.className = "mcp-view-fill";
        fill.style.background = `var(${cssVar}, ${hex})`;
        swatch.appendChild(fill);

        const meta = doc.createElement("div");
        meta.className = "mcp-view-meta";
        swatch.appendChild(meta);

        const nameSpan = doc.createElement("span");
        nameSpan.className = "mcp-view-name";
        nameSpan.textContent = name;
        meta.appendChild(nameSpan);

        const hexSpan = doc.createElement("span");
        hexSpan.className = "mcp-view-hex";
        hexSpan.textContent = hex;
        meta.appendChild(hexSpan);

        const varCode = doc.createElement("code");
        varCode.className = "mcp-view-var";
        varCode.textContent = cssVar;
        meta.appendChild(varCode);

        if (contrast) {
          const ratioOnWhite = contrastRatio(hex, "#FFFFFF");
          const ratioOnBlack = contrastRatio(hex, "#000000");
          const contrastEl = doc.createElement("span");
          contrastEl.className = "mcp-view-contrast";
          contrastEl.textContent =
            `W ${ratioOnWhite.toFixed(1)} ${wcagGrade(ratioOnWhite)}` +
            ` · B ${ratioOnBlack.toFixed(1)} ${wcagGrade(ratioOnBlack)}`;
          meta.appendChild(contrastEl);
        }

        varCode.addEventListener("click", (event: MouseEvent) => {
          event.stopPropagation();
          showCopiedBadge(swatch, "Copied var");
          void copyWithNotice(
            `var(${cssVar})`,
            `Copied var(${cssVar}) (${name})`,
          );
        });

        swatch.addEventListener("click", () => {
          showCopiedBadge(swatch, "Copied hex");
          void copyWithNotice(hex, `Copied ${hex} (${name})`);
        });

        attachColorContextMenu(swatch, hex, cssVar, name);
      }
    }
  }
}

export function registerPaletteView(
  plugin: {
    registerMarkdownCodeBlockProcessor(lang: string, fn: any): any;
  },
  store: PaletteStoreLike,
): void {
  plugin.registerMarkdownCodeBlockProcessor(
    "palette-view",
    (
      source: string,
      el: HTMLElement,
      ctx: { addChild(child: MarkdownRenderChild): void },
    ) => {
      ctx.addChild(new PaletteViewChild(el, source, store));
    },
  );
}
