import { describe, expect, it } from 'vitest';
import { importHtml, collectImageUrls, type ImportedNode } from './import.ts';
import { createDocument, createSubtree, generateJsx, identityUrls, insertImported, nodesToHtml, readerOf, renderNodeHtml, setTextRuns, Transaction } from '../index.ts';

const brief = (n: ImportedNode): unknown => ({
  c: n.component,
  ...(n.label !== n.component ? { label: n.label } : {}),
  ...(n.textValue !== undefined ? { text: n.textValue } : {}),
  ...(n.cloneOf ? { cloneOf: n.cloneOf } : {}),
  ...(n.children.length ? { children: n.children.map(brief) } : {}),
});

describe('importHtml', () => {
  it('turns a card into a frame with Text children carrying the typography', () => {
    const { roots } = importHtml(
      `<div style="display:flex; flex-direction:column; gap:8px; padding:24px; background-color:#fff; font-family: Inter">
         <h2 style="font-size:20px; font-weight:600; color:#111">Weekly summary</h2>
         <p style="color:#666">Details</p>
       </div>`
    );
    expect(roots.map(brief)).toEqual([{ c: 'Frame', children: [{ c: 'Text', text: 'Weekly summary' }, { c: 'Text', text: 'Details' }] }]);
    const card = roots[0]!;
    expect(card.styles).toEqual({ display: 'flex', flexDirection: 'column', gap: '8px', padding: '24px', backgroundColor: '#fff' });
    expect(card.children[0]!.styles).toMatchObject({ fontSize: '20px', fontWeight: '600', color: '#111', fontFamily: 'Inter' });
    expect(card.children[1]!.styles).toMatchObject({ fontSize: '16px', color: '#666', fontFamily: 'Inter' });
  });

  it('gives boxed elements (buttons) a separate Text child', () => {
    const { roots } = importHtml('<button style="padding:8px 16px; background:blue; color:white; font-size:14px">Sign up</button>');
    expect(roots.map(brief)).toEqual([{ c: 'Frame', label: 'Button', children: [{ c: 'Text', text: 'Sign up' }] }]);
    expect(roots[0]!.labelIsModified).toBe(true);
    expect(roots[0]!.styles.color).toBeUndefined();
    expect(roots[0]!.styles.fontSize).toBeUndefined();
    expect(roots[0]!.children[0]!.styles).toMatchObject({ color: 'white', fontSize: '14px' });
  });

  it('flattens inline formatting into one Text node', () => {
    const { roots } = importHtml('<p style="font-size:18px">Hello <b>World</b> and <span style="color:red">red</span></p>');
    expect(roots.map(brief)).toEqual([{ c: 'Text', text: 'Hello World and red' }]);
  });

  it('keeps flex children as separate Text nodes', () => {
    const { roots } = importHtml('<div style="display:flex">Hello <b>World</b></div>');
    expect(roots.map(brief)).toEqual([{ c: 'Frame', children: [{ c: 'Text', text: 'Hello' }, { c: 'Text', text: 'World' }] }]);
  });

  it('detects freeform containers from absolutely positioned children', () => {
    const { roots } = importHtml(
      '<div style="position:relative; width:200px; height:100px"><div style="position:absolute; left:10px; top:20px; width:50px; height:50px; background:red"></div></div>'
    );
    const outer = roots[0]!;
    expect(outer.styles.display).toBe('*');
    expect(outer.children[0]!.styles).toMatchObject({ left: '10px', top: '20px', width: '50px' });
    expect(outer.children[0]!.styles.position).toBeUndefined();
  });

  it('imports <img> as a Rectangle with an image fill sized from intrinsic dimensions', () => {
    const { roots } = importHtml('<img src="https://example.com/photo.png" style="width:100px">', {
      resolveImage: () => ({ url: '/media/abc.png', width: 200, height: 100 }),
    });
    expect(roots[0]!.component).toBe('Rectangle');
    expect(roots[0]!.styles).toMatchObject({
      width: '100px',
      backgroundImage: 'url("/media/abc.png")',
      backgroundSize: '100% 100%',
      aspectRatio: '2 / 1',
    });
    expect(roots[0]!.styles.height).toBeUndefined();
    expect(collectImageUrls('<img src="a.png"><div style="background-image:url(b.jpg)"></div>')).toEqual(['a.png', 'b.jpg']);
  });

  it('imports inline SVG with its markup', () => {
    const { roots } = importHtml('<svg width="24" height="24" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="currentColor"/></svg>');
    expect(roots[0]!.component).toBe('SVG');
    expect(roots[0]!.svg).toContain('<path d="M0 0h24v24H0z" fill="currentColor"/>');
    expect(roots[0]!.svg).toContain('viewBox="0 0 24 24"');
    expect(roots[0]!.styles.display).toBe('inline-block');
  });

  it('supports self-closing x-paper-clone without swallowing siblings', () => {
    const { roots } = importHtml('<div style="display:flex"><x-paper-clone node-id="1-0" style="width: 200px" /><div style="width:4px">Next</div></div>', {
      nodeExists: (id) => id === '1-0',
    });
    expect(roots.map(brief)).toEqual([{ c: 'Frame', children: [{ c: 'Frame', cloneOf: '1-0' }, { c: 'Text', text: 'Next' }] }]);
    expect(roots[0]!.children[0]!.styles).toEqual({ width: '200px' });
  });

  it('prunes empty nodes and ignores head-only content', () => {
    const { roots } = importHtml('<style>.a{}</style><script>alert(1)</script><div></div><div style="width:10px"></div>');
    expect(roots).toHaveLength(1);
    expect(roots[0]!.styles).toEqual({ width: '10px' });
  });

  it('handles whitespace, <pre> and <br>', () => {
    expect(importHtml('<div>\n   Hello   world  \n</div>').roots.map(brief)).toEqual([{ c: 'Text', text: 'Hello world' }]);
    expect(importHtml('<pre style="font-family:monospace">line1\n  line2</pre>').roots[0]!.textValue).toBe('line1\n  line2');
    expect(importHtml('<p>Line one<br>Line two</p>').roots[0]!.textValue).toBe('Line one\nLine two');
  });

  it('honors hidden, layer-name and locked attributes', () => {
    const { roots } = importHtml('<div hidden style="width:10px"></div><div layer-name="Hero" data-paper-locked style="padding:4px">x</div>');
    expect(roots[0]!.isVisible).toBe(false);
    expect(roots[1]!.label).toBe('Hero');
    expect(roots[1]!.labelIsModified).toBe(true);
    expect(roots[1]!.isLocked).toBe(true);
  });

  it('turns inputs into a frame with placeholder text', () => {
    const { roots } = importHtml('<input placeholder="Email" style="padding:8px; border:1px solid #ccc; width: 240px">');
    expect(roots.map(brief)).toEqual([{ c: 'Frame', label: 'Input', children: [{ c: 'Text', text: 'Email' }] }]);
    expect(roots[0]!.children[0]!.styles.opacity).toBe('0.5');
  });

  it('re-parents absolute elements to their containing block', () => {
    const { roots } = importHtml(
      '<div style="position:relative; display:flex; width:300px"><div style="display:flex"><span style="position:absolute; top:0; right:0; width:8px; height:8px; background:red"></span><div style="width:20px; height:20px; background:blue"></div></div></div>'
    );
    const outer = roots[0]!;
    // The badge moved up to the positioned ancestor, after the branch that contained it.
    expect(outer.children).toHaveLength(2);
    expect(outer.children[1]!.styles).toMatchObject({ position: 'absolute', right: '0', top: '0' });
  });
});

