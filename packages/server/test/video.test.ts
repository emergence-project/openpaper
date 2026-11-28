import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resolvePaths } from '../src/paths.ts';
import { startServer, type RunningServer } from '../src/server.ts';
import { findFfmpeg } from '../src/render/video.ts';

// OpenPaper fork extension: video export (export_video, and mp4/webm in export).

const ffmpeg = findFfmpeg();
let server: RunningServer;
let client: Client;
let home: string;

type Result = { content: Array<{ type: string; text?: string }>; isError?: boolean };
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;
function body(r: Result): any {
  const texts = r.content.filter((c) => c.type === 'text').map((c) => c.text!);
  try {
    return JSON.parse(texts[texts.length - 1]!);
  } catch {
    return texts[texts.length - 1];
  }
}

/** Duration and size of a video file, read with ffprobe next to ffmpeg. */
function probe(path: string): { width: number; height: number; seconds: number; codec: string } {
  const out = execFileSync(join(ffmpeg!, '..', 'ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name:format=duration', '-of', 'json', path]).toString();
  const j = JSON.parse(out);
  return { width: j.streams[0].width, height: j.streams[0].height, codec: j.streams[0].codec_name, seconds: Number(j.format.duration) };
}

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'openpaper-test-'));
  server = await startServer({ paths: { ...resolvePaths(home), exports: join(home, 'exports') }, port: 35000 + Math.floor(Math.random() * 2000) });
  client = new Client({ name: 'vitest', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`)));
});

afterAll(async () => {
  await client?.close().catch(() => {});
  await server?.close();
  await rm(home, { recursive: true, force: true }).catch(() => {});
});

describe.skipIf(!ffmpeg)('video export', () => {
  let fileId = '';
  let moving = '';
  let still = '';

  it('records an animated artboard for its own length', async () => {
    fileId = body(await call('create_file', { name: 'Motion' })).fileId;
    await call('open_file', { fileId });
    moving = body(await call('create_artboard', { fileId, name: 'Card', styles: { width: '400px', height: '300px', backgroundColor: '#1c2230' } })).id;
    await call('write_html', {
      fileId,
      targetNodeId: moving,
      mode: 'insert-children',
      html: '<style>@keyframes slide { from { transform: translateX(0) } to { transform: translateX(300px) } }</style><div style="width:60px;height:60px;background:#f2b84b;animation:slide 1.5s ease-in-out 1 forwards"></div>',
    });
    still = body(await call('create_artboard', { fileId, name: 'Still', styles: { width: '400px', height: '300px', backgroundColor: '#f7f5f0' } })).id;
    const r = await call('export_video', { fileId, nodeIds: [moving], fps: 20 });
    expect(r.isError, JSON.stringify(body(r))).toBeFalsy();
    const out = body(r);
    expect(out.seconds).toBe(1.5);
    expect(out.frames).toBe(30);
    expect(out.size).toBe('800x600');
    const p = probe(out.filePath);
    expect(p.codec).toBe('h264');
    expect([p.width, p.height]).toEqual([800, 600]);
    expect(p.seconds).toBeCloseTo(1.5, 1);
  }, 60_000);

  it('joins artboards one after another and holds stills', async () => {
    const out = body(await call('export_video', { fileId, nodeIds: [moving, still], format: 'webm', fps: 10, width: 400 }));
    expect(out.artboards).toEqual([{ nodeId: moving, seconds: 1.5 }, { nodeId: still, seconds: 3, still: true }]);
    expect(out.note).toContain('3 s');
    const p = probe(out.filePath);
    expect(p.codec).toBe('vp9');
    expect(p.width).toBe(400);
    expect(p.seconds).toBeCloseTo(4.5, 0);
  }, 60_000);

  it('exports video through the export tool', async () => {
    const out = body(await call('export', { fileId, type: 'video', nodes: { [moving]: [{ format: 'mp4', scale: '1x', durationSeconds: 1 }] } }));
    const path = out.exports?.[0]?.filePath;
    expect(path).toMatch(/\.mp4$/);
    expect((await stat(path)).size).toBeGreaterThan(1000);
    expect(probe(path).seconds).toBeCloseTo(1, 1);
  }, 60_000);
});
