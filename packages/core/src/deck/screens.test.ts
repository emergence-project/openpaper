import { describe, expect, it } from 'vitest';
import { createDocument, Transaction } from '../index.ts';
import { createSubtree } from '../model/ops.ts';
import { addScreen, DEVICE_PRESETS, SCREEN_TEMPLATES, screenHtml, setPrototypeLink } from './screens.ts';
import { slideRoles } from './layouts.ts';

// OpenPaper fork extension: app design.

describe('app screens', () => {
  it('has unique device presets and draws every template at the device size', () => {
    expect(new Set(DEVICE_PRESETS.map((d) => d.id)).size).toBe(DEVICE_PRESETS.length);
    const roles = slideRoles([]);
    for (const t of SCREEN_TEMPLATES) expect(screenHtml(t.id, {}, roles, { width: 393, height: 852 })).toContain('width:393px;height:852px');
    expect(screenHtml('list', {}, roles, { width: 393, height: 852 })).toContain('Status bar');
    expect(screenHtml('list', {}, roles, { width: 1440, height: 900 })).not.toContain('Status bar');
  });

  it('adds screens in a row at the device size and links them', () => {
    const doc = createDocument({ name: 'App' });
    const pageId = doc.pageList[0]!.id;
    const tx = new Transaction(doc);
    const a = addScreen(tx, pageId, 'list', { name: 'Papers', content: { items: ['One'] } });
    const b = addScreen(tx, pageId, 'detail', { device: 'android' });
    expect(tx.getNode(a)!.label).toBe('Papers');
    expect(tx.getNode(b)!.styles.width).toBe('412px');
    expect(tx.getNode(b)!.styles.left).toBe(`${393 + 200}px`);
    expect(() => addScreen(tx, pageId, 'home', { device: 'fax' })).toThrow(/Unknown device/);

    const button = createSubtree(tx, a, { component: 'Frame', label: 'Button' }).id;
    setPrototypeLink(tx, [button], b);
    expect(tx.getNode(button)!.attrs?.linkTo).toBe(b);
    setPrototypeLink(tx, [button], 'back');
    expect(tx.getNode(button)!.attrs?.linkTo).toBe('back');
    expect(() => setPrototypeLink(tx, [button], button)).toThrow(/artboard/);
    setPrototypeLink(tx, [button], null);
    expect(tx.getNode(button)!.attrs).toBeUndefined();
  });
});
