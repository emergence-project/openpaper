import { importHtml } from '../html/import.ts';
import { insertImported } from '../editing/insert.ts';
import { OpError } from '../model/ops.ts';
import type { Transaction } from '../model/transaction.ts';
import type { TokenRecord, TokenType } from '../model/types.ts';
import { tokenCssName } from '../tokens/tokens.ts';
import { nextBoardSpot, slideRoles, type SlideRoles } from './layouts.ts';

/**
 * OpenPaper fork extension: card news (a series of social cards that explain one paper or idea).
 *
 * Card templates (cover, question, key figure, concept, figure, steps, compare, quote, takeaways,
 * source) in three formats (4:5 post, square, story), and field themes: token sets for quantum,
 * semiconductors, quant finance and machine learning. Cards read their colours and fonts from the
 * file's tokens as var(--token), so switching the theme restyles every card at once.
 */

export const CARD_TEMPLATES = [
  { id: 'cover', label: 'Cover' },
  { id: 'question', label: 'Question' },
  { id: 'key-figure', label: 'Key figure' },
  { id: 'concept', label: 'Concept' },
  { id: 'figure', label: 'Figure' },
  { id: 'steps', label: 'Steps' },
  { id: 'compare', label: 'Before / after' },
  { id: 'quote', label: 'Quote' },
  { id: 'takeaways', label: 'Takeaways' },
  { id: 'source', label: 'Source' },
] as const;

export type CardTemplate = (typeof CARD_TEMPLATES)[number]['id'];

export const CARD_FORMATS = [
  { id: 'post', label: 'Post 4:5', width: 1080, height: 1350 },
  { id: 'square', label: 'Square', width: 1080, height: 1080 },
  { id: 'story', label: 'Story / shorts 9:16', width: 1080, height: 1920 },
] as const;

export type CardFormat = (typeof CARD_FORMATS)[number]['id'];

export interface CardContent {
  /** Small line above the title, e.g. "Quantum · Nature 2026". */
  kicker?: string;
  title?: string;
  subtitle?: string;
  body?: string;
  number?: string;
  label?: string;
  term?: string;
  definition?: string;
  example?: string;
  items?: string[];
  left?: { heading?: string; body?: string };
  right?: { heading?: string; body?: string };
  quote?: string;
  author?: string;
  image?: string;
  caption?: string;
  paper?: { title?: string; authors?: string; venue?: string; link?: string };
  /** Series name or handle at the bottom. */
  footer?: string;
  /** Page mark, e.g. "3/8". */
  page?: string;
}

export interface FieldTheme {
  id: string;
  label: string;
  /** Token name (without --) → value. */
  colors: Record<string, string>;
  fonts: { display: string; body: string; mono: string };
}

const base = { paper: '#f6f3ec', line: 'rgba(246, 243, 236, 0.16)' };

/** Dark cards with one bright accent each: between a math video and a science magazine. */
export const FIELD_THEMES: FieldTheme[] = [
  {
    id: 'quantum',
    label: 'Quantum',
    colors: { ...base, dark: '#0f1424', ink: '#0f1424', light: '#f6f3ec', body: '#a9b0c8', accent: '#58c4dd', 'accent-2': '#f2b84b', 'accent-soft': '#1b2440' },
    fonts: { display: "'Fraunces', serif", body: "'Inter', sans-serif", mono: "'JetBrains Mono', monospace" },
  },
  {
    id: 'semiconductor',
    label: 'Semiconductors',
    colors: { ...base, dark: '#14110f', ink: '#14110f', light: '#f6f1ea', body: '#b8ab9c', accent: '#e0893c', 'accent-2': '#7fc8a9', 'accent-soft': '#2a2019' },
    fonts: { display: "'Space Grotesk', sans-serif", body: "'Inter', sans-serif", mono: "'JetBrains Mono', monospace" },
  },
  {
    id: 'quant',
    label: 'Quant finance',
    colors: { ...base, dark: '#0d1512', ink: '#0d1512', light: '#eef3ef', body: '#9fb3a8', accent: '#3fcf8e', 'accent-2': '#ef6f6c', 'accent-soft': '#16251f' },
    fonts: { display: "'IBM Plex Serif', serif", body: "'IBM Plex Sans', sans-serif", mono: "'IBM Plex Mono', monospace" },
  },
  {
    id: 'ml',
    label: 'Machine learning',
    colors: { ...base, dark: '#120f1f', ink: '#120f1f', light: '#f3f0fa', body: '#ada6c6', accent: '#a58bff', 'accent-2': '#ff8fb1', 'accent-soft': '#211b38' },
    fonts: { display: "'Newsreader', serif", body: "'Inter', sans-serif", mono: "'JetBrains Mono', monospace" },
  },
];

