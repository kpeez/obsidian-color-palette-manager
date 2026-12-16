# Manage Color Palettes (Obsidian Plugin)

Manage named color palettes in `.obsidian/palettes.yaml`, emit live `:root` CSS custom properties (`--palette-<palette-id>-<color-id>`), display interactive swatches in notes, and pick named swatches inside Style Settings color pickers.

## Features

- **Single YAML source (`.obsidian/palettes.yaml`):** Stored outside the plugin directory so updating or uninstalling the plugin never deletes your palettes. Comment-preserving YAML edits via the `yaml` AST, optimistic conflict detection via `vault.adapter.process()`, and `.bak` backups before writes.
- **Live CSS variables:** Automatically injects `:root { --palette-<palette-id>-<color-id>: #RRGGBB; }` and refreshes Maps when compiled CSS changes.
- **Style Settings Pickr integration:** Adds a compact, filterable named-swatch tray inside open Style Settings color pickers (supports both Settings modal and side-pane view, opaque and opacity-enabled settings).
- **In-note visualization (`palette-view`):** Render any or all palettes inside Markdown notes without duplicating hex codes:
  ````markdown
  ```palette-view
  palettes: [personal, eds]
  ```
  ````
  Click a swatch to copy `#RRGGBB`; right-click for **Copy hex** or **Copy CSS variable**.
- **Command palette picker:** Fuzzy search across all named colors to copy `#RRGGBB` or `var(--palette-...)`, plus a **Reload palettes from YAML** command.
- **Settings UI:** Add, edit, reorder, and delete palettes and colors directly in Obsidian without breaking stable color IDs.

## Development & Installation

```sh
npm install
npm run typecheck
npm test
npm run build
```

Install into a vault by linking or copying `manifest.json`, `main.js`, and `styles.css` into `<vault>/.obsidian/plugins/manage-color-palettes/`, then enable **Manage Color Palettes** under **Settings → Community plugins**.
