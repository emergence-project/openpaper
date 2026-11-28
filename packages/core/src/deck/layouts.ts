import { importHtml } from '../html/import.ts';
import { insertImported } from '../editing/insert.ts';
import { findFreeSpot, topLevelBoxes } from '../editing/placement.ts';
import { OpError } from '../model/ops.ts';
import type { Transaction } from '../model/transaction.ts';
import type { TokenRecord } from '../model/types.ts';
import { pxValue } from '../styles/css.ts';
import { tokenCssName } from '../tokens/tokens.ts';
import { deckReadingOrder } from './deck.ts';

/**
 * OpenPaper fork extension: slide layouts.
 *
 * A new slide starts from a layout (cover, section, agenda, content, two columns, quote, big number,
 * image and text, closing). Its colours and fonts come from the file's tokens when it has them
 * (--ink, --accent, --font-display …) as var(--token), so the slide follows the design system and
 * later token edits; otherwise from a plain default.
 */

export const SLIDE_LAYOUTS = [
  { id: 'title', label: 'Title' },
  { id: 'section', label: 'Section' },
  { id: 'agenda', label: 'Agenda' },
  { id: 'content', label: 'Title and bullets' },
  { id: 'two-column', label: 'Two columns' },
  { id: 'quote', label: 'Quote' },
  { id: 'big-number', label: 'Big number' },
  { id: 'image-text', label: 'Image and text' },
  { id: 'closing', label: 'Closing' },
] as const;

export type SlideLayout = (typeof SLIDE_LAYOUTS)[number]['id'];

export interface SlideContent {
  kicker?: string;
  title?: string;
  subtitle?: string;
  bullets?: string[];
  items?: string[];
  left?: { heading?: string; bullets?: string[] };
  right?: { heading?: string; bullets?: string[] };
  quote?: string;
  author?: string;
  number?: string;
  label?: string;
  caption?: string;
  footer?: string;
  image?: string;
}

export interface SlideRoles {
  bg: string;
  ink: string;
  muted: string;
  accent: string;
  soft: string;
  line: string;
  dark: string;
  onDark: string;
  display: string;
  body: string;
}

const PICK: Record<keyof SlideRoles, { names: string[]; fallback: string; type: 'color' | 'fontFamily' }> = {
  bg: { names: ['paper', 'bg', 'background', 'surface', 'canvas', 'light', 'white'], fallback: '#ffffff', type: 'color' },
  ink: { names: ['ink', 'fg', 'foreground', 'text', 'text-primary', 'dark', 'black'], fallback: '#141414', type: 'color' },
  muted: { names: ['body', 'muted', 'text-muted', 'secondary', 'text-secondary', 'subtle', 'gray', 'grey'], fallback: '#5f6368', type: 'color' },
  accent: { names: ['accent', 'primary', 'brand', 'highlight', 'link'], fallback: '#2f5d8a', type: 'color' },
  soft: { names: ['accent-soft', 'primary-soft', 'accent-light', 'alt', 'surface-alt', 'muted-bg'], fallback: '#eef2f6', type: 'color' },
  line: { names: ['line', 'border', 'rule', 'divider', 'stroke'], fallback: '#d9d9d9', type: 'color' },
  dark: { names: ['dark', 'ink', 'bg-dark', 'surface-dark', 'black'], fallback: '#141414', type: 'color' },
  onDark: { names: ['light', 'paper', 'on-dark', 'white', 'bg'], fallback: '#ffffff', type: 'color' },
  display: { names: ['font-display', 'font-heading', 'heading', 'display', 'font-title', 'font-serif', 'serif'], fallback: 'Inter, sans-serif', type: 'fontFamily' },
  body: { names: ['font-body', 'font-sans', 'body', 'sans', 'font-text', 'font'], fallback: 'Inter, sans-serif', type: 'fontFamily' },
};