/**
 * Set the file's tokens to a field theme: colour tokens (--dark, --light, --accent, --accent-2 …)
 * and fonts (--font-display, --font-body, --font-mono). Tokens with the same name take the theme's
 * value; other tokens stay. Returns the token names it set.
 */
export function applyFieldTheme(tx: Transaction, themeId: string): string[] {
  const theme = FIELD_THEMES.find((t) => t.id === themeId);
  if (!theme) throw new OpError(`Unknown field theme "${themeId}". Themes: ${FIELD_THEMES.map((t) => t.id).join(', ')}.`);
  const wanted: Array<{ name: string; type: TokenType; value: string }> = [
    ...Object.entries(theme.colors).map(([name, value]) => ({ name, type: 'color' as TokenType, value })),
    { name: 'font-display', type: 'fontFamily', value: theme.fonts.display },
    { name: 'font-body', type: 'fontFamily', value: theme.fonts.body },
    { name: 'font-mono', type: 'fontFamily', value: theme.fonts.mono },
  ];
  const tokens: TokenRecord[] = tx.getTokens().map((t) => ({ ...t }));
  for (const w of wanted) {
    const hit = tokens.find((t) => tokenCssName(t) === `--${w.name}`);
    if (hit) {
      hit.value = w.value;
      hit.type = w.type;
    } else tokens.push({ id: `theme-${w.name}`, name: w.name, type: w.type, value: w.value, description: `${theme.label} field theme` });
  }
  // Ids must stay unique if a token was named differently but slugs the same.
  const seen = new Set<string>();
  for (const t of tokens) {
    let id = t.id;
    for (let n = 2; seen.has(id); n++) id = `${t.id}-${n}`;
    t.id = id;
    seen.add(id);
  }
  tx.setTokens(tokens);
  return wanted.map((w) => `--${w.name}`);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The second accent (--accent-2) when the file has it, else the accent. */
function accent2(tokens: readonly TokenRecord[], roles: SlideRoles): string {
  const t = tokens.find((x) => x.type === 'color' && tokenCssName(x) === '--accent-2');
  return t ? `var(${tokenCssName(t)})` : roles.accent;
}

function monoFont(tokens: readonly TokenRecord[], roles: SlideRoles): string {
  const t = tokens.find((x) => x.type === 'fontFamily' && tokenCssName(x) === '--font-mono');
  return t ? `var(${tokenCssName(t)})` : roles.body;
}

/** The card's HTML: one artboard of `size`. Sizes follow a 1080 px wide card. */
export function cardHtml(template: CardTemplate, content: CardContent, tokens: readonly TokenRecord[], size: { width: number; height: number }): string {
  const roles = slideRoles(tokens);
  const second = accent2(tokens, roles);
  const mono = monoFont(tokens, roles);
  const k = size.width / 1080;
  const px = (n: number) => `${Math.round(n * k)}px`;
  const bg = roles.dark;
  const fg = roles.onDark;
  const muted = roles.muted === '#5f6368' ? 'rgba(255,255,255,0.68)' : roles.muted;
  // Placeholders fill an empty card (added from the editor); given content leaves optional lines out.
  const fill = Object.keys(content).length === 0;
  const opt = (v: string | undefined, placeholder: string) => (v !== undefined ? v : fill ? placeholder : '');
  const p = (style: string, value: string, name: string) => (value === '' ? '' : `<p layer-name="${esc(name)}" style="margin:0;${style}">${value}</p>`);
  const label = (v: string | undefined, fallback: string) => (v !== undefined ? v : fallback);
  const kicker = (s: string) => p(`font-family:${mono};font-size:${px(26)};letter-spacing:0.12em;text-transform:uppercase;color:${roles.accent}`, esc(s), 'Kicker');
  const title = (s: string, sizePx = 92) => p(`font-family:${roles.display};font-size:${px(sizePx)};font-weight:600;line-height:1.1;letter-spacing:-0.01em;color:${fg}`, esc(s), 'Title');
  const text = (s: string, sizePx = 42, color = muted, name = 'Body') => p(`font-family:${roles.body};font-size:${px(sizePx)};line-height:1.5;color:${color}`, esc(s), name);
  const footer = () => {
    const f = opt(content.footer, 'Series name');
    const pg = opt(content.page, '1/8');
    if (!f && !pg) return '';
    return `<div layer-name="Footer" style="display:flex;justify-content:space-between;align-items:center;padding-top:${px(32)};border-top:${px(2)} solid ${roles.line};font-family:${mono};font-size:${px(24)};color:${muted}">${p('', esc(f), 'Series')}${p('', esc(pg), 'Page')}</div>`;
  };
  /** `head` sits at the top; `inner` fills the rest, placed at the start, centre or end. */
  const card = (name: string, head: string, inner: string, place: 'flex-start' | 'center' | 'flex-end' = 'flex-start') =>
    `<div layer-name="${esc(name)}" style="width:${size.width}px;height:${size.height}px;background:${bg};display:flex;flex-direction:column;gap:${px(40)};padding:${px(96)} ${px(88)} ${px(72)};box-sizing:border-box;overflow:clip">${head}<div layer-name="Content" style="flex:1;min-height:0;display:flex;flex-direction:column;justify-content:${place};gap:${px(44)}">${inner}</div>${footer()}</div>`;
  const items = content.items ?? ['First point in one line', 'Second point in one line', 'Third point in one line'];

  switch (template) {
    case 'cover':
      return card(
        'Cover',
        kicker(opt(content.kicker, 'Field · Journal 2026')),
        `${title(content.title ?? 'A hook that makes people stop scrolling', 108)}<div layer-name="Accent bar" style="width:${px(120)};height:${px(10)};border-radius:${px(5)};background:${roles.accent}"></div>${text(opt(content.subtitle, 'One sentence on what the paper found and why it matters.'), 44)}`,
        'flex-end'
      );
    case 'question':
      return card(
        'Question',
        kicker(label(content.kicker, 'The question')),
        `${p(`font-family:${roles.display};font-size:${px(220)};line-height:0.8;color:${roles.accent}`, '?', 'Mark')}${title(content.title ?? 'What did the authors want to find out?', 92)}${text(opt(content.body, 'Why this was hard, or why nobody knew.'), 44)}`,
        'center'
      );
    case 'key-figure':
      return card(
        'Key figure',
        kicker(label(content.kicker, 'Key result')),
        `${p(`font-family:${roles.display};font-size:${px(300)};font-weight:600;line-height:1;letter-spacing:-0.03em;color:${roles.accent}`, esc(content.number ?? '99.9%'), 'Number')}${title(content.label ?? 'What the number measures', 64)}${text(opt(content.body, 'Compared with what, and why it is a big step.'), 44)}`,
        'center'
      );
    case 'concept':
      return card(
        'Concept',
        kicker(label(content.kicker, 'Concept')),
        `${title(content.term ?? content.title ?? 'Term', 112)}<div layer-name="Definition" style="padding:${px(44)} ${px(48)};border-left:${px(10)} solid ${roles.accent};background:${roles.soft};border-radius:${px(10)}">${text(content.definition ?? 'A plain-language definition in one or two sentences.', 48, fg, 'Definition text')}</div>${text(opt(content.example, 'An everyday example or picture that makes it click.'), 42, muted, 'Example')}`,
        'center'
      );
    case 'figure': {
      const img = content.image
        ? `<img layer-name="Figure" src="${esc(content.image)}" style="width:100%;flex:1;min-height:0;object-fit:contain;border-radius:${px(16)}">`
        : `<div layer-name="Figure" style="flex:1;min-height:${px(400)};border:${px(3)} dashed ${roles.line};border-radius:${px(16)};display:flex;align-items:center;justify-content:center;font-family:${mono};font-size:${px(28)};color:${muted}">Figure</div>`;
      return card('Figure', kicker(label(content.kicker, 'Figure')), `${title(content.title ?? 'What the figure shows', 72)}${img}${text(opt(content.caption, 'How to read it: axes, colours, the one thing to notice.'), 36, muted, 'Caption')}`);
    }
    case 'steps': {
      const rows = items
        .map(
          (it, i) =>
            `<div layer-name="Step ${i + 1}" style="display:flex;gap:${px(36)};align-items:center">${p(`flex:none;width:${px(96)};height:${px(96)};border-radius:50%;background:${roles.accent};color:${bg};font-family:${mono};font-size:${px(42)};font-weight:700;display:flex;align-items:center;justify-content:center`, String(i + 1), 'Number')}${text(it, 50, fg, 'Text')}</div>`
        )
        .join('');
      return card('Steps', kicker(label(content.kicker, 'How it works')), `${title(content.title ?? 'In three steps', 84)}<div style="display:flex;flex-direction:column;gap:${px(64)};margin-top:${px(32)}">${rows}</div>`, 'center');
    }
    case 'compare': {
      const box = (side: { heading?: string; body?: string } | undefined, heading: string, body: string, color: string, name: string) =>
        `<div layer-name="${name}" style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:${px(24)};padding:${px(48)};border-radius:${px(16)};background:${roles.soft};border-top:${px(8)} solid ${color}">${p(`font-family:${mono};font-size:${px(30)};letter-spacing:0.1em;text-transform:uppercase;color:${color}`, esc(side?.heading ?? heading), 'Heading')}${text(side?.body ?? body, 50, fg, 'Text')}</div>`;
      return card(
        'Compare',
        kicker(label(content.kicker, 'What changed')),
        `${title(content.title ?? 'Before and after', 84)}${box(content.left, 'Before', 'How it was done, or what we believed.', muted, 'Before')}${box(content.right, 'After', 'What this work changes.', roles.accent, 'After')}`
      );
    }
    case 'quote':
      return card(
        'Quote',
        kicker(label(content.kicker, 'In their words')),
        `${p(`font-family:${roles.display};font-size:${px(220)};line-height:0.6;color:${second}`, '“', 'Mark')}${p(`font-family:${roles.display};font-size:${px(76)};line-height:1.2;color:${fg}`, esc(content.quote ?? 'A short line from the paper or an interview that says it best.'), 'Quote')}${text(opt(content.author, '— Author, institution'), 40, muted, 'Author')}`,
        'center'
      );
    case 'takeaways': {
      const rows = items
        .map((it, i) => `<div layer-name="Point ${i + 1}" style="display:flex;gap:${px(32)};align-items:baseline">${p(`flex:none;font-family:${mono};font-size:${px(36)};color:${roles.accent}`, String(i + 1).padStart(2, '0'), 'Number')}${text(it, 52, fg, 'Text')}</div>`)
        .join(`<div style="height:${px(2)};background:${roles.line}"></div>`);
      return card('Takeaways', kicker(label(content.kicker, 'What it means')), `${title(content.title ?? 'Three takeaways', 84)}<div style="display:flex;flex-direction:column;gap:${px(52)};margin-top:${px(32)}">${rows}</div>`, 'center');
    }
    case 'source': {
      const paper = content.paper ?? {};
      return card(
        'Source',
        kicker(label(content.kicker, 'Read the paper')),
        `<div layer-name="Paper" style="display:flex;flex-direction:column;gap:${px(32)};padding:${px(56)};border:${px(2)} solid ${roles.line};border-radius:${px(20)}">${p(`font-family:${roles.display};font-size:${px(64)};line-height:1.2;color:${fg}`, esc(paper.title ?? 'Paper title'), 'Paper title')}${text(paper.authors ?? 'Authors et al.', 40, muted, 'Authors')}${p(`font-family:${mono};font-size:${px(32)};color:${roles.accent}`, esc(paper.venue ?? 'Journal · Year'), 'Venue')}${paper.link || fill ? p(`font-family:${mono};font-size:${px(30)};color:${muted};word-break:break-all`, esc(paper.link ?? 'doi.org/…'), 'Link') : ''}</div>${text(opt(content.body, 'Follow for one paper explained every week.'), 44, fg, 'Call to action')}`,
        'center'
      );
    }
    default:
      throw new OpError(`Unknown card template "${String(template)}". Templates: ${CARD_TEMPLATES.map((t) => t.id).join(', ')}.`);
  }
}

/**
 * Add cards to a page, after its last artboard (ten to a row), in the given format. Returns the
 * new artboards' ids in order.
 */
export function addCards(
  tx: Transaction,
  pageId: string,
  cards: Array<{ template: CardTemplate; content?: CardContent; name?: string }>,
  opts: { format?: CardFormat } = {}
): string[] {
  const page = tx.getPage(pageId);
  if (!page) throw new OpError('Page not found');
  const format = CARD_FORMATS.find((f) => f.id === (opts.format ?? 'post'));
  if (!format) throw new OpError(`Unknown card format "${String(opts.format)}". Formats: ${CARD_FORMATS.map((f) => f.id).join(', ')}.`);
  const size = { width: format.width, height: format.height };
  const ids: string[] = [];
  cards.forEach((c, i) => {
    const content: CardContent = { ...(c.content ?? {}) };
    // A series numbers its own pages unless told otherwise.
    if (cards.length > 1 && content.page === undefined) content.page = `${i + 1}/${cards.length}`;
    const html = cardHtml(c.template, content, tx.getTokens(), size);
    const imported = importHtml(html, { sharedCss: '', nodeExists: (id) => !!tx.getNode(id) });
    const spot = nextBoardSpot(tx, page.rootId, size, 10);
    const ins = insertImported(tx, imported.roots, page.rootId, 'insert-children', { placeTopLevel: () => spot });
    const id = ins.topLevelIds[0];
    if (!id) throw new OpError('The template produced no card');
    tx.updateNode(id, (n) => {
      n.attrs = { ...n.attrs, cardTemplate: c.template };
      if (c.name) n.label = c.name;
    });
    ids.push(id);
  });
  return ids;
}

/** The size of a card format. */
export function cardFormatSize(format: CardFormat): { width: number; height: number } {
  const f = CARD_FORMATS.find((x) => x.id === format) ?? CARD_FORMATS[0];
  return { width: f.width, height: f.height };
}

