import { useEffect, useRef, useState } from 'react';
import { Music, X } from 'lucide-react';
import { readerOf, SCENE_TRANSITIONS, timelineOf, type SceneTransition, type Timeline } from '@openpaper/core';
import { toast, useEditor } from '../../state/store.ts';
import { command } from '../../sync/session.ts';
import { Select } from '../../ui/Select.tsx';

/**
 * OpenPaper fork extension: the video timeline in the slide strip. Each slide is a scene with a
 * length, a transition into it and a caption; the page has a soundtrack. The Video button follows it.
 */

/** The page's timeline, or null when it has none. */
export function useTimeline(): Timeline | null {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  if (!doc || !pageId || !doc.pages[pageId]) return null;
  return timelineOf(readerOf(doc), pageId);
}

const TRANSITION_LABEL: Record<string, string> = Object.fromEntries(SCENE_TRANSITIONS.map((t) => [t.id, t.label]));

/** "3 s · Fade" under a thumbnail. */
export function sceneLabel(t: Timeline | null, id: string, index: number): string {
  const s = t?.scenes.find((x) => x.nodeId === id);
  if (!s) return '';
  const len = s.ms === null ? 'auto' : `${+(s.ms / 1000).toFixed(1)} s`;
  return index > 0 && s.transition !== 'cut' ? `${len} · ${TRANSITION_LABEL[s.transition]}` : len;
}

/** Length, transition and caption of the selected scene. */
export function SceneEditor({ nodeId, index, readOnly }: { nodeId: string | undefined; index: number; readOnly: boolean }) {
  const t = useTimeline();
  const scene = t?.scenes.find((s) => s.nodeId === nodeId);
  const [seconds, setSeconds] = useState('');
  const [caption, setCaption] = useState('');
  useEffect(() => {
    setSeconds(scene?.ms ? String(+(scene.ms / 1000).toFixed(2)) : '');
    setCaption(scene?.caption ?? '');
  }, [scene?.nodeId, scene?.ms, scene?.caption]);
  if (!scene || !nodeId) return <div className="op-label">Select a slide to set its length, transition and caption.</div>;
  const set = (patch: { ms?: number | null; transition?: SceneTransition; caption?: string }) =>
    void command({ type: 'setScene', nodeIds: [nodeId], ...patch }).catch((error: unknown) => toast(error instanceof Error ? error.message : String(error)));
  const saveSeconds = () => {
    const v = seconds.trim();
    const ms = v === '' ? null : Math.round(Number(v) * 1000);
    if (ms !== null && !(ms >= 300 && ms <= 60000)) {
      toast('A scene lasts 0.3–60 s.');
      return;
    }
    if (ms !== scene.ms) set({ ms });
  };
  return (
    <div className="op-scene-editor">
      <div className="op-row">
        <label className="op-label op-prop-label" htmlFor="op-scene-length">
          Length
        </label>
        <input
          id="op-scene-length"
          className="op-input"
          style={{ width: 64 }}
          inputMode="decimal"
          placeholder="auto"
          disabled={readOnly}
          value={seconds}
          onChange={(e) => setSeconds(e.currentTarget.value)}
          onBlur={saveSeconds}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <span className="op-label">s</span>
        <Select
          style={{ flex: 1, minWidth: 0 }}
          value={scene.transition}
          disabled={readOnly || index === 0}
          options={SCENE_TRANSITIONS.map((x) => ({ value: x.id, label: x.label }))}
          aria-label="Transition into this scene"
          onChange={(transition) => set({ transition })}
        />
      </div>
      <textarea
        className="op-input"
        placeholder="Caption (shown at the bottom of the video)"
        disabled={readOnly}
        value={caption}
        onChange={(e) => setCaption(e.currentTarget.value)}
        onBlur={() => caption.trim() !== scene.caption && set({ caption })}
      />
    </div>
  );
}

/** The page's soundtrack: add (upload an audio file) or remove. */
export function Soundtrack({ readOnly }: { readOnly: boolean }) {
  const t = useTimeline();
  const pageId = useEditor((s) => s.pageId);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!t || !pageId) return null;
  const upload = async (file: File) => {
    setBusy(true);
    try {
      const res = await fetch('/api/upload', { method: 'POST', body: file, headers: { 'content-type': file.type || 'application/octet-stream' } });
      const stored = (await res.json()) as { url?: string; message?: string };
      if (!res.ok || !stored.url) throw new Error(stored.message ?? 'Upload failed');
      await command({ type: 'setSoundtrack', pageId, url: stored.url });
      toast(`Soundtrack: ${file.name}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/aac,.mp3,.m4a,.wav,.ogg,.aac"
        hidden
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void upload(f);
        }}
      />
      <button
        className="op-btn"
        title={t.soundtrack ? 'Replace the soundtrack (played from the start, faded out at the end)' : 'Add a soundtrack to the video (MP3, M4A, WAV, OGG)'}
        disabled={readOnly || busy}
        onClick={() => input.current?.click()}
      >
        <Music size={13} /> {t.soundtrack ? 'Music on' : 'Music'}
      </button>
      {t.soundtrack && !readOnly && (
        <button className="op-icon-btn" title="Remove the soundtrack" aria-label="Remove the soundtrack" onClick={() => void command({ type: 'setSoundtrack', pageId, url: null })}>
          <X size={13} />
        </button>
      )}
    </>
  );
}