describe('rich text runs', () => {
  const textOf = (html: string) => importHtml(html).roots[0]!;

  it('keeps a styled span as a run inside one Text node', () => {
    const t = textOf('<p style="font-size:14px">Made with <span style="color:#ff3e3e;font-weight:700">love</span> by Arshit</p>');
    expect(t.component).toBe('Text');
    expect(t.children).toEqual([]);
    expect(t.textValue).toBe('Made with love by Arshit');
    expect(t.styles).toMatchObject({ fontSize: '14px', color: '#000000' });
    expect(t.textRuns).toEqual([{ text: 'Made with ' }, { text: 'love', styles: { color: '#ff3e3e', fontWeight: '700' } }, { text: ' by Arshit' }]);
  });

  it('gives plain paragraphs no runs', () => {
    for (const html of ['<p style="font-size:18px; color:#111">Just words</p>', '<p>One <span>Two</span> three</p>', '<p style="color:#111">a <span style="color:#111111">b</span></p>']) {
      expect(textOf(html).textRuns).toBeUndefined();
    }
    const t = textOf('<p style="color:#666"><span style="color:red">all</span> <span style="color:red">red</span></p>');
    expect(t.textRuns).toBeUndefined();
    expect(t.styles.color).toBe('red');
  });

  it('collapses whitespace across run boundaries exactly like plain text', () => {
    expect(textOf('<p>Hello <b>World</b></p>').textRuns).toEqual([{ text: 'Hello ' }, { text: 'World', styles: { fontWeight: '700' } }]);
    const t = textOf('<p>\n  Hello  <b>  World </b>  again\n</p>');
    expect(t.textValue).toBe('Hello World again');
    expect(t.textRuns).toEqual([{ text: 'Hello ' }, { text: 'World ', styles: { fontWeight: '700' } }, { text: 'again' }]);
    expect(textOf('<pre>  a <i>b</i>\n  c</pre>').textRuns).toEqual([{ text: '  a ' }, { text: 'b', styles: { fontStyle: 'italic' } }, { text: '\n  c' }]);
    expect(textOf('<p>one<br><u>two</u></p>').textRuns).toEqual([{ text: 'one\n' }, { text: 'two', styles: { textDecoration: 'underline' } }]);
  });

  it('applies tag defaults and adds up nested decorations', () => {
    const t = textOf('<p>a <a style="text-decoration:underline; text-underline-offset:2px">link <s>gone</s></a> <code>x()</code> <mark>hi</mark></p>');
    expect(t.textRuns).toEqual([
      { text: 'a ' },
      { text: 'link ', styles: { textDecoration: 'underline', textUnderlineOffset: '2px' } },
      { text: 'gone', styles: { textDecoration: 'underline line-through', textUnderlineOffset: '2px' } },
      { text: ' ' },
      { text: 'x()', styles: { fontFamily: 'monospace' } },
      { text: ' ' },
      { text: 'hi', styles: { backgroundColor: '#ffff00' } },
    ]);
  });

  it('keeps runs on the text child of boxed elements', () => {
    const button = textOf('<button style="padding:8px 16px; background:blue; color:white">Go <b>now</b></button>');
    expect(button.component).toBe('Frame');
    expect(button.children[0]!.textRuns).toEqual([{ text: 'Go ' }, { text: 'now', styles: { fontWeight: '700' } }]);
  });

  function inserted(html: string) {
    const doc = createDocument({ name: 'Runs' });
    const rootId = doc.pages[doc.pageList[0]!.id]!.rootId;
    const tx = new Transaction(doc);
    const { topLevelIds } = insertImported(tx, importHtml(html).roots, rootId, 'insert-children');
    return { reader: readerOf(tx.commit().doc), id: topLevelIds[0]! };
  }

  it('round-trips through HTML export (copy/paste)', () => {
    const { reader, id } = inserted('<p style="font-size:14px; color: var(--ink)">Made with <span style="color:var(--color-accent);font-weight:700">love</span> by <i>Arshit</i></p>');
    const node = reader.getNode(id)!;
    const html = nodesToHtml(reader, [id]);
    expect(html).toContain('<span style="color: var(--color-accent); font-weight: 700;">love</span>');
    const again = importHtml(html).roots[0]!;
    expect(again.textValue).toBe(node.textValue);
    expect(again.textRuns).toEqual(node.textRuns);
    // A lone styled part still comes back as one text layer.
    const { reader: r2, id: id2 } = inserted('<p>x <mark>all</mark></p>');
    expect(importHtml(nodesToHtml(r2, [id2])).roots[0]!.textRuns).toEqual(r2.getNode(id2)!.textRuns);
  });

  it('keeps line breaks of text set without white-space through a paste', () => {
    const doc = createDocument({ name: 'Breaks' });
    const rootId = doc.pages[doc.pageList[0]!.id]!.rootId;
    const tx = new Transaction(doc);
    const plain = createSubtree(tx, rootId, { component: 'Text', textValue: 'one\ntwo', styles: { fontSize: '16px' } });
    const rich = createSubtree(tx, rootId, { component: 'Text', textValue: 'x', styles: { fontSize: '16px' } });
    setTextRuns(tx, rich.id, [{ text: 'bold', styles: { fontWeight: '700' } }, { text: ' line\nnext' }]);
    const reader = readerOf(tx.commit().doc);
    expect(importHtml(nodesToHtml(reader, [plain.id])).roots[0]!.textValue).toBe('one\ntwo');
    const again = importHtml(nodesToHtml(reader, [rich.id])).roots[0]!;
    expect(again.textValue).toBe('bold line\nnext');
    expect(again.textRuns).toEqual(reader.getNode(rich.id)!.textRuns);
  });

  it('renders runs as spans in static HTML and JSX', async () => {
    const { reader, id } = inserted('<p style="font-size:14px; white-space:pre-wrap">Read the <a style="font-weight:600; color:var(--link)">docs</a>  first</p>');
    const node = reader.getNode(id)!;
    expect(renderNodeHtml(reader, node, identityUrls)).toContain('>Read the <span style="color: var(--link); font-weight: 600;">docs</span>  first</div>');
    const jsx = await generateJsx(reader, id, { format: 'inline-styles', includeNodeIds: false, includeRootPositioning: false });
    expect(jsx).toContain("Read the <span style={{ color: 'var(--link)', fontWeight: 600 }}>docs</span>{'  '}first");
  });
});

