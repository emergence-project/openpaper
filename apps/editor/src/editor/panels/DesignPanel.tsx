import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { canHaveChildren, listComponents, readerOf, resolveTokenValue, tokenCssName, type PaperDocument } from '@openpaper/core';
import { getState, setState, showPage, toast, useEditor } from '../../state/store.ts';
import { command } from '../../sync/session.ts';
import { worldRectOf } from '../canvas/geometry.ts';

/**
 * OpenPaper fork extension: the file's design system in one tab.
 *
 * Colours and fonts (from tokens), the class names layers use (click selects them), components
 * (save the selection, insert a copy), the shared stylesheet and the design notes agents read.
 */

interface ClassUse {
  name: string;
  total: number;
  /** Layer ids per page. */
  byPage: Map<string, string[]>;
}

function classUses(doc: PaperDocument): ClassUse[] {
  const pageOfRoot = new Map(Object.values(doc.pages).map((p) => [p.rootId, p.id]));
  const pageOf = (id: string): string | undefined => {
    let n = doc.nodes[id];
    while (n?.parentId) n = doc.nodes[n.parentId];
    return n ? pageOfRoot.get(n.id) : undefined;
  };
  const uses = new Map<string, ClassUse>();
  for (const n of Object.values(doc.nodes)) {
    const cls = n.attrs?.class;
    if (!cls) continue;
    const page = pageOf(n.id);
    if (!page) continue;
    for (const name of cls.split(/\s+/).filter(Boolean)) {
      const u = uses.get(name) ?? { name, total: 0, byPage: new Map() };
      u.total++;
      u.byPage.set(page, [...(u.byPage.get(page) ?? []), n.id]);
      uses.set(name, u);
    }
  }
  return [...uses.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

/** Select a class's layers on this page, or on the page that uses it most. */
function selectClass(u: ClassUse) {
  const here = getState().pageId;
  let page = here && u.byPage.has(here) ? here : null;
  if (!page) page = [...u.byPage.entries()].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? null;
  if (!page) return;
  if (page !== here) showPage(page);
  setState({ selection: u.byPage.get(page) ?? [] });
}

function TextBlock({ title, hint, value, placeholder, rows, onSave }: { title: string; hint: string; value: string; placeholder: string; rows: number; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const dirty = draft !== null && draft !== value;
  return (
    <div style={{ marginBottom: 16 }}>
      <div className="op-section-title" style={{ marginBottom: 4 }}>
        {title}
        {dirty && (
          <span className="op-row" style={{ gap: 4 }}>
            <button className="op-btn compact" style={{ height: 22 }} onClick={() => setDraft(null)}>
              Revert
            </button>
            <button
              className="op-btn primary compact"
              style={{ height: 22 }}
              onClick={() => {
                onSave(draft!);
                setDraft(null);
              }}
            >
              Save
            </button>
          </span>
        )}
      </div>
      <p className="op-label" style={{ margin: '0 2px 6px', lineHeight: 1.5 }}>
        {hint}
      </p>
      <textarea
        className="op-input"
        spellCheck={false}
        rows={rows}
        placeholder={placeholder}
        style={{ width: '100%', fontFamily: 'var(--op-mono)', fontSize: 11, lineHeight: 1.5, resize: 'vertical' }}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setDraft(null);
          if (e.key === 's' && (e.metaKey || e.ctrlKey) && dirty) {
            e.preventDefault();
            onSave(draft!);
            setDraft(null);
          }
        }}
      />
    </div>
  );
}

function ComponentsSection({ doc }: { doc: PaperDocument }) {
  const selection = useEditor((s) => s.selection);
  const pageId = useEditor((s) => s.pageId);
  const [naming, setNaming] = useState<string | null>(null);
  const components = useMemo(() => listComponents(readerOf(doc)), [doc]);
  const selected = selection.length === 1 ? doc.nodes[selection[0]!] : undefined;
  const canSave = !!selected && selected.component !== 'PageRoot';

  const save = async (name: string) => {
    if (!selected) return;
    const r = worldRectOf(selected.id);
    try {
      await command({ type: 'saveComponent', nodeId: selected.id, name, ...(r ? { width: r.width, height: r.height } : {}) });
      toast(`Saved "${name}" to the Components page`);
      setNaming(null);
    } catch {
      /* the session shows the error */
    }
  };
  const insert = async (componentId: string) => {
    const page = pageId ? doc.pages[pageId] : undefined;
    if (!page) return;
    // Into the selected frame; otherwise next to the page's other layers.
    const target = selected && selected.component !== 'PageRoot' && canHaveChildren(selected) && !selected.attrs?.component ? selected.id : page.rootId;
    try {
      const r = await command<{ ids?: string[] }>({ type: 'insertComponent', componentId, parentId: target });
      if (r?.ids?.length) setState({ selection: r.ids });
    } catch {
      /* the session shows the error */
    }
  };

  return (
    <div style={{ marginBottom: 16 }}>
      <div className="op-section-title" style={{ marginBottom: 4 }}>
        Components
        <button className="op-icon-btn small" title={canSave ? 'Save the selected layer as a component' : 'Select one layer to save it as a component'} disabled={!canSave} onClick={() => setNaming(selected?.label ?? '')}>
          <Plus size={13} />
        </button>
      </div>
      {naming !== null && (
        <form
          className="op-row"
          style={{ marginBottom: 6 }}
          onKeyDown={(e) => e.key === 'Escape' && setNaming(null)}
          onSubmit={(e) => {
            e.preventDefault();
            if (naming.trim()) void save(naming.trim());
          }}
        >
          <input className="op-input" autoFocus placeholder="Component name" value={naming} onChange={(e) => setNaming(e.target.value)} />
          <button className="op-btn primary compact" style={{ height: 26 }} type="submit">
            Save
          </button>
          <button className="op-icon-btn small" type="button" title="Cancel (Esc)" aria-label="Cancel" onClick={() => setNaming(null)}>
            <X size={12} />
          </button>
        </form>
      )}
      {components.length === 0 ? (
        <p className="op-label" style={{ margin: '0 2px', lineHeight: 1.5 }}>
          Select a layer and press + to keep it as a component. Copies go into the selected frame.
        </p>
      ) : (
        components.map((c) => (
          <div key={c.id} className="op-row" style={{ height: 30 }}>
            <button
              className="op-truncate"
              style={{ flex: 1, textAlign: 'left', background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer' }}
              title="Show the component"
              onClick={() => {
                showPage(c.pageId);
                setState({ selection: [c.id] });
              }}
            >
              {c.name}
            </button>
            {c.width && c.height && (
              <span className="op-label" style={{ flex: 'none' }}>
                {Math.round(c.width)}×{Math.round(c.height)}
              </span>
            )}
            <button className="op-btn compact" style={{ height: 24 }} title="Insert a copy into the selected frame, or on this page" onClick={() => void insert(c.id)}>
              Insert
            </button>
          </div>
        ))
      )}
    </div>
  );
}

export function DesignPanel() {
  const doc = useEditor((s) => s.doc)!;
  const tokens = doc.tokens ?? [];
  const colors = tokens.filter((t) => t.type === 'color');
  const fonts = tokens.filter((t) => t.type === 'fontFamily');
  const classes = useMemo(() => classUses(doc), [doc.nodes, doc.pages]); // eslint-disable-line react-hooks/exhaustive-deps
  const pageId = useEditor((s) => s.pageId);
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text);
    toast(`Copied ${text}`);
  };

  return (
    <div className="op-scroll" style={{ flex: 1, padding: '8px 10px 24px' }}>
      <div style={{ marginBottom: 16 }}>
        <div className="op-section-title" style={{ marginBottom: 6 }}>
          Colors
          <button className="op-btn compact" style={{ height: 22 }} onClick={() => setState({ leftTab: 'tokens' })}>
            Edit tokens
          </button>
        </div>
        {colors.length ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(52px, 1fr))', gap: 8 }}>
            {colors.map((t) => (
              <button key={t.id} title={`${tokenCssName(t)}: ${t.value} (click to copy var())`} onClick={() => copy(`var(${tokenCssName(t)})`)} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', minWidth: 0 }}>
                <span className="op-swatch" style={{ display: 'block', position: 'relative', width: '100%', height: 36, borderRadius: 6 }}>
                  <span style={{ background: resolveTokenValue(t.value, tokens), borderRadius: 5 }} />
                </span>
                <span className="op-label op-truncate" style={{ display: 'block', marginTop: 3, fontSize: 10 }}>
                  {t.name}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="op-label" style={{ margin: '0 2px' }}>No colour tokens.</p>
        )}
      </div>

      {fonts.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <div className="op-section-title" style={{ marginBottom: 4 }}>
            Fonts
          </div>
          {fonts.map((t) => (
            <div key={t.id} className="op-row" style={{ height: 30, cursor: 'pointer' }} title={`${tokenCssName(t)}: ${t.value}`} onClick={() => copy(`var(${tokenCssName(t)})`)}>
              <span className="op-truncate" style={{ flex: 1, fontFamily: t.value, fontSize: 15 }}>
                {t.name}
              </span>
              <code className="op-label op-truncate" style={{ maxWidth: 110, fontSize: 10 }}>
                {t.value}
              </code>
            </div>
          ))}
        </div>
      )}

      <div style={{ marginBottom: 16 }}>
        <div className="op-section-title" style={{ marginBottom: 4 }}>
          Classes
        </div>
        {classes.length ? (
          classes.map((u) => {
            const here = pageId ? u.byPage.get(pageId)?.length ?? 0 : 0;
            return (
              <div key={u.name} className="op-row" style={{ height: 26, cursor: 'pointer' }} title={`Select the layers with class "${u.name}"`} onClick={() => selectClass(u)}>
                <code className="op-truncate" style={{ flex: 1, fontSize: 11 }}>
                  .{u.name}
                </code>
                <span className="op-label" style={{ flex: 'none' }}>
                  {here && here !== u.total ? `${here} here · ${u.total}` : u.total}
                </span>
              </div>
            );
          })
        ) : (
          <p className="op-label" style={{ margin: '0 2px', lineHeight: 1.5 }}>
            No layer has a class yet. HTML with <code>class="…"</code> keeps its names.
          </p>
        )}
      </div>

      <ComponentsSection doc={doc} />

      <TextBlock
        title="Shared styles"
        hint="Every HTML import in this file reads these rules first. Agents use get_stylesheet / set_stylesheet."
        value={doc.stylesheet ?? ''}
        placeholder={'.title { font-size: 72px; }'}
        rows={8}
        onSave={(css) => void command({ type: 'setStylesheet', css })}
      />
      <TextBlock
        title="Design notes"
        hint="How to use this design system (DESIGN.md). Agents read it with get_design_system before designing."
        value={doc.designNotes ?? ''}
        placeholder={'# Voice\nShort sentences.\n\n# Layout\nOne idea per slide.'}
        rows={8}
        onSave={(text) => void command({ type: 'setDesignNotes', text })}
      />
    </div>
  );
}
