import { describe, expect, it } from 'vitest';
import { createDocument, Transaction } from '../index.ts';
import { addCards } from './cards.ts';
import { setScene, setSoundtrack, timelineOf } from './timeline.ts';

// OpenPaper fork extension: the video timeline.

describe('video timeline', () => {
  it('reads and edits scenes and the soundtrack', () => {
    const doc = createDocument({ name: 'Shorts' });
    const pageId = doc.pageList[0]!.id;
    const tx = new Transaction(doc);
    const [a, b] = addCards(tx, pageId, [{ template: 'cover' }, { template: 'takeaways' }], { format: 'story' });
    setScene(tx, [b!], { ms: 2500, transition: 'fade', caption: ' Hello ' });
    setSoundtrack(tx, pageId, '/media/0123456789abcdef0123456789abcdef.mp3');
    const t = timelineOf(tx, pageId);
    expect(t.scenes.map((s) => s.nodeId)).toEqual([a, b]);
    expect(t.scenes[0]).toMatchObject({ ms: null, transition: 'cut', caption: '' });
    expect(t.scenes[1]).toMatchObject({ ms: 2500, transition: 'fade', caption: 'Hello' });
    expect(t.soundtrack).toMatch(/\.mp3$/);

    setScene(tx, [b!], { ms: null, transition: 'cut', caption: '' });
    expect(tx.getNode(b!)!.attrs).toEqual({ cardTemplate: 'takeaways' });
    expect(() => setScene(tx, [b!], { ms: 50 })).toThrow(/0.3/);
    expect(() => setScene(tx, [b!], { transition: 'spin' as never })).toThrow(/Unknown transition/);
    expect(() => setSoundtrack(tx, pageId, '/etc/passwd')).toThrow(/audio file/);
    setSoundtrack(tx, pageId, null);
    expect(tx.getNode(doc.pages[pageId]!.rootId)!.attrs?.soundtrack).toBeUndefined();
  });
});
