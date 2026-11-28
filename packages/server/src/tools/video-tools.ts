import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { displayName, readerOf, timelineOf, TRANSITION_MS, type PaperDocument } from '@openpaper/core';
import type { RenderService } from '../render/service.ts';
import { findFfmpeg, ffmpegMissing, joinScenes, MAX_VIDEO_MS, VideoEncoder, type VideoFormat } from '../render/video.ts';
import { pageSlides } from './deck-tools.ts';
import { record, resolvePageId, ToolError, type Call, type HandlerResult } from './context.ts';

/**
 * OpenPaper fork extension: artboards as one video (MP4 or WebM). Each artboard plays its animation
 * (or is held still), one after the other in reading order: an animated card, or a slide deck as a video.
 */

export interface VideoOptions {
  format?: VideoFormat;
  fps?: number;
  /** Length of each artboard in ms; omit to use each one's own motion (or STILL_MS for a still). */
  durationMs?: number | null;
  /** Width of the video in pixels (at most 1920 by default and 3840 when given). */
  width?: number;
  /** Pixel ratio when no width is given. */
  scale?: number;
  /** Timeline settings by artboard id (from the page's timeline). */
  scenes?: Record<string, { ms: number | null; transition: string; caption: string }>;
  /** Soundtrack file path. */
  soundtrack?: string | null;
}

export interface VideoResult {
  path: string;
  boards: Array<{ nodeId: string; durationMs: number; moving: boolean }>;
  width: number;
  height: number;
  durationMs: number;
  frames: number;
}

/** Writes the video of `nodeIds` (in that order) to `outPath`. */
export async function renderVideo(
  render: Pick<RenderService, 'videoFrames'>,
  d: PaperDocument,
  nodeIds: string[],
  outPath: string,
  opts: VideoOptions = {}
): Promise<VideoResult> {
  if (!findFfmpeg()) throw ffmpegMissing();
  if (!nodeIds.length) throw new ToolError('Nothing to record: give artboards (nodeIds) or a page with artboards.');
  const format = opts.format ?? 'mp4';
  const fps = Math.min(60, Math.max(1, Math.round(opts.fps ?? 30)));
  const scenes = opts.scenes ?? {};
  // Transitions and a soundtrack need each scene as its own clip, joined at the end.
  const asClips = !!opts.soundtrack || nodeIds.some((id, i) => i > 0 && (scenes[id]?.transition ?? 'cut') !== 'cut');
  const tmp = asClips ? await mkdtemp(join(tmpdir(), 'openpaper-scenes-')) : null;
  const boards: VideoResult['boards'] = [];
  const clips: Array<{ path: string; ms: number; transition: string }> = [];
  let width = 0;
  let height = 0;
  let total = 0;
  let frames = 0;
  let single: VideoEncoder | null = asClips ? null : new VideoEncoder(outPath, format, fps, 'black');
  try {
    for (const [i, id] of nodeIds.entries()) {
      const node = d.nodes[id];
      if (!node) throw new ToolError(`No layer with id ${id}.`);
      if (total >= MAX_VIDEO_MS) throw new ToolError(`A video can be at most ${MAX_VIDEO_MS / 60000} minutes long; record fewer artboards or a shorter durationMs.`);
      const scene = scenes[id];
      const encoder = single ?? new VideoEncoder(join(tmp!, `scene-${i}.mp4`), 'mp4', fps, 'black', { intermediate: true, ...(width ? { size: { width, height } } : {}) });
      // Later artboards are fitted into the first one's frame, so they get its pixel width.
      const maxWidth = width || Math.min(3840, opts.width ?? 1920);
      const out = await render.videoFrames(
        d,
        id,
        { fps, durationMs: opts.durationMs ?? scene?.ms ?? null, maxWidth, scale: opts.width ? 16 : (opts.scale ?? 2), ...(scene?.caption ? { caption: scene.caption } : {}) },
        (png, size, times) => encoder.write(png, size, times)
      );
      if (!width) ({ width, height } = out);
      if (!single) {
        await encoder.finish();
        frames += encoder.frames;
        clips.push({ path: join(tmp!, `scene-${i}.mp4`), ms: (Math.round((out.durationMs / 1000) * fps) * 1000) / fps, transition: scene?.transition ?? 'cut' });
      }
      total += out.durationMs;
      boards.push({ nodeId: id, durationMs: out.durationMs, moving: out.moving });
    }
    if (single) {
      await single.finish();
      frames = single.frames;
    } else {
      const joined = await joinScenes(clips, outPath, { format, fps, soundtrack: opts.soundtrack ?? null, transitionMs: TRANSITION_MS });
      total = joined.durationMs;
    }
  } catch (error) {
    single?.abort();
    throw error instanceof ToolError ? error : new ToolError(error instanceof Error ? error.message : String(error));
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  }
  single = null;
  return { path: outPath, boards, width: Math.floor(width / 2) * 2, height: Math.floor(height / 2) * 2, durationMs: total, frames };
}

