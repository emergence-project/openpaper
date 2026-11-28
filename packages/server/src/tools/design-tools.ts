import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import {
  cssBlocks,
  findFreeSpot,
  importHtml,
  insertComponent,
  insertImported,
  listComponents,
  mergeCssTokens,
  OpError,
  orderedTokens,
  pxValue,
  readerOf,
  saveComponent,
  tokenCssName,
  tokensFromCss,
  topLevelBoxes,
  type NodeRecord,
  type PaperDocument,
  type TokenRecord,
  type Transaction,
} from '@openpaper/core';
import { activePageId, layoutFor, pageIdOfNodeIn, record, resolvePageId, ToolError, type Call, type HandlerResult } from './context.ts';
import { classesOf } from './stylesheet-tools.ts';

/**
 * OpenPaper fork extension: the file's design system.
 *
 * A design system here is what the file already keeps: tokens (CSS variables), the shared stylesheet
 * and its classes, components (named layers on the Components page) and design notes (DESIGN.md).
 * These tools read it as one, import it from a folder, save and insert components, and draw it on an
 * artboard to look at.
 */

const MAX_FILE = 2_000_000;
const MAX_STYLESHEET = 200_000;
const MAX_NOTES = 200_000;
const CSS_SHOWN = 20_000;

function liveOf(call: Call) {
  if (!call.live) throw new ToolError('Open an OpenPaper file to use this tool.');
  return call.live;
}

function transact<T>(call: Call, label: string, fn: (tx: Transaction) => T): T {
  try {
    return liveOf(call).transact(call.actor, label, fn);
  } catch (error) {
    if (error instanceof OpError) throw new ToolError(error.message);
    throw error;
  }
}

async function readText(path: string): Promise<string> {
  const size = statSync(path).size;
  if (size > MAX_FILE) throw new ToolError(`${path} is too large (${size} bytes).`);
  return readFile(path, 'utf8');
}

function classCounts(d: PaperDocument): Array<{ name: string; layers: number }> {
  const counts = new Map<string, number>();
  for (const n of readerOf(d).allNodes()) for (const c of new Set(classesOf(n))) counts.set(c, (counts.get(c) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, layers]) => ({ name, layers }));
}

export async function getDesignSystem(call: Call): Promise<HandlerResult> {
  const d = liveOf(call).doc;
  const css = d.stylesheet ?? '';
  const tokens: Record<string, Record<string, string>> = {};
  for (const t of orderedTokens(d.tokens)) (tokens[t.type] ??= {})[tokenCssName(t)] = t.value;
  const components = listComponents(readerOf(d)).map((c) => ({ id: c.id, name: c.name, ...(c.width && c.height ? { size: `${Math.round(c.width)}x${Math.round(c.height)}` } : {}) }));
  return {
    data: {
      notes: d.designNotes ?? '',
      tokens,
      classes: classCounts(d),
      components,
      stylesheet: css.length > CSS_SHOWN ? `${css.slice(0, CSS_SHOWN)}\n/* … ${css.length - CSS_SHOWN} more characters: get_stylesheet */` : css,
      howToUse:
        'Use tokens as var(--name) in styles, classes as class="…" in write_html (the shared stylesheet resolves them), and insert_component for saved parts. Follow the notes.',
    },
  };
}

interface DesignFolder {
  css: Array<{ path: string; text: string }>;
  notes: string | null;
  name: string | null;
}

