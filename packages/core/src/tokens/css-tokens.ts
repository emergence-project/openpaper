import { parse as parseColor } from 'culori';
import { cssBlocks } from '../animation/keyframes.ts';
import type { TokenRecord, TokenType } from '../model/types.ts';
import { tokenCssName } from './tokens.ts';

/**
 * OpenPaper fork extension: design tokens from and to CSS custom properties.
 *
 * A deck's or design system's `:root { --accent: #2f5d8a; … }` becomes file tokens, so layers keep
 * `var(--accent)` and one token edit restyles every layer that uses it. Variables whose kind can't be
 * told from the name and value stay in the CSS.
 */

const LENGTH = /^-?\d*\.?\d+(px|rem|em)$/;
const NUMBER = /^-?\d*\.?\d+$/;
const GENERIC = /\b(serif|sans-serif|monospace|system-ui|cursive|fantasy|ui-sans-serif|ui-serif|ui-monospace)\b/;

/** The token type a custom property would be, or null when it can't be told. */
export function inferTokenType(name: string, value: string): TokenType | null {
  const n = name.replace(/^--/, '').toLowerCase();
  const v = value.trim();
  if (!v || /var\(/.test(v) && !/^var\(--[A-Za-z0-9_-]+\)$/.test(v)) return null;
  if (/^var\(/.test(v)) return null; // aliases are typed by their target; kept in CSS
  if (/(^|-)(font|family|typeface)($|-)/.test(n) && !/(size|weight)/.test(n) && (/[,'"]/.test(v) || GENERIC.test(v))) return 'fontFamily';
  if (/[,'"]/.test(v) && GENERIC.test(v)) return 'fontFamily';
  if (/(^|-)(weight)($|-)/.test(n) && /^[1-9]00$/.test(v)) return 'fontWeight';
  if (/(^|-)(leading|line-height|lh)($|-)/.test(n) && (NUMBER.test(v) || LENGTH.test(v))) return 'lineHeight';
  if (/(^|-)(tracking|letter-spacing)($|-)/.test(n) && LENGTH.test(v)) return 'letterSpacing';
  if (/(^|-)(opacity|alpha)($|-)/.test(n) && NUMBER.test(v)) return 'opacity';
  if (LENGTH.test(v)) {
    if (/(^|-)(radius|rounded|round|corner)($|-)/.test(n)) return 'radius';
    if (/(^|-)(text|font-size|fs|size-text|type)($|-)/.test(n) || /^(h[1-6]|body|caption|display)$/.test(n)) return 'fontSize';
    if (/(^|-)(breakpoint|bp|screen)($|-)/.test(n)) return 'breakpoint';
    if (/(^|-)(container|max-width)($|-)/.test(n)) return 'container';
    return 'spacing';
  }
  if (parseColor(v)) return 'color';
  return null;
}

export interface CssTokens {
  /** Tokens to add, in the order the CSS declares them. */
  found: Array<{ name: string; type: TokenType; value: string }>;
  /** The CSS without the converted declarations (and without `:root` rules left empty). */
  rest: string;
}

/** Custom properties of top-level `:root` (and `html`) rules that can become tokens. */
export function tokensFromCss(css: string): CssTokens {
  const found: CssTokens['found'] = [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const [prelude, body] of cssBlocks(css)) {
    const selector = prelude.trim();
    if (!/^(:root|html)(\s*,\s*(:root|html))*$/i.test(selector)) {
      out.push(`${prelude.trim()} {${body}}`);
      continue;
    }
    const kept: string[] = [];
    for (const decl of splitDeclarations(body)) {
      const m = /^\s*(--[A-Za-z0-9_-]+)\s*:\s*([\s\S]*?)\s*$/.exec(decl);
      const type = m ? inferTokenType(m[1]!, m[2]!.replace(/\s*!important$/i, '')) : null;
      if (!m || !type || /!important$/i.test(m[2]!)) {
        if (decl.trim()) kept.push(decl.trim());
        continue;
      }
      const name = m[1]!.slice(2);
      if (!seen.has(name)) found.push({ name, type, value: m[2]! });
      else found.splice(found.findIndex((f) => f.name === name), 1, { name, type, value: m[2]! });
      seen.add(name);
    }
    if (kept.length) out.push(`${selector} { ${kept.join('; ')}; }`);
  }
  return { found, rest: out.join('\n') };
}

/** Declarations of a rule body, split on `;` outside quotes and parentheses. */
function splitDeclarations(body: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let quote: string | null = null;
  for (const ch of body) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && !depth) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/**
 * Merge found tokens into a file's tokens: a token with the same CSS name takes the new value
 * (its type stays); new ones get fresh ids after the highest one. Returns the list and what changed.
 */
export function mergeCssTokens(current: readonly TokenRecord[], found: CssTokens['found']): { tokens: TokenRecord[]; added: string[]; updated: string[] } {
  const tokens = [...current];
  let counter = tokens.reduce((max, t) => Math.max(max, Number.parseInt(/^t:([0-9a-z]+)-/.exec(t.id)?.[1] ?? '0', 36) || 0), 0);
  const added: string[] = [];
  const updated: string[] = [];
  for (const f of found) {
    const css = tokenCssName(f);
    const at = tokens.findIndex((t) => tokenCssName(t) === css);
    if (at >= 0) {
      if (tokens[at]!.value !== f.value) {
        tokens[at] = { ...tokens[at]!, value: f.value };
        updated.push(css);
      }
      continue;
    }
    counter++;
    let insertAt = tokens.length;
    for (let i = tokens.length - 1; i >= 0; i--) {
      if (tokens[i]!.type === f.type) {
        insertAt = i + 1;
        break;
      }
    }
    tokens.splice(insertAt, 0, { id: `t:${counter.toString(36)}-0`, type: f.type, name: f.name, value: f.value });
    added.push(css);
  }
  return { tokens, added, updated };
}
