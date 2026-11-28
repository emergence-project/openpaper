import { describe, expect, it } from 'vitest';
import { createDocument, Transaction } from '../index.ts';
import { addSlide, SLIDE_LAYOUTS, slideLayoutHtml, slideRoles } from './layouts.ts';

// OpenPaper fork extension: slide layouts.

describe('slide layouts', () => {
  it('takes colours and fonts from tokens when the file has them', () => {
    const roles = slideRoles([
      { id: 't:1-0', type: 'color', name: 'accent', value: '#2f5d8a' },
      { id: 't:2-0', type: 'color', name: 'ink', value: '#1c2230' },
      { id: 't:3-0', type: 'fontFamily', name: 'font-display', value: 'Fraunces, serif' },
    ]);
    expect(roles.accent).toBe('var(--accent)');
    expect(roles.ink).toBe('var(--ink)');
    expect(roles.dark).toBe('var(--ink)');
    expect(roles.display).toBe('var(--font-display)');
    expect(roles.body).toBe('var(--font-display)');
    expect(roles.bg).toBe('#ffffff');
  });

  it('writes every layout at the slide size, with placeholders only when empty', () => {
    const roles = slideRoles([]);
    for (const l of SLIDE_LAYOUTS) expect(slideLayoutHtml(l.id, {}, roles, { width: 1920, height: 1080 })).toContain('width:1920px;height:1080px');
    const filled = slideLayoutHtml('content', { title: 'Plan', bullets: ['A <b>'] }, roles, { width: 1440, height: 1080 });
    expect(filled).toContain('Plan');
    expect(filled).toContain('<li>A &lt;b&gt;</li>');
    expect(filled).not.toContain('Kicker');
    expect(slideLayoutHtml('content', {}, roles, { width: 1920, height: 1080 })).toContain('Kicker');
  });

  it('adds slides after the last one, five to a row, at the first slide size', () => {
    const doc = createDocument({ name: 'Deck' });
    const pageId = doc.pageList[0]!.id;
    const tx = new Transaction(doc);
    const ids = Array.from({ length: 6 }, () => addSlide(tx, pageId, 'content', { title: 'x' }));
    const spot = (id: string) => [tx.getNode(id)!.styles.left, tx.getNode(id)!.styles.top];
    expect(spot(ids[0]!)).toEqual(['0px', '0px']);
    expect(spot(ids[1]!)).toEqual(['2120px', '0px']);
    expect(spot(ids[5]!)).toEqual(['0px', '1380px']);
    expect(tx.getNode(ids[0]!)!.attrs?.slideLayout).toBe('content');
    expect(() => addSlide(tx, pageId, 'nope' as never)).toThrow(/Unknown slide layout/);
  });
});
