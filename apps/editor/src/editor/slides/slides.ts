import { useSyncExternalStore } from 'react';
import { BASE_CSS, keyframesCss, pxValue, readerOf, renderNodeHtml, tokenVars, type PaperDocument } from '@openpaper/core';
import { readingOrder } from '../canvas/canvas-math.ts';
import { worldRectOf } from '../canvas/geometry.ts';
import { renderContext } from '../canvas/render-context.ts';
import type { Slide } from './slide-order.ts';

export { moved, reorderPatches } from './slide-order.ts';
export type { Slide };

/**
 * OpenPaper fork extension: slides.
 *
 * A page is a deck and its artboards (visible top-level frames) are the slides, in reading order:
 * rows top to bottom, then left to right, as the N shortcut walks them. Reordering a slide moves the
 * artboards between their canvas spots, so the canvas and the slide order always agree.
 * Speaker notes live on the artboard (`attrs.notes`).
 */

/** Slides of a page, in reading order. */
export function slidesOf(doc: PaperDocument | null, pageId: string | null): Slide[] {
  if (!doc || !pageId) return [];
  const page = doc.pages[pageId];
  const root = page ? doc.nodes[page.rootId] : undefined;
  if (!root) return [];
  const items: Array<Slide & { box: { x: number; y: number; width: number; height: number } }> = [];
  for (const id of root.children) {
    const n = doc.nodes[id];
    if (!n || n.component !== 'Frame' || n.isVisible === false) continue;
    // Measured size when the canvas shows it (frames that hug their content have no width in styles).
    const measured = worldRectOf(id);
    const x = pxValue(n.styles.left) ?? measured?.x ?? 0;
    const y = pxValue(n.styles.top) ?? measured?.y ?? 0;
    const width = pxValue(n.styles.width) ?? measured?.width ?? 0;
    const height = pxValue(n.styles.height) ?? measured?.height ?? 0;
    if (width <= 0 || height <= 0) continue;
    const slide = { id, name: n.label, x, y, width, height, notes: n.attrs?.notes ?? '' };
    items.push({ ...slide, box: { x, y, width, height } });
  }
  return readingOrder(items).map(({ box: _box, ...s }) => s);
}

/** Self-contained HTML for one slide at its own size (top-left at 0,0), for thumbnails and the show. */
export function slideHtml(doc: PaperDocument, id: string): string {
  const reader = readerOf(doc);
  const node = reader.getNode(id);
  if (!node) return '';
  const vars = Object.entries(tokenVars(reader.getTokens()))
    .map(([k, v]) => `${k}:${v};`)
    .join('');
  const body = renderNodeHtml(reader, node, renderContext);
  // The artboard sits at its canvas spot; the slide shows it at the origin.
  return `<style>${BASE_CSS}
:host{all:initial;display:block}
[data-op-world]{position:relative;${vars}}
[data-op-world]>[data-op-id]{left:0!important;top:0!important}
${keyframesCss(reader.getKeyframes())}</style><div data-op-world>${body}</div>`;
}

// ---- view state (kept out of the editor store: this is a fork-only layer) ----------------

export interface SlideView {
  /** The slide strip under the canvas is open. */
  strip: boolean;
  /** The slide show: which slide, and whether the presenter view is on. */
  /** `history`: screens shown before, for prototype links that go back. */
  show: { index: number; presenter: boolean; startedAt: number; history?: number[] } | null;
}

let view: SlideView = { strip: false, show: null };
const listeners = new Set<() => void>();

export function slideView(): SlideView {
  return view;
}

export function setSlideView(patch: Partial<SlideView>): void {
  view = { ...view, ...patch };
  for (const l of listeners) l();
}

export function useSlideView(): SlideView {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => view
  );
}