/**
 * The page's timeline as video options: each scene's length, transition and caption, and the
 * soundtrack's file. Scenes only apply to artboards of that page.
 */
export function timelineOptions(d: PaperDocument, pageId: string, pathFor: (url: string) => string | null): Pick<VideoOptions, 'scenes' | 'soundtrack'> {
  const t = timelineOf(readerOf(d), pageId);
  const scenes: NonNullable<VideoOptions['scenes']> = {};
  for (const s of t.scenes) scenes[s.nodeId] = { ms: s.ms, transition: s.transition, caption: s.caption };
  const soundtrack = t.soundtrack ? pathFor(t.soundtrack) : null;
  return { scenes, soundtrack: soundtrack && existsSync(soundtrack) ? soundtrack : null };
}

/** The artboards to record: the given ones, or every artboard on the page in reading order. */
export function videoTargets(d: PaperDocument, pageId: string, nodeIds?: string[]): string[] {
  if (nodeIds?.length) return nodeIds;
  return pageSlides(d, d.pages[pageId]!.rootId).map((b) => b.node.id);
}

/** For the editor: the video as bytes (written to a temporary file first, since MP4 needs a seekable file). */
export async function videoBytes(render: Pick<RenderService, 'videoFrames'>, d: PaperDocument, nodeIds: string[], opts: VideoOptions): Promise<{ data: Buffer; result: VideoResult }> {
  const dir = await mkdtemp(join(tmpdir(), 'openpaper-video-'));
  try {
    const result = await renderVideo(render, d, nodeIds, join(dir, `video.${opts.format ?? 'mp4'}`), opts);
    return { data: await readFile(result.path), result };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function safeName(name: string): string {
  return (
    name
      .replace(/[/\\]/g, '_')
      .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
      .replace(/^\.+/, '')
      .trim()
      .slice(0, 80) || 'Video'
  );
}

export async function uniqueVideoPath(dir: string, base: string, ext: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  let path = join(dir, `${safeName(base)}.${ext}`);
  for (let n = 1; existsSync(path); n++) path = join(dir, `${safeName(base)} (${n}).${ext}`);
  return path;
}

/** export_video: write the video under the exports folder. */
export async function exportVideo(call: Call): Promise<HandlerResult> {
  if (!call.live) throw new ToolError('Open an OpenPaper file to use this tool.');
  const d = call.live.doc;
  const nodeIds = call.args.nodeIds as string[] | undefined;
  const pageId = resolvePageId(call, call.args.pageId as string | undefined);
  const ids = videoTargets(d, pageId, nodeIds);
  const format = (call.args.format as VideoFormat | undefined) ?? 'mp4';
  const base = ids.length === 1 ? displayName(d.nodes[ids[0]!]!) : d.pages[pageId]!.name;
  const path = await uniqueVideoPath(call.env.paths.exports, base, format);
  const timeline = timelineOptions(d, pageId, (url) => call.env.media.pathFor(url));
  const out = await renderVideo(call.env.render, d, ids, path, {
    ...timeline,
    format,
    fps: call.args.fps as number | undefined,
    durationMs: (call.args.durationMs as number | undefined) ?? null,
    width: call.args.width as number | undefined,
  });
  record(call, ids, 'read');
  const stills = out.boards.filter((b) => !b.moving && !timeline.scenes?.[b.nodeId]?.ms).length;
  return {
    data: {
      filePath: out.path,
      size: `${out.width}x${out.height}`,
      seconds: Math.round(out.durationMs / 100) / 10,
      frames: out.frames,
      artboards: out.boards.map((b) => ({ nodeId: b.nodeId, seconds: Math.round(b.durationMs / 100) / 10, ...(b.moving ? {} : { still: true }) })),
      ...(stills && !call.args.durationMs ? { note: `${stills} artboard(s) have no animation and are held for 3 s each; set their length with set_timeline (or durationMs for all).` } : {}),
    },
  };
}