/** tokens.css (first) and the other top-level .css files, DESIGN.md and manifest.json of a folder, or one .css / .md file. */
async function readDesignFolder(path: string): Promise<DesignFolder> {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new ToolError(`Not found: ${abs}`);
  const out: DesignFolder = { css: [], notes: null, name: null };
  if (statSync(abs).isFile()) {
    const ext = extname(abs).toLowerCase();
    if (ext === '.css') out.css.push({ path: abs, text: await readText(abs) });
    else if (ext === '.md' || ext === '.markdown') out.notes = await readText(abs);
    else throw new ToolError('Give a design system folder, a .css file (tokens and classes) or a .md file (design notes).');
    out.name = basename(dirname(abs));
    return out;
  }
  const files = readdirSync(abs).filter((f) => statSync(join(abs, f)).isFile());
  const rank = (f: string) => (/^tokens\.css$/i.test(f) ? 0 : /tokens/i.test(f) ? 1 : 2);
  for (const f of files.filter((f) => extname(f).toLowerCase() === '.css').sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))) {
    out.css.push({ path: join(abs, f), text: await readText(join(abs, f)) });
  }
  const notes = files.find((f) => /^design\.md$/i.test(f));
  if (notes) out.notes = await readText(join(abs, notes));
  const manifest = files.find((f) => /^manifest\.json$/i.test(f));
  if (manifest) {
    try {
      const m = JSON.parse(await readText(join(abs, manifest))) as { name?: unknown; title?: unknown };
      const name = typeof m.name === 'string' ? m.name : typeof m.title === 'string' ? m.title : null;
      if (name) out.name = name.slice(0, 120);
    } catch {
      /* a broken manifest only loses the name */
    }
  }
  out.name ??= basename(abs);
  if (!out.css.length && out.notes === null) throw new ToolError(`No .css files or DESIGN.md in ${abs}.`);
  return out;
}

export async function importDesignSystem(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const folder = await readDesignFolder(String(call.args.path ?? ''));
  const keepTokens = call.args.tokens === 'keep';
  const notesMode = (call.args.notes as 'replace' | 'append' | 'skip' | undefined) ?? 'replace';
  const warnings: string[] = [];

  const fromCss = tokensFromCss(folder.css.map((c) => c.text).join('\n'));
  let found = fromCss.found;
  let rest = fromCss.rest.trim();
  if (keepTokens) {
    const existing = new Map(live.doc.tokens.map((t) => [tokenCssName(t), t.value]));
    const clashing = found.filter((f) => existing.has(`--${f.name}`) && existing.get(`--${f.name}`) !== f.value);
    if (clashing.length) {
      found = found.filter((f) => !clashing.includes(f));
      warnings.push(`Kept the file's values for ${clashing.map((f) => `--${f.name}`).join(', ')} (tokens: "keep").`);
    }
  }

  let summary = { added: [] as string[], updated: [] as string[], cssAdded: 0, notes: 'unchanged' as string };
  transact(call, 'import_design_system', (tx) => {
    const merged = mergeCssTokens(tx.getTokens(), found);
    if (merged.added.length || merged.updated.length) tx.setTokens(merged.tokens);
    const current = tx.getStylesheet();
    let cssAdded = 0;
    if (rest && !current.includes(rest)) {
      const next = current.trim() ? `${current}\n${rest}` : rest;
      if (next.length > MAX_STYLESHEET) throw new ToolError(`The shared stylesheet would be too long (${next.length} characters; at most ${MAX_STYLESHEET}).`);
      tx.setStylesheet(next);
      cssAdded = rest.length;
    }
    let notes = 'unchanged';
    if (folder.notes !== null && notesMode !== 'skip') {
      const old = tx.getDesignNotes();
      const text = notesMode === 'append' && old.trim() ? `${old.trimEnd()}\n\n${folder.notes.trim()}\n` : folder.notes;
      if (text.length > MAX_NOTES) throw new ToolError(`The design notes are too long (${text.length} characters; at most ${MAX_NOTES}).`);
      if (text !== old) {
        tx.setDesignNotes(text);
        notes = notesMode === 'append' && old.trim() ? 'appended' : 'replaced';
      }
    }
    summary = { added: merged.added, updated: merged.updated, cssAdded, notes };
  });
  if (rest.includes('var(--') && !found.length && !live.doc.tokens.length) warnings.push('The CSS uses var(--…) but defines no tokens in :root.');
  return {
    data: {
      name: folder.name,
      files: [...folder.css.map((c) => basename(c.path)), ...(folder.notes !== null ? ['DESIGN.md'] : [])],
      tokensAdded: summary.added,
      tokensUpdated: summary.updated,
      stylesheetCharactersAdded: summary.cssAdded,
      notes: summary.notes,
      ...(warnings.length ? { warnings } : {}),
      next: 'get_design_system shows the result; draw_design_system draws it on an artboard.',
    },
  };
}

