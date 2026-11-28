import { Element, type ChildNode } from 'domhandler';
import { parseInlineStyle, styleMapToCss, type StyleMap } from '../styles/css.ts';
import { attr } from './dom.ts';

/**
 * OpenPaper fork extension: `<table>` becomes a CSS grid before the import walk.
 *
 * Design layers have no table layout, but a grid holds the same thing: each cell is a layer placed
 * in its row and column (colspan / rowspan become spans), and every column lines up. Rows, `<thead>`,
 * `<tbody>` and `<tfoot>` have no layer of their own: a row's background moves to its cells.
 * Runs on the styled fragment (sheet rules are already inline), so it reads inline styles only.
 */

const SECTIONS = new Set(['thead', 'tbody', 'tfoot']);
const CELLS = new Set(['td', 'th']);
const VERTICAL: Record<string, string> = { top: 'flex-start', middle: 'center', bottom: 'flex-end', baseline: 'flex-start' };
const HORIZONTAL: Record<string, string> = { center: 'center', right: 'flex-end', end: 'flex-end' };
/** Rows and columns a span may cover (HTML caps colspan at 1000, rowspan at 65534; a design needs far fewer). */
const MAX_SPAN = 100;

function tagOf(n: ChildNode): string | null {
  return n instanceof Element ? n.name.toLowerCase() : null;
}

function spanOf(el: Element, name: string): number {
  const n = Number.parseInt(attr(el, name) ?? '1', 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_SPAN) : 1;
}

function setStyle(el: Element, styles: StyleMap): void {
  const css = styleMapToCss(styles);
  if (css) el.attribs.style = css;
  else delete el.attribs.style;
}

/** A length attribute (`width="120"`, `width="30%"`) as CSS. */
function lengthAttr(v: string | undefined): string | undefined {
  const t = v?.trim();
  if (!t) return undefined;
  return /^\d+(\.\d+)?$/.test(t) ? `${t}px` : /^\d+(\.\d+)?%$/.test(t) ? t : undefined;
}

/** Rows of a table in document order (direct `<tr>` and those inside its sections). */
function rowsOf(table: Element): Element[] {
  const rows: Element[] = [];
  for (const c of table.children) {
    const tag = tagOf(c);
    if (tag === 'tr') rows.push(c as Element);
    else if (tag && SECTIONS.has(tag)) for (const r of (c as Element).children) if (tagOf(r) === 'tr') rows.push(r as Element);
  }
  return rows;
}

