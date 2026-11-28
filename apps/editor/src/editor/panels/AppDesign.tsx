import { RotateCcwSquare } from 'lucide-react';
import { DEVICE_PRESETS, pxValue, SCREEN_TEMPLATES, type NodeRecord, type ScreenTemplate } from '@openpaper/core';
import { getState, setState, useEditor } from '../../state/store.ts';
import { command } from '../../sync/session.ts';
import { Select } from '../../ui/Select.tsx';
import { fitRect } from '../canvas/interactions.ts';
import { slidesOf } from '../slides/slides.ts';

/**
 * OpenPaper fork extension: app design in the inspector.
 *
 * Frame size presets for artboards, prototype links (what a layer opens when clicked in the show)
 * and new app screens from templates (page settings, nothing selected).
 */

const PRESET_OPTIONS = DEVICE_PRESETS.map((d) => ({ value: d.id, label: `${d.group} · ${d.name} (${d.width}×${d.height})` }));

/** Size presets and portrait / landscape for an artboard. */
export function FramePreset({ node }: { node: NodeRecord }) {
  const w = pxValue(node.styles.width);
  const h = pxValue(node.styles.height);
  const current = DEVICE_PRESETS.find((d) => (d.width === w && d.height === h) || (d.width === h && d.height === w));
  const resize = (width: number, height: number) => void command({ type: 'updateStyles', updates: [{ nodeIds: [node.id], styles: { width: `${width}px`, height: `${height}px` } }] });
  return (
    <div className="op-row">
      <Select
        style={{ flex: 1, minWidth: 0 }}
        value={(current?.id ?? '') as string}
        options={PRESET_OPTIONS}
        placeholder="Size preset…"
        aria-label="Frame size preset"
        onChange={(id) => {
          const d = DEVICE_PRESETS.find((x) => x.id === id);
          // Keep the frame's orientation when it is landscape.
          if (d) resize(w && h && w > h && d.height > d.width ? d.height : d.width, w && h && w > h && d.height > d.width ? d.width : d.height);
        }}
      />
      <button className="op-icon-btn small" title="Swap width and height (portrait / landscape)" disabled={!w || !h} onClick={() => w && h && resize(h, w)}>
        <RotateCcwSquare size={13} />
      </button>
    </div>
  );
}

/** What a layer opens when clicked in the show (Present): another screen, next, previous or back. */
export function PrototypeSection({ nodes }: { nodes: NodeRecord[] }) {
  const doc = useEditor((s) => s.doc)!;
  const pageId = useEditor((s) => s.pageId);
  const first = nodes[0]!;
  const parent = first.parentId ? doc.nodes[first.parentId] : undefined;
  if (parent?.component === 'PageRoot') return null; // artboards are the screens themselves
  const boards = slidesOf(doc, pageId);
  if (boards.length < 2) return null;
  const value = nodes.every((n) => n.attrs?.linkTo === first.attrs?.linkTo) ? (first.attrs?.linkTo ?? '') : '';
  const options = [
    { value: '', label: 'Nothing' },
    { value: 'next', label: 'Next screen' },
    { value: 'prev', label: 'Previous screen' },
    { value: 'back', label: 'Back (last screen shown)' },
    ...boards.map((b, i) => ({ value: b.id, label: `${i + 1}. ${b.name}` })),
  ];
  return (
    <div className="op-section">
      <div className="op-section-title">
        <span>Prototype</span>
      </div>
      <div className="op-row">
        <span className="op-label op-prop-label">On click</span>
        <Select
          style={{ flex: 1, minWidth: 0 }}
          value={value}
          options={options}
          aria-label="On click, go to"
          onChange={(target) => void command({ type: 'setLink', nodeIds: nodes.map((n) => n.id), target: target || null })}
        />
      </div>
      <p className="op-label" style={{ margin: '6px 0 0', lineHeight: 1.5 }}>
        Present (Mod+Enter) plays the screens; clicking this layer goes there.
      </p>
    </div>
  );
}

/** New app screens from templates, next to the page's other artboards. */
export function AddScreen() {
  const pageId = useEditor((s) => s.pageId);
  if (!pageId) return null;
  const add = (template: ScreenTemplate, device?: string) =>
    void command<{ ids?: string[] }>({ type: 'addScreen', pageId, template, ...(device ? { device } : {}) })
      .then((r) => {
        const id = r?.ids?.[0];
        const s = getState();
        const board = id ? slidesOf(s.doc, s.pageId).find((b) => b.id === id) : undefined;
        if (!id || !board) return;
        setState({ selection: [id] });
        fitRect({ x: board.x, y: board.y, width: board.width, height: board.height }, 60);
      })
      .catch(() => {});
  return (
    <div className="op-section">
      <div className="op-section-title">
        <span>App screens</span>
      </div>
      <Select
        value={'' as ScreenTemplate}
        options={SCREEN_TEMPLATES.map((t) => ({ value: t.id, label: t.label }))}
        placeholder="＋ Add screen…"
        aria-label="Add an app screen"
        onChange={(t) => add(t)}
      />
      <p className="op-label" style={{ margin: '6px 0 0', lineHeight: 1.5 }}>
        Phone screens (iPhone 16 size) in your tokens' colours and fonts. Change the size with the frame's size preset; link layers to screens to make a clickable prototype.
      </p>
    </div>
  );
}