describe('shared stylesheet and class names (fork extension)', () => {
  it('reads the shared stylesheet before the snippet and keeps class names', () => {
    const r = importHtml('<div class="card  big"><p class="title">Hi</p></div>', { sharedCss: '.card { padding: 24px } .title { font-size: 48px }' });
    const card = r.roots[0]!;
    expect(card.styles.padding).toBe('24px');
    expect(card.attrs).toEqual({ class: 'card big' });
    const title = card.children[0]!;
    expect(title.styles.fontSize).toBe('48px');
    expect(title.attrs?.class).toBe('title');
  });

  it("lets the snippet's own <style> and inline styles win over the shared sheet", () => {
    const r = importHtml('<style>.card { padding: 8px }</style><p class="card" style="color: red">Hi</p>', { sharedCss: '.card { padding: 24px; color: blue }' });
    expect(r.roots[0]!.styles.padding).toBe('8px');
    expect(r.roots[0]!.children[0]!.styles.color).toBe('red');
  });

  it('cannot close the injected <style> early', () => {
    const r = importHtml('<div class="a">x</div>', { sharedCss: '.a { color: red } </style><div>injected</div>' });
    expect(JSON.stringify(r.roots)).not.toContain('injected');
  });
});

describe('tables become grids (fork extension)', () => {
  it('places cells by row and column, with spans', () => {
    const r = importHtml(`<table style="width:600px;border-collapse:collapse">
      <thead><tr style="background:#eee"><th style="padding:4px">Name</th><th style="padding:4px" colspan="2">Score</th></tr></thead>
      <tbody>
        <tr><td style="padding:4px" rowspan="2">A</td><td style="padding:4px">1</td><td style="padding:4px">2</td></tr>
        <tr><td style="padding:4px">3</td><td style="padding:4px">4</td></tr>
      </tbody></table>`);
    const grid = r.roots[0]!;
    expect(grid.styles.display).toBe('grid');
    expect(grid.styles.gridTemplateColumns).toBe('auto auto auto');
    expect(grid.styles.borderCollapse).toBeUndefined();
    const cells = grid.children;
    expect(cells.map((c) => c.label)).toEqual(['Header 1-1', 'Header 1-2', 'Cell 2-1', 'Cell 2-2', 'Cell 2-3', 'Cell 3-2', 'Cell 3-3']);
    expect(cells[1]!.styles.gridColumn).toBe('2 / span 2');
    expect(cells[2]!.styles.gridRow).toBe('2 / span 2');
    // Row 3 starts at column 2: the rowspan above holds column 1.
    expect(cells[5]!.styles.gridColumn).toBe('2');
    // The row's background reaches its cells; header cells are bold.
    expect(cells[0]!.styles.background).toBe('#eee');
  });

  it('takes column widths from <col> and border-spacing as the gap', () => {
    const r = importHtml('<table style="border-spacing:8px 4px"><colgroup><col style="width:120px"><col width="30%"></colgroup><tr><td>a</td><td>b</td></tr></table>');
    const grid = r.roots[0]!;
    expect(grid.styles.gridTemplateColumns).toBe('120px 30%');
    expect(grid.styles.columnGap).toBe('8px');
    expect(grid.styles.rowGap).toBe('4px');
  });

  it('keeps a caption above the cells, across all columns', () => {
    const r = importHtml('<table><caption>Results</caption><tr><td>a</td><td>b</td></tr></table>');
    const [caption, a] = r.roots[0]!.children;
    expect(caption!.textValue).toBe('Results');
    expect(caption!.styles.gridColumn).toBe('1 / -1');
    expect(a!.styles.gridRow).toBe('2');
  });
});

