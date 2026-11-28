# emergence-project/openpaper: fork changes

This fork adds a thin layer on top of [arshit09/OpenPaper](https://github.com/arshit09/OpenPaper) to use it as a slide, card and page editor.
Each change is one pull request and stays small, so upstream releases merge easily.
Fork-only code is marked "OpenPaper fork extension" in comments and tool descriptions.

## Shared stylesheet and class names

- The file keeps one shared stylesheet (`PaperDocument.stylesheet`, saved in `tokens.json` in a design folder).
- `write_html` and paste read it before the snippet's own `<style>`, so `class="…"` resolves without sending the CSS again.
- Imported layers keep their `class` names (`attrs.class`). Copy as HTML writes them back.
- MCP tools: `get_stylesheet`, `set_stylesheet` (replace or append), `update_class_styles` (restyle every layer of a class, one undo step).
- Layers still carry their own inline styles. Changing the sheet does not restyle layers already on the canvas; `update_class_styles` does.

## Tables and grids

- `<table>` becomes a CSS grid before import (`packages/core/src/html/table.ts`): one layer per cell, named "Cell r-c" / "Header r-c".
- colspan and rowspan become grid spans; `<col>` widths or the first cell width set the column widths; `border-spacing` becomes the gap.
- A row's background, colour and font reach its cells (rows have no layer). Cells are flex columns, so vertical-align and text-align still place the text.
- The inspector's Layout section has a Grid option with a Columns field (`grid-template-columns`).

## Absolute layers stay on their box

- `position: relative` without offsets is kept (upstream dropped it as inert, so absolute children jumped to the artboard corner).
- When an absolute layer lands in a flow frame that is not positioned (import, paste, `update_styles`, `move_nodes`), the frame gets `position: relative` (`packages/core/src/editing/containing-block.ts`).
- Artboards and freeform frames are already positioned and stay as they are.

## Superscript and subscript

- `verticalAlign` is a text-run property, so `<sup>`, `<sub>` and spans with `vertical-align: super / sub` stay raised or lowered inside one text layer (footnote marks, formulas).
- `<sup>` and `<sub>` add `font-size: smaller`, as browsers draw them. Copy as HTML keeps them.

## Slide mode

- A page is a deck; its artboards are the slides, in reading order (rows top to bottom, then left to right, as the N shortcut walks them).
- Slides button in the top bar (Mod+Alt+S): a strip of live thumbnails under the canvas, the selected slide's speaker notes, Present and Presenter view. The agent's prompt box moves up while the strip is open.
- Drag a thumbnail to reorder: slides swap canvas spots, so the canvas and the order agree (one undo step).
- Present (Mod+Enter, or double-click a thumbnail): full window; arrows, Space, PageUp/PageDown, Home/End, click; Esc ends.
- Presenter view: current slide, next slide, notes, timer in this window; the slides in a second window (allow pop-ups).
- Notes are stored on the artboard (`attrs.notes`), set with the editor command `setNotes`.
- Code: `apps/editor/src/editor/slides/`; small hooks in `EditorView.tsx`, `TopBar.tsx`, `shortcuts.ts`.

## Claude Slides decks

- `import_deck` reads a deck in the folder format of Claude's Slides artifacts (`project/deck.json`, `project/deck.css`, `project/slides/<id>.html`) into a new page named after the deck.
- Each slide becomes an artboard (1920×1080, or 1440×1080 for `"size": "4:3"`), five to a row in deck order, so the slide strip shows them in order.
- The `<section>` stays the slide's root, so the deck's `section { … }` rules apply; `deck.css` joins the shared stylesheet, so its classes keep working in later `write_html` calls.
- The last `<aside>` of a slide becomes its speaker notes; the slide id and section starts are kept on the artboard (`attrs.deckId`, `attrs.deckSection`).
- Fonts load by family name from Google Fonts. Images next to the deck come along; `/_blob/…` images (uploaded to the artifact) and `::before` / `::after` content (page counters) do not, and the tool says so.
- `export_deck` writes a page's artboards back as a deck folder under the exports folder: slide ids, notes and sections survive a round trip, the shared stylesheet becomes `deck.css`, the fonts in use become `faces`, and media files are copied to `project/slides/assets/`.
- Format code: `packages/core/src/deck/deck.ts`; tools: `packages/server/src/tools/deck-tools.ts`.

## List markers

- `<ul>` / `<ol>` items keep their bullets and numbers (`packages/core/src/html/lists.ts`). Upstream dropped them.
- Each `<li>` becomes a flex row with a "Marker" layer placed outside it (absolute, ending at the item's left edge), as browsers draw `list-style-position: outside`, so wrapped lines stay under the text.
- Nested lists use •, ◦, ▪. `list-style-type` (decimal, alpha, roman, disc, circle, square), `start`, `value` and `reversed` work; `list-style: none` and items restyled as flex or block have no marker.

## Mac app

- `apps/macos/install.sh` builds the clone, keeps the server running with a LaunchAgent (starts at login, restarts after a crash) and opens the editor; `uninstall.sh` removes it. See `apps/macos/README.md`.
- The editor has a web app manifest and 192/512 px icons, so Safari's Add to Dock and Chrome's Install give OpenPaper its own window and Dock icon. The server serves `.webmanifest` files with their type.