export async function saveComponentTool(call: Call): Promise<HandlerResult> {
  const d = liveOf(call).doc;
  const nodeId = String(call.args.nodeId ?? '');
  const node = d.nodes[nodeId];
  if (!node) throw new ToolError(`Node not found: ${nodeId}`);
  const layout = await layoutFor(call, pageIdOfNodeIn(d, node));
  const m = layout?.[nodeId];
  const id = transact(call, 'save_component', (tx) => saveComponent(tx, nodeId, String(call.args.name ?? ''), m ? { width: m.width, height: m.height } : undefined));
  record(call, [id], 'write');
  const after = liveOf(call).doc;
  return { data: { componentId: id, name: after.nodes[id]?.attrs?.component, pageId: pageIdOfNodeIn(after, after.nodes[id]!) } };
}

function findComponent(d: PaperDocument, ref: string) {
  const list = listComponents(readerOf(d));
  const hit = list.find((c) => c.id === ref) ?? list.find((c) => c.name.toLowerCase() === ref.trim().toLowerCase());
  if (!hit) throw new ToolError(`No component "${ref}".${list.length ? ` Components: ${list.map((c) => c.name).join(', ')}.` : ' Save one with save_component.'}`);
  return hit;
}

export async function insertComponentTool(call: Call): Promise<HandlerResult> {
  const d = liveOf(call).doc;
  const comp = findComponent(d, String(call.args.component ?? ''));
  const parentId = (call.args.parentId as string | undefined) ?? d.pages[activePageId(call)]!.rootId;
  if (!d.nodes[parentId]) throw new ToolError(`Node not found: ${parentId}`);
  const spot = call.args.x !== undefined && call.args.y !== undefined ? { x: Number(call.args.x), y: Number(call.args.y) } : undefined;
  const id = transact(call, 'insert_component', (tx) => insertComponent(tx, comp.id, parentId, spot));
  record(call, [id], 'write');
  return { data: { nodeId: id, component: comp.name, parentId } };
}

// ---- draw_design_system ----------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TEXT_PROPS = /^(font|color|letter-spacing|line-height|text-transform|text-decoration)/;

/** Classes whose own rule (`.name { … }`) only sets text styles: safe to show as a sample line. */
function textClasses(css: string): string[] {
  const out: string[] = [];
  for (const [prelude, body] of cssBlocks(css)) {
    const m = /^\.([A-Za-z_][\w-]*)$/.exec(prelude.trim());
    if (!m) continue;
    const props = body
      .split(';')
      .map((p) => p.split(':')[0]!.trim().toLowerCase())
      .filter(Boolean);
    if (props.length && props.some((p) => p.startsWith('font') || p === 'color') && props.every((p) => TEXT_PROPS.test(p))) out.push(m[1]!);
  }
  return [...new Set(out)];
}

function section(title: string, inner: string): string {
  return `<div layer-name="${esc(title)}" style="display:flex;flex-direction:column;gap:20px"><p style="margin:0;font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#6b6b6b">${esc(title)}</p>${inner}</div>`;
}