function convertTable(table: Element): void {
  const rows = rowsOf(table);
  const tableStyle = parseInlineStyle(attr(table, 'style'));
  const caption = table.children.find((c) => tagOf(c) === 'caption') as Element | undefined;

  // Place every cell, skipping slots that a rowspan above already covers.
  const taken: boolean[][] = [];
  const isTaken = (r: number, c: number) => !!taken[r]?.[c];
  const take = (r: number, c: number) => ((taken[r] ??= [])[c] = true);
  const placed: Array<{ cell: Element; row: Element; r: number; c: number; rs: number; cs: number }> = [];
  let columns = 0;
  rows.forEach((row, r) => {
    let c = 0;
    for (const child of row.children) {
      if (!(child instanceof Element) || !CELLS.has(child.name.toLowerCase())) continue;
      while (isTaken(r, c)) c++;
      const cs = spanOf(child, 'colspan');
      const rs = Math.min(spanOf(child, 'rowspan'), rows.length - r);
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) take(r + i, c + j);
      placed.push({ cell: child, row, r, c, rs, cs });
      c += cs;
      columns = Math.max(columns, c);
    }
  });

  // Column widths: a <col width>, else the first one-column cell that states a width.
  const widths: Array<string | undefined> = new Array(columns).fill(undefined);
  let colIndex = 0;
  for (const c of table.children) {
    const cols = tagOf(c) === 'colgroup' ? (c as Element).children.filter((x) => tagOf(x) === 'col') : tagOf(c) === 'col' ? [c] : [];
    for (const col of cols as Element[]) {
      const w = parseInlineStyle(attr(col, 'style')).width ?? lengthAttr(attr(col, 'width'));
      for (let i = 0; i < spanOf(col, 'span') && colIndex < columns; i++) widths[colIndex++] ??= w;
    }
  }
  for (const p of placed) {
    if (p.cs !== 1 || widths[p.c] !== undefined) continue;
    widths[p.c] = parseInlineStyle(attr(p.cell, 'style')).width ?? lengthAttr(attr(p.cell, 'width'));
  }

  const grid: StyleMap = { ...tableStyle, display: 'grid' };
  delete grid.borderCollapse;
  delete grid.borderSpacing;
  delete grid.tableLayout;
  delete grid.captionSide;
  if (columns) grid.gridTemplateColumns = widths.map((w) => w ?? 'auto').join(' ');
  // border-spacing becomes the gap; collapsed borders have none (each cell keeps its own border).
  if (tableStyle.borderCollapse !== 'collapse' && tableStyle.borderSpacing) {
    const [h, v] = tableStyle.borderSpacing.trim().split(/\s+/);
    grid.columnGap = h!;
    grid.rowGap = v ?? h!;
  }
  const tableWidth = lengthAttr(attr(table, 'width'));
  if (tableWidth && !grid.width) grid.width = tableWidth;
  setStyle(table, grid);
  table.name = 'div';
  for (const a of ['width', 'border', 'cellpadding', 'cellspacing']) delete table.attribs[a];

  const children: ChildNode[] = [];
  const offset = caption ? 1 : 0;
  if (caption) {
    const s = parseInlineStyle(attr(caption, 'style'));
    s.gridColumn = '1 / -1';
    s.textAlign ??= 'center';
    setStyle(caption, s);
    caption.name = 'div';
    children.push(caption);
  }
  for (const p of placed) {
    const rowStyle = parseInlineStyle(attr(p.row, 'style'));
    const s = parseInlineStyle(attr(p.cell, 'style'));
    const isHead = p.cell.name.toLowerCase() === 'th';
    // A row's look reaches its cells (the row itself has no layer).
    for (const k of ['background', 'backgroundColor', 'color', 'fontFamily', 'fontSize', 'fontWeight', 'textAlign', 'borderTop', 'borderBottom']) {
      if (rowStyle[k] !== undefined && s[k] === undefined && !(k === 'backgroundColor' && s.background !== undefined)) s[k] = rowStyle[k]!;
    }
    if (isHead) {
      s.fontWeight ??= '700';
      s.textAlign ??= 'center';
    }
    const align = attr(p.cell, 'align') ?? attr(p.row, 'align');
    if (align && !s.textAlign) s.textAlign = align.toLowerCase();
    // vertical-align (middle by default in tables) becomes a centred flex column.
    const valign = (s.verticalAlign ?? attr(p.cell, 'valign') ?? attr(p.row, 'valign') ?? 'middle').toLowerCase();
    delete s.verticalAlign;
    delete s.width;
    if (!s.display || s.display === 'table-cell') {
      s.display = 'flex';
      s.flexDirection = 'column';
      s.justifyContent = VERTICAL[valign] ?? 'center';
      // Text layers size to their content, so horizontal alignment moves the layer too.
      const h = HORIZONTAL[s.textAlign ?? ''];
      if (h) s.alignItems = h;
    }
    s.gridColumn = p.cs > 1 ? `${p.c + 1} / span ${p.cs}` : String(p.c + 1);
    s.gridRow = p.rs > 1 ? `${p.r + 1 + offset} / span ${p.rs}` : String(p.r + 1 + offset);
    setStyle(p.cell, s);
    if (!p.cell.attribs['layer-name']) p.cell.attribs['layer-name'] = `${isHead ? 'Header' : 'Cell'} ${p.r + 1}-${p.c + 1}`;
    p.cell.name = 'div';
    for (const a of ['colspan', 'rowspan', 'width', 'align', 'valign']) delete p.cell.attribs[a];
    children.push(p.cell);
  }
  children.forEach((c, i) => {
    c.parent = table;
    c.prev = children[i - 1] ?? null;
    c.next = children[i + 1] ?? null;
  });
  table.children = children;
}

/** Turn every `<table>` under `nodes` into a grid of cell layers (in place). Inner tables convert too. */
export function tablesToGrid(nodes: ChildNode[]): void {
  for (const n of nodes) {
    if (!(n instanceof Element)) continue;
    const tag = n.name.toLowerCase();
    if (tag === 'svg' || tag === 'x-embed' || tag === 'template') continue;
    // Children first, so a table inside a cell is already a grid when the outer one moves its cells.
    tablesToGrid(n.children);
    if (tag === 'table') convertTable(n);
  }
}
