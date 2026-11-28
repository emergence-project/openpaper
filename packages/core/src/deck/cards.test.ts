import { describe, expect, it } from 'vitest';
import { createDocument, Transaction } from '../index.ts';
import { addCards, applyFieldTheme, CARD_TEMPLATES, cardHtml, FIELD_THEMES } from './cards.ts';

// OpenPaper fork extension: card news.

describe('card news', () => {
  it('draws every template at the card size, with placeholders only when empty', () => {
    for (const t of CARD_TEMPLATES) expect(cardHtml(t.id, {}, [], { width: 1080, height: 1350 })).toContain('width:1080px;height:1350px');
    expect(cardHtml('cover', {}, [], { width: 1080, height: 1350 })).toContain('Field · Journal 2026');
    const given = cardHtml('cover', { title: 'Hello' }, [], { width: 1080, height: 1350 });
    expect(given).toContain('Hello');
    expect(given).not.toContain('Field · Journal');
    expect(cardHtml('question', { title: 'Why?' }, [], { width: 1080, height: 1080 })).toContain('The question');
  });

  it('sets a field theme as tokens and keeps other tokens', () => {
    const doc = createDocument({ name: 'Cards' });
    const tx = new Transaction(doc);
    tx.setTokens([{ id: 'a', name: 'accent', type: 'color', value: '#000000' }, { id: 'b', name: 'gap', type: 'spacing', value: '8px' }]);
    const names = applyFieldTheme(tx, 'quantum');
    expect(names).toContain('--font-display');
    const tokens = tx.getTokens();
    expect(tokens.find((t) => t.name === 'accent')!.value).toBe(FIELD_THEMES[0]!.colors.accent);
    expect(tokens.find((t) => t.name === 'gap')!.value).toBe('8px');
    expect(new Set(tokens.map((t) => t.id)).size).toBe(tokens.length);
    expect(() => applyFieldTheme(tx, 'poetry')).toThrow(/Unknown field theme/);
    expect(cardHtml('cover', {}, tokens, { width: 1080, height: 1350 })).toContain('var(--accent)');
  });

  it('adds a numbered series in a row', () => {
    const doc = createDocument({ name: 'Cards' });
    const pageId = doc.pageList[0]!.id;
    const tx = new Transaction(doc);
    const ids = addCards(tx, pageId, [{ template: 'cover', content: { title: 'One' } }, { template: 'takeaways', content: { items: ['A'] } }], { format: 'story' });
    expect(ids).toHaveLength(2);
    expect(tx.getNode(ids[1]!)!.styles.height).toBe('1920px');
    expect(tx.getNode(ids[1]!)!.attrs?.cardTemplate).toBe('takeaways');
    expect(tx.getNode(ids[1]!)!.styles.left).toBe(`${1080 + 200}px`);
    expect(() => addCards(tx, pageId, [{ template: 'cover' }], { format: 'banner' as never })).toThrow(/Unknown card format/);
  });
});
