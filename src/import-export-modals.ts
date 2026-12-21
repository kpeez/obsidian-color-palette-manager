import { Modal, Notice, type App } from "obsidian";
import {
  cloneSnapshot,
  slugifyId,
  uniqueId,
  type PaletteSnapshot,
} from "./palettes";
import { parsePaletteImport, type ImportPreview } from "./importers";
import {
  exportAsCss,
  exportAsDesignTokens,
  exportAsExcalidrawPalette,
  exportAsPythonDict,
} from "./exporters";
import { copyText } from "./clipboard";

export interface ImportExportStoreLike {
  snapshot: PaletteSnapshot;
  state: { kind: string; snapshot: PaletteSnapshot };
  save(draft: PaletteSnapshot): Promise<unknown>;
  subscribe?: (fn: () => void) => (() => void) | undefined;
}

interface ObsidianDomHelpers {
  empty?: () => void;
  addClass?: (cls: string) => void;
}

function clearElement(elm: HTMLElement): void {
  const helper = elm as HTMLElement & ObsidianDomHelpers;
  if (typeof helper.empty === "function") {
    helper.empty();
    return;
  }
  elm.replaceChildren();
}

function addScopeClass(elm: HTMLElement): void {
  try {
    elm.classList?.add("color-palette-manager");
  } catch {
    // Ignore in non-DOM environments.
  }
  const helper = elm as HTMLElement & ObsidianDomHelpers;
  if (typeof helper.addClass === "function") {
    try {
      helper.addClass("color-palette-manager");
    } catch {
      // classList above already applied.
    }
  }
}

function buttonEl(
  parent: HTMLElement,
  text: string,
  cls?: string,
): HTMLButtonElement {
  const btn = parent.createEl("button", {
    cls,
    text,
    attr: { type: "button" },
  });
  btn.type = "button";
  return btn;
}

export class ImportPaletteModal extends Modal {
  private readonly store: ImportExportStoreLike;
  private preview: ImportPreview | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(app: App, store: ImportExportStoreLike) {
    super(app);
    this.store = store;
  }

  private snapshot(): PaletteSnapshot {
    return (
      this.store.snapshot ??
      this.store.state?.snapshot ?? {
        version: 1,
        palettes: [],
      }
    );
  }

