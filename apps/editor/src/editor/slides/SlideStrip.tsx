import { useEffect, useState } from 'react';
import { Download, Film, Loader2, Play, X } from 'lucide-react';
import { getState, setState, toast, useEditor } from '../../state/store.ts';
import { client, command } from '../../sync/session.ts';
import { fitRect } from '../canvas/interactions.ts';
import { SLIDE_LAYOUTS, type SlideLayout } from '@openpaper/core';
import { Select } from '../../ui/Select.tsx';
import { SlideFrame } from './SlideFrame.tsx';
import { SceneEditor, sceneLabel, Soundtrack, useTimeline } from './ScenePanel.tsx';
import './slides.css';
import { moved, reorderPatches, setSlideView, slidesOf, useSlideView, type Slide } from './slides.ts';

const THUMB_HEIGHT = 84;

/** Zoom the canvas to a slide and select it. */
export function focusSlide(slide: Slide) {
  setState({ selection: [slide.id] });
  fitRect({ x: slide.x, y: slide.y, width: slide.width, height: slide.height }, 50);
}

/** Start the show at the selected slide (or the first). */
export function startShow(presenter = false) {
  const s = getState();
  const slides = slidesOf(s.doc, s.pageId);
  if (!slides.length) return;
  const selected = s.selection[0];
  const index = Math.max(0, slides.findIndex((sl) => sl.id === selected || (selected && s.doc?.nodes[selected] && isInside(s.doc.nodes, selected, sl.id))));
  setSlideView({ show: { index, presenter, startedAt: Date.now() } });
}