describe('superscript and subscript (fork extension)', () => {
  it('keeps <sup> and <sub> as raised and lowered runs', () => {
    const t = importHtml('<p style="font-size:20px">H<sub>2</sub>O and mc<sup style="color:red">2</sup></p>').roots[0]!;
    expect(t.component).toBe('Text');
    expect(t.textValue).toBe('H2O and mc2');
    expect(t.textRuns).toEqual([
      { text: 'H' },
      { text: '2', styles: { verticalAlign: 'sub', fontSize: 'smaller' } },
      { text: 'O and mc' },
      { text: '2', styles: { verticalAlign: 'super', fontSize: 'smaller', color: 'red' } },
    ]);
  });

  it('keeps vertical-align from a class on a span (footnote marks)', () => {
    const t = importHtml('<style>.ref { font-size: 0.7em; vertical-align: super }</style><p>능력<span class="ref">1</span></p>').roots[0]!;
    expect(t.textRuns?.[1]).toEqual({ text: '1', styles: { fontSize: '0.7em', verticalAlign: 'super' } });
  });

  it('round-trips through HTML export', () => {
    const doc = createDocument({ name: 'Sup' });
    const rootId = doc.pages[doc.pageList[0]!.id]!.rootId;
    const tx = new Transaction(doc);
    const { topLevelIds } = insertImported(tx, importHtml('<p>E = mc<sup>2</sup></p>').roots, rootId, 'insert-children');
    const reader = readerOf(tx.commit().doc);
    const again = importHtml(nodesToHtml(reader, topLevelIds)).roots[0]!;
    expect(again.textRuns?.[1]?.styles?.verticalAlign).toBe('super');
  });
});