/** The slide's colours and fonts: var(--token) for tokens the file has, plain values otherwise. */
export function slideRoles(tokens: readonly TokenRecord[]): SlideRoles {
  const out = {} as SlideRoles;
  for (const [role, pick] of Object.entries(PICK) as Array<[keyof SlideRoles, (typeof PICK)[keyof SlideRoles]]>) {
    const ofType = tokens.filter((t) => t.type === pick.type);
    const hit = pick.names.map((n) => ofType.find((t) => tokenCssName(t) === `--${n}`)).find(Boolean);
    out[role] = hit ? `var(${tokenCssName(hit)})` : pick.fallback;
  }
  // A display font without a body font (or the other way round) serves both.
  if (out.body === PICK.body.fallback && out.display !== PICK.display.fallback) out.body = out.display;
  if (out.display === PICK.display.fallback && out.body !== PICK.body.fallback) out.display = out.body;
  return out;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The slide's HTML: one artboard of `width`×`height`. */
export function slideLayoutHtml(layout: SlideLayout, content: SlideContent, roles: SlideRoles, size: { width: number; height: number }): string {
  const k = size.width / 1920;
  const px = (n: number) => `${Math.round(n * k)}px`;
  // Placeholders fill an empty layout (added from the editor); given content leaves optional lines out.
  const fill = Object.keys(content).length === 0;
  const optional = (v: string | undefined): string | undefined => (v === undefined && !fill ? '' : v);
  const c: SlideContent = { ...content, kicker: optional(content.kicker), subtitle: optional(content.subtitle), footer: optional(content.footer), caption: optional(content.caption) };
  const pad = px(120);
  const text = (s: string | undefined, fallback: string) => esc(s ?? fallback);
  const p = (style: string, value: string, name?: string) => `<p${name ? ` layer-name="${esc(name)}"` : ''} style="margin:0;${style}">${value}</p>`;
  const kicker = (s: string | undefined, color = roles.accent) =>
    s === '' ? '' : p(`font-family:${roles.body};font-size:${px(26)};font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${color}`, text(s, 'Kicker'), 'Kicker');
  const title = (s: string | undefined, size = 80, color = roles.ink) =>
    p(`font-family:${roles.display};font-size:${px(size)};font-weight:700;line-height:1.15;letter-spacing:-0.01em;color:${color}`, text(s, 'Slide title'), 'Title');
  const sub = (s: string | undefined, color = roles.muted, size = 36) => (s === '' ? '' : p(`font-family:${roles.body};font-size:${px(size)};line-height:1.45;color:${color}`, text(s, 'One line that says what this slide is about'), 'Subtitle'));
  const bullets = (list: string[] | undefined, size = 36) =>
    `<ul layer-name="Bullets" style="margin:0;padding-left:${px(44)};display:flex;flex-direction:column;gap:${px(22)};font-family:${roles.body};font-size:${px(size)};line-height:1.45;color:${roles.ink}">${(list ?? ['First point', 'Second point', 'Third point']).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`;
  const board = (name: string, bg: string, inner: string, extra = '') =>
    `<div layer-name="${esc(name)}" style="width:${size.width}px;height:${size.height}px;background:${bg};display:flex;flex-direction:column;padding:${pad};box-sizing:border-box;overflow:clip;${extra}">${inner}</div>`;
  const rule = `<div layer-name="Rule" style="height:${px(2)};background:${roles.line};flex:none"></div>`;

  switch (layout) {
    case 'title':
      return board(
        'Title',
        roles.dark,
        `<div style="display:flex;flex-direction:column;gap:${px(32)};max-width:${px(1400)}">${kicker(c.kicker, roles.onDark)}${title(c.title ?? 'Presentation title', 112, roles.onDark)}${sub(c.subtitle, roles.onDark, 40)}</div>${c.footer === '' ? '' : p(`font-family:${roles.body};font-size:${px(24)};color:${roles.onDark};opacity:0.7`, text(c.footer, 'Name · Date'), 'Footer')}`,
        'justify-content:space-between'
      );
    case 'section':
      return board(
        'Section',
        roles.dark,
        `<div style="display:flex;flex-direction:column;gap:${px(28)}">${p(`font-family:${roles.display};font-size:${px(72)};font-weight:700;color:${roles.accent}`, text(c.number, 'Ⅰ'), 'Number')}${title(c.title ?? 'Section title', 96, roles.onDark)}${sub(c.subtitle, roles.onDark, 32)}</div>`,
        'justify-content:center'
      );
    case 'agenda': {
      const items = c.items ?? ['Background', 'Goals', 'Plan', 'Open questions'];
      const rows = items
        .map(
          (it, i) =>
            `<div layer-name="Item ${i + 1}" style="display:flex;align-items:baseline;gap:${px(40)};padding:${px(26)} 0;border-bottom:${px(2)} solid ${roles.line}">${p(`width:${px(80)};flex:none;font-family:${roles.display};font-size:${px(44)};font-weight:700;color:${roles.accent}`, String(i + 1).padStart(2, '0'))}${p(`font-family:${roles.body};font-size:${px(44)};font-weight:600;color:${roles.ink}`, esc(it))}</div>`
        )
        .join('');
      return board('Agenda', roles.bg, `${title(c.title ?? 'Agenda')}<div style="display:flex;flex-direction:column;margin-top:${px(56)};border-top:${px(2)} solid ${roles.line}">${rows}</div>`);
    }
    case 'content':
      return board(
        'Content',
        roles.bg,
        `<div style="display:flex;flex-direction:column;gap:${px(20)}">${kicker(c.kicker)}${title(c.title)}${sub(c.subtitle)}</div>${rule.replace('flex:none', `flex:none;margin:${px(48)} 0`)}${bullets(c.bullets)}`
      );
    case 'two-column': {
      const col = (side: SlideContent['left'], name: string, heading: string) =>
        `<div layer-name="${name}" style="flex:1 1 0px;min-width:0px;display:flex;flex-direction:column;gap:${px(28)};padding:${px(48)};background:${roles.soft};border-radius:${px(20)}">${p(`font-family:${roles.display};font-size:${px(44)};font-weight:700;color:${roles.ink}`, text(side?.heading, heading), 'Heading')}${bullets(side?.bullets ?? ['Point', 'Point'], 32)}</div>`;
      return board(
        'Two columns',
        roles.bg,
        `<div style="display:flex;flex-direction:column;gap:${px(20)}">${kicker(c.kicker)}${title(c.title)}</div><div style="display:flex;gap:${px(48)};margin-top:${px(56)};flex:1 1 0px;min-height:0px">${col(c.left, 'Left', 'Before')}${col(c.right, 'Right', 'After')}</div>`
      );
    }
    case 'quote':
      return board(
        'Quote',
        roles.soft,
        `<div style="display:flex;flex-direction:column;gap:${px(48)};max-width:${px(1440)}">${p(`font-family:${roles.display};font-size:${px(160)};line-height:0.6;color:${roles.accent}`, '“', 'Mark')}${p(`font-family:${roles.display};font-size:${px(64)};font-weight:600;line-height:1.3;color:${roles.ink}`, text(c.quote, 'A sentence worth remembering, said by someone who matters to this story.'), 'Quote')}${p(`font-family:${roles.body};font-size:${px(30)};color:${roles.muted}`, `— ${text(c.author, 'Name, role')}`, 'Author')}</div>`,
        'justify-content:center'
      );
    case 'big-number':
      return board(
        'Big number',
        roles.bg,
        `${kicker(c.kicker)}<div style="display:flex;flex-direction:column;gap:${px(16)};margin-top:auto;margin-bottom:auto">${p(`font-family:${roles.display};font-size:${px(280)};font-weight:700;line-height:1;letter-spacing:-0.03em;color:${roles.accent}`, text(c.number, '42%'), 'Number')}${p(`font-family:${roles.display};font-size:${px(56)};font-weight:700;color:${roles.ink}`, text(c.label, 'What the number measures'), 'Label')}${sub(c.caption, roles.muted, 32)}</div>`
      );
    case 'image-text': {
      const image = c.image
        ? `<img layer-name="Image" src="${esc(c.image)}" style="flex:1 1 0px;min-width:0px;height:100%;object-fit:cover;border-radius:${px(20)}">`
        : `<div layer-name="Image" style="flex:1 1 0px;min-width:0px;height:100%;background:${roles.soft};border-radius:${px(20)};display:flex;align-items:center;justify-content:center">${p(`font-family:${roles.body};font-size:${px(28)};color:${roles.muted}`, 'Image')}</div>`;
      return board(
        'Image and text',
        roles.bg,
        `<div style="display:flex;gap:${px(80)};height:100%;align-items:center">${image}<div style="flex:1 1 0px;min-width:0px;display:flex;flex-direction:column;gap:${px(32)}">${kicker(c.kicker)}${title(c.title, 72)}${bullets(c.bullets, 34)}</div></div>`
      );
    }
    case 'closing':
      return board(
        'Closing',
        roles.dark,
        `<div style="display:flex;flex-direction:column;gap:${px(32)};align-items:center;text-align:center">${title(c.title ?? 'Thank you', 112, roles.onDark)}${sub(c.subtitle ?? 'Questions and discussion', roles.onDark, 40)}</div>`,
        'justify-content:center;align-items:center'
      );
    default:
      throw new OpError(`Unknown slide layout "${String(layout)}". Layouts: ${SLIDE_LAYOUTS.map((l) => l.id).join(', ')}.`);
  }
}

/** Where the next artboard goes: after the last one in its row (`perRow` to a row), or below. */
export function nextBoardSpot(tx: Transaction, rootId: string, size: { width: number; height: number }, perRow = 5): { x: number; y: number } {
  const root = tx.getNode(rootId)!;
  const boards = root.children
    .map((id) => tx.getNode(id))
    .filter((n) => !!n && n.component === 'Frame')
    .map((n) => ({ x: pxValue(n!.styles.left) ?? 0, y: pxValue(n!.styles.top) ?? 0, width: pxValue(n!.styles.width) ?? 0, height: pxValue(n!.styles.height) ?? 0 }))
    .filter((b) => b.width > 0 && b.height > 0);
  if (!boards.length) return findFreeSpot(topLevelBoxes(tx, root, null), size.width, size.height);
  const ordered = deckReadingOrder(boards);
  const last = ordered[ordered.length - 1]!;
  const row = ordered.filter((b) => Math.abs(b.y - last.y) <= Math.min(b.height, last.height) * 0.2);
  const spot = row.length >= perRow ? { x: row[0]!.x, y: Math.max(...row.map((b) => b.y + b.height)) + 300 } : { x: last.x + last.width + 200, y: last.y };
  const taken = topLevelBoxes(tx, root, null).some((b) => b.minX < spot.x + size.width && b.maxX > spot.x && b.minY < spot.y + size.height && b.maxY > spot.y);
  return taken ? findFreeSpot(topLevelBoxes(tx, root, null), size.width, size.height) : spot;
}

/**
 * Add a slide from a layout to a page, after its last slide. Its size follows the page's first
 * slide (or 1920×1080). Returns the new artboard's id.
 */
export function addSlide(tx: Transaction, pageId: string, layout: SlideLayout, content: SlideContent = {}, opts: { size?: { width: number; height: number } } = {}): string {
  const page = tx.getPage(pageId);
  if (!page) throw new OpError('Page not found');
  const root = tx.getNode(page.rootId)!;
  let size = opts.size;
  if (!size) {
    const boards = root.children
      .map((id) => tx.getNode(id))
      .filter((n) => !!n && n.component === 'Frame' && pxValue(n.styles.width) && pxValue(n.styles.height))
      .map((n) => ({ x: pxValue(n!.styles.left) ?? 0, y: pxValue(n!.styles.top) ?? 0, width: pxValue(n!.styles.width)!, height: pxValue(n!.styles.height)! }));
    size = boards.length ? deckReadingOrder(boards)[0]! : { width: 1920, height: 1080 };
  }
  const html = slideLayoutHtml(layout, content, slideRoles(tx.getTokens()), size);
  const imported = importHtml(html, { sharedCss: '', nodeExists: (id) => !!tx.getNode(id) });
  const spot = nextBoardSpot(tx, root.id, size);
  const ins = insertImported(tx, imported.roots, root.id, 'insert-children', { placeTopLevel: () => spot });
  const id = ins.topLevelIds[0];
  if (!id) throw new OpError('The layout produced no slide');
  tx.updateNode(id, (n) => {
    n.attrs = { ...n.attrs, slideLayout: layout };
  });
  return id;
}
