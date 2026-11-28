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

## Design system

- A file's design system is what it already keeps: tokens (CSS variables), the shared stylesheet and its classes, components and design notes (`PaperDocument.designNotes`, DESIGN.md-style prose, saved in `tokens.json`).
- `import_deck` turns the deck's `:root` variables into tokens, so slides keep `var(--accent)` and one token edit restyles the deck; `export_deck` writes the tokens back as a `:root` block at the top of `deck.css`. Aliases (`var(--x)`) and values whose kind can't be told stay in the CSS (`packages/core/src/tokens/css-tokens.ts`).
- System tab (the design system) in the left panel (Alt+3): colour swatches (click copies `var(--name)`), fonts, the classes layers use with counts (click selects those layers), components (+ saves the selected layer, Insert puts a copy into the selected frame or on the page), the shared stylesheet and the design notes, each with Save.
- Components (`packages/core/src/editing/components.ts`): saving copies the layer to a "Components" page with a name (`attrs.component`); inserting makes an independent copy marked `attrs.componentOf`. Editing a component does not change earlier copies.
- MCP tools:
  - `get_design_system`: notes, tokens by type, classes, components and the stylesheet in one read.
  - `import_design_system`: a folder with `tokens.css` (and other `.css`), `DESIGN.md` and `manifest.json`, or one `.css` / `.md` file.
  - `save_component`, `insert_component`.
  - `draw_design_system`: an artboard with swatches, fonts, type sizes, spacing and radius (through `var(--token)`), text classes as samples, other class names and copies of the components.
- Ideas taken from Design Studio AI (library of tokens, components and notes; capture a selection as a component; folder import; drawing the system); no code from it.

## PowerPoint export

- `export_pptx` and the slide strip's PowerPoint button write a page's artboards as a .pptx, one slide per artboard in reading order.
- Each slide is a picture of the artboard with its text on top as PowerPoint text boxes: font, size, colour, weight, italics, underline, alignment, line height, letter spacing and sup/sub carry over, so the slide looks like the canvas and its words stay editable.
- Text that PowerPoint can't draw the same way (rotated, gradient fill, outline, shadow, filters, ellipsis) stays in the picture. `text: "picture"` makes picture-only slides.
- Speaker notes become slide notes. The slide size follows the first artboard (1920×1080 → 13.33 × 7.5 in).
- Code: `packages/core/src/deck/pptx.ts` (the file, no new dependency: zipped with fflate), `packages/server/src/render/pptx-slide.ts` (reads the text in the render page), `pagePptx` in `deck-tools.ts`.

## Slide layouts

- Slide strip: "＋ Add slide" adds a slide from a layout after the page's last slide (five to a row), at the size of the first slide. MCP: `add_slide` with the slide's text and notes.
- Layouts: title, section, agenda, title and bullets, two columns, quote, big number, image and text, closing (`packages/core/src/deck/layouts.ts`).
- Colours and fonts come from the file's tokens when it has them (`--ink`, `--accent`, `--paper`, `--line`, `--font-display` …) as `var(--token)`, so new slides follow the design system and later token edits; otherwise a plain default.
- Placeholder text only fills an empty layout from the editor; with content given, optional lines (kicker, subtitle, footer, caption) are left out unless sent.

## App design

- Size presets for artboards in the inspector (Position & size): phones (iPhone 16, 16 Pro Max, SE, Android), tablets (iPad mini, iPad Pro 11" / 13"), desktops, slides, social posts (4:5, square, story / reels / shorts, YouTube thumbnail) and print (A4, Letter), with a portrait / landscape swap.
- App screens from templates: with nothing selected, the inspector's "App screens" adds one after the page's last artboard. Templates: home, list, detail, sign in, settings, onboarding (phone: status bar, tab bar, home indicator) and a desktop dashboard. Colours and fonts come from the file's tokens, as for slide layouts. MCP: `add_screen` (template, device, title / items / button).
- Prototype links: the inspector's "Prototype" section (or `set_prototype_link`) makes a layer go to another artboard on the page, the next or previous one, or back to the screen shown before, when clicked in the show. Present (Mod+Enter) plays the screens as a clickable prototype; other clicks still go to the next screen.
- Code: `packages/core/src/deck/screens.ts` (presets, templates, links), `apps/editor/src/editor/panels/AppDesign.tsx`, `apps/editor/src/editor/slides/prototype.ts`.

