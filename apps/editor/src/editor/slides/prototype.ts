import type { PaperDocument } from '@openpaper/core';
import { setSlideView, slideView, type Slide } from './slides.ts';

/**
 * OpenPaper fork extension: prototype links in the show.
 *
 * A layer with `attrs.linkTo` goes to another artboard when clicked: an artboard id, "next", "prev"
 * or "back" (the screen shown before). The slide is drawn in a shadow root without pointer events,
 * so clicks are matched against the linked layers' boxes.
 */

/** The link under a point in the show (innermost linked layer), or null. */
export function linkAt(doc: PaperDocument | null, x: number, y: number, root: Document = document): string | null {
  if (!doc) return null;
  const shadow = root.querySelector('.op-show .op-slide-frame > div')?.shadowRoot;
  if (!shadow) return null;
  let best: { link: string; area: number } | null = null;
  for (const el of Array.from(shadow.querySelectorAll('[data-op-id]'))) {
    const link = doc.nodes[el.getAttribute('data-op-id') ?? '']?.attrs?.linkTo;
    if (!link) continue;
    const r = el.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    const area = r.width * r.height;
    if (!best || area < best.area) best = { link, area };
  }
  return best?.link ?? null;
}

/** Follow a link: true when it went somewhere (or knew where to go). */
export function followLink(link: string, slides: Slide[]): boolean {
  const show = slideView().show;
  if (!show) return false;
  const history = show.history ?? [];
  let index: number;
  if (link === 'back') {
    if (!history.length) return true;
    setSlideView({ show: { ...show, index: history[history.length - 1]!, history: history.slice(0, -1) } });
    return true;
  }
  if (link === 'next') index = Math.min(slides.length - 1, show.index + 1);
  else if (link === 'prev') index = Math.max(0, show.index - 1);
  else index = slides.findIndex((s) => s.id === link);
  if (index < 0) return false;
  if (index !== show.index) setSlideView({ show: { ...show, index, history: [...history, show.index].slice(-50) } });
  return true;
}

/** Pointer cursor over linked layers. */
export function hoverCursor(doc: PaperDocument | null, e: { clientX: number; clientY: number; currentTarget: HTMLElement }): void {
  e.currentTarget.style.cursor = linkAt(doc, e.clientX, e.clientY, e.currentTarget.ownerDocument) ? 'pointer' : '';
}
