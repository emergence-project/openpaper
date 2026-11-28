import { describe, expect, it } from 'vitest';
import { deckFiles, deckReadingOrder, deckSizeFor, deckSlideIds, parseDeckManifest, parseSlideFile, slideImportHtml } from './deck.ts';

describe('deck format (fork extension)', () => {
  it('reads deck.json', () => {
    const m = parseDeckManifest(JSON.stringify({ v: 5, title: 'T', order: ['a', 'b'], size: '4:3', faces: { x: { family: 'Inter', href: 'h' }, bad: {} }, format: { shared: ['project/deck.css'] } }));
    expect(m.order).toEqual(['a', 'b']);
    expect(m.size).toBe('4:3');
    expect(Object.keys(m.faces)).toEqual(['x']);
    expect(m.shared).toEqual(['project/deck.css']);
    expect(() => parseDeckManifest('{"order":[]}')).toThrow(/no slides/);
    expect(() => parseDeckManifest('{"order":["../x"]}')).toThrow(/valid slide id/);
    expect(() => parseDeckManifest('nope')).toThrow(/valid JSON/);
  });

  it('splits a slide file into section attributes, content and notes', () => {
    const s = parseSlideFile('<section id="a" class="dark" data-transition="fade" style="gap:20px"><h2>T &amp; U</h2>\n<aside>Line one<br>line two</aside>\n</section>', 'a');
    expect(s.attrs).toEqual({ class: 'dark', 'data-transition': 'fade', style: 'gap:20px' });
    expect(s.inner).toBe('<h2>T &amp; U</h2>');
    expect(s.notes).toBe('Line one\nline two');
    // An <aside> that is not the last child is content.
    expect(parseSlideFile('<section id="b"><aside>side</aside><p>x</p></section>', 'b').notes).toBe('');
    expect(() => parseSlideFile('<div></div>', 'c')).toThrow(/no <section>/);
  });

  it('imports a slide as a section at the deck size', () => {
    const html = slideImportHtml({ id: 'a', attrs: { class: 'dark', style: 'gap:20px;width:10px', 'data-transition': 'fade', onclick: 'x' }, inner: '<p>x</p>', notes: '' }, '16:9');
    expect(html).toBe('<section layer-name="a" class="dark" data-transition="fade" style="position:relative;overflow:hidden;gap:20px;width:10px;width:1920px;height:1080px"><p>x</p></section>');
  });

  it('writes deck files', () => {
    const files = deckFiles({
      title: 'T',
      size: '16:9',
      css: '.a{}',
      faces: {},
      slides: [{ id: 'one', html: '<p>x</p>', notes: 'a < b', attrs: { class: 'dark' } }],
      base: { sections: { s0: { start: 'one' }, s1: { start: 'gone' } }, custom: 1 },
      now: '2026-01-01T00:00:00Z',
    });
    const m = JSON.parse(files['project/deck.json']!);
    expect(m.order).toEqual(['one']);
    expect(m.sections).toEqual({ s0: { start: 'one' } });
    expect(m.custom).toBe(1);
    expect(m.size).toBeUndefined();
    expect(files['project/slides/one.html']).toBe('<section id="one" class="dark">\n<p>x</p>\n<aside>a &lt; b</aside>\n</section>\n');
  });

  it('makes slide ids valid and unique', () => {
    expect(deckSlideIds(['Cover', 'Cover', '표지', undefined, 'A b'])).toEqual(['cover', 'cover-2', 's3', 's4', 'a-b']);
  });

  it('orders slides by rows and picks the closest size', () => {
    const at = (x: number, y: number) => ({ x, y, width: 100, height: 50 });
    expect(deckReadingOrder([at(200, 0), at(0, 100), at(0, 5)]).map((b) => `${b.x},${b.y}`)).toEqual(['0,5', '200,0', '0,100']);
    expect(deckSizeFor(1440, 1080)).toBe('4:3');
    expect(deckSizeFor(1920, 1080)).toBe('16:9');
  });
});
