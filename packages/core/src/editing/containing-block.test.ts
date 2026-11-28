import { describe, expect, it } from 'vitest';
import { createDocument, importHtml, insertImported, Transaction } from '../index.ts';

// OpenPaper fork extension: absolute layers are placed against their own parent.

function setup() {
  const doc = createDocument({ name: 'Position' });
  const rootId = doc.pages[doc.pageList[0]!.id]!.rootId;
  const tx = new Transaction(doc);
  // An artboard first: a frame on the page root is already positioned on the canvas.
  const board = insertImported(tx, importHtml('<div style="display:flex;width:800px;height:600px"></div>').roots, rootId, 'insert-children').topLevelIds[0]!;
  const write = (html: string, target = board) => insertImported(tx, importHtml(html).roots, target, 'insert-children').topLevelIds[0]!;
  return { tx, board, write };
}

describe('containing blocks', () => {
  it('keeps position: relative on a flex container with an absolute child', () => {
    const { tx, write } = setup();
    const id = write('<div style="position:relative;display:flex;padding:10px"><div style="width:50px;height:30px;background:blue"></div><div style="position:absolute;right:0;top:0;width:20px;height:20px;background:red"></div></div>');
    expect(tx.getNode(id)!.styles.position).toBe('relative');
  });

  it('makes a flow parent the containing block of an absolute layer written into it', () => {
    const { tx, write } = setup();
    const frame = write('<div style="display:flex;padding:10px"><div style="width:50px;height:30px;background:blue"></div></div>');
    expect(tx.getNode(frame)!.styles.position).toBeUndefined();
    write('<div style="position:absolute;right:0;top:0;width:20px;height:20px;background:red"></div>', frame);
    expect(tx.getNode(frame)!.styles.position).toBe('relative');
  });

  it('leaves artboards and freeform frames alone', () => {
    const { tx, board, write } = setup();
    write('<div style="position:absolute;left:0;top:0;width:20px;height:20px;background:red"></div>');
    expect(tx.getNode(board)!.styles.position).toBeUndefined();
  });
});
