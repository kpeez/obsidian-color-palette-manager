import { Modal, Notice } from "obsidian";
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
import { copyText } from "./palette-view";

export interface ImportExportStoreLike {
  snapshot: PaletteSnapshot;
  state: { kind: string; snapshot: PaletteSnapshot };
  save(draft: PaletteSnapshot): Promise<any>;
}

type AnyStore = ImportExportStoreLike;

function clearElement(elm: HTMLElement): void {
  const anyEl = elm as any;
  if (typeof anyEl.empty === "function") {
    anyEl.empty();
    return;
  }
  if (typeof anyEl.replaceChildren === "function") {
    anyEl.replaceChildren();
    return;
  }
  elm.innerHTML = "";
}

function addManageClass(elm: HTMLElement): void {
  try {
    elm.classList?.add("manage-color-palettes");
  } catch {
    // Ignore in non-DOM environments.
  }
  const anyEl = elm as any;
  if (typeof anyEl.addClass === "function") {
    try {
      anyEl.addClass("manage-color-palettes");
    } catch {
      // classList above already applied.
    }
  }
}

function makeEl(doc: Document) {
  return function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
}

function buttonEl(
  doc: Document,
  text: string,
  className?: string,
): HTMLButtonElement {
  const el = makeEl(doc);
  const btn = el("button", className, text);
  btn.type = "button";
  return btn;
}

export class ImportPaletteModal extends Modal {
  private readonly store: AnyStore;
  private preview: ImportPreview | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(app: any, store: AnyStore) {
    super(app);
    this.store = store;
  }

  private snapshot(): PaletteSnapshot {
    const store: any = this.store as any;
    return (store?.snapshot ?? store?.state?.snapshot ?? {
      version: 1,
      palettes: [],
    }) as PaletteSnapshot;
  }

