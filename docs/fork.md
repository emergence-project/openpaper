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
