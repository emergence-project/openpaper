import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resolvePaths } from '../src/paths.ts';
import { startServer, type RunningServer } from '../src/server.ts';

// OpenPaper fork extension: design system tools.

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
  const port = 35000 + Math.floor(Math.random() * 2000);
  server = await startServer({ paths: { ...resolvePaths(home), exports: join(home, 'exports') }, port });
  client = new Client({ name: 'vitest', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`)));
});

afterAll(async () => {
  await client?.close().catch(() => {});
  await server?.close();
  await rm(home, { recursive: true, force: true }).catch(() => {});
});

describe('design system', () => {
  let fileId = '';
  let pageId = '';

  it('imports a folder: :root variables become tokens, rules join the sheet, DESIGN.md the notes', async () => {
    const dir = join(home, 'brand');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'tokens.css'), ':root { --accent: #2f5d8a; --ink: #141414; --font-display: "Fraunces", serif; --radius-card: 16px; --fg: var(--ink); }');
    await writeFile(join(dir, 'components.css'), '.title { font-size: 64px; font-weight: 700; color: var(--ink); }\n.card { padding: 24px; border-radius: var(--radius-card); }');
    await writeFile(join(dir, 'DESIGN.md'), '# Brand\nOne idea per slide.');
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({ name: 'Brand' }));
    fileId = body(await call('create_file', { name: 'Design' })).fileId;
    await call('open_file', { fileId });
    pageId = body(await call('get_basic_info', { fileId })).pages?.[0]?.id ?? '';
    const r = await call('import_design_system', { fileId, path: dir });
    expect(r.isError).toBeFalsy();
    const out = body(r);
    expect(out.name).toBe('Brand');
    expect(out.tokensAdded).toEqual(['--accent', '--ink', '--font-display', '--radius-card']);
    expect(out.notes).toBe('replaced');

    const ds = body(await call('get_design_system', { fileId }));
    expect(ds.notes).toContain('One idea per slide.');
    expect(ds.tokens.color).toEqual({ '--accent': '#2f5d8a', '--ink': '#141414' });
    expect(ds.tokens.radius).toEqual({ '--radius-card': '16px' });
    expect(ds.stylesheet).toContain('.title');
    expect(ds.stylesheet).toContain('--fg: var(--ink)');
    expect(ds.stylesheet).not.toContain('--accent');
  });

  it('updates token values on a second import, or keeps them', async () => {
    const dir = join(home, 'brand2');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'tokens.css'), ':root { --accent: #b03a2e; }');
    const kept = body(await call('import_design_system', { fileId, path: join(dir, 'tokens.css'), tokens: 'keep' }));
    expect(kept.tokensUpdated).toEqual([]);
    expect(kept.warnings.join(' ')).toContain('--accent');
    const updated = body(await call('import_design_system', { fileId, path: dir }));
    expect(updated.tokensUpdated).toEqual(['--accent']);
    expect(body(await call('get_design_system', { fileId })).tokens.color['--accent']).toBe('#b03a2e');
  });

  it('saves a layer as a component and inserts copies', async () => {
    const board = body(await call('create_artboard', { fileId, name: 'Slide', styles: { width: '1200px', height: '800px' } }));
    const boardId = board.nodeId ?? board.id;
    const written = body(await call('write_html', { fileId, targetNodeId: boardId, mode: 'insert-children', html: '<div class="card" style="width:320px;background:#fff"><p class="title">42%</p></div>' }));
    const cardId = written.createdNodes[0].id;
    const saved = body(await call('save_component', { fileId, nodeId: cardId, name: 'Stat card' }));
    expect(saved.componentId).toBeTruthy();
    const dup = await call('save_component', { fileId, nodeId: cardId, name: 'stat card' });
    expect(dup.isError).toBe(true);

    const ins = body(await call('insert_component', { fileId, component: 'Stat card', parentId: boardId }));
    const info = body(await call('get_children', { fileId, nodeId: boardId }));
    expect(JSON.stringify(info)).toContain(ins.nodeId);
    const missing = await call('insert_component', { fileId, component: 'Nope' });
    expect(missing.isError).toBe(true);
    expect(body(missing)).toContain('Stat card');
    expect(body(await call('get_design_system', { fileId })).components.map((c: { name: string }) => c.name)).toEqual(['Stat card']);
  });

  it('draws the design system on an artboard', async () => {
    const r = await call('draw_design_system', { fileId, title: 'Brand' });
    expect(r.isError).toBeFalsy();
    const out = body(r);
    const jsx = JSON.stringify(body(await call('get_jsx', { fileId, nodeId: out.nodeId })));
    expect(jsx).toContain('var(--accent)');
    expect(jsx).toContain('Stat card');
    expect(jsx).toContain('42%');
  });
});

describe('app design', () => {
  it('adds screens from templates and links them for the show', async () => {
    const fileId = body(await call('create_file', { name: 'App' })).fileId;
    await call('open_file', { fileId });
    const list = body(await call('add_screen', { fileId, template: 'list', name: 'Papers', content: { items: ['First paper'] } }));
    expect(list).toMatchObject({ name: 'Papers', width: 393, height: 852 });
    const detail = body(await call('add_screen', { fileId, template: 'detail', device: 'android' }));
    expect(detail.width).toBe(412);
    const hit = body(await call('find_nodes', { fileId, nodeId: list.nodeId, textValue: 'First paper' }));
    const textId = (hit.nodes ?? hit.results ?? hit)[0].id;
    const linked = body(await call('set_prototype_link', { fileId, links: [{ nodeId: textId, target: detail.nodeId }] }));
    expect(linked.linked).toBe(1);
    const wrong = await call('set_prototype_link', { fileId, links: [{ nodeId: textId, target: textId }] });
    expect(wrong.isError).toBe(true);
    const bad = await call('add_screen', { fileId, template: 'home', device: 'fax' });
    expect(bad.isError).toBe(true);
  });
});

describe('card news', () => {
  it('adds a themed series and restyles it with another theme', async () => {
    const fileId = body(await call('create_file', { name: 'Cards' })).fileId;
    await call('open_file', { fileId });
    const out = body(await call('add_cards', { fileId, theme: 'quantum', cards: [{ template: 'cover', content: { title: 'Qubits' } }, { template: 'key-figure', content: { number: '2×' } }] }));
    expect(out.size).toBe('1080x1350');
    expect(out.cards.map((c: { name: string }) => c.name)).toEqual(['Cover', 'Key figure']);
    const jsx = JSON.stringify(body(await call('get_jsx', { fileId, nodeId: out.cards[0].nodeId, format: 'inline-styles' })));
    expect(jsx).toContain('Qubits');
    expect(jsx).toContain('var(--accent)');
    expect(jsx).toContain('1/2');
    const themed = body(await call('set_field_theme', { fileId, theme: 'ml' }));
    expect(themed.tokens).toContain('--accent-2');
    expect(JSON.stringify(body(await call('get_design_system', { fileId })).tokens)).toContain('#a58bff');
  });
});
