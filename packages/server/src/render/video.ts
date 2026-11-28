import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

/**
 * OpenPaper fork extension: video export.
 *
 * Frames come from the render page (animations seeked frame by frame, so the video is smooth at any
 * speed of the machine) and go to ffmpeg as PNGs. ffmpeg is not bundled: it is found on PATH, in the
 * usual Homebrew folders or at OPENPAPER_FFMPEG.
 */

export type VideoFormat = 'mp4' | 'webm';

/** Longest recording for one artboard, and for one file. */
export const MAX_BOARD_MS = 60_000;
export const MAX_VIDEO_MS = 600_000;
/** Length used when an artboard has no animation (a still slide) or loops forever without a cycle we can see. */
export const STILL_MS = 3000;

let cached: string | null | undefined;

export function findFfmpeg(): string | null {
  if (cached !== undefined) return cached;
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [
    process.env.OPENPAPER_FFMPEG,
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, exe)),
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/usr/bin/ffmpeg',
  ];
  cached = candidates.find((c): c is string => !!c && existsSync(c)) ?? null;
  return cached;
}

export function ffmpegMissing(): Error {
  return new Error(
    process.platform === 'darwin'
      ? 'Video export needs ffmpeg. Install it with "brew install ffmpeg" (or set OPENPAPER_FFMPEG to its path), then try again.'
      : 'Video export needs ffmpeg. Install it (e.g. "apt install ffmpeg" or "winget install ffmpeg") or set OPENPAPER_FFMPEG to its path, then try again.'
  );
}

/**
 * Pipes PNG frames into ffmpeg and writes `outPath`. Frames of another size are fitted into the
 * first frame's size (letterboxed with `background`), so artboards of mixed sizes join into one video.
 */
export class VideoEncoder {
  private proc: ChildProcess | null = null;
  private stderr = '';
  private done: Promise<void> | null = null;
  frames = 0;

  constructor(
    private readonly outPath: string,
    private readonly format: VideoFormat,
    private readonly fps: number,
    private readonly background = 'black',
    /** `size`: a fixed output size (else the first frame's); `intermediate`: a quick near-lossless MP4 for joining later. */
    private readonly opts: { size?: { width: number; height: number }; intermediate?: boolean } = {}
  ) {}

