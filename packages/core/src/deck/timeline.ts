import { OpError } from '../model/ops.ts';
import type { DocReader, Transaction } from '../model/transaction.ts';
import { pxValue } from '../styles/css.ts';
import { deckReadingOrder } from './deck.ts';

/**
 * OpenPaper fork extension: the video timeline of a page.
 *
 * The page's artboards are its scenes, in reading order (the slide order). Each scene can have a
 * length, a transition into it and a caption (subtitle) shown at the bottom; the page can have a
 * soundtrack. Video export (export_video, the slide strip's Video button) follows the timeline.
 * Scene settings live on the artboard (`attrs.sceneMs`, `sceneTransition`, `sceneCaption`), the
 * soundtrack on the page's root (`attrs.soundtrack`, a /media/ URL).
 */

export const SCENE_TRANSITIONS = [
  { id: 'cut', label: 'Cut' },
  { id: 'fade', label: 'Fade' },
  { id: 'fade-black', label: 'Fade through black' },
  { id: 'slide-left', label: 'Slide left' },
  { id: 'slide-up', label: 'Slide up' },
  { id: 'wipe', label: 'Wipe' },
  { id: 'zoom', label: 'Zoom in' },
] as const;

export type SceneTransition = (typeof SCENE_TRANSITIONS)[number]['id'];

/** How long a transition overlaps the two scenes, in ms. */
export const TRANSITION_MS = 500;
export const MIN_SCENE_MS = 300;
export const MAX_SCENE_MS = 60_000;

export interface Scene {
  nodeId: string;
  name: string;
  /** Set length in ms, or null for automatic (the scene's own animation, or 3 s when still). */
  ms: number | null;
  /** Transition into this scene (the first scene's is ignored). */
  transition: SceneTransition;
  caption: string;
}

export interface Timeline {
  pageId: string;
  scenes: Scene[];
  /** Soundtrack /media/ URL, or null. */
  soundtrack: string | null;
}

function isTransition(v: unknown): v is SceneTransition {
  return SCENE_TRANSITIONS.some((t) => t.id === v);
}

/** The page's scenes (visible artboards with a fixed size) in reading order, with their settings. */
export function timelineOf(reader: DocReader, pageId: string): Timeline {
  const page = reader.getPage(pageId);
  if (!page) throw new OpError('Page not found');
  const root = reader.getNode(page.rootId)!;
  const boards = root.children
    .map((id) => reader.getNode(id))
    .filter((n) => !!n && n.component === 'Frame' && n.isVisible !== false)
    .map((n) => ({ node: n!, x: pxValue(n!.styles.left) ?? 0, y: pxValue(n!.styles.top) ?? 0, width: pxValue(n!.styles.width) ?? 0, height: pxValue(n!.styles.height) ?? 0 }))
    .filter((b) => b.width > 0 && b.height > 0);
  const scenes = deckReadingOrder(boards).map((b): Scene => {
    const a = b.node.attrs ?? {};
    const ms = Number(a.sceneMs);
    return {
      nodeId: b.node.id,
      name: b.node.label,
      ms: Number.isFinite(ms) && ms > 0 ? ms : null,
      transition: isTransition(a.sceneTransition) ? a.sceneTransition : 'cut',
      caption: a.sceneCaption ?? '',
    };
  });
  return { pageId, scenes, soundtrack: root.attrs?.soundtrack ?? null };
}

/** Change scene settings. `ms: null` goes back to automatic; an empty caption removes it. */
export function setScene(tx: Transaction, nodeIds: string[], patch: { ms?: number | null; transition?: SceneTransition; caption?: string }): void {
  if (patch.transition !== undefined && !isTransition(patch.transition)) {
    throw new OpError(`Unknown transition "${String(patch.transition)}". Transitions: ${SCENE_TRANSITIONS.map((t) => t.id).join(', ')}.`);
  }
  if (patch.ms != null && !(patch.ms >= MIN_SCENE_MS && patch.ms <= MAX_SCENE_MS)) {
    throw new OpError(`A scene lasts ${MIN_SCENE_MS / 1000}–${MAX_SCENE_MS / 1000} s.`);
  }
  for (const id of nodeIds) {
    const node = tx.getNode(id);
    if (!node) throw new OpError(`Node ${id} not found`);
    const parent = node.parentId ? tx.getNode(node.parentId) : undefined;
    if (node.component !== 'Frame' || parent?.component !== 'PageRoot') throw new OpError(`"${node.label}" is not an artboard: scenes are the page's top-level frames.`);
    tx.updateNode(id, (n) => {
      const attrs: Record<string, string> = { ...n.attrs };
      if (patch.ms !== undefined) {
        if (patch.ms === null) delete attrs.sceneMs;
        else attrs.sceneMs = String(Math.round(patch.ms));
      }
      if (patch.transition !== undefined) {
        if (patch.transition === 'cut') delete attrs.sceneTransition;
        else attrs.sceneTransition = patch.transition;
      }
      if (patch.caption !== undefined) {
        if (patch.caption.trim()) attrs.sceneCaption = patch.caption.trim();
        else delete attrs.sceneCaption;
      }
      n.attrs = Object.keys(attrs).length ? attrs : undefined;
    });
  }
}

/** Set or remove (null) the page's soundtrack, a /media/ URL. */
export function setSoundtrack(tx: Transaction, pageId: string, url: string | null): void {
  const page = tx.getPage(pageId);
  if (!page) throw new OpError('Page not found');
  if (url !== null && !/^\/media\/[a-f0-9]{32}\.(mp3|m4a|wav|ogg|aac)$/.test(url)) throw new OpError('The soundtrack must be an audio file in the media store (MP3, M4A, WAV, OGG or AAC).');
  tx.updateNode(page.rootId, (n) => {
    const attrs: Record<string, string> = { ...n.attrs };
    if (url) attrs.soundtrack = url;
    else delete attrs.soundtrack;
    n.attrs = Object.keys(attrs).length ? attrs : undefined;
  });
}
