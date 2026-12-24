# Obsidian Color Palette Manager

Color Palette Manager stores named color palettes in `.obsidian/palettes.yaml`, emits live `:root` CSS custom properties (`--palette-<palette-id>-<color-id>`), renders interactive swatches in notes, and adds a named-swatch tray inside Style Settings color pickers.

![Palette view cards with WCAG contrast pills and inline color chips](docs/palette-view-cards.png)

## Installation

### Community plugins

Once approved in the Obsidian Community Plugins directory:

1. Open **Settings** > **Community plugins** and turn off **Restricted mode**.
2. Select **Browse** and search for **Color Palette Manager**.
3. Select **Install**, then **Enable**.

### BRAT (beta testing)

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) community plugin.
2. Open **Settings** > **BRAT** and select **Add beta plugin**.
3. Enter `kpeez/obsidian-color-palette-manager` and select **Add plugin**.
4. Enable **Color Palette Manager** under **Settings** > **Community plugins**.

### Manual

Download `manifest.json`, `main.js`, and `styles.css` from the latest GitHub Release into `<vault>/.obsidian/plugins/color-palette-manager/`, then enable **Color Palette Manager** in **Settings** > **Community plugins**.

## Quick start

1. Open **Settings** > **Color Palette Manager** and select **Create .obsidian/palettes.yaml** to persist the starter palettes on disk.
2. Reference any color in CSS snippets with `var(--palette-<palette-id>-<color-id>)`, for example `var(--palette-flexoki-blue-600)` or `var(--palette-starter-cobalt)`.
3. Render palettes inside any note with a `palette-view` code block:

````markdown
```palette-view
palettes: [flexoki, starter]
layout: strip
contrast: true
```
````

![Horizontal strip view for Flexoki and Starter palettes](docs/palette-view-strip.png)

## Features

- **Single YAML source (`.obsidian/palettes.yaml`):** Stored outside the plugin directory so updates or uninstalls never delete your palettes. Edits preserve comments via the `yaml` AST, check for disk conflicts via `vault.adapter.process()`, and write a `.bak` backup before saving.
- **Live CSS variables:** Injects `:root { --palette-<palette-id>-<color-id>: #RRGGBB; }` and triggers `css-change` only when the compiled CSS changes.
- **Style Settings Pickr tray:** Inserts a filterable named-swatch tray into open Style Settings Pickr pickers (Settings modal and side pane, opaque and opacity-enabled fields). Press **Enter** to apply the first match, **Escape** to clear the filter, or right-click a swatch to copy its hex or CSS variable.
- **In-note `palette-view` blocks:** Supports `cards` (default) and `strip` layouts plus optional `contrast: true` WCAG contrast pills against white and black. Click a swatch to copy `#RRGGBB`, click the variable pill to copy `var(--palette-...)`, or select **Copy CSS** in the palette header.
- **Inline color chips:** Shows a clickable color chip before known `--palette-...` tokens and `#RRGGBB` hex codes in Reading View and Live Preview. Toggle under **Settings** > **Color Palette Manager** > **Inline color chips in notes**.
- **Import and export:** Import from a Coolors URL, CSS custom properties, JSON or W3C Design Tokens, or plain `Name: #HEX` lines with live preview. Export any palette or all palettes as CSS `:root`, Excalidraw palette JSON, W3C Design Tokens JSON, or a Python/Matplotlib dictionary.

![Style Settings Pickr named-swatch tray](docs/pickr-tray.png)

![Import color palette modal](docs/import-modal.png)

![Export color palettes modal](docs/export-modal.png)

## YAML schema

Palettes live in `<vault>/.obsidian/palettes.yaml` (or `<configDir>/palettes.yaml` if you customized your config folder):

```yaml
version: 1
palettes:
  - id: starter
    name: Starter
    url: https://example.com/palette # optional
    colors:
      - id: cobalt
        name: Cobalt
        hex: "#2563EB"
```

- `id` values must match `/^[a-z][a-z0-9-]*$/` and are unique per palette (and per color within a palette).
- `hex` values must be quoted opaque `#RRGGBB` (or `#RGB`, normalized to `#RRGGBB`).
- Each entry compiles to `--palette-<palette-id>-<color-id>`.

## Commands

1. **Copy named color (hex):** Fuzzy-search all colors and copy `#RRGGBB`.
2. **Copy named color (CSS variable):** Fuzzy-search all colors and copy `var(--palette-<palette>-<color>)`.
3. **Insert named color (hex):** Insert `#RRGGBB` at the active editor cursor.
4. **Insert named color (CSS variable):** Insert `var(--palette-<palette>-<color>)` at the active editor cursor.
5. **Import color palette…:** Open the multi-format palette importer modal.
6. **Export color palettes…:** Open the multi-format palette exporter modal.
7. **Reload palettes from YAML:** Re-read `.obsidian/palettes.yaml` from disk and refresh CSS variables and views.

## Development

```bash
npm install
npm run check   # typecheck, lint (with eslint-plugin-obsidianmd), Vitest suite, production build
```

Before a merge, run `.githooks/check merge` in a clean checkout, or `repo-checks run merge` if you have the shared hook. The check needs [mise](https://mise.jdx.dev), which supplies Node 22. It runs `npm ci`, then `npm run check`.

## Credits and license

- Bundled **Flexoki** colors are created by Steph Ango ([stephango.com/flexoki](https://stephango.com/flexoki)) and redistributed under the MIT License.
- MIT License. See [LICENSE](LICENSE).
