import { describe, expect, it } from 'vitest';
import { inferTokenType, mergeCssTokens, tokensFromCss } from './css-tokens.ts';

// OpenPaper fork extension: tokens from CSS custom properties.

describe('inferTokenType', () => {
  it('tells token kinds from name and value', () => {
    expect(inferTokenType('--accent', '#2f5d8a')).toBe('color');
    expect(inferTokenType('--ink', 'oklch(0.3 0.02 260)')).toBe('color');
    expect(inferTokenType('--font-display', "'Fraunces', serif")).toBe('fontFamily');
    expect(inferTokenType('--serif', 'Georgia, serif')).toBe('fontFamily');
    expect(inferTokenType('--weight-bold', '700')).toBe('fontWeight');
    expect(inferTokenType('--leading-tight', '1.1')).toBe('lineHeight');
    expect(inferTokenType('--radius-lg', '16px')).toBe('radius');
    expect(inferTokenType('--text-xl', '2rem')).toBe('fontSize');
    expect(inferTokenType('--gap', '24px')).toBe('spacing');
  });

  it('leaves aliases and unknown values in the CSS', () => {
    expect(inferTokenType('--fg', 'var(--ink)')).toBeNull();
    expect(inferTokenType('--shadow', '0 1px 2px rgba(0,0,0,.2)')).toBeNull();
    expect(inferTokenType('--ease', 'cubic-bezier(.2,.8,.2,1)')).toBeNull();
  });
});

describe('tokensFromCss', () => {
  it('takes :root variables and keeps the rest of the sheet', () => {
    const { found, rest } = tokensFromCss(`:root { --accent: #2f5d8a; --fg: var(--accent); --pad: 24px; }
.card { color: var(--accent); }
@media (max-width: 600px) { :root { --pad: 12px; } }`);
    expect(found).toEqual([
      { name: 'accent', type: 'color', value: '#2f5d8a' },
      { name: 'pad', type: 'spacing', value: '24px' },
    ]);
    expect(rest).toContain(':root { --fg: var(--accent); }');
    expect(rest).toContain('.card');
    expect(rest).toContain('@media');
  });

  it('keeps !important and the last value of a repeated name', () => {
    const { found, rest } = tokensFromCss(':root { --a: red; --a: blue; --b: green !important; }');
    expect(found).toEqual([{ name: 'a', type: 'color', value: 'blue' }]);
    expect(rest).toContain('--b: green !important');
  });
});

describe('mergeCssTokens', () => {
  it('updates same-named tokens and adds new ones after their kind', () => {
    const current = [
      { id: 't:1-0', type: 'color' as const, name: 'accent', value: '#000' },
      { id: 't:2-0', type: 'spacing' as const, name: 'pad', value: '8px' },
    ];
    const r = mergeCssTokens(current, [
      { name: 'accent', type: 'color', value: '#2f5d8a' },
      { name: 'ink', type: 'color', value: '#111' },
    ]);
    expect(r.updated).toEqual(['--accent']);
    expect(r.added).toEqual(['--ink']);
    expect(r.tokens.map((t) => t.name)).toEqual(['accent', 'ink', 'pad']);
    expect(r.tokens[1]!.id).toBe('t:3-0');
  });
});