  onOpen(): void {
    addScopeClass(this.modalEl);
    addScopeClass(this.containerEl);
    addScopeClass(this.contentEl);
    this.setTitle("Import color palette");

    clearElement(this.contentEl);

    const textarea = this.contentEl.createEl("textarea", {
      cls: "cpm-import-textarea",
    });
    textarea.rows = 8;
    textarea.placeholder = [
      "Paste a Coolors URL, CSS :root snippet, JSON, or lines like:",
      "https://coolors.co/002fa7-ff6600-ffffff",
      ":root { --klein-blue: #002FA7; }",
      '[{"name": "Klein blue", "hex": "#002FA7"}]',
      "Klein blue: #002FA7",
    ].join("\n");

    const previewEl = this.contentEl.createDiv({ cls: "cpm-import-preview" });

    const snapshot = this.snapshot();

    this.contentEl.createEl("label", {
      cls: "cpm-import-target-label",
      text: "Import as",
    });

    const targetSelect = this.contentEl.createEl("select", {
      cls: "cpm-import-target-select",
      attr: { "aria-label": "Import target" },
    });
    targetSelect.createEl("option", {
      value: "__new__",
      text: "Create new palette",
    });
    for (const palette of snapshot.palettes) {
      targetSelect.createEl("option", {
        value: palette.id,
        text: `Add to ${palette.name}`,
      });
    }
    targetSelect.value = "__new__";

    const newFields = this.contentEl.createDiv({
      cls: "cpm-import-new-fields",
    });
    const nameInput = newFields.createEl("input", {
      cls: "cpm-import-name",
      type: "text",
      placeholder: "New palette name",
      attr: { "aria-label": "New palette name" },
    });
    const urlInput = newFields.createEl("input", {
      cls: "cpm-import-url",
      type: "text",
      placeholder: "URL (optional)",
      attr: { "aria-label": "URL (optional)" },
    });

    targetSelect.addEventListener("change", () => {
      newFields.classList.toggle("cpm-hidden", targetSelect.value !== "__new__");
    });

    const actions = this.contentEl.createDiv({ cls: "cpm-modal-actions" });
    const cancelBtn = buttonEl(actions, "Cancel", "cpm-import-cancel");
    const importBtn = buttonEl(actions, "Import", "cpm-import-confirm");
    cancelBtn.addEventListener("click", () => this.close());

    const updatePreview = () => {
      const raw = textarea.value ?? "";
      const existingIds = new Set<string>();
      for (const palette of this.snapshot().palettes) {
        existingIds.add(palette.id);
        for (const color of palette.colors) existingIds.add(color.id);
      }
      let preview: ImportPreview;
      try {
        preview = parsePaletteImport(raw, existingIds);
      } catch (e) {
        preview = {
          format: "unknown",
          colors: [],
          skippedLines: 0,
          warnings: [e instanceof Error ? e.message : String(e)],
        };
      }
      this.preview = preview;

      clearElement(previewEl);
      previewEl.createSpan({
        cls: "cpm-import-format",
        text: String(preview.format),
      });

      const swatches = previewEl.createDiv({ cls: "cpm-import-swatches" });
      for (const color of preview.colors) {
        const swatch = swatches.createSpan({
          cls: "cpm-import-swatch",
          title: color.name,
        });
        swatch.style.background = color.hex;
      }

      previewEl.createSpan({
        cls: "cpm-import-count",
        text: `${preview.colors.length} colors`,
      });

      const warnings = preview.warnings ?? [];
      if ((preview.skippedLines ?? 0) > 0 || warnings.length > 0) {
        const parts: string[] = [];
        if ((preview.skippedLines ?? 0) > 0) {
          parts.push(`Skipped ${preview.skippedLines} lines.`);
        }
        for (const warning of warnings.slice(0, 3)) {
          parts.push(String(warning));
        }
        if (warnings.length > 3) {
          parts.push(`and ${warnings.length - 3} more warnings`);
        }
        previewEl.createSpan({
          cls: "cpm-import-warnings",
          text: parts.join(" "),
        });
      }

      const ready = this.store.state?.kind === "ready";
      importBtn.disabled = preview.colors.length < 1 || !ready;
    };

    textarea.addEventListener("input", updatePreview);

    // Re-evaluate the ready gate if the store state changes while open.
    if (typeof this.store.subscribe === "function") {
      try {
        this.unsubscribe = this.store.subscribe(() => updatePreview()) ?? null;
      } catch {
        this.unsubscribe = null;
      }
    }

    importBtn.addEventListener("click", () => {
      if (importBtn.disabled) return;
      void (async () => {
        const preview = this.preview;
        if (!preview || preview.colors.length < 1) return;
        importBtn.disabled = true;
        const target = targetSelect.value;
        try {
          const draft = cloneSnapshot(this.snapshot());
          let paletteName: string;
          if (target === "__new__") {
            const name = nameInput.value.trim();
            const url = urlInput.value.trim();
            const takenPaletteIds = new Set(draft.palettes.map((p) => p.id));
            const base =
              name || preview.colors[0]?.name || "Imported palette";
            const paletteId = uniqueId(slugifyId(base), takenPaletteIds);
            const takenColorIds = new Set<string>();
            const colors = preview.colors.map((c) => {
              const id = uniqueId(c.id, takenColorIds);
              takenColorIds.add(id);
              return { id, name: c.name, hex: c.hex };
            });
            paletteName = name || "Imported palette";
            draft.palettes.push({
              id: paletteId,
              name: paletteName,
              ...(url ? { url } : {}),
              colors,
            });
          } else {
            const palette = draft.palettes.find((p) => p.id === target);
            if (!palette) {
              new Notice(`Palette not found: ${target}`);
              return;
            }
            paletteName = palette.name;
            const taken = new Set(palette.colors.map((c) => c.id));
            for (const c of preview.colors) {
              // Preserve the preview ID; uniquify against the target palette.
              const id = uniqueId(c.id, taken);
              taken.add(id);
              palette.colors.push({ id, name: c.name, hex: c.hex });
            }
          }
          await this.store.save(draft);
          new Notice(`Imported ${preview.colors.length} colors into ${paletteName}.`);
          this.close();
        } catch (e) {
          importBtn.disabled = false;
          new Notice(e instanceof Error ? e.message : String(e));
        }
      })();
    });

    updatePreview();
  }

