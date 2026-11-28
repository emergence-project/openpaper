/** A slide: an artboard on the canvas (see slides.ts). */
export interface Slide {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  notes: string;
}

/**
 * Style patches that put the slides in `order`: each slide takes the canvas spot (left/top) of the
 * slide that was at its new place. Only moved slides get a patch.
 */
export function reorderPatches(slides: readonly Slide[], order: readonly string[]): Array<{ nodeIds: string[]; styles: Record<string, string> }> {
  const byId = new Map(slides.map((s) => [s.id, s]));
  const out: Array<{ nodeIds: string[]; styles: Record<string, string> }> = [];
  order.forEach((id, i) => {
    const slot = slides[i];
    const slide = byId.get(id);
    if (!slot || !slide || slide.id === slot.id) return;
    out.push({ nodeIds: [id], styles: { left: `${slot.x}px`, top: `${slot.y}px` } });
  });
  return out;
}

/** `order` with the slide at `from` moved to `to`. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, item!);
  return out;
}
