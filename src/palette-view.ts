import {
  MarkdownRenderChild,
  Menu,
  Notice,
  type MarkdownPostProcessorContext,
  type Plugin,
} from "obsidian";
import {
  cssVarFor,
  parsePaletteViewQuery,
  type Palette,
  type PaletteSnapshot,
} from "./palettes";
import { contrastRatio, wcagGrade } from "./contrast";
import { exportAsCss } from "./exporters";
import { copyText } from "./clipboard";

export { copyText };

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

async function copyWithNotice(
  text: string,
  message: string,
  failureLabel?: string,
  ownerDoc?: Document,
): Promise<boolean> {
  const ok = await copyText(text, ownerDoc);
  new Notice(ok ? message : `Could not copy ${failureLabel ?? text}`);
  return ok;
}

/** Display "W <ratio> <grade>" grading the rounded ratio shown, so the
 *  printed number and grade never contradict each other at boundaries. */
function contrastPart(label: "W" | "B", ratio: number): string {
  const shown = Number(ratio.toFixed(1));
  return `${label} ${shown.toFixed(1)} ${wcagGrade(shown)}`;
}

function isSafeHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function showCopiedBadge(container: HTMLElement, text: string): void {
  container.querySelector(".cpm-copied-badge")?.remove();
  const badge = container.createSpan({ cls: "cpm-copied-badge", text });
  window.setTimeout(() => {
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
    host.empty();
    const doc = host.ownerDocument ?? activeDocument;
    const wrapper = host.createDiv({
      cls: "color-palette-manager palette-view",
    });

    const snapshot = this.store.snapshot;
    const { paletteIds, layout, contrast, error } =
      parsePaletteViewQuery(this.source);

    if (error) {
      wrapper.createDiv({
        cls: "cpm-error",
        text: `Invalid palette-view block: ${error}`,
      });
      return;
    }

    if (paletteIds !== null) {
      const known = new Set(snapshot.palettes.map((palette) => palette.id));
      const unknown = paletteIds.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        wrapper.createDiv({
          cls: "cpm-error",
          text: `Unknown palette(s): ${unknown.join(", ")}`,
        });
      }
    }

    for (const palette of filterPalettes(snapshot, paletteIds)) {
      const section = wrapper.createEl("section", { cls: "cpm-palette" });
      const header = section.createEl("header", { cls: "cpm-palette-header" });
      header.createSpan({ cls: "cpm-palette-name", text: palette.name });

      if (palette.url && isSafeHttpUrl(palette.url)) {
        const label = `Open ${palette.name} palette`;
        header.createEl("a", {
          cls: "cpm-palette-link",
          href: palette.url,
          text: "↗",
          title: label,
          attr: {
            target: "_blank",
            rel: "noopener noreferrer",
            "aria-label": label,
          },
        });
      }

      header.createSpan({
        cls: "cpm-palette-count",
        text: String(palette.colors.length),
      });

      const copyCssBtn = header.createEl("button", {
        cls: "cpm-copy-css-btn",
        text: "Copy CSS",
        attr: {
          type: "button",
          "aria-label": `Copy CSS for ${palette.name}`,
        },
      });
      copyCssBtn.type = "button";
      copyCssBtn.addEventListener("click", () => {
        const css = exportAsCss(this.store.snapshot, [palette.id]);
        void copyWithNotice(
          css,
          `Copied CSS for ${palette.name}`,
          `CSS for ${palette.name}`,
          doc,
        );
      });

      if (layout === "strip") {
        const strip = section.createDiv({ cls: "cpm-view-strip" });

        for (const color of palette.colors) {
          const cssVar = cssVarFor(palette.id, color.id);
          const hex = color.hex;
          const name = color.name;
          let label = `${name} · ${hex} · ${cssVar}`;
          if (contrast) {
            const rw = contrastRatio(hex, "#FFFFFF");
            const rb = contrastRatio(hex, "#000000");
            label += ` · ${contrastPart("W", rw)} · ${contrastPart("B", rb)}`;
          }

          const segment = strip.createEl("button", {
            cls: "cpm-strip-segment",
            title: label,
            attr: {
              type: "button",
              "aria-label": label,
            },
          });
          segment.type = "button";
          segment.dataset.hex = hex;
          segment.dataset.cssVar = cssVar;
          segment.dataset.paletteId = palette.id;
          segment.dataset.colorId = color.id;

          const fill = segment.createSpan({ cls: "cpm-strip-fill" });
          fill.style.background = `var(${cssVar}, ${hex})`;

          segment.createSpan({
            cls: "cpm-strip-caption",
            text: `${name} ${hex}`,
          });

          segment.addEventListener("click", () => {
            void copyWithNotice(hex, `Copied ${hex} (${name})`);
          });

          attachColorContextMenu(segment, hex, cssVar, name);
        }
        continue;
      }

      const grid = section.createDiv({ cls: "cpm-view-grid" });

      for (const color of palette.colors) {
        const cssVar = cssVarFor(palette.id, color.id);
        const hex = color.hex;
        const name = color.name;

        const swatch = grid.createEl("button", {
          cls: "cpm-view-swatch",
          attr: {
            type: "button",
            "aria-label": `${name} ${hex}`,
          },
        });
        swatch.type = "button";

        const fill = swatch.createDiv({ cls: "cpm-view-fill" });
        fill.style.background = `var(${cssVar}, ${hex})`;

        const meta = swatch.createDiv({ cls: "cpm-view-meta" });
        meta.createSpan({ cls: "cpm-view-name", text: name });
        meta.createSpan({ cls: "cpm-view-hex", text: hex });
        const varCode = meta.createEl("code", {
          cls: "cpm-view-var",
          text: cssVar,
        });

        if (contrast) {
          const ratioOnWhite = contrastRatio(hex, "#FFFFFF");
          const ratioOnBlack = contrastRatio(hex, "#000000");
          const contrastEl = meta.createSpan({ cls: "cpm-view-contrast" });
          contrastEl.createSpan({
            cls: "cpm-contrast-pill",
            text: contrastPart("W", ratioOnWhite),
          });
          contrastEl.createSpan({
            cls: "cpm-contrast-pill",
            text: contrastPart("B", ratioOnBlack),
          });
        }

        varCode.addEventListener("click", (event: MouseEvent) => {
          event.stopPropagation();
          void (async () => {
            const ok = await copyWithNotice(
              `var(${cssVar})`,
              `Copied var(${cssVar}) (${name})`,
              `var(${cssVar})`,
              doc,
            );
            if (ok) showCopiedBadge(swatch, "Copied var");
          })();
        });

        swatch.addEventListener("click", () => {
          void (async () => {
            const ok = await copyWithNotice(
              hex,
              `Copied ${hex} (${name})`,
              hex,
              doc,
            );
            if (ok) showCopiedBadge(swatch, "Copied hex");
          })();
        });

        attachColorContextMenu(swatch, hex, cssVar, name);
      }
    }
  }
}

export function registerPaletteView(
  plugin: Pick<Plugin, "registerMarkdownCodeBlockProcessor">,
  store: PaletteStoreLike,
): void {
  plugin.registerMarkdownCodeBlockProcessor(
    "palette-view",
    (
      source: string,
      el: HTMLElement,
      ctx: MarkdownPostProcessorContext,
    ) => {
      ctx.addChild(new PaletteViewChild(el, source, store));
    },
  );
}
