import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../../state/store.ts';
import { SlideFrame } from './SlideFrame.tsx';
import { setSlideView, slideView, slidesOf, useSlideView, type Slide } from './slides.ts';
import { followLink, hoverCursor, linkAt } from './prototype.ts';

/** Largest scale that fits a slide in a box. */
function fit(slide: Slide, width: number, height: number): number {
  return Math.max(0.01, Math.min(width / slide.width, height / slide.height));
}

function useSize(ref: React.RefObject<HTMLElement | null>, win?: Window | null): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const ro = new ((win as (Window & typeof globalThis) | null | undefined)?.ResizeObserver ?? ResizeObserver)(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, win]);
  return size;
}

function Fitted({ slide, win }: { slide: Slide; win?: Window | null }) {
  const box = useRef<HTMLDivElement>(null);
  const { width, height } = useSize(box, win);
  return (
    <div ref={box} className="op-show-fit">
      {width > 0 && <SlideFrame id={slide.id} width={slide.width} height={slide.height} scale={fit(slide, width, height)} delay={0} />}
    </div>
  );
}

function go(delta: number | 'first' | 'last', count: number) {
  const show = slideView().show;
  if (!show) return;
  const index = delta === 'first' ? 0 : delta === 'last' ? count - 1 : Math.max(0, Math.min(count - 1, show.index + delta));
  if (index !== show.index) setSlideView({ show: { ...show, index } });
}

function keyHandler(count: number) {
  return (e: KeyboardEvent) => {
    const keys: Record<string, number | 'first' | 'last' | 'exit'> = {
      ArrowRight: 1,
      ArrowDown: 1,
      PageDown: 1,
      ' ': 1,
      Enter: 1,
      ArrowLeft: -1,
      ArrowUp: -1,
      PageUp: -1,
      Backspace: -1,
      Home: 'first',
      End: 'last',
      Escape: 'exit',
    };
    const action = keys[e.key];
    // The show owns the keyboard: editor shortcuts must not act on the canvas behind it.
    e.stopImmediatePropagation();
    if (action === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (action === 'exit') setSlideView({ show: null });
    else go(action, count);
  };
}

/** A second window for the audience, sharing this window's fonts. */
function openAudienceWindow(): Window | null {
  const win = window.open('', 'openpaper-audience', 'popup,width=1280,height=720');
  if (!win) return null;
  const d = win.document;
  d.title = 'Slides — OpenPaper';
  d.head.querySelectorAll('[data-op-copied]').forEach((el) => el.remove());
  for (const el of document.querySelectorAll('link[rel="stylesheet"], style')) {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.dataset.opCopied = '';
    d.head.appendChild(copy);
  }
  d.body.style.margin = '0';
  d.body.style.background = '#000';
  return win;
}

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** OpenPaper fork extension: the slide show (full window) and the presenter view. */
export function SlideShow() {
  const { show } = useSlideView();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const slides = show ? slidesOf(doc, pageId) : [];
  const [audience, setAudience] = useState<Window | null>(null);
  const [now, setNow] = useState(Date.now());

  // Keys: here, and in the audience window.
  useEffect(() => {
    if (!show) return;
    const onKey = keyHandler(slides.length);
    window.addEventListener('keydown', onKey, true);
    audience?.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      audience?.removeEventListener('keydown', onKey, true);
    };
  }, [show, slides.length, audience]);

  // The presenter view opens the audience window; ending the show closes it.
  useEffect(() => {
    if (!show?.presenter) return;
    const win = openAudienceWindow();
    setAudience(win);
    const closed = setInterval(() => win?.closed && setAudience(null), 1000);
    return () => {
      clearInterval(closed);
      win?.close();
      setAudience(null);
    };
  }, [show?.presenter]);

  useEffect(() => {
    if (!show?.presenter) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [show?.presenter]);

  if (!show || !slides.length) return null;
  const index = Math.min(show.index, slides.length - 1);
  const slide = slides[index]!;
  const next = slides[index + 1];

  if (!show.presenter) {
    return (
      <div
        className="op-show"
        onClick={(e) => {
          const link = linkAt(doc, e.clientX, e.clientY);
          if (!link || !followLink(link, slides)) go(1, slides.length);
        }}
        onMouseMove={(e) => hoverCursor(doc, e)}
        onContextMenu={(e) => (e.preventDefault(), go(-1, slides.length))}
      >
        <Fitted slide={slide} />
        <div className="op-show-count">
          {index + 1} / {slides.length}
        </div>
      </div>
    );
  }

  return (
    <>
      {audience &&
        createPortal(
          <div
            className="op-show"
            style={{ position: 'fixed', inset: 0 }}
            onClick={(e) => {
              const link = linkAt(doc, e.clientX, e.clientY, audience.document);
              if (!link || !followLink(link, slides)) go(1, slides.length);
            }}
            onMouseMove={(e) => hoverCursor(doc, e)}
          >
            <Fitted slide={slide} win={audience} />
          </div>,
          audience.document.body
        )}
      <div className="op-presenter">
        <div className="op-presenter-current">
          <Fitted slide={slide} />
        </div>
        <div className="op-presenter-side">
          <div className="op-presenter-next">
            <span className="op-label">{next ? `Next · ${index + 2}` : 'End of slides'}</span>
            {next && <Fitted slide={next} />}
          </div>
          <div className="op-presenter-notes">{slide.notes || <span className="op-label">No notes for this slide.</span>}</div>
          <div className="op-presenter-bar">
            <span className="op-presenter-clock">{clock(now - show.startedAt)}</span>
            <span>
              {index + 1} / {slides.length}
            </span>
            <button className="op-btn" onClick={() => go(-1, slides.length)}>
              Back
            </button>
            <button className="op-btn" onClick={() => go(1, slides.length)}>
              Next
            </button>
            <button className="op-btn" onClick={() => setSlideView({ show: { ...show, startedAt: Date.now() } })}>
              Reset timer
            </button>
            {!audience && (
              <button className="op-btn" title="The browser blocked or closed the second window" onClick={() => setAudience(openAudienceWindow())}>
                Open audience window
              </button>
            )}
            <button className="op-btn primary" onClick={() => setSlideView({ show: null })}>
              End
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
