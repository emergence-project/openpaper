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
    private readonly background = 'black'
  ) {}

  /** Starts ffmpeg once the output size is known (the first frame's size, rounded down to even). */
  private start(width: number, height: number) {
    const ffmpeg = findFfmpeg();
    if (!ffmpeg) throw ffmpegMissing();
    const w = Math.max(2, Math.floor(width / 2) * 2);
    const h = Math.max(2, Math.floor(height / 2) * 2);
    const fit = `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${this.background},setsar=1`;
    const codec =
      this.format === 'mp4'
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
