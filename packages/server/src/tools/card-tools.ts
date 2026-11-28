import { addCards, applyFieldTheme, OpError, pxValue, type CardContent, type CardFormat, type CardTemplate } from '@openpaper/core';
import { record, resolvePageId, ToolError, type Call, type HandlerResult } from './context.ts';

/**
 * OpenPaper fork extension: card news tools (cards from templates, field themes).
 * The templates, formats and themes are in @openpaper/core (deck/cards.ts).
 */

function liveOf(call: Call) {
  if (!call.live) throw new ToolError('Open an OpenPaper file to use this tool.');
  return call.live;
}

export async function addCardsTool(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const pageId = resolvePageId(call, call.args.pageId as string | undefined);
  const cards = call.args.cards as Array<{ template: CardTemplate; content?: CardContent; name?: string }>;
  const theme = call.args.theme as string | undefined;
  let ids: string[];
  try {
    ids = live.transact(call.actor, 'add_cards', (tx) => {
      if (theme) applyFieldTheme(tx, theme);
      return addCards(tx, pageId, cards, { format: call.args.format as CardFormat | undefined });
    });
  } catch (error) {
    if (error instanceof OpError) throw new ToolError(error.message);
    throw error;
  }
  record(call, ids, 'write');
  const first = live.doc.nodes[ids[0]!]!;
  return {
    data: {
      pageId,
      cards: ids.map((id) => ({ nodeId: id, name: live.doc.nodes[id]!.label })),
      size: `${pxValue(first.styles.width)}x${pxValue(first.styles.height)}`,
      ...(theme ? { theme } : {}),
      note: 'Edit the cards like any layers. export_video or export (png) turns them into files; set_field_theme restyles every card.',
    },
  };
}

export async function setFieldThemeTool(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  let names: string[];
  try {
    names = live.transact(call.actor, 'set_field_theme', (tx) => applyFieldTheme(tx, call.args.theme as string));
  } catch (error) {
    if (error instanceof OpError) throw new ToolError(error.message);
    throw error;
  }
  return { data: { theme: call.args.theme, tokens: names } };
}
