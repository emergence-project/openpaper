import render from 'dom-serializer';
import { Element, Text, type ChildNode } from 'domhandler';
import { nodesToHtml } from '../export/html.ts';
import { bodyContent, findElement, parseHtml } from '../html/dom.ts';
import type { DocReader } from '../model/transaction.ts';
import type { NodeRecord } from '../model/types.ts';
import { computedStyles } from '../query/info.ts';
import { styleMapToCss } from '../styles/css.ts';

/**
 * OpenPaper fork extension: slide decks in the folder format of Claude's Slides artifacts.
 *
 *   project/deck.json        title, slide order, sections, fonts (faces), shared CSS list, size
 *   project/deck.css         CSS shared by every slide
 *   project/slides/<id>.html one <section id="<id>"> per slide; speaker notes are the plain text of
 *                            one <aside> as its last child
 *
 * A deck becomes one page: each slide is an artboard (1920×1080, or 1440×1080 for "4:3") placed in
 * reading order, the shared CSS becomes the file's shared stylesheet and the notes the artboard's
 * speaker notes. Exporting writes the same folder back from a page's artboards.
 */

export type DeckSize = '16:9' | '4:3';

export const DECK_SIZES: Record<DeckSize, { width: number; height: number }> = {
  '16:9': { width: 1920, height: 1080 },
  '4:3': { width: 1440, height: 1080 },
};

export interface DeckFace {
  family: string;
  href?: string;
  src?: string;
}

export interface DeckManifest {
  title: string;
  order: string[];
  size: DeckSize;
  faces: Record<string, DeckFace>;
  /** Shared CSS files, relative to the deck folder's parent (e.g. "project/deck.css"). */
  shared: string[];
  sections: Record<string, { description?: string; start: string }>;
  /** The whole manifest as read, so an export can keep fields this module doesn't know. */
  raw: Record<string, unknown>;
}

export interface DeckSlide {
  id: string;
  /** Attributes of the <section> other than id (class, style, data-transition, …). */
  attrs: Record<string, string>;
  /** The section's content without the notes. */
  inner: string;
  notes: string;
}

/** Longest speaker notes the Slides format keeps per slide. */
export const DECK_NOTES_MAX = 4000;

