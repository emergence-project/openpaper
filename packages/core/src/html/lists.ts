import { Element, Text, type ChildNode } from 'domhandler';
import { parseInlineStyle, styleMapToCss, type StyleMap } from '../styles/css.ts';
import { attr } from './dom.ts';

/**
 * OpenPaper fork extension: list markers.
 *
 * Design layers have no list markers, so upstream import dropped the bullets and numbers of
 * `<ul>` / `<ol>`. Before the import walk each `<li>` becomes a flex row: a marker layer ("•", "1.",
 * "a." …) and the item's content in a column that wraps on its own, so wrapped lines stay indented
 * under the text, not under the marker. Runs on the styled fragment (sheet rules are inline already).
 * `list-style: none` and `list-style-type: none` keep the item as it is.
 */

const BULLETS = ['•', '◦', '▪'];
const TYPES: Record<string, string> = { disc: '•', circle: '◦', square: '▪' };

function tagOf(n: ChildNode | null | undefined): string | null {
  return n instanceof Element ? n.name.toLowerCase() : null;
}

/** list-style-type declared on an element (longhand or the `list-style` shorthand). */
function declaredType(el: Element): string | undefined {
  const s = parseInlineStyle(attr(el, 'style'));
  if (s.listStyleType) return s.listStyleType.trim().toLowerCase();
  if (s.listStyle) {
    const words = s.listStyle.trim().toLowerCase().split(/\s+/);
    if (words.includes('none')) return 'none';
    return words.find((w) => TYPES[w] || /^(decimal|decimal-leading-zero|lower-alpha|upper-alpha|lower-latin|upper-latin|lower-roman|upper-roman)$/.test(w));
  }
  return undefined;
}

/** list-style-type is inherited: the item's own, else the nearest list or ancestor that sets it. */
function typeOf(li: Element): string | undefined {
  for (let at: Element | null = li; at; at = at.parent instanceof Element ? at.parent : null) {
    const t = declaredType(at);
    if (t) return t;
  }
  return undefined;
}

function roman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n);
  const table: Array<[number, string]> = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let out = '';
  for (const [v, s] of table) while (n >= v) (out += s), (n -= v);
  return out;
}

function alpha(n: number): string {
  let out = '';
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) out = String.fromCharCode(97 + ((k - 1) % 26)) + out;
  return out || String(n);
}

/** Marker text for item number `n` of a list type. */
export function listMarker(type: string, n: number, depth: number): string {
  switch (type) {
    case 'decimal':
      return `${n}.`;
    case 'decimal-leading-zero':
      return `${n < 10 && n >= 0 ? '0' : ''}${n}.`;
    case 'lower-alpha':
    case 'lower-latin':
      return `${alpha(n)}.`;
    case 'upper-alpha':
    case 'upper-latin':
      return `${alpha(n).toUpperCase()}.`;
    case 'lower-roman':
      return `${roman(n)}.`;
    case 'upper-roman':
      return `${roman(n).toUpperCase()}.`;
    default:
      return TYPES[type] ?? BULLETS[Math.min(depth, BULLETS.length - 1)]!;
  }
}

function setStyle(el: Element, styles: StyleMap): void {
  const css = styleMapToCss(styles);
  if (css) el.attribs.style = css;
  else delete el.attribs.style;
}

function convertItem(li: Element, marker: string): void {
  const content = new Element('div', { style: 'flex: 1 1 0px; min-width: 0px', 'layer-name': 'Item' }, li.children);
  for (const c of content.children) c.parent = content;
  const mark = new Element('div', { style: 'position: absolute; right: 100%; top: 0px; padding-right: 0.5em; white-space: nowrap', 'layer-name': 'Marker' }, [new Text(marker)]);
  mark.children[0]!.parent = mark;
  content.parent = li;
  mark.parent = li;
  li.children = [mark, content];
  mark.next = content;
  content.prev = mark;
  const styles = parseInlineStyle(attr(li, 'style'));
  delete styles.listStyle;
  delete styles.listStyleType;
  setStyle(li, { ...styles, display: 'flex', flexDirection: 'row', alignItems: 'flex-start', position: styles.position ?? 'relative' });
}

function convertList(list: Element, depth: number): void {
  const ordered = tagOf(list) === 'ol';
  const reversed = ordered && list.attribs.reversed !== undefined;
  const items = list.children.filter((c): c is Element => tagOf(c) === 'li');
  const start = Number.parseInt(attr(list, 'start') ?? '', 10);
  let n = Number.isFinite(start) ? start : reversed ? items.length : 1;
  for (const li of items) {
    const value = Number.parseInt(attr(li, 'value') ?? '', 10);
    if (Number.isFinite(value)) n = value;
    const type = typeOf(li) ?? (ordered ? 'decimal' : 'disc-default');
    // Only list items draw a marker (an item restyled as flex or block has none).
    const display = parseInlineStyle(attr(li, 'style')).display?.trim();
    if (type !== 'none' && (!display || display === 'list-item')) convertItem(li, listMarker(type === 'disc-default' ? '' : type, n, depth));
    n += reversed ? -1 : 1;
  }
}

/** Walk the fragment; nested lists get the next bullet (•, ◦, ▪). */
export function listsToFlex(nodes: ChildNode[], depth = 0): void {
  for (const n of nodes) {
    if (!(n instanceof Element)) continue;
    const tag = tagOf(n);
    if (tag === 'x-embed' || tag === 'template' || tag === 'svg') continue;
    const isList = tag === 'ul' || tag === 'ol';
    // Inner lists first: the item's children move into a new column below.
    listsToFlex(n.children, isList ? depth + 1 : depth);
    if (isList) convertList(n, depth);
  }
}
