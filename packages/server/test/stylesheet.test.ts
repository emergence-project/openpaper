import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resolvePaths } from '../src/paths.ts';
import { startServer, type RunningServer } from '../src/server.ts';

// OpenPaper fork extension: shared stylesheet, class names on layers, update_class_styles.

let server: RunningServer;
let client: Client;
let home: string;

type Result = { content: Array<{ type: string; text?: string }>; isError?: boolean };

async function call(name: string, args: Record<string, unknown> = {}): Promise<Result> {
  return (await client.callTool({ name, arguments: args })) as Result;
}

function body(r: Result): any {
  const texts = r.content.filter((c) => c.type === 'text').map((c) => c.text!);
  const last = texts[texts.length - 1]!;
  try {
    return JSON.parse(last);
  } catch {
    return last;
  }
}

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'openpaper-test-'));
  const port = 33000 + Math.floor(Math.random() * 2000);
  server = await startServer({ paths: { ...resolvePaths(home), exports: join(home, 'exports') }, port });
  client = new Client({ name: 'vitest', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`)));
});

afterAll(async () => {
  await client?.close().catch(() => {});
  await server?.close();
  await rm(home, { recursive: true, force: true }).catch(() => {});
});

describe('shared stylesheet', () => {
  let fileId = '';
  let board = '';

  it('resolves class names in write_html from the shared stylesheet', async () => {
    fileId = body(await call('create_file', { name: 'Deck' })).fileId;
    await call('open_file', { fileId });
    board = body(await call('create_artboard', { fileId, name: 'Slide 1', styles: { width: '1920px', height: '1080px' } })).id;
    const set = body(await call('set_stylesheet', { fileId, css: '.card { padding: 24px; border: 2px solid #d6d3c8 } .title { font-size: 48px; color: #1c2230 } @keyframes rise { from { opacity: 0 } to { opacity: 1 } }' }));
    expect(set.keyframesDefined).toEqual(['rise']);

    const written = body(await call('write_html', { fileId, targetNodeId: board, mode: 'insert-children', html: '<div class="card"><p class="title">Hello</p></div>' }));
    const [card] = written.createdNodes;
    const styles = body(await call('get_computed_styles', { fileId, nodeIds: [card.id] }));
    const cardStyles = JSON.stringify(styles);
    expect(cardStyles).toContain('24px');

    const sheet = body(await call('get_stylesheet', { fileId }));
    expect(sheet.css).toContain('.card');
    expect(sheet.css).not.toContain('@keyframes');
    expect(sheet.classes.map((c: { name: string }) => c.name).sort()).toEqual(['card', 'title']);
  });

  it('restyles every layer of a class in one call', async () => {
    await call('write_html', { fileId, targetNodeId: board, mode: 'insert-children', html: '<div class="card"><p class="title">Second</p></div>' });
    const r = body(await call('update_class_styles', { fileId, className: '.card', styles: { borderColor: '#2e6b57' } }));
    expect(r.layersUpdated).toBe(2);
    const missing = await call('update_class_styles', { fileId, className: 'nope', styles: { color: 'red' } });
    expect(missing.isError).toBe(true);
    expect(body(missing)).toContain('Classes in this file');
  });

  it('appends rules', async () => {
    await call('set_stylesheet', { fileId, css: '.note { font-size: 20px }', mode: 'append' });
    const sheet = body(await call('get_stylesheet', { fileId }));
    expect(sheet.css).toContain('.card');
    expect(sheet.css).toContain('.note');
  });
});

describe('absolute layers (fork extension)', () => {
  it('update_styles position: absolute makes the parent its containing block', async () => {
    const fileId = body(await call('create_file', { name: 'Position' })).fileId;
    await call('open_file', { fileId });
    const board = body(await call('create_artboard', { fileId, name: 'B', styles: { width: '800px', height: '600px' } })).id;
    const [frame] = body(await call('write_html', { fileId, targetNodeId: board, mode: 'insert-children', html: '<div style="display:flex;padding:10px"><div style="width:50px;height:30px;background:blue"></div><div style="width:20px;height:20px;background:red"></div></div>' })).createdNodes;
    const children = body(await call('get_children', { fileId, nodeId: frame.id }));
    const badge = (children.children ?? children)[1].id;
    await call('update_styles', { fileId, updates: [{ nodeIds: [badge], styles: { position: 'absolute', right: '0', top: '0' } }] });
    const styles = JSON.stringify(body(await call('get_computed_styles', { fileId, nodeIds: [frame.id] })));
    expect(styles).toContain('relative');
  });
});
