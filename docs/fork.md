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
