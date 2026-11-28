import { describe, expect, it } from 'vitest';
import { createDocument, Transaction } from '../index.ts';
import { createSubtree } from '../model/ops.ts';
import { COMPONENTS_PAGE, insertComponent, listComponents, saveComponent } from './components.ts';

// OpenPaper fork extension: components.

function setup() {
  const doc = createDocument({ name: 'Test' });
  const rootId = doc.pages[doc.pageList[0]!.id]!.rootId;
  const tx = new Transaction(doc);
  const board = createSubtree(tx, rootId, { component: 'Frame', label: 'Board', styles: { left: '0px', top: '0px', width: '800px', height: '600px', display: 'flex' } }).id;
  const card = createSubtree(tx, board, {
    component: 'Frame',
    label: 'Card',
    styles: { width: '100%', padding: '24px' },
    children: [{ component: 'Text', textValue: 'Revenue' }],
  }).id;
  return { tx, rootId, board, card };
}

describe('components', () => {
  it('saves a copy on the Components page with its measured size', () => {
    const { tx, card } = setup();
    const id = saveComponent(tx, card, ' Stat card ', { width: 320, height: 120 });
    const comps = listComponents(tx);
    expect(comps).toHaveLength(1);
    expect(comps[0]).toMatchObject({ id, name: 'Stat card', width: 320 });
    const page = tx.getPage(comps[0]!.pageId)!;
    expect(page.name).toBe(COMPONENTS_PAGE);
    expect(tx.getNode(id)!.children).toHaveLength(1);
    // The original stays where it was.
    expect(tx.getNode(card)!.attrs?.component).toBeUndefined();
  });

  it('refuses a duplicate name and stacks later components below', () => {
    const { tx, card, board } = setup();
    const a = saveComponent(tx, card, 'Card', { width: 320, height: 120 });
    expect(() => saveComponent(tx, board, 'card')).toThrow(/already exists/);
    const b = saveComponent(tx, board, 'Board');
    expect(tx.getNode(b)!.styles.top).toBe('200px');
    expect(listComponents(tx).map((c) => c.id)).toEqual([a, b]);
  });

  it('inserts flow copies into frames and free copies on a page', () => {
    const { tx, card, board, rootId } = setup();
    const comp = saveComponent(tx, card, 'Card', { width: 320, height: 120 });
    const inFrame = insertComponent(tx, comp, board);
    expect(tx.getNode(board)!.children.at(-1)).toBe(inFrame);
    expect(tx.getNode(inFrame)!.styles.left).toBeUndefined();
    expect(tx.getNode(inFrame)!.attrs).toEqual({ componentOf: 'Card' });
    const onPage = insertComponent(tx, comp, rootId);
    const n = tx.getNode(onPage)!;
    // Not on top of the 800×600 board.
    expect(Number.parseInt(n.styles.left!, 10) >= 800 || Number.parseInt(n.styles.top!, 10) >= 600).toBe(true);
    expect(listComponents(tx)).toHaveLength(1);
  });
});