  /** Starts ffmpeg once the output size is known (the first frame's size, rounded down to even). */
  private start(width: number, height: number) {
    const ffmpeg = findFfmpeg();
    if (!ffmpeg) throw ffmpegMissing();
    const w = Math.max(2, Math.floor((this.opts.size?.width ?? width) / 2) * 2);
    const h = Math.max(2, Math.floor((this.opts.size?.height ?? height) / 2) * 2);
    const fit = `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${this.background},setsar=1`;
    const codec = this.opts.intermediate
      ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p']
      : this.format === 'mp4'
        ? ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']
        : ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '32', '-row-mt', '1', '-pix_fmt', 'yuv420p'];
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(this.fps), '-c:v', 'png', '-i', '-', '-vf', fit, '-r', String(this.fps), ...codec, '-an', this.outPath];
    const proc = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    proc.stderr!.on('data', (chunk: Buffer) => {
      if (this.stderr.length < 8000) this.stderr += chunk.toString();
    });
    this.done = new Promise<void>((resolve, reject) => {
      proc.on('error', reject);
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${code}): ${this.stderr.trim().split('\n').slice(-3).join(' ') || 'no output'}`))));
    });
    // A failed start rejects `done`; keep it from going unhandled before finish() awaits it.
    this.done.catch(() => {});
    this.proc = proc;
  }

  /** Adds one PNG frame `times` times (a held still costs one capture). */
  async write(png: Buffer, size: { width: number; height: number }, times = 1): Promise<void> {
    if (!this.proc) this.start(size.width, size.height);
    const stdin = this.proc!.stdin!;
    for (let i = 0; i < times; i++) {
      if (this.proc!.exitCode !== null) break;
      this.frames++;
      if (!stdin.write(png)) await new Promise<void>((r) => stdin.once('drain', r));
    }
  }

  async finish(): Promise<void> {
    if (!this.proc) throw new Error('The video has no frames.');
    this.proc.stdin!.end();
    await this.done;
  }

  /** Stops ffmpeg without a file (after an error). */
  abort(): void {
    this.proc?.kill('SIGKILL');
  }
}

/**
 * Runs inside the render page (animations paused at 0): how long the artboard's motion lasts, in ms.
 * Finite CSS/Web animations count to their end, endless ones for one cycle, plus videos and Lottie.
 * 0 when nothing moves.
 */
export function animationLengthScript(boardId: string): number {
  const board = document.querySelector(`[data-op-id="${CSS.escape(boardId)}"]`);
  let end = 0;
  for (const a of document.getAnimations()) {
    const target = (a.effect as KeyframeEffect | null)?.target;
    if (board && target && !board.contains(target)) continue;
    const t = a.effect?.getComputedTiming();
    if (!t) continue;
    const finish = Number(t.endTime);
    if (Number.isFinite(finish)) end = Math.max(end, finish);
    else end = Math.max(end, (Number(t.delay) || 0) + (Number(t.duration) || 0));
  }
  const scope = board ?? document;
  for (const video of Array.from(scope.querySelectorAll('video'))) {
    if (Number.isFinite(video.duration)) end = Math.max(end, video.duration * 1000);
  }
  // SVG animations (SMIL): the latest end we can read from their attributes.
  for (const el of Array.from(scope.querySelectorAll('animate, animateTransform, animateMotion, set'))) {
    const dur = /^([\d.]+)(ms|s)?$/.exec(el.getAttribute('dur') ?? '');
    if (dur) end = Math.max(end, Number(dur[1]) * (dur[2] === 'ms' ? 1 : 1000));
  }
  const lottie = (window as unknown as { __opLottieDurationMs?: () => number }).__opLottieDurationMs?.() ?? 0;
  return Math.max(end, lottie);
}

const XFADE: Record<string, string> = {
  fade: 'fade',
  'fade-black': 'fadeblack',
  'slide-left': 'slideleft',
  'slide-up': 'slideup',
  wipe: 'wipeleft',
  zoom: 'zoomin',
};

/**
 * Join scene clips (same size and frame rate) into one video with transitions between them and an
 * optional soundtrack, which is cut to the video's length and faded out at the end.
 */
export async function joinScenes(
  clips: Array<{ path: string; ms: number; transition: string }>,
  outPath: string,
  opts: { format: VideoFormat; fps: number; soundtrack?: string | null; transitionMs: number }
): Promise<{ durationMs: number }> {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw ffmpegMissing();
  const inputs = clips.flatMap((c) => ['-i', c.path]);
  const filters: string[] = clips.map((_, i) => `[${i}:v]fps=${opts.fps},settb=AVTB,format=yuv420p[s${i}]`);
  let cur = 's0';
  let length = clips[0]!.ms;
  for (let i = 1; i < clips.length; i++) {
    const clip = clips[i]!;
    const kind = XFADE[clip.transition];
    const out = `v${i}`;
    // A transition overlaps both scenes; it can't be longer than half of either.
    const d = kind ? Math.min(opts.transitionMs, clip.ms / 2, clips[i - 1]!.ms / 2) : 0;
    if (kind && d >= 1000 / opts.fps) {
      filters.push(`[${cur}][s${i}]xfade=transition=${kind}:duration=${(d / 1000).toFixed(3)}:offset=${((length - d) / 1000).toFixed(3)}[${out}]`);
      length += clip.ms - d;
    } else {
      filters.push(`[${cur}][s${i}]concat=n=2:v=1:a=0[${out}]`);
      length += clip.ms;
    }
    cur = out;
  }
  const args = ['-hide_banner', '-loglevel', 'error', '-y', ...inputs];
  if (opts.soundtrack) {
    const seconds = length / 1000;
    const fade = Math.min(1.5, seconds / 4);
    args.push('-i', opts.soundtrack);
    filters.push(`[${clips.length}:a]atrim=0:${seconds.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:st=${(seconds - fade).toFixed(3)}:d=${fade.toFixed(3)}[a]`);
  }
  args.push('-filter_complex', filters.join(';'), '-map', `[${cur}]`);
  if (opts.soundtrack) args.push('-map', '[a]', ...(opts.format === 'mp4' ? ['-c:a', 'aac', '-b:a', '192k'] : ['-c:a', 'libopus', '-b:a', '160k']));
  else args.push('-an');
  args.push(
    ...(opts.format === 'mp4'
      ? ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']
      : ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '32', '-row-mt', '1', '-pix_fmt', 'yuv420p']),
    '-r',
    String(opts.fps),
    outPath
  );
  await new Promise<void>((resolve, reject) => {
    let err = '';
    const proc = spawn(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    proc.stderr!.on('data', (c: Buffer) => {
      if (err.length < 8000) err += c.toString();
    });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${code}): ${err.trim().split('\n').slice(-3).join(' ') || 'no output'}`))));
  });
  return { durationMs: length };
}

/** Runs inside the render page: a caption (subtitle) at the bottom of the artboard. */
export function addCaptionScript(boardId: string, text: string): void {
  const board = document.querySelector(`[data-op-id="${CSS.escape(boardId)}"]`) as HTMLElement | null;
  if (!board || !text) return;
  if (getComputedStyle(board).position === 'static') board.style.position = 'relative';
  const size = Math.max(14, Math.round(Math.min(board.offsetWidth, board.offsetHeight * 0.75) * 0.042));
  const cap = document.createElement('div');
  cap.textContent = text;
  cap.style.cssText = [
    'position:absolute',
    'left:50%',
    'bottom:7%',
    'transform:translateX(-50%)',
    'max-width:86%',
    'width:max-content',
    'box-sizing:border-box',
    `padding:${Math.round(size * 0.4)}px ${Math.round(size * 0.75)}px`,
    `border-radius:${Math.round(size * 0.4)}px`,
    'background:rgba(0,0,0,0.66)',
    'color:#fff',
    `font:600 ${size}px/1.35 var(--font-body, Inter, system-ui, sans-serif)`,
    'text-align:center',
    'white-space:pre-wrap',
    'z-index:2147483647',
  ].join(';');
  board.append(cap);
}