function systemHtml(d: PaperDocument, name: string, slots: string[]): { html: string; height: number } {
  const tokens: TokenRecord[] = orderedTokens(d.tokens);
  const by = (type: string) => tokens.filter((t) => t.type === type);
  const parts: string[] = [];
  let height = 200;
  const colors = by('color');
  if (colors.length) {
    parts.push(
      section(
        'Colors',
        `<div style="display:flex;flex-wrap:wrap;gap:24px">${colors
          .map(
            (t) =>
              `<div layer-name="${esc(t.name)}" style="display:flex;flex-direction:column;gap:8px;width:160px"><div style="height:96px;border-radius:12px;background:var(${tokenCssName(t)});border:1px solid rgba(0,0,0,0.08)"></div><p style="margin:0;font-size:15px;font-weight:600">${esc(t.name)}</p><p style="margin:0;font-size:13px;color:#6b6b6b;font-family:monospace">${esc(t.value)}</p></div>`
          )
          .join('')}</div>`
      )
    );
    height += 80 + Math.ceil(colors.length / 7) * 184;
  }
  const fonts = by('fontFamily');
  if (fonts.length) {
    parts.push(
      section(
        'Fonts',
        fonts
          .map(
            (t) =>
              `<div style="display:flex;align-items:baseline;gap:32px"><p style="margin:0;width:200px;font-size:13px;color:#6b6b6b;font-family:monospace">${esc(tokenCssName(t))}</p><p style="margin:0;font-family:var(${tokenCssName(t)});font-size:40px">Aa Bb Cc 가나다 0123</p></div>`
          )
          .join('')
      )
    );
    height += 80 + fonts.length * 68;
  }
  const sizes = by('fontSize');
  if (sizes.length) {
    parts.push(
      section(
        'Type sizes',
        sizes
          .map(
            (t) =>
              `<div style="display:flex;align-items:baseline;gap:32px"><p style="margin:0;width:200px;font-size:13px;color:#6b6b6b;font-family:monospace">${esc(tokenCssName(t))} · ${esc(t.value)}</p><p style="margin:0;font-size:var(${tokenCssName(t)});line-height:1.2">The quick brown fox</p></div>`
          )
          .join('')
      )
    );
    height += 80 + sizes.reduce((h, t) => h + Math.max(32, (pxValue(t.value) ?? 16) * 1.3) + 20, 0);
  }
  const lengths = [...by('spacing'), ...by('radius')];
  if (lengths.length) {
    parts.push(
      section(
        'Spacing and radius',
        `<div style="display:flex;flex-wrap:wrap;gap:24px;align-items:flex-end">${lengths
          .map((t) => {
            const v = `var(${tokenCssName(t)})`;
            const box = t.type === 'radius' ? `width:72px;height:72px;border-radius:${v};background:#e8e8e8` : `width:${v};max-width:400px;height:24px;background:#d0d0d0`;
            return `<div style="display:flex;flex-direction:column;gap:8px"><div style="${box}"></div><p style="margin:0;font-size:13px;color:#6b6b6b;font-family:monospace">${esc(tokenCssName(t))} · ${esc(t.value)}</p></div>`;
          })
          .join('')}</div>`
      )
    );
    height += 80 + Math.ceil(lengths.length / 6) * 120;
  }
  const css = d.stylesheet ?? '';
  const samples = textClasses(css).slice(0, 24);
  if (samples.length) {
    parts.push(
      section(
        'Text classes',
        samples
          .map(
            (c) =>
              `<div style="display:flex;align-items:baseline;gap:32px"><p style="margin:0;width:200px;flex:none;font-size:13px;color:#6b6b6b;font-family:monospace">.${esc(c)}</p><p class="${esc(c)}" style="margin:0;max-width:1000px;overflow:hidden;white-space:nowrap">${esc(c)} — The quick brown fox</p></div>`
          )
          .join('')
      )
    );
    height += 80 + samples.length * 90;
  }
  const others = classCounts(d)
    .map((c) => c.name)
    .filter((c) => !samples.includes(c))
    .slice(0, 60);
  if (others.length) {
    parts.push(
      section(
        'Other classes',
        `<div style="display:flex;flex-wrap:wrap;gap:8px">${others.map((c) => `<p style="margin:0;padding:4px 10px;border-radius:6px;background:#f0f0f0;font-size:14px;font-family:monospace">.${esc(c)}</p>`).join('')}</div>`
      )
    );
    height += 80 + Math.ceil(others.length / 8) * 40;
  }
  if (slots.length) {
    parts.push(
      section(
        'Components',
        `<div layer-name="Component examples" style="display:flex;flex-wrap:wrap;gap:40px;align-items:flex-start">${slots
          .map((s, i) => `<div layer-name="Slot ${i + 1}" style="display:flex;flex-direction:column;gap:12px"><p style="margin:0;font-size:15px;font-weight:600">${esc(s)}</p></div>`)
          .join('')}</div>`
      )
    );
    height += 400;
  }
  if (!parts.length) throw new ToolError('This file has no design system yet: no tokens, classes or components. Use import_design_system, create_tokens or save_component first.');
  const notesLine = (d.designNotes ?? '').split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l && l.toLowerCase() !== name.toLowerCase());
  const html = `<div layer-name="Design system" style="width:1440px;height:fit-content;padding:80px;display:flex;flex-direction:column;gap:64px;background:#ffffff;color:#141414;font-family:Inter, sans-serif"><div style="display:flex;flex-direction:column;gap:12px"><p style="margin:0;font-size:56px;font-weight:700;letter-spacing:-0.02em">${esc(name)}</p>${notesLine ? `<p style="margin:0;font-size:20px;color:#6b6b6b">${esc(notesLine.slice(0, 160))}</p>` : ''}</div>${parts.join('')}</div>`;
  return { html, height };
}

export async function drawDesignSystem(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const d = live.doc;
  const pageId = resolvePageId(call, call.args.pageId);
  const root = d.nodes[d.pages[pageId]!.rootId]!;
  // Components that fit on the board (whole slides are listed by name instead).
  const components = listComponents(readerOf(d));
  const shown = components.filter((c) => (c.width ?? 0) <= 1280 && (c.height ?? 0) <= 1200).slice(0, 12);
  const name = String(call.args.title ?? '').trim() || 'Design system';
  const { html, height } = systemHtml(d, name, shown.map((c) => c.name));
  const viewport = call.env.views.viewportFor(d.id, pageId);
  const layout = await layoutFor(call, pageId);

  let warnings: string[] = [];
  const result = transact(call, 'draw_design_system', (tx) => {
    const imported = importHtml(html, { sharedCss: tx.getStylesheet(), nodeExists: (id) => !!tx.getNode(id) });
    warnings = imported.warnings;
    const ins = insertImported(tx, imported.roots, root.id, 'insert-children', {
      placeTopLevel: () => findFreeSpot(topLevelBoxes(tx, tx.getNode(root.id)!, layout), 1440, height, { viewport }),
    });
    const boardId = ins.topLevelIds[0]!;
    // Copies of the components go into their slots under the caption.
    const slots = new Map<string, string>();
    const stack = [boardId];
    while (stack.length) {
      const n: NodeRecord | undefined = tx.getNode(stack.pop()!);
      if (!n) continue;
      if (n.label && /^Slot \d+$/.test(n.label)) slots.set(n.label, n.id);
      stack.push(...n.children);
    }
    shown.forEach((c, i) => {
      const slot = slots.get(`Slot ${i + 1}`);
      if (slot) insertComponent(tx, c.id, slot);
    });
    return boardId;
  });
  record(call, [result], 'write');
  const skipped = components.filter((c) => !shown.includes(c)).map((c) => c.name);
  return {
    data: {
      nodeId: result,
      pageId,
      ...(skipped.length ? { componentsNotDrawn: skipped, note: 'Components larger than 1280×1200 (or past the first 12) are not drawn.' } : {}),
      ...(warnings.length ? { warnings } : {}),
    },
  };
}
