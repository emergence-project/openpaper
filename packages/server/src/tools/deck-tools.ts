import { existsSync, statSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import {
  addSlide,
  artboardSlideParts,
  type SlideContent,
  type SlideLayout,
  buildPptx,
  type PptxSlide,
  collectImageUrls,
  DECK_SIZES,
  deckFiles,
  deckReadingOrder,
  deckSizeFor,
  deckSlideIds,
  deckSlideSpot,
  importHtml,
  insertImported,
  newPageRecord,
  OpError,
  pageRootNode,
  parseDeckManifest,
  parseSlideFile,
  pxValue,
  readerOf,
  slideImportHtml,
  mergeCssTokens,
  tokenCssName,
  tokensFromCss,
  tokensToCss,
  type DeckFace,
  type DeckManifest,
  type DeckSlide,
  type NodeRecord,
} from '@openpaper/core';
import { record, resolvePageId, ToolError, type Call, type HandlerResult } from './context.ts';

/**
 * OpenPaper fork extension: Claude Slides decks (deck.json + deck.css + slides/<id>.html).
 *
 * import_deck reads a deck folder into a new page (one artboard per slide, in reading order, the
 * shared CSS as the file's shared stylesheet, notes as speaker notes). export_deck writes a page's
 * artboards back as a deck folder that Claude's Slides format reads. The format itself is in
 * @openpaper/core (deck/deck.ts).
 */

const MAX_SLIDES = 300;
const MAX_FILE = 2_000_000;

function liveOf(call: Call) {
  if (!call.live) throw new ToolError('Open an OpenPaper file to use this tool.');
  return call.live;
}

/** The folder that holds deck.json: the path itself, its project/ folder, or the file's folder. */
function deckFolder(path: string): string {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new ToolError(`Not found: ${abs}`);
  if (statSync(abs).isFile()) {
    if (basename(abs) !== 'deck.json') throw new ToolError('Give the deck folder (or its deck.json). A single HTML page goes in with write_html.');
    return dirname(abs);
  }
  for (const dir of [abs, join(abs, 'project')]) if (existsSync(join(dir, 'deck.json'))) return dir;
  throw new ToolError(`No deck.json in ${abs} or ${join(abs, 'project')}.`);
}

/** Inside `root` (no "..", no absolute paths): deck files only point into their own folder. */
function inside(root: string, rel: string): string | null {
  if (!rel || isAbsolute(rel) || /^[a-z][a-z0-9+.-]*:/i.test(rel)) return null;
  const full = normalize(join(root, rel));
  return full === root || full.startsWith(root + sep) ? full : null;
}

async function readText(path: string): Promise<string> {
  const size = statSync(path).size;
  if (size > MAX_FILE) throw new ToolError(`${path} is too large (${size} bytes).`);
  return readFile(path, 'utf8');
}

/** A shared CSS path from deck.json ("project/deck.css") resolved against the deck folder. */
function sharedPath(deckDir: string, rel: string): string | null {
  const parent = dirname(deckDir);
  const candidates = [inside(parent, rel), inside(deckDir, rel), inside(deckDir, rel.replace(/^project\//, ''))];
  return candidates.find((p): p is string => !!p && existsSync(p)) ?? null;
}

/** Relative image paths (src="img/a.png", url(img/a.png)) → local file URLs the importer can read. */
function localUrls(text: string, dirs: string[], warnings: Set<string>): string {
  const fix = (url: string): string => {
    const u = url.trim();
    if (u.startsWith('/_blob/')) {
      warnings.add('Images uploaded to the Slides artifact (/_blob/…) are not in the folder; those layers keep the link and show no image.');
      return u;
    }
    if (!u || u.startsWith('#') || u.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(u)) return u;
    for (const dir of dirs) {
      const p = inside(dir, decodeURI(u.split(/[?#]/)[0]!));
      if (p && existsSync(p)) return `paper-asset://${p.split(sep).join('/').replace(/^(?!\/)/, '/')}`;
    }
    warnings.add(`Image not found next to the deck: ${u}`);
    return u;
  };
  return text
    .replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']*)\2/gi, (_m, pre: string, q: string, u: string) => `${pre}${q}${fix(u)}${q}`)
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (_m, q: string, u: string) => `url(${q}${fix(u)}${q})`);
}

export async function importDeck(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const deckDir = deckFolder(String(call.args.path ?? ''));
  let manifest: DeckManifest;
  try {
    manifest = parseDeckManifest(await readText(join(deckDir, 'deck.json')));
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(error instanceof Error ? error.message : String(error));
  }
  if (manifest.order.length > MAX_SLIDES) throw new ToolError(`The deck has ${manifest.order.length} slides; at most ${MAX_SLIDES} can be imported at once.`);
  const warnings = new Set<string>();

  // Shared CSS, in deck.json order.
  const sheets: string[] = [];
  for (const rel of manifest.shared) {
    const p = sharedPath(deckDir, rel);
    if (p) sheets.push(await readText(p));
    else warnings.add(`Shared CSS not found: ${rel}`);
  }
  if (!manifest.shared.length && existsSync(join(deckDir, 'deck.css'))) sheets.push(await readText(join(deckDir, 'deck.css')));
  const fullCss = localUrls(sheets.join('\n'), [deckDir, dirname(deckDir)], warnings);
  // :root variables become design tokens, so layers keep var(--name) and one token edit restyles the deck.
  // A variable that clashes with a different token already in the file stays in the CSS (as a value).
  const fromCss = tokensFromCss(fullCss);
  const existing = new Map(live.doc.tokens.map((t) => [tokenCssName(t), t.value]));
  const clashing = fromCss.found.filter((f) => existing.has(`--${f.name}`) && existing.get(`--${f.name}`) !== f.value);
  const newTokens = fromCss.found.filter((f) => !clashing.includes(f));
  const css = clashing.length ? `:root { ${clashing.map((f) => `--${f.name}: ${f.value}`).join('; ')}; }\n${fromCss.rest}` : fromCss.rest;
  if (clashing.length) warnings.add(`Kept as plain values (a token with the same name already has another value): ${clashing.map((f) => `--${f.name}`).join(', ')}.`);
  if (/::?(before|after)\b/.test(css)) warnings.add('::before / ::after rules (page counters, decorations) have no layer and are left out.');

  // Slides.
  const slides: DeckSlide[] = [];
  const slidesDir = join(deckDir, 'slides');
  for (const id of manifest.order) {
    const p = join(slidesDir, `${id}.html`);
    if (!existsSync(p)) {
      warnings.add(`Missing slide file: slides/${id}.html`);
      continue;
    }
    try {
      const slide = parseSlideFile(await readText(p), id);
      slide.inner = localUrls(slide.inner, [slidesDir, deckDir], warnings);
      if (slide.attrs.style) slide.attrs.style = localUrls(slide.attrs.style, [slidesDir, deckDir], warnings);
      slides.push(slide);
    } catch (error) {
      warnings.add(error instanceof Error ? error.message : String(error));
    }
  }
  if (!slides.length) throw new ToolError(`No slides could be read.${warnings.size ? ` ${[...warnings].join(' ')}` : ''}`);

  // Fonts: Google families load by name; font files (src) don't come along.
  for (const face of Object.values(manifest.faces)) {
    if (!call.env.fonts.isGoogleFamily(face.family)) warnings.add(`Font "${face.family}" is not on Google Fonts; install it on this computer to see it.`);
  }

  const html = slides.map((s) => slideImportHtml(s, manifest.size));
  const style = css.trim() ? `<style>${css.replace(/<\/(style)/gi, '<\\/$1')}</style>` : '';
  const resolved = await call.env.assets.resolveAll(collectImageUrls(style + html.join('\n')));
  const startOf = new Map(Object.entries(manifest.sections).map(([key, s]) => [s.start, { key, ...s }]));

  let result: { pageId: string; slides: Array<{ id: string; nodeId: string }> };
  try {
    result = live.transact(call.actor, 'import_deck', (tx) => {
      // A new page for the deck, after the one the user is viewing.
      const pageId = tx.nextPageId();
      const list = tx.getPageList();
      tx.putPage(newPageRecord(pageId, manifest.title));
      const root = pageRootNode(pageId);
      tx.putNode(root);
      tx.setPageList([...list, { type: 'page', id: pageId }]);

      // The deck's CSS becomes (or joins) the shared stylesheet, so later edits can reuse its classes.
      if (newTokens.length) {
        const merged = mergeCssTokens(tx.getTokens(), newTokens);
        if (merged.added.length || merged.updated.length) tx.setTokens(merged.tokens);
      }
      const current = tx.getStylesheet();
      if (css.trim() && !current.includes(css.trim())) tx.setStylesheet(current.trim() ? `${current}\n${css.trim()}` : css.trim());

      const out: Array<{ id: string; nodeId: string }> = [];
      slides.forEach((slide, i) => {
        const imported = importHtml(html[i]!, {
          sharedCss: css,
          resolveImage: (url) => (resolved.has(url) ? resolved.get(url) : undefined),
          nodeExists: (id) => !!tx.getNode(id),
        });
        for (const w of imported.warnings) warnings.add(`${slide.id}: ${w}`);
        const spot = deckSlideSpot(i, manifest.size);
        const ins = insertImported(tx, imported.roots, root.id, 'insert-children', {
          placeTopLevel: () => spot,
          keyframes: { list: imported.keyframes, mode: 'replace' },
        });
        const nodeId = ins.topLevelIds[0];
        if (!nodeId) return;
        const section = startOf.get(slide.id);
        tx.updateNode(nodeId, (n) => {
          n.label = slide.id;
          n.labelIsModified = true;
          n.attrs = {
            ...n.attrs,
            deckId: slide.id,
            ...(slide.notes ? { notes: slide.notes } : {}),
            ...(section ? { deckSection: JSON.stringify({ key: section.key, description: section.description ?? '' }) } : {}),
          };
        });
        out.push({ id: slide.id, nodeId });
      });
      return { pageId, slides: out };
    });
  } catch (error) {
    if (error instanceof OpError) throw new ToolError(error.message);
    throw error;
  }
  record(
    call,
    result.slides.map((s) => s.nodeId),
    'write'
  );
  return {
    data: {
      pageId: result.pageId,
      title: manifest.title,
      ...(newTokens.length ? { tokens: newTokens.map((f) => `--${f.name}`) } : {}),
      size: `${DECK_SIZES[manifest.size].width}x${DECK_SIZES[manifest.size].height}`,
      slides: result.slides,
      note: 'Each slide is an artboard on the new page, in reading order. Open the slide strip (Mod+Alt+S) to reorder, write notes and present.',
      ...(warnings.size ? { warnings: [...warnings] } : {}),
    },
  };
}

// ---- export ------------------------------------------------------------------

function safeFolderName(name: string): string {
  return (
    name
      .replace(/[/\\]/g, '_')
      .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
      .replace(/^\.+/, '')
      .trim()
      .slice(0, 80) || 'Slides'
  );
}

function uniqueDir(parent: string, base: string): string {
  let dir = join(parent, base);
  for (let n = 1; existsSync(dir); n++) dir = join(parent, `${base} (${n})`);
  return dir;
}

/** Font families a set of layers uses (styles and text runs), first family of each stack. */
function familiesOf(nodes: NodeRecord[]): Set<string> {
  const out = new Set<string>();
  const add = (stack: string | undefined) => {
    const first = stack?.split(',')[0]?.trim().replace(/^["']|["']$/g, '');
    if (first && !/^(serif|sans-serif|monospace|system-ui|cursive|fantasy|inherit|initial)$/i.test(first) && !first.startsWith('var(')) out.add(first);
  };
  for (const n of nodes) {
    add(n.styles.fontFamily);
    for (const r of n.textRuns ?? []) add(r.styles?.fontFamily);
  }
  return out;
}

function subtree(nodes: Record<string, NodeRecord>, id: string): NodeRecord[] {
  const out: NodeRecord[] = [];
  const stack = [id];
  while (stack.length) {
    const n = nodes[stack.pop()!];
    if (!n) continue;
    out.push(n);
    stack.push(...n.children);
  }
  return out;
}

/** A page's artboards with a fixed size, in reading order: the slides. */
export function pageSlides(d: import('@openpaper/core').PaperDocument, rootId: string) {
  const boards = d.nodes[rootId]!.children
    .map((id) => d.nodes[id])
    .filter((n): n is NodeRecord => !!n && n.component === 'Frame' && n.isVisible !== false)
    .map((n) => ({ node: n, x: pxValue(n.styles.left) ?? 0, y: pxValue(n.styles.top) ?? 0, width: pxValue(n.styles.width) ?? 0, height: pxValue(n.styles.height) ?? 0 }))
    .filter((b) => b.width > 0 && b.height > 0);
  if (!boards.length) throw new ToolError('This page has no artboards with a fixed size. Each artboard is one slide.');
  return deckReadingOrder(boards);
}

export async function exportDeck(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const d = live.doc;
  const pageId = resolvePageId(call, call.args.pageId as string | undefined);
  const page = d.pages[pageId]!;
  const reader = readerOf(d);
  const ordered = pageSlides(d, page.rootId);
  const first = ordered[0]!;
  const size = deckSizeFor(first.width, first.height);
  const target = DECK_SIZES[size];
  const warnings: string[] = [];
  const odd = ordered.filter((b) => b.width !== target.width || b.height !== target.height).map((b) => b.node.label);
  if (odd.length) warnings.push(`Slides are ${target.width}×${target.height} in this format; these artboards have another size and are cut or padded there: ${odd.slice(0, 10).join(', ')}.`);

  const outDir = uniqueDir(call.env.paths.exports, safeFolderName(page.name));
  const media = new Map<string, string>();
  const resolveUrl = (url: string): string => {
    if (!url.startsWith('/media/')) return url;
    const path = call.env.media.pathFor(url);
    if (!path) return url;
    const name = basename(path);
    media.set(name, path);
    return `assets/${name}`;
  };

  const ids = deckSlideIds(ordered.map((b) => b.node.attrs?.deckId ?? b.node.label));
  const base: Record<string, unknown> = {};
  const sections: Record<string, { description: string; start: string }> = {};
  const slides = ordered.map((b, i) => {
    const id = ids[i]!;
    const { html, attrs } = artboardSlideParts(reader, b.node, resolveUrl);
    const section = b.node.attrs?.deckSection;
    if (section) {
      try {
        const s = JSON.parse(section) as { key?: string; description?: string };
        sections[s.key || `s${Object.keys(sections).length}`] = { description: s.description ?? '', start: id };
      } catch {
        /* not a section marker */
      }
    }
    return { id, html, notes: b.node.attrs?.notes ?? '', attrs };
  });
  if (Object.keys(sections).length) base.sections = sections;

  const faces: Record<string, DeckFace> = {};
  for (const family of familiesOf(ordered.flatMap((b) => subtree(d.nodes, b.node.id)))) {
    const href = call.env.fonts.cssUrls([family])[0];
    if (href) faces[family.toLowerCase().replace(/[^a-z0-9]+/g, '-')] = { family, href };
    else warnings.push(`Font "${family}" is not on Google Fonts; the deck shows a fallback unless the font is uploaded to it.`);
  }

  // The file's tokens go first, as the deck's :root variables (layers use them as var(--name)).
  const css = [d.tokens.length ? tokensToCss(d.tokens) : '', d.stylesheet ?? ''].filter((c) => c.trim()).join('\n');
  const files = deckFiles({ title: page.name, size, css, faces, slides, base });
  for (const [rel, text] of Object.entries(files)) {
    const p = join(outDir, rel);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, text);
  }
  if (media.size) {
    const assets = join(outDir, 'project', 'slides', 'assets');
    await mkdir(assets, { recursive: true });
    for (const [name, path] of media) await copyFile(path, join(assets, name));
    warnings.push(`Images are copied to project/slides/assets; upload them to the Slides artifact (they become /_blob/… links) when you publish it there.`);
  }
  record(
    call,
    ordered.map((b) => b.node.id),
    'read'
  );
  return {
    data: {
      folder: outDir,
      deckJson: join(outDir, 'project', 'deck.json'),
      slides: slides.map((s, i) => ({ id: s.id, nodeId: ordered[i]!.node.id, ...(s.notes ? { notes: true } : {}) })),
      size: `${target.width}x${target.height}`,
      ...(warnings.length ? { warnings } : {}),
    },
  };
}



/**
 * A page's artboards as a .pptx file: a picture of each artboard with its plain text as text boxes.
 * Shared by the export_pptx tool and the editor's slide strip.
 */
export async function pagePptx(
  render: Pick<import('../render/service.ts').RenderService, 'pptxSlide'>,
  d: import('@openpaper/core').PaperDocument,
  pageId: string,
  opts: { nodeIds?: string[]; editableText?: boolean; quality?: 'standard' | 'high' } = {}
): Promise<{ data: Uint8Array; slideIds: string[]; textBoxes: number; notes: number; warnings: string[] }> {
  const page = d.pages[pageId]!;
  let ordered = pageSlides(d, page.rootId);
  if (opts.nodeIds?.length) {
    const missing = opts.nodeIds.filter((id) => !ordered.some((b) => b.node.id === id));
    if (missing.length) throw new ToolError(`Not artboards with a fixed size on this page: ${missing.join(', ')}.`);
    ordered = opts.nodeIds.map((id) => ordered.find((b) => b.node.id === id)!);
  }
  if (ordered.length > MAX_SLIDES) throw new ToolError(`The page has ${ordered.length} slides; at most ${MAX_SLIDES} can be exported at once.`);
  const editableText = opts.editableText !== false;
  const maxWidth = opts.quality === 'high' ? 3840 : 2560;
  const slides: PptxSlide[] = [];
  const warnings: string[] = [];
  let skipped = 0;
  for (const b of ordered) {
    try {
      const shot = await render.pptxSlide(d, b.node.id, { editableText, maxWidth });
      skipped += shot.skipped;
      slides.push({ width: shot.width, height: shot.height, image: shot.image, texts: shot.texts, notes: b.node.attrs?.notes, name: b.node.label });
    } catch (error) {
      throw new ToolError(`Slide "${b.node.label}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const first = ordered[0]!;
  const odd = ordered.filter((b) => Math.abs(b.width / b.height - first.width / first.height) > 0.01).map((b) => b.node.label);
  if (odd.length) warnings.push(`A PowerPoint file has one slide size (${first.width}×${first.height} here); these artboards are stretched to it: ${odd.slice(0, 10).join(', ')}.`);
  if (skipped) warnings.push(`${skipped} text layer(s) with rotation, gradients, outlines, shadows or effects stay in the slide picture and are not editable.`);
  return {
    data: buildPptx(slides, { title: page.name }),
    slideIds: ordered.map((b) => b.node.id),
    textBoxes: slides.reduce((n, sl) => n + sl.texts.length, 0),
    notes: slides.filter((sl) => sl.notes?.trim()).length,
    warnings,
  };
}

/** export_pptx: write the page's .pptx under the exports folder. */
export async function exportPptx(call: Call): Promise<HandlerResult> {
  const d = liveOf(call).doc;
  const pageId = resolvePageId(call, call.args.pageId as string | undefined);
  const name = safeFolderName(d.pages[pageId]!.name);
  const out = await pagePptx(call.env.render, d, pageId, {
    nodeIds: call.args.nodeIds as string[] | undefined,
    editableText: call.args.text !== 'picture',
    quality: call.args.quality as 'standard' | 'high' | undefined,
  });
  await mkdir(call.env.paths.exports, { recursive: true });
  let path = join(call.env.paths.exports, `${name}.pptx`);
  for (let n = 1; existsSync(path); n++) path = join(call.env.paths.exports, `${name} (${n}).pptx`);
  await writeFile(path, out.data);
  record(call, out.slideIds, 'read');
  return {
    data: {
      filePath: path,
      slides: out.slideIds.length,
      editableTextBoxes: out.textBoxes,
      notes: out.notes,
      ...(out.warnings.length ? { warnings: out.warnings } : {}),
    },
  };
}

/** add_slide: a slide from a layout, after the page's last slide. */
export async function addSlideTool(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const pageId = resolvePageId(call, call.args.pageId as string | undefined);
  const content = { ...((call.args.content as SlideContent | undefined) ?? {}) };
  if (content.image) {
    const url = /^(https?:|paper-asset:|\/media\/|data:)/.test(content.image) ? content.image : `paper-asset://${resolve(content.image).split(sep).join('/').replace(/^(?!\/)/, '/')}`;
    const resolved = await call.env.assets.resolveAll([url]);
    const hit = resolved.get(url);
    content.image = hit ? hit.url : url;
  }
  let id = '';
  try {
    id = live.transact(call.actor, 'add_slide', (tx) => {
      const slide = addSlide(tx, pageId, call.args.layout as SlideLayout, content);
      const notes = String(call.args.notes ?? '').trim();
      if (notes) tx.updateNode(slide, (n) => (n.attrs = { ...n.attrs, notes }));
      return slide;
    });
  } catch (error) {
    if (error instanceof OpError) throw new ToolError(error.message);
    throw error;
  }
  record(call, [id], 'write');
  const n = live.doc.nodes[id]!;
  return { data: { nodeId: id, pageId, x: pxValue(n.styles.left), y: pxValue(n.styles.top), width: pxValue(n.styles.width), height: pxValue(n.styles.height) } };
}