describe('list markers (fork extension)', () => {
  const markers = (n: ImportedNode): string[] => [
    ...(n.label === 'Marker' ? [n.textValue ?? n.children[0]?.textValue ?? '?'] : []),
    ...n.children.flatMap(markers),
  ];

  it('draws bullets and numbers as marker layers next to the item text', () => {
    const r = importHtml('<ul style="font-size:20px"><li>One</li><li>Two<ul><li>Inner</li></ul></li></ul><ol start="3"><li>c</li><li value="9">i</li><li>j</li></ol>');
    // Absolute layers come after the flow ones, so a nested list's marker is listed before its item's.
    expect(r.roots.flatMap(markers)).toEqual(['•', '◦', '•', '3.', '9.', '10.']);
    const item = r.roots[0]!.children[0]!;
    expect(item.styles.display).toBe('flex');
    expect(item.styles.flexDirection ?? 'row').toBe('row');
    expect(item.children.map((c) => c.label).sort()).toEqual(['Item', 'Marker']);
  });

  it('follows list-style-type from the list or a stylesheet, and none keeps the item plain', () => {
    const r = importHtml('<style>.r { list-style-type: upper-roman } .plain { list-style: none }</style><ol class="r"><li>a</li><li>b</li><li>c</li><li>d</li></ol><ol style="list-style-type:lower-alpha" reversed><li>x</li><li>y</li></ol><ul class="plain"><li>p</li></ul>');
    expect(r.roots.flatMap(markers)).toEqual(['I.', 'II.', 'III.', 'IV.', 'b.', 'a.']);
  });

  it('leaves items restyled as flex rows alone', () => {
    const r = importHtml('<ul><li style="display:flex;gap:8px"><span>a</span><span>b</span></li></ul>');
    expect(r.roots.flatMap(markers)).toEqual([]);
  });
});
