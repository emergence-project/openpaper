import { isFreeform } from '../render/render-spec.ts';
import type { Transaction } from '../model/transaction.ts';

/**
 * OpenPaper fork extension: an absolute layer is placed against its parent.
 *
 * In CSS an absolute element is placed against its nearest positioned ancestor. On the canvas that
 * is often the artboard, far from the layer it belongs to. When an absolute layer sits in a flow
 * parent that is not positioned, give the parent `position: relative`, so badges, labels and diagram
 * boxes stay on their box and move with it when content above them grows.
 */
export function ensureContainingBlocks(tx: Transaction, ids: Iterable<string>): string[] {
  const changed: string[] = [];
  for (const id of ids) {
    const node = tx.getNode(id);
    if (!node || node.styles.position !== 'absolute' || !node.parentId) continue;
    const parent = tx.getNode(node.parentId);
    if (!parent || parent.component === 'PageRoot' || isFreeform(parent)) continue;
    // A top-level frame (an artboard) is already positioned on the canvas.
    const grand = parent.parentId ? tx.getNode(parent.parentId) : undefined;
    if (!grand || grand.component === 'PageRoot') continue;
    const pos = parent.styles.position;
    if (pos && pos !== 'static') continue;
    tx.updateNode(parent.id, (p) => {
      p.styles.position = 'relative';
    });
    changed.push(parent.id);
  }
  return changed;
}