const SLIDE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Read deck.json. Throws with a readable message when it is not a deck. */
export function parseDeckManifest(text: string): DeckManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`deck.json is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!isRecord(raw)) throw new Error('deck.json must be a JSON object');
  const order = Array.isArray(raw.order) ? raw.order.filter((id): id is string => typeof id === 'string') : [];
  if (!order.length) throw new Error('deck.json has no slides in "order"');
  const bad = order.find((id) => !SLIDE_ID.test(id));
  if (bad) throw new Error(`deck.json: "${bad}" is not a valid slide id`);
  const faces: Record<string, DeckFace> = {};
  if (isRecord(raw.faces)) {
    for (const [key, face] of Object.entries(raw.faces)) {
      if (isRecord(face) && typeof face.family === 'string' && face.family.trim()) {
        faces[key] = {
          family: face.family.trim(),
          ...(typeof face.href === 'string' ? { href: face.href } : {}),
          ...(typeof face.src === 'string' ? { src: face.src } : {}),
        };
      }
    }
  }
  const format = isRecord(raw.format) ? raw.format : {};
  const shared = Array.isArray(format.shared) ? format.shared.filter((p): p is string => typeof p === 'string') : [];
  const sections: DeckManifest['sections'] = {};
  if (isRecord(raw.sections)) {
    for (const [key, s] of Object.entries(raw.sections)) {
      if (isRecord(s) && typeof s.start === 'string') sections[key] = { start: s.start, ...(typeof s.description === 'string' ? { description: s.description } : {}) };
    }
  }
  return {
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Slides',
    order,
    size: raw.size === '4:3' ? '4:3' : '16:9',
    faces,
    shared,
    sections,
    raw,
  };
}

function textOf(nodes: ChildNode[]): string {
  let out = '';
  for (const n of nodes) {
    if (n instanceof Text) out += n.data;
    else if (n instanceof Element) out += (n.name === 'br' ? '\n' : '') + textOf(n.children);
  }
  return out;
}

/** One slide file: its <section>, without the <aside> notes. */
export function parseSlideFile(html: string, id: string): DeckSlide {
  const doc = parseHtml(html);
  const section = findElement(bodyContent(doc), (el) => el.name === 'section');
  if (!section) throw new Error(`slides/${id}.html has no <section>`);
  const children = [...section.children];
  // Notes: the last <aside> child (whitespace after it doesn't count).
  let notes = '';
  for (let i = children.length - 1; i >= 0; i--) {
    const c = children[i]!;
    if (c instanceof Text && !c.data.trim()) continue;
    if (c instanceof Element && c.name === 'aside') {
      notes = textOf(c.children).trim();
      children.splice(i, 1);
    }
    break;
  }
  const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(section.attribs)) if (k !== 'id') attrs[k] = v;
  return { id, attrs, inner: render(children, { encodeEntities: 'utf8' }).trim(), notes };
}

function escAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function escText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The HTML that write_html-style import turns into the slide's artboard: the <section> itself (so the
 * deck's `section { … }` rules apply), at the deck's size, clipping what overflows.
 */
export function slideImportHtml(slide: DeckSlide, size: DeckSize): string {
  const { width, height } = DECK_SIZES[size];
  const { style = '', class: cls, ...rest } = slide.attrs;
  // The deck's own style comes last so it wins over the defaults, but the size is the format's.
  const css = `position:relative;overflow:hidden;${style};width:${width}px;height:${height}px`;
  const extra = Object.entries(rest)
    .filter(([k]) => k.startsWith('data-'))
    .map(([k, v]) => ` ${k}="${escAttr(v)}"`)
    .join('');
  return `<section layer-name="${escAttr(slide.id)}"${cls ? ` class="${escAttr(cls)}"` : ''}${extra} style="${escAttr(css)}">${slide.inner}</section>`;
}

/** A slide file for export: the artboard's markup as the section's content, notes as <aside>. */
export function slideFileHtml(slide: { id: string; html: string; notes?: string; attrs?: Record<string, string> }): string {
  const attrs = Object.entries(slide.attrs ?? {})
    .filter(([k]) => k !== 'id')
    .map(([k, v]) => ` ${k}="${escAttr(v)}"`)
    .join('');
  const notes = (slide.notes ?? '').trim().slice(0, DECK_NOTES_MAX);
  return `<section id="${escAttr(slide.id)}"${attrs}>\n${slide.html}${notes ? `\n<aside>${escText(notes)}</aside>` : ''}\n</section>\n`;
}

/** Slide ids for export: the given names made valid and unique (s1, s2, … when nothing is usable). */
export function deckSlideIds(names: Array<string | undefined>): string[] {
  const used = new Set<string>();
  return names.map((name, i) => {
    let base = (name ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, 48);
    if (!SLIDE_ID.test(base)) base = `s${i + 1}`;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  });
}

export interface DeckExport {
  title: string;
  size: DeckSize;
  css: string;
  faces: Record<string, DeckFace>;
  slides: Array<{ id: string; html: string; notes?: string; attrs?: Record<string, string> }>;
  /** The manifest the deck was imported from: its unknown fields and its sections are kept. */
  base?: Record<string, unknown>;
  now?: string;
}

/** The deck folder's files, keyed by path ("project/deck.json", "project/slides/<id>.html", …). */
export function deckFiles(deck: DeckExport): Record<string, string> {
  const ids = new Set(deck.slides.map((s) => s.id));
  const base = deck.base ?? {};
  // Sections that still start at a slide of this deck.
  const sections: Record<string, unknown> = {};
  if (isRecord(base.sections)) {
    for (const [k, s] of Object.entries(base.sections)) if (isRecord(s) && typeof s.start === 'string' && ids.has(s.start)) sections[k] = s;
  }
  const manifest: Record<string, unknown> = {
    v: 5,
    attachments: {},
    designSystems: [],
    lists: 'css',
    ...base,
    createdOnFiles: isRecord(base.createdOnFiles) ? base.createdOnFiles : { at: deck.now ?? new Date().toISOString(), v: 1 },
    faces: deck.faces,
    format: { ...(isRecord(base.format) ? base.format : {}), v: 1, shared: ['project/deck.css'] },
    order: deck.slides.map((s) => s.id),
    sections,
    title: deck.title,
  };
  if (deck.size === '4:3') manifest.size = '4:3';
  else delete manifest.size;
  const files: Record<string, string> = {
    'project/deck.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'project/deck.css': deck.css.trim() ? `${deck.css.trim()}\n` : '',
  };
  for (const s of deck.slides) files[`project/slides/${s.id}.html`] = slideFileHtml(s);
  return files;
}

/** Closest deck size for an artboard (by aspect ratio). */
export function deckSizeFor(width: number, height: number): DeckSize {
  const r = width / Math.max(1, height);
  return Math.abs(r - 4 / 3) < Math.abs(r - 16 / 9) ? '4:3' : '16:9';
}

/** Slides in reading order: rows top to bottom (a row tolerates small offsets), then left to right. */
export function deckReadingOrder<T extends { x: number; y: number; width: number; height: number }>(items: T[]): T[] {
  const sorted = [...items].sort((p, q) => p.y - q.y || p.x - q.x);
  const rows: Array<{ top: number; height: number; items: T[] }> = [];
  for (const item of sorted) {
    const row = rows.find((r) => item.y - r.top <= Math.min(r.height, item.height) * 0.2);
    if (row) {
      row.items.push(item);
      row.height = Math.max(row.height, item.height);
    } else rows.push({ top: item.y, height: item.height, items: [item] });
  }
  return rows.flatMap((r) => r.items.sort((p, q) => p.x - q.x || p.y - q.y));
}

/** Canvas spot of slide `index` when a deck is laid out: rows of `perRow`, gaps between. */
export function deckSlideSpot(index: number, size: DeckSize, origin = { x: 0, y: 0 }, perRow = 5): { x: number; y: number } {
  const { width, height } = DECK_SIZES[size];
  return { x: origin.x + (index % perRow) * (width + 200), y: origin.y + Math.floor(index / perRow) * (height + 300) };
}

/**
 * An artboard as a slide: its children become the section's content and its own look (without the
 * canvas spot and size, which the format fixes) the section's style and classes.
 */
export function artboardSlideParts(reader: DocReader, node: NodeRecord, resolveUrl: (url: string) => string = (u) => u): { html: string; attrs: Record<string, string> } {
  const markup = nodesToHtml(reader, [node.id], { resolveUrl });
  const el = parseHtml(markup).children.find((c): c is Element => c instanceof Element);
  if (!el) return { html: '', attrs: {} };
  const styles = computedStyles(reader, node);
  for (const k of ['left', 'top', 'right', 'bottom', 'position', 'width', 'height']) delete styles[k];
  for (const [k, v] of Object.entries(styles)) {
    if (v.includes('url(')) styles[k] = v.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (_m, _q, u: string) => `url("${resolveUrl(u)}")`);
  }
  const attrs: Record<string, string> = {};
  if (node.attrs?.class) attrs.class = node.attrs.class;
  const css = styleMapToCss(styles);
  if (css) attrs.style = css;
  return { html: render(el.children, { encodeEntities: 'utf8' }).trim(), attrs };
}