  onClose(): void {
    try {
      this.unsubscribe?.();
    } catch {
      // Ignore a failing unsubscribe.
    }
    this.unsubscribe = null;
    clearElement(this.contentEl);
  }
}

export class ExportPaletteModal extends Modal {
  private readonly store: ImportExportStoreLike;
  private unsubscribe: (() => void) | null = null;

  constructor(app: App, store: ImportExportStoreLike) {
    super(app);
    this.store = store;
  }

  private snapshot(): PaletteSnapshot {
    return (
      this.store.snapshot ??
      this.store.state?.snapshot ?? {
        version: 1,
        palettes: [],
      }
    );
  }

  onOpen(): void {
    addScopeClass(this.modalEl);
    addScopeClass(this.containerEl);
    addScopeClass(this.contentEl);
    this.setTitle("Export color palettes");

    const doc = this.contentEl.ownerDocument ?? activeDocument;
    clearElement(this.contentEl);

    const paletteSelect = this.contentEl.createEl("select", {
      cls: "cpm-export-palette-select",
      attr: { "aria-label": "Palette to export" },
    });
    paletteSelect.createEl("option", { value: "", text: "All palettes" });
    for (const palette of this.snapshot().palettes) {
      paletteSelect.createEl("option", {
        value: palette.id,
        text: palette.name,
      });
    }
    paletteSelect.value = "";

    const formatSelect = this.contentEl.createEl("select", {
      cls: "cpm-export-format-select",
      attr: { "aria-label": "Export format" },
    });
    const formats: Array<[string, string]> = [
      ["css", "CSS :root"],
      ["excalidraw", "Excalidraw palette JSON"],
      ["tokens", "W3C Design Tokens JSON"],
      ["python", "Python / Matplotlib dict"],
    ];
    for (const [value, label] of formats) {
      formatSelect.createEl("option", { value, text: label });
    }
    formatSelect.value = "css";

    const previewEl = this.contentEl.createEl("pre", {
      cls: "cpm-export-preview",
    });

    const exporters: Record<
      string,
      (snapshot: PaletteSnapshot, paletteIds?: string[] | null) => string
    > = {
      css: exportAsCss,
      excalidraw: exportAsExcalidrawPalette,
      tokens: exportAsDesignTokens,
      python: exportAsPythonDict,
    };

    const updatePreview = () => {
      const format = formatSelect.value || "css";
      const paletteIds = paletteSelect.value ? [paletteSelect.value] : null;
      const fn = exporters[format] ?? exporters.css;
      try {
        previewEl.textContent = fn(this.snapshot(), paletteIds);
      } catch (e) {
        previewEl.textContent = e instanceof Error ? e.message : String(e);
      }
    };

    paletteSelect.addEventListener("change", updatePreview);
    formatSelect.addEventListener("change", updatePreview);

    if (typeof this.store.subscribe === "function") {
      try {
        this.unsubscribe = this.store.subscribe(() => updatePreview()) ?? null;
      } catch {
        this.unsubscribe = null;
      }
    }

    const actions = this.contentEl.createDiv({ cls: "cpm-modal-actions" });
    const copyBtn = buttonEl(actions, "Copy to clipboard", "cpm-export-copy");
    copyBtn.addEventListener("click", () => {
      void (async () => {
        const ok = await copyText(previewEl.textContent ?? "", doc);
        new Notice(
          ok ? "Copied export to clipboard." : "Could not copy export to clipboard.",
        );
      })();
    });
    const closeBtn = buttonEl(actions, "Close", "cpm-export-close");
    closeBtn.addEventListener("click", () => this.close());

    updatePreview();
  }

  onClose(): void {
    try {
      this.unsubscribe?.();
    } catch {
      // Ignore a failing unsubscribe.
    }
    this.unsubscribe = null;
    clearElement(this.contentEl);
  }
}