/** Save base64 bytes from the server as a file. */
function saveFile(base64: string, mimeType: string, fileName: string): void {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function pageFileName(): string {
  const s = getState();
  return ((s.pageId && s.doc?.pages[s.pageId]?.name) || 'Slides').replace(/[/\\:*?"<>|]/g, '_');
}

/** Download the page's slides as a PowerPoint file (text stays editable). */
async function downloadPptx(): Promise<void> {
  const s = getState();
  if (!s.doc || !s.pageId) return;
  const out = await client.request<{ mimeType: string; data: string; warnings: string[] }>('export.pptx', { fileId: s.doc.id, pageId: s.pageId });
  saveFile(out.data, out.mimeType, `${pageFileName()}.pptx`);
  if (out.warnings.length) toast(out.warnings[0]!, 6000);
}

/** Download the page's slides as one MP4: each slide plays its animation, or shows for 3 s. */
async function downloadVideo(): Promise<void> {
  const s = getState();
  if (!s.doc || !s.pageId) return;
  const out = await client.request<{ mimeType: string; data: string; seconds: number }>('export.video', { fileId: s.doc.id, pageId: s.pageId, format: 'mp4', scale: 1 });
  saveFile(out.data, out.mimeType, `${pageFileName()}.mp4`);
  toast(`Video saved (${Math.round(out.seconds)} s)`);
}

function isInside(nodes: Record<string, { parentId: string | null }>, id: string, ancestor: string): boolean {
  for (let at: string | null = id; at; at = nodes[at]?.parentId ?? null) if (at === ancestor) return true;
  return false;
}

/** OpenPaper fork extension: the slide strip under the canvas (thumbnails, order, notes). */
export function SlideStrip() {
  const { strip } = useSlideView();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const readOnly = useEditor((s) => !!s.preview);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [exporting, setExporting] = useState<'' | 'pptx' | 'video'>('');
  const [side, setSide] = useState<'notes' | 'scene'>('notes');
  const timeline = useTimeline();
  const slides = strip ? slidesOf(doc, pageId) : [];
  const current = slides.find((sl) => selection.some((id) => doc?.nodes[id] && isInside(doc.nodes, id, sl.id)));
  const [notes, setNotes] = useState(current?.notes ?? '');
  useEffect(() => setNotes(current?.notes ?? ''), [current?.id, current?.notes]);

  if (!strip) return null;

  const drop = (to: number) => {
    if (dragFrom === null || readOnly) return;
    const target = to > dragFrom ? to - 1 : to;
    if (target !== dragFrom) {
      const order = moved(
        slides.map((s) => s.id),
        dragFrom,
        target
      );
      const updates = reorderPatches(slides, order);
      if (updates.length) void command({ type: 'updateStyles', updates });
    }
    setDragFrom(null);
    setDropAt(null);
  };

  const saveNotes = () => {
    if (!current || readOnly || notes === current.notes) return;
    void command({ type: 'setNotes', nodeId: current.id, notes });
  };

  return (
    <div className="op-slide-strip" data-op-ui="slides">
      <div className="op-slide-strip-head">
        <span className="op-label">
          Slides{slides.length ? ` · ${slides.length}` : ''}
        </span>
        <button className="op-btn" title="Present from the selected slide (Mod+Enter)" disabled={!slides.length} onClick={() => startShow(false)}>
          <Play size={13} /> Present
        </button>
        <button className="op-btn" title="Presenter view: notes, next slide and timer here, the slides in a second window" disabled={!slides.length} onClick={() => startShow(true)}>
          Presenter view
        </button>
        {!readOnly && (
          <div style={{ width: 160, flex: 'none' }}>
            <Select
              value={'' as SlideLayout}
              options={SLIDE_LAYOUTS.map((l) => ({ value: l.id, label: l.label }))}
              placeholder="＋ Add slide"
              aria-label="Add a slide from a layout"
              onChange={(layout) => {
                const s = getState();
                if (!s.pageId) return;
                void command<{ ids?: string[] }>({ type: 'addSlide', pageId: s.pageId, layout })
                  .then((r) => {
                    const id = r?.ids?.[0];
                    const added = id ? slidesOf(getState().doc, getState().pageId).find((sl) => sl.id === id) : undefined;
                    if (added) focusSlide(added);
                  })
                  .catch(() => {});
              }}
            />
          </div>
        )}
        <button
          className="op-btn"
          title="Download as PowerPoint: each slide is a picture with its text as editable text boxes, notes included"
          disabled={!slides.length || !!exporting}
          onClick={() => {
            setExporting('pptx');
            downloadPptx()
              .catch((error: unknown) => toast(error instanceof Error ? error.message : String(error), 6000))
              .finally(() => setExporting(''));
          }}
        >
          {exporting === 'pptx' ? <Loader2 size={13} className="op-spin" /> : <Download size={13} />} PowerPoint
        </button>
        <button
          className="op-btn"
          title="Download as an MP4 video: the slides in order, with the Scene settings (length, transition, caption) and the music. A still slide shows for 3 s unless set. Needs ffmpeg."
          disabled={!slides.length || !!exporting}
          onClick={() => {
            setExporting('video');
            downloadVideo()
              .catch((error: unknown) => toast(error instanceof Error ? error.message : String(error), 8000))
              .finally(() => setExporting(''));
          }}
        >
          {exporting === 'video' ? <Loader2 size={13} className="op-spin" /> : <Film size={13} />} Video
        </button>
        <Soundtrack readOnly={readOnly} />
        <button className="op-icon-btn" title="Close slides" style={{ marginLeft: 'auto' }} onClick={() => setSlideView({ strip: false })}>
          <X size={14} />
        </button>
      </div>
      <div className="op-slide-strip-body">
        <div className="op-slide-list" onDragOver={(e) => e.preventDefault()} onDrop={() => drop(slides.length)}>
          {slides.length === 0 && <div className="op-label">No artboards on this page. Each artboard is one slide.</div>}
          {slides.map((sl, i) => {
            const scale = THUMB_HEIGHT / sl.height;
            return (
              <div
                key={sl.id}
                className={`op-slide-thumb${current?.id === sl.id ? ' active' : ''}${dropAt === i ? ' drop-before' : ''}`}
                draggable={!readOnly}
                title={`${i + 1}. ${sl.name}${side === 'scene' ? ` · ${sceneLabel(timeline, sl.id, i)}` : ''}`}
                onClick={() => focusSlide(sl)}
                onDoubleClick={() => (focusSlide(sl), startShow(false))}
                onDragStart={(e) => {
                  setDragFrom(i);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => (setDragFrom(null), setDropAt(null))}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  setDropAt(e.clientX > r.left + r.width / 2 ? i + 1 : i);
                }}
                onDrop={(e) => {
                  e.stopPropagation();
                  drop(dropAt ?? i);
                }}
              >
                <span className="op-slide-num">{i + 1}</span>
                <SlideFrame id={sl.id} width={sl.width} height={sl.height} scale={scale} />
                {side === 'scene' && <span className="op-slide-scene">{sceneLabel(timeline, sl.id, i)}</span>}
              </div>
            );
          })}
        </div>
        <div className="op-slide-notes">
          <div className="op-slide-side-tabs" role="tablist">
            <button role="tab" aria-selected={side === 'notes'} className={`op-tab${side === 'notes' ? ' active' : ''}`} onClick={() => setSide('notes')}>
              {current && side === 'notes' ? `Notes · ${slides.indexOf(current) + 1}` : 'Notes'}
            </button>
            <button role="tab" aria-selected={side === 'scene'} className={`op-tab${side === 'scene' ? ' active' : ''}`} title="Video: length, transition and caption of each slide" onClick={() => setSide('scene')}>
              {current && side === 'scene' ? `Scene · ${slides.indexOf(current) + 1}` : 'Scene'}
            </button>
          </div>
          {side === 'notes' ? (
            <textarea
              className="op-input"
              aria-label="Speaker notes"
              placeholder={current ? 'Speaker notes for this slide' : 'Select a slide to write its notes'}
              disabled={!current || readOnly}
              value={notes}
              onChange={(e) => setNotes(e.currentTarget.value)}
              onBlur={saveNotes}
            />
          ) : (
            <SceneEditor nodeId={current?.id} index={current ? slides.indexOf(current) : 0} readOnly={readOnly} />
          )}
        </div>
      </div>
    </div>
  );
}
