import { OpError, readerOf, setScene, setSoundtrack, timelineOf, type SceneTransition } from '@openpaper/core';
import { record, resolvePageId, ToolError, type Call, type HandlerResult } from './context.ts';

/**
 * OpenPaper fork extension: the video timeline (scene length, transition, caption; soundtrack).
 * The rules are in @openpaper/core (deck/timeline.ts); export_video follows the timeline.
 */

function liveOf(call: Call) {
  if (!call.live) throw new ToolError('Open an OpenPaper file to use this tool.');
  return call.live;
}

function describe(call: Call, pageId: string) {
  const t = timelineOf(readerOf(liveOf(call).doc), pageId);
  return {
    pageId,
    scenes: t.scenes.map((s, i) => ({
      index: i + 1,
      nodeId: s.nodeId,
      name: s.name,
      seconds: s.ms === null ? 'auto' : s.ms / 1000,
      ...(i > 0 ? { transition: s.transition } : {}),
      ...(s.caption ? { caption: s.caption } : {}),
    })),
    soundtrack: t.soundtrack,
  };
}

export async function getTimelineTool(call: Call): Promise<HandlerResult> {
  const pageId = resolvePageId(call, call.args.pageId as string | undefined);
  try {
    return { data: describe(call, pageId) };
  } catch (error) {
    if (error instanceof OpError) throw new ToolError(error.message);
    throw error;
  }
}

export async function setTimelineTool(call: Call): Promise<HandlerResult> {
  const live = liveOf(call);
  const pageId = resolvePageId(call, call.args.pageId as string | undefined);
  const scenes = (call.args.scenes as Array<{ nodeId: string; seconds?: number | null; transition?: SceneTransition; caption?: string }> | undefined) ?? [];
  const sound = call.args.soundtrack as string | null | undefined;
  let soundUrl: string | null | undefined;
  if (sound === null) soundUrl = null;
  else if (typeof sound === 'string') {
    if (sound.startsWith('/media/')) soundUrl = sound;
    else {
      try {
        soundUrl = (await call.env.media.putLocalFile(sound.replace(/^paper-asset:\/\//, ''), true)).url;
      } catch (error) {
        throw new ToolError(`Soundtrack: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  try {
    live.transact(call.actor, 'set_timeline', (tx) => {
      for (const s of scenes) {
        setScene(tx, [s.nodeId], {
          ...(s.seconds !== undefined ? { ms: s.seconds === null ? null : s.seconds * 1000 } : {}),
          ...(s.transition ? { transition: s.transition } : {}),
          ...(s.caption !== undefined ? { caption: s.caption } : {}),
        });
      }
      if (soundUrl !== undefined) setSoundtrack(tx, pageId, soundUrl);
    });
  } catch (error) {
    if (error instanceof OpError) throw new ToolError(error.message);
    throw error;
  }
  record(
    call,
    scenes.map((s) => s.nodeId),
    'edit'
  );
  return { data: describe(call, pageId) };
}
