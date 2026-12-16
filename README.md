# Manage Color Palettes (Obsidian Plugin)

Manage named color palettes in `.obsidian/palettes.yaml`, emit live `:root` CSS custom properties (`--palette-<palette-id>-<color-id>`), display interactive swatches in notes, and pick named swatches inside Style Settings color pickers.

## Features

- **Single YAML source (`.obsidian/palettes.yaml`):** Stored outside the plugin directory so updating or uninstalling the plugin never deletes your palettes. Comment-preserving YAML edits via the `yaml` AST, optimistic conflict detection via `vault.adapter.process()`, and `.bak` backups before writes.
- **Live CSS variables:** Automatically injects `:root { --palette-<palette-id>-<color-id>: #RRGGBB; }` and refreshes Maps when compiled CSS changes.
- **Style Settings Pickr integration:** Adds a compact, filterable named-swatch tray inside open Style Settings color pickers (supports both Settings modal and side-pane view, opaque and opacity-enabled settings). The swatch matching the picker's current color is highlighted (`Active: …` in the hover label); press Enter in the tray search to apply the first match, Escape to clear it; right-click a swatch to copy its hex or CSS variable.
- **In-note visualization (`palette-view`):** Render any or all palettes inside Markdown notes without duplicating hex codes:
  ````markdown
  ```palette-view
  palettes: [personal, eds]
  layout: strip
  contrast: true
  ```
  ````
  Cards layout (default): click a swatch to copy `#RRGGBB`, click the `--palette-…` pill to copy `var(--palette-…)`, right-click for both options; `contrast: true` adds a WCAG contrast pill (ratio + grade on white/black) to each card. Strip layout renders one horizontal color strip per palette. The header shows the color count and a **Copy CSS** button.
- **Inline color chips:** In Reading View and Live Preview, a small color chip appears before each known `--palette-…` token and each `#RRGGBB` hex in your notes. Click a chip to copy its hex (or `var(--palette-…)` for tokens). Toggle under **Settings → Manage Color Palettes → Inline color chips in notes** (stored in the plugin's `data.json`, separate from `palettes.yaml`).
- **Command palette picker:** Fuzzy search across all named colors to copy `#RRGGBB` or `var(--palette-...)`, insert either form at the cursor (**Insert named color (hex/CSS variable)**), plus **Import color palette…**, **Export color palettes…**, and **Reload palettes from YAML** commands.
- **Import & export:** Import from a Coolors URL, CSS custom properties, JSON/W3C Design Tokens, or a plain `Name: #HEX` list (live preview before saving). Export as CSS `:root`, Excalidraw palette JSON, W3C Design Tokens JSON, or a Python/Matplotlib dict — per palette or all palettes.
- **Settings UI:** Filter palettes/colors, add palettes and colors with inline forms (IDs are generated from the names you type), edit, reorder, and delete directly in Obsidian without breaking stable color IDs. Palette summaries show a mini color-dot preview strip.

## Development & Installation

```sh
npm install
npm run typecheck
npm test
npm run build
```

Install into a vault by linking or copying `manifest.json`, `main.js`, and `styles.css` into `<vault>/.obsidian/plugins/manage-color-palettes/`, then enable **Manage Color Palettes** under **Settings → Community plugins**.
