import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resolvePaths } from '../src/paths.ts';
import { startServer, type RunningServer } from '../src/server.ts';

// OpenPaper fork extension: Claude Slides decks (import_deck / export_deck).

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

async function writeDeck(dir: string) {
  await mkdir(join(dir, 'project', 'slides'), { recursive: true });
  await writeFile(
    join(dir, 'project', 'deck.json'),
    JSON.stringify({
      v: 5,
      title: 'Test deck',
      faces: { fraunces: { family: 'Fraunces', href: 'https://fonts.googleapis.com/css2?family=Fraunces' } },
      format: { v: 1, shared: ['project/deck.css'] },
      lists: 'css',
      order: ['cover', 'body'],
      sections: { s0: { description: 'Opening', start: 'cover' } },
    })
  );
  await writeFile(
    join(dir, 'project', 'deck.css'),
    `:root { --ink: #1c2230; }
section { background: #f7f5f0; color: var(--ink); padding: 72px 128px; display: flex; flex-direction: column; gap: 28px; }
section.dark { background: #1c2230; color: #f7f5f0; }
h1 { font-size: 120px; font-family: 'Fraunces', serif; }
.msg { font-size: 30px; color: #2f5d8a; }
.pg::after { content: counter(page); }`
  );
  await writeFile(join(dir, 'project', 'slides', 'cover.html'), `<section id="cover" class="dark"><h1>Hello</h1>\n<aside>Say hello\nslowly.</aside>\n</section>`);
  await writeFile(join(dir, 'project', 'slides', 'body.html'), `<section id="body" style="gap:20px"><p class="msg">Message</p><p>Body H<sub>2</sub>O</p></section>`);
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

describe('slide decks', () => {
  let fileId = '';
  let pageId = '';
  let slides: Array<{ id: string; nodeId: string }> = [];

  it('imports a deck folder into a new page, one artboard per slide', async () => {
    const deck = join(home, 'deck');
    await writeDeck(deck);
    fileId = body(await call('create_file', { name: 'Decks' })).fileId;
    await call('open_file', { fileId });
    const r = await call('import_deck', { fileId, path: deck });
    expect(r.isError).toBeFalsy();
    const out = body(r);
    pageId = out.pageId;
    slides = out.slides;
    expect(out.title).toBe('Test deck');
    expect(out.tokens).toEqual(['--ink']);
    expect(slides.map((s) => s.id)).toEqual(['cover', 'body']);
    expect(out.warnings.join(' ')).toContain('::before / ::after');

    const info = body(await call('get_node_info', { fileId, nodeId: slides[0]!.nodeId }));
    expect(JSON.stringify(info)).toContain('1920');
    const styles = body(await call('get_computed_styles', { fileId, nodeIds: slides.map((s) => s.nodeId) })).styles;
    expect(JSON.stringify(styles[slides[0]!.nodeId]).toLowerCase()).toContain('#1c2230');
    expect(styles[slides[1]!.nodeId].rowGap ?? styles[slides[1]!.nodeId].gap).toBe('20px');

    const sheet = body(await call('get_stylesheet', { fileId }));
    expect(sheet.css).toContain('section.dark');
    expect(sheet.classes.map((c: { name: string }) => c.name)).toContain('msg');
  });

  it('exports the page back as a deck folder with notes, sections and fonts', async () => {
    const out = body(await call('export_deck', { fileId, pageId }));
    expect(out.slides.map((s: { id: string }) => s.id)).toEqual(['cover', 'body']);
    const manifest = JSON.parse(await readFile(out.deckJson, 'utf8'));
    expect(manifest.order).toEqual(['cover', 'body']);
    expect(manifest.title).toBe('Test deck');
    expect(manifest.format.shared).toEqual(['project/deck.css']);
    expect(manifest.sections).toEqual({ s0: { description: 'Opening', start: 'cover' } });
    expect(Object.values(manifest.faces).map((f: any) => f.family)).toContain('Fraunces');
    expect(await readdir(join(out.folder, 'project', 'slides'))).toEqual(['body.html', 'cover.html']);
    const cover = await readFile(join(out.folder, 'project', 'slides', 'cover.html'), 'utf8');
    expect(cover).toMatch(/^<section id="cover" class="dark" style="[^"]*background: #1c2230/);
    expect(cover).toContain('<aside>Say hello\nslowly.</aside>');
    expect(cover).toContain('Hello');
    const css = await readFile(join(out.folder, 'project', 'deck.css'), 'utf8');
    expect(css).toContain('.msg');
    expect(css).toMatch(/^:root \{\n  --ink: #1c2230;/);
  });

  it('re-imports its own export', async () => {
    const first = body(await call('export_deck', { fileId, pageId }));
    const again = body(await call('import_deck', { fileId, path: first.folder }));
    expect(again.slides.map((s: { id: string }) => s.id)).toEqual(['cover', 'body']);
    const styles = body(await call('get_computed_styles', { fileId, nodeIds: [again.slides[0].nodeId] })).styles;
    expect(JSON.stringify(styles[again.slides[0].nodeId]).toLowerCase()).toContain('#1c2230');
  });

  it('adds a slide from a layout with the deck tokens', async () => {
    const r = body(await call('add_slide', { fileId, pageId, layout: 'content', content: { title: 'Next steps', bullets: ['Ship it'] }, notes: 'Short.' }));
    expect(r.width).toBe(1920);
    const jsx = JSON.stringify(body(await call('get_jsx', { fileId, nodeId: r.nodeId, format: 'inline-styles' })));
    expect(jsx).toContain('Next steps');
    expect(jsx).toContain('var(--ink)');
    await call('delete_nodes', { fileId, nodeIds: [r.nodeId] });
  });

  it('exports the page as PowerPoint with text boxes and notes', async () => {
    const out = body(await call('export_pptx', { fileId, pageId }));
    expect(out.slides).toBe(2);
    expect(out.notes).toBe(1);
    expect(out.editableTextBoxes).toBeGreaterThanOrEqual(3);
    const files = unzipSync(new Uint8Array(await readFile(out.filePath)));
    const slide1 = strFromU8(files['ppt/slides/slide1.xml']!);
    expect(slide1).toContain('<a:t>Hello</a:t>');
    expect(slide1).toContain('typeface="Fraunces"');
    expect(strFromU8(files['ppt/notesSlides/notesSlide1.xml']!)).toContain('slowly.');
    expect(files['ppt/media/slide2.png']!.length).toBeGreaterThan(1000);
    const pictures = body(await call('export_pptx', { fileId, pageId, text: 'picture' }));
    expect(pictures.editableTextBoxes).toBe(0);
  });

  it('explains what it needs when the path is not a deck', async () => {
    const r = await call('import_deck', { fileId, path: home });
    expect(r.isError).toBe(true);
    expect(body(r)).toContain('No deck.json');
  });
});
