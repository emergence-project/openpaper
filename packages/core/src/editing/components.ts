import { newPageRecord, pageRootNode } from '../model/document.ts';
import type { DocReader, Transaction } from '../model/transaction.ts';
import type { NodeRecord } from '../model/types.ts';
import { pxValue } from '../styles/css.ts';
import { duplicateSubtree, OpError } from '../model/ops.ts';
import { findFreeSpot, topLevelBoxes } from './placement.ts';

/**
 * OpenPaper fork extension: reusable components (a design system's parts).
 *
 * Saving a layer copies it to the "Components" page and names it (`attrs.component`). Inserting puts
 * a copy of it into a frame, marked with the component it came from (`attrs.componentOf`). Copies are
 * independent layers, like Paper's x-paper-clone: editing the component doesn't change earlier copies.
 */

export const COMPONENTS_PAGE = 'Components';
const GAP = 80;

export interface ComponentInfo {
  id: string;
  name: string;
  pageId: string;
  width?: number;
  height?: number;
}

/** Components in the file (layers saved with a component name), in page and layer order. */
export function listComponents(reader: DocReader): ComponentInfo[] {
  const out: ComponentInfo[] = [];
  for (const item of reader.getPageList()) {
    if (item.type !== 'page') continue;
    const page = reader.getPage(item.id);
    const root = page ? reader.getNode(page.rootId) : undefined;
    if (!root) continue;
    const stack = [...root.children].reverse();
    while (stack.length) {
      const n = reader.getNode(stack.pop()!);
      if (!n) continue;
      const name = n.attrs?.component;
      if (name) out.push({ id: n.id, name, pageId: item.id, ...sizeOf(n) });
      else stack.push(...[...n.children].reverse());
    }
  }
  return out;
}

/** A component's size: its own px size, else the size it had when saved (`attrs.componentSize`). */
function sizeOf(n: NodeRecord): { width?: number; height?: number } {
  const saved = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(n.attrs?.componentSize ?? '');
  const width = pxValue(n.styles.width) ?? (saved ? Number(saved[1]) : undefined);
  const height = pxValue(n.styles.height) ?? (saved ? Number(saved[2]) : undefined);
  return { ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}) };
}

/** The "Components" page, created after the other pages when the file has none. */
function componentsPage(tx: Transaction): { pageId: string; rootId: string } {
  const list = tx.getPageList();
  for (const item of list) {
    if (item.type !== 'page') continue;
    const page = tx.getPage(item.id);
    if (page?.name === COMPONENTS_PAGE) return { pageId: page.id, rootId: page.rootId };
  }
  const pageId = tx.nextPageId();
  const page = newPageRecord(pageId, COMPONENTS_PAGE);
  tx.putPage(page);
  tx.putNode(pageRootNode(pageId));
  tx.setPageList([...list, { type: 'page', id: pageId }]);
  return { pageId, rootId: page.rootId };
}

function withAttrs(n: NodeRecord, patch: Record<string, string | undefined>): void {
  const attrs = { ...n.attrs };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete attrs[k];
    else attrs[k] = v;
  }
  if (Object.keys(attrs).length) n.attrs = attrs;
  else delete n.attrs;
}

/** Save a copy of a layer as a named component on the Components page. Returns the component's id. */
export function saveComponent(tx: Transaction, nodeId: string, rawName: string, size?: { width: number; height: number }): string {
  const src = tx.getNode(nodeId);
  if (!src || src.component === 'PageRoot') throw new OpError('Select a layer to save as a component');
  const name = rawName.trim().slice(0, 120);
  if (!name) throw new OpError('Give the component a name');
  const taken = listComponents(tx).find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (taken) throw new OpError(`A component named "${taken.name}" already exists`);
  const { rootId } = componentsPage(tx);
  // Below the last component on the page.
  const root = tx.getNode(rootId)!;
  let y = 0;
  for (const id of root.children) {
    const n = tx.getNode(id);
    if (n) y = Math.max(y, (pxValue(n.styles.top) ?? 0) + (sizeOf(n).height ?? 300) + GAP);
  }
  const { rootId: copyId } = duplicateSubtree(tx, nodeId, rootId);
  tx.updateNode(copyId, (n) => {
    delete n.styles.right;
    delete n.styles.bottom;
    delete n.styles.position;
    n.styles.left = '0px';
    n.styles.top = `${y}px`;
    // A flow layer that fills its parent has no size of its own on the canvas: keep the size it had.
    if (size && (!pxValue(n.styles.width) || String(n.styles.width).includes('%'))) n.styles.width = `${Math.round(size.width)}px`;
    if (size && String(n.styles.height ?? '').includes('%')) n.styles.height = `${Math.round(size.height)}px`;
    n.label = name;
    n.labelIsModified = true;
    withAttrs(n, { component: name, componentOf: undefined, componentSize: size ? `${Math.round(size.width)}x${Math.round(size.height)}` : undefined });
  });
  return copyId;
}

/**
 * Put a copy of a component into a frame (appended). On a page without a spot, the copy goes to a
 * free spot next to the other layers. Returns the copy's id.
 */
export function insertComponent(tx: Transaction, componentId: string, parentId: string, spot?: { x: number; y: number }): string {
  const comp = tx.getNode(componentId);
  const name = comp?.attrs?.component;
  if (!comp || !name) throw new OpError('Component not found');
  const parent = tx.getNode(parentId);
  if (!parent) throw new OpError('Target not found');
  if (parent.component === 'PageRoot' && !spot) {
    const size = sizeOf(comp);
    spot = findFreeSpot(topLevelBoxes(tx, parent, null), size.width ?? 400, size.height ?? 300);
  }
  const { rootId } = duplicateSubtree(tx, componentId, parentId);
  tx.updateNode(rootId, (n) => {
    if (parent.component === 'PageRoot') {
      n.styles.left = `${spot?.x ?? 0}px`;
      n.styles.top = `${spot?.y ?? 0}px`;
    } else {
      delete n.styles.left;
      delete n.styles.top;
      delete n.styles.position;
    }
    withAttrs(n, { component: undefined, componentOf: name, componentSize: undefined });
  });
  return rootId;
}
