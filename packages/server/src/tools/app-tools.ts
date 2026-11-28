import { addScreen, OpError, pxValue, setPrototypeLink, type ScreenContent, type ScreenTemplate } from '@openpaper/core';
import { record, resolvePageId, ToolError, type Call, type HandlerResult } from './context.ts';

/**
 * OpenPaper fork extension: app design tools (screens from templates, prototype links).
 * The templates, devices and link rules are in @openpaper/core (deck/screens.ts).
 */

function liveOf(call: Call) {
  if (!call.live) throw new ToolError('Open an OpenPaper file to use this tool.');
  return call.live;
}

export async function addScreenTool(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const pageId = resolvePageId(call, call.args.pageId as string | undefined);
  let id: string;
  try {
    id = live.transact(call.actor, 'add_screen', (tx) =>
      addScreen(tx, pageId, call.args.template as ScreenTemplate, {
        device: call.args.device as string | undefined,
        content: call.args.content as ScreenContent | undefined,
        name: call.args.name as string | undefined,
      })
    );
  } catch (error) {
    if (error instanceof OpError) throw new ToolError(error.message);
    throw error;
  }
  record(call, [id], 'write');
  const n = live.doc.nodes[id]!;
  return { data: { nodeId: id, pageId, name: n.label, x: pxValue(n.styles.left), y: pxValue(n.styles.top), width: pxValue(n.styles.width), height: pxValue(n.styles.height) } };
}

export async function setPrototypeLinkTool(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const links = call.args.links as Array<{ nodeId: string; target: string | null }>;
  try {
    live.transact(call.actor, 'set_prototype_link', (tx) => {
      for (const l of links) setPrototypeLink(tx, [l.nodeId], l.target ?? null);
    });
  } catch (error) {
    if (error instanceof OpError) throw new ToolError(error.message);
    throw error;
  }
  record(
    call,
    links.map((l) => l.nodeId),
    'edit'
  );
  return { data: { linked: links.filter((l) => l.target).length, removed: links.filter((l) => !l.target).length, note: 'Present (Mod+Enter in the editor) plays the page; clicking a linked layer follows its link.' } };
}