  onOpen(): void {
    addManageClass(this.modalEl);
    addManageClass(this.containerEl);
    addManageClass(this.contentEl);
    this.setTitle("Import color palette");

    const doc = this.contentEl.ownerDocument ?? document;
    const el = makeEl(doc);
    clearElement(this.contentEl);

    const textarea = el("textarea", "mcp-import-textarea");
    textarea.rows = 8;
    textarea.placeholder = [
      "Paste a Coolors URL, CSS :root snippet, JSON, or lines like:",
      "https://coolors.co/002fa7-ff6600-ffffff",
      ":root { --klein-blue: #002FA7; }",
      '[{"name": "Klein blue", "hex": "#002FA7"}]',
      "Klein blue: #002FA7",
    ].join("\n");
    this.contentEl.appendChild(textarea);

    const previewEl = el("div", "mcp-import-preview");
    this.contentEl.appendChild(previewEl);

    const snapshot = this.snapshot();

    const targetLabel = el("label", "mcp-import-target-label", "Import as");
    this.contentEl.appendChild(targetLabel);

    const targetSelect = el("select", "mcp-import-target-select");
    targetSelect.setAttribute("aria-label", "Import target");
    const newOption = el("option", undefined, "Create new palette");
    newOption.value = "__new__";
    targetSelect.appendChild(newOption);
    for (const palette of snapshot.palettes) {
      const opt = el("option", undefined, `Add to ${palette.name}`);
      opt.value = palette.id;
      targetSelect.appendChild(opt);
    }
    targetSelect.value = "__new__";
    this.contentEl.appendChild(targetSelect);

    const newFields = el("div", "mcp-import-new-fields");
    const nameInput = el("input", "mcp-import-name");
    nameInput.type = "text";
    nameInput.placeholder = "New palette name";
    nameInput.setAttribute("aria-label", "New palette name");
    const urlInput = el("input", "mcp-import-url");
    urlInput.type = "text";
    urlInput.placeholder = "URL (optional)";
    urlInput.setAttribute("aria-label", "URL (optional)");
    newFields.appendChild(nameInput);
    newFields.appendChild(urlInput);
    this.contentEl.appendChild(newFields);

    targetSelect.addEventListener("change", () => {
      newFields.style.display = targetSelect.value === "__new__" ? "" : "none";
    });

    const actions = el("div", "mcp-modal-actions");
    const importBtn = buttonEl(doc, "Import", "mcp-import-confirm");
    const cancelBtn = buttonEl(doc, "Cancel", "mcp-import-cancel");
    cancelBtn.addEventListener("click", () => this.close());
    actions.appendChild(cancelBtn);
    actions.appendChild(importBtn);
    this.contentEl.appendChild(actions);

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
          format: "unknown" as ImportPreview["format"],
          colors: [],
          skippedLines: 0,
          warnings: [(e as Error)?.message ?? String(e)],
        };
      }
      this.preview = preview;

      clearElement(previewEl);
      const pill = el("span", "mcp-import-format", String(preview.format));
      previewEl.appendChild(pill);

      const swatches = el("div", "mcp-import-swatches");
      for (const color of preview.colors) {
        const swatch = el("span", "mcp-import-swatch");
        swatch.style.background = color.hex;
        swatch.title = color.name;
        swatches.appendChild(swatch);
      }
      previewEl.appendChild(swatches);

      previewEl.appendChild(
        el("span", "mcp-import-count", `${preview.colors.length} colors`),
      );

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
        const span = el("span", "mcp-import-warnings", parts.join(" "));
        previewEl.appendChild(span);
      }

      const ready = (this.store as any)?.state?.kind === "ready";
      importBtn.disabled = preview.colors.length < 1 || !ready;
    };

    textarea.addEventListener("input", updatePreview);

    // Re-evaluate the ready gate if the store state changes while open.
    const maybeSubscribe = (this.store as any)?.subscribe;
    if (typeof maybeSubscribe === "function") {
      try {
        this.unsubscribe =
          maybeSubscribe.call(this.store, () => updatePreview()) ?? null;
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
          new Notice((e as Error)?.message ?? String(e));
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
  private readonly store: AnyStore;
  private unsubscribe: (() => void) | null = null;

  constructor(app: any, store: AnyStore) {
    super(app);
    this.store = store;
  }

  private snapshot(): PaletteSnapshot {
    const store: any = this.store as any;
    return (store?.snapshot ?? store?.state?.snapshot ?? {
      version: 1,
      palettes: [],
    }) as PaletteSnapshot;
  }

  onOpen(): void {
    addManageClass(this.modalEl);
    addManageClass(this.containerEl);
    addManageClass(this.contentEl);
    this.setTitle("Export color palettes");

    const doc = this.contentEl.ownerDocument ?? document;
    const el = makeEl(doc);
    clearElement(this.contentEl);

    const paletteSelect = el("select", "mcp-export-palette-select");
    paletteSelect.setAttribute("aria-label", "Palette to export");
    const allOption = el("option", undefined, "All palettes");
    allOption.value = "";
    paletteSelect.appendChild(allOption);
    for (const palette of this.snapshot().palettes) {
      const opt = el("option", undefined, palette.name);
      opt.value = palette.id;
      paletteSelect.appendChild(opt);
    }
    paletteSelect.value = "";
    this.contentEl.appendChild(paletteSelect);

    const formatSelect = el("select", "mcp-export-format-select");
    formatSelect.setAttribute("aria-label", "Export format");
    const formats: Array<[string, string]> = [
      ["css", "CSS :root"],
      ["excalidraw", "Excalidraw palette JSON"],
      ["tokens", "W3C Design Tokens JSON"],
      ["python", "Python / Matplotlib dict"],
    ];
    for (const [value, label] of formats) {
      const opt = el("option", undefined, label);
      opt.value = value;
      formatSelect.appendChild(opt);
    }
    formatSelect.value = "css";
    this.contentEl.appendChild(formatSelect);

    const previewEl = el("pre", "mcp-export-preview");
    this.contentEl.appendChild(previewEl);

    const exporters: Record<string, (snapshot: PaletteSnapshot, paletteIds?: string[] | null) => string> = {
      css: exportAsCss as any,
      excalidraw: exportAsExcalidrawPalette as any,
      tokens: exportAsDesignTokens as any,
      python: exportAsPythonDict as any,
    };

    const updatePreview = () => {
      const format = formatSelect.value || "css";
      const paletteIds = paletteSelect.value ? [paletteSelect.value] : null;
      const fn = exporters[format] ?? exporters.css;
      try {
        previewEl.textContent = String(fn(this.snapshot(), paletteIds));
      } catch (e) {
        previewEl.textContent = (e as Error)?.message ?? String(e);
      }
    };

    paletteSelect.addEventListener("change", updatePreview);
    formatSelect.addEventListener("change", updatePreview);

    const maybeSubscribe = (this.store as any)?.subscribe;
    if (typeof maybeSubscribe === "function") {
      try {
        this.unsubscribe =
          maybeSubscribe.call(this.store, () => updatePreview()) ?? null;
      } catch {
        this.unsubscribe = null;
      }
    }

    const actions = el("div", "mcp-modal-actions");
    const copyBtn = buttonEl(doc, "Copy to clipboard", "mcp-export-copy");
    copyBtn.addEventListener("click", () => {
      void (async () => {
        const ok = await copyText(previewEl.textContent ?? "");
        new Notice(
          ok ? "Copied export to clipboard." : "Could not copy export to clipboard.",
        );
      })();
    });
    const closeBtn = buttonEl(doc, "Close", "mcp-export-close");
    closeBtn.addEventListener("click", () => this.close());
    actions.appendChild(copyBtn);
    actions.appendChild(closeBtn);
    this.contentEl.appendChild(actions);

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