## Video export

- `export_video`, the export dialog (MP4 / WebM) and the slide strip's Video button record artboards as one video. The `export` tool's `mp4` / `webm` formats work too (they used to fail).
- Each artboard plays its animations (CSS animations from `write_html`, SVG animations, videos, Lottie) for their own length: finite ones to their end, endless loops for one cycle. An artboard with nothing moving is held for 3 s; `durationMs` sets one length for all.
- Artboards follow one another in reading order (a slide deck becomes a video); artboards of another size are fitted into the first one's frame.
- Frames are taken at fixed moments (every animation is seeked, as in screenshots with a time), so the motion is smooth however slow the capture is. Shaders stay still.
- Needs ffmpeg (`brew install ffmpeg` on a Mac, or `OPENPAPER_FFMPEG`); without it the export says how to install it. It is not bundled.
- Code: `packages/server/src/render/video.ts` (ffmpeg, motion length), `RenderService.videoFrames`, `packages/server/src/tools/video-tools.ts`.

## Card news

- Cards that explain one paper or idea in a series, one artboard each. Templates: cover, question, key figure, concept, figure, steps, before / after, quote, takeaways, source (`packages/core/src/deck/cards.ts`).
- Formats: post 4:5 (1080×1350), square, story / shorts 9:16. A series numbers its pages (1/8 …) and has a series name at the bottom.
- Field themes: quantum, semiconductors, quant finance, machine learning. A theme sets the file's tokens (`--dark`, `--light`, `--body`, `--accent`, `--accent-2`, `--accent-soft`, `--line`, `--paper`, `--font-display` / `--font-body` / `--font-mono`); cards use them as `var(--token)`, so changing the theme restyles every card. Tokens are per file, so one file has one look.
- Editor: the inspector's "Card news" section (nothing selected) adds a card in the chosen format and sets the theme. MCP: `add_cards` (a whole series with its text, optionally with a theme) and `set_field_theme`.
- Cards export like any artboard: PNG, PDF, or a video with `export_video`.

## Video timeline

- A page's artboards are the scenes of its video, in slide order. Each scene has a length (or "auto": its own animation, 3 s when still), a transition into it (cut, fade, fade through black, slide left / up, wipe, zoom; 0.5 s) and a caption shown at the bottom of the video. The page can have a soundtrack (MP3, M4A, WAV, OGG, AAC), cut to the video's length and faded out.
- Editor: the slide strip's "Scene" tab edits the selected slide's length, transition and caption; thumbnails show each scene's length and transition. "Music" uploads a soundtrack, × removes it. The Video button follows the timeline.
- MCP: `get_timeline`, `set_timeline` (scenes and soundtrack); `export_video` for a page follows the timeline.
- Settings live on the artboards (`attrs.sceneMs`, `sceneTransition`, `sceneCaption`) and the page root (`attrs.soundtrack`). With transitions or music, each scene is recorded as its own clip and ffmpeg joins them (`xfade`, `concat`); captions are drawn in the render page, so they use the file's body font.
- The media store also keeps audio files now (`AUDIO_MIME` in `media.ts`).
- Code: `packages/core/src/deck/timeline.ts`, `joinScenes` and `addCaptionScript` in `packages/server/src/render/video.ts`, `packages/server/src/tools/timeline-tools.ts`, `apps/editor/src/editor/slides/ScenePanel.tsx`.
