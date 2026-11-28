import { useState } from 'react';
import { CARD_FORMATS, CARD_TEMPLATES, FIELD_THEMES, tokenCssName, type CardFormat, type CardTemplate } from '@openpaper/core';
import { getState, setState, useEditor } from '../../state/store.ts';
import { command } from '../../sync/session.ts';
import { Select } from '../../ui/Select.tsx';
import { fitRect } from '../canvas/interactions.ts';
import { slidesOf } from '../slides/slides.ts';

/**
 * OpenPaper fork extension: card news in the inspector (page settings, nothing selected).
 * Adds a card from a template in the chosen format, and sets the file's field theme.
 */
export function CardNews() {
  const pageId = useEditor((s) => s.pageId);
  const tokens = useEditor((s) => s.doc?.tokens ?? []);
  const [format, setFormat] = useState<CardFormat>('post');
  if (!pageId) return null;
  // The theme in use: the one whose accent the file's --accent token holds.
  const accent = tokens.find((t) => tokenCssName(t) === '--accent')?.value.toLowerCase();
  const current = FIELD_THEMES.find((t) => t.colors.accent?.toLowerCase() === accent)?.id ?? '';
  const add = (template: CardTemplate) =>
    void command<{ ids?: string[] }>({ type: 'addCard', pageId, template, format })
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
        <span>Card news</span>
      </div>
      <div className="op-row">
        <Select
          style={{ flex: 1, minWidth: 0 }}
          value={'' as CardTemplate}
          options={CARD_TEMPLATES.map((t) => ({ value: t.id, label: t.label }))}
          placeholder="＋ Add card…"
          aria-label="Add a card from a template"
          onChange={(t) => add(t)}
        />
        <Select style={{ width: 120, flex: 'none' }} value={format} options={CARD_FORMATS.map((f) => ({ value: f.id, label: f.label }))} aria-label="Card format" onChange={setFormat} />
      </div>
      <div className="op-row" style={{ marginTop: 6 }}>
        <span className="op-label op-prop-label">Theme</span>
        <Select
          style={{ flex: 1, minWidth: 0 }}
          value={current}
          options={FIELD_THEMES.map((t) => ({ value: t.id, label: t.label }))}
          placeholder="Field theme…"
          aria-label="Field theme"
          onChange={(theme) => void command({ type: 'setFieldTheme', theme }).catch(() => {})}
        />
      </div>
      <p className="op-label" style={{ margin: '6px 0 0', lineHeight: 1.5 }}>
        Cards use the file's tokens, so a theme restyles every card. The theme sets one look for the whole file.
      </p>
    </div>
  );
}
