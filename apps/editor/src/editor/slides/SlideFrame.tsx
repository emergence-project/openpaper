import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEditor } from '../../state/store.ts';
import { slideHtml } from './slides.ts';

/**
 * One slide drawn at `scale`, in a shadow root so the editor's styles don't reach it (the page's
 * fonts still do). Redrawn when the document changes, at most every `delay` ms.
 */
export const SlideFrame = memo(function SlideFrame({ id, width, height, scale, delay = 250 }: { id: string; width: number; height: number; scale: number; delay?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const doc = useEditor((s) => s.doc);
  const [html, setHtml] = useState('');

  useEffect(() => {
    if (!doc) return;
    const timer = setTimeout(() => setHtml(slideHtml(doc, id)), html ? delay : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, id]);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    root.innerHTML = html;
  }, [html]);

  return (
    <div className="op-slide-frame" style={{ width: width * scale, height: height * scale }}>
      <div ref={host} style={{ width, height, transform: `scale(${scale})`, transformOrigin: '0 0', pointerEvents: 'none' }} />
    </div>
  );
});
