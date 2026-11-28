import { cssBlocks, keyframesFromCss, mergeKeyframes, readerOf, type NodeRecord, type PaperDocument } from '@openpaper/core';
import { record, ToolError, type Call, type HandlerResult } from './context.ts';
import { applyStyles } from './write-tools.ts';

/**
 * OpenPaper fork extension: the file's shared stylesheet and class names.
 *
 * Layers keep their own (inline) styles, as in upstream OpenPaper. The shared sheet is read by every
 * later write_html and paste, so a deck's CSS is sent once and `class` names resolve in each snippet.
 * Imported layers keep their `class` names, so update_class_styles can restyle every layer of a class.
 */

/** Longest shared sheet kept (a whole CSS framework would slow every import). */
const MAX_STYLESHEET = 200_000;
const SAMPLE_LIMIT = 20;

function liveOf(call: Call) {
  if (!call.live) throw new ToolError('Open an OpenPaper file to use this tool.');
  return call.live;
}

/** The class names of a layer (from its imported `class` attribute). */
export function classesOf(node: NodeRecord): string[] {
  return node.attrs?.class?.split(/\s+/).filter(Boolean) ?? [];
}

function classUsage(d: PaperDocument): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const node of readerOf(d).allNodes()) {
    for (const name of new Set(classesOf(node))) {
      const list = out.get(name);
      if (list) list.push(node.id);
      else out.set(name, [node.id]);
    }
  }
  return out;
}

/** Ids of `rootId` and every layer under it. */
function subtreeIds(d: PaperDocument, rootId: string): Set<string> {
  const ids = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (ids.has(id)) continue;
    ids.add(id);
    stack.push(...(d.nodes[id]?.children ?? []));
  }
  return ids;
}

/** The sheet without its top-level `@keyframes` rules (those become the file's keyframes). */
function withoutKeyframes(css: string): string {
  return cssBlocks(css)
    .filter(([prelude]) => !/^@(-webkit-|-moz-)?keyframes\b/i.test(prelude))
    .map(([prelude, body]) => `${prelude} {${body}}`)
    .join('\n');
}

export async function getStylesheet(call: Call): Promise<HandlerResult> {
  const d = liveOf(call).doc;
  const used = classUsage(d);
  return {
    data: {
      css: d.stylesheet ?? '',
      classes: [...used.entries()]
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
        .map(([name, ids]) => ({ name, layers: ids.length, sample: ids.slice(0, SAMPLE_LIMIT) })),
    },
  };
}

export async function setStylesheet(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const input = String(call.args.css ?? '');
  const mode = (call.args.mode as 'replace' | 'append' | undefined) ?? 'replace';
  const warnings: string[] = [];
  const keyframes = keyframesFromCss(input, warnings);
  const own = keyframes.length ? withoutKeyframes(input) : input;
  const current = live.doc.stylesheet ?? '';
  const css = mode === 'append' && current ? `${current}\n${own}` : own;
  if (css.length > MAX_STYLESHEET) throw new ToolError(`The shared stylesheet is too long (${css.length} characters; at most ${MAX_STYLESHEET}).`);
  let keyframesDefined: string[] = [];
  live.transact(call.actor, 'set_stylesheet', (tx) => {
    if (css !== tx.getStylesheet()) tx.setStylesheet(css);
    if (keyframes.length) {
      const merged = mergeKeyframes(tx.getKeyframes(), keyframes, 'replace');
      if (merged.changed) tx.setKeyframes(merged.keyframes);
      keyframesDefined = keyframes.map((k) => k.name);
    }
  });
  return {
    data: {
      length: css.length,
      ...(keyframesDefined.length ? { keyframesDefined, note: '@keyframes became file keyframes (see get_keyframes); they are not kept in the shared stylesheet.' } : {}),
      ...(warnings.length ? { warnings } : {}),
    },
  };
}

export async function updateClassStyles(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const className = String(call.args.className ?? '').trim().replace(/^\./, '');
  if (!className || /\s/.test(className)) throw new ToolError('Give one class name, e.g. "card" (without the dot).');
  const styles = call.args.styles as Record<string, string | number>;
  if (!styles || !Object.keys(styles).length) throw new ToolError('No styles provided');
  const within = call.args.withinNodeId as string | undefined;
  const d = live.doc;
  if (within && !d.nodes[within]) throw new ToolError(`Node not found: ${within}`);
  const scope = within ? subtreeIds(d, within) : null;
  const targets = Object.values(d.nodes).filter((n) => n.component !== 'PageRoot' && classesOf(n).includes(className) && (!scope || scope.has(n.id)));
  if (!targets.length) {
    const known = [...classUsage(d).keys()].slice(0, 30);
    throw new ToolError(`No layers have the class "${className}"${within ? ` under ${within}` : ''}.${known.length ? ` Classes in this file: ${known.join(', ')}.` : ' Layers get classes from the class attribute in write_html.'}`);
  }
  const ignored = new Set<string>();
  live.transact(call.actor, 'update_class_styles', (tx) => {
    for (const t of targets) {
      const node = tx.getNode(t.id);
      if (node) for (const k of applyStyles(tx, node, styles)) ignored.add(k);
    }
  });
  const ids = targets.map((n) => n.id);
  record(call, ids, 'edit');
  return {
    data: {
      className,
      layersUpdated: ids.length,
      sample: ids.slice(0, SAMPLE_LIMIT),
      ...(ignored.size ? { ignoredStyles: [...ignored], note: 'These styles have no effect on some of the layers (for example flex settings on a layer that is not a flex container).' } : {}),
    },
  };
}
