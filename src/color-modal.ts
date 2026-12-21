import {
  FuzzySuggestModal,
  Notice,
  type App,
  type FuzzyMatch,
} from "obsidian";
import {
  cssVarFor,
  type ColorEntry,
  type PaletteSnapshot,
} from "./palettes";
import { copyText, type PaletteStoreLike } from "./palette-view";

export interface ColorChoice {
  paletteId: string;
  paletteName: string;
  color: ColorEntry;
  cssVar: string;
}

export type CopyMode = "hex" | "var";

export function buildColorChoices(
  snapshot: PaletteSnapshot,
): ColorChoice[] {
  const choices: ColorChoice[] = [];
  for (const palette of snapshot.palettes) {
    for (const color of palette.colors) {
      choices.push({
        paletteId: palette.id,
        paletteName: palette.name,
        color,
        cssVar: cssVarFor(palette.id, color.id),
      });
    }
  }
  return choices;
}

export function formatChoice(choice: ColorChoice): string {
  return `${choice.color.name} ${choice.color.hex} ${choice.cssVar} ${choice.paletteName}`;
}

export async function copyColorChoice(
  choice: ColorChoice,
  mode: CopyMode = "hex",
): Promise<void> {
  if (mode === "var") {
    const text = `var(${choice.cssVar})`;
    const ok = await copyText(text);
    new Notice(
      ok ? `Copied ${text} (${choice.color.name})` : `Could not copy ${text}`,
    );
  } else {
    const ok = await copyText(choice.color.hex);
    new Notice(
      ok
        ? `Copied ${choice.color.hex} (${choice.color.name})`
        : `Could not copy ${choice.color.hex}`,
    );
  }
}

export interface EditorInserter {
  replaceSelection(text: string): void;
}

export function insertColorChoice(
  editor: EditorInserter,
  choice: ColorChoice,
  mode: CopyMode = "hex",
): void {
  editor.replaceSelection(
    mode === "var" ? `var(${choice.cssVar})` : choice.color.hex,
  );
}

export class ColorPickerModal extends FuzzySuggestModal<ColorChoice> {
  private readonly store: PaletteStoreLike;
  private readonly mode: CopyMode;
  private readonly onChoose?: (choice: ColorChoice) => void;

  constructor(
    app: App,
    store: PaletteStoreLike,
    mode: CopyMode = "hex",
    opts?: { onChoose?: (choice: ColorChoice) => void },
  ) {
    super(app);
    this.store = store;
    this.mode = mode;
    this.onChoose = opts?.onChoose;
    this.modalEl?.classList.add("color-palette-manager");
    this.containerEl?.classList.add("color-palette-manager");
  }

  onOpen(): void {
    void super.onOpen();
    this.modalEl?.classList.add("color-palette-manager");
    this.containerEl?.classList.add("color-palette-manager");
  }

  getItems(): ColorChoice[] {
    return buildColorChoices(this.store.snapshot);
  }

  getItemText(item: ColorChoice): string {
    return formatChoice(item);
  }

  onChooseItem(item: ColorChoice): void {
    try {
      if (this.onChoose) {
        this.onChoose(item);
      } else {
        void copyColorChoice(item, this.mode);
      }
    } finally {
      this.close();
    }
  }

  renderSuggestion(match: FuzzyMatch<ColorChoice>, el: HTMLElement): void {
    const item = (
      (match as unknown as { item?: ColorChoice } | null)?.item ??
      (match as unknown as ColorChoice)
    ) as ColorChoice | undefined;

    el.empty();
    if (!item?.color) return;

    const row = el.createDiv({ cls: "cpm-modal-row" });

    const swatch = row.createSpan({ cls: "cpm-modal-swatch" });
    swatch.style.background = item.color.hex;

    row.createSpan({ cls: "cpm-modal-name", text: item.color.name });
    row.createSpan({ cls: "cpm-modal-palette", text: item.paletteName });
    row.createSpan({ cls: "cpm-modal-hex", text: item.color.hex });
    row.createEl("code", { cls: "cpm-modal-var", text: item.cssVar });
  }
}
