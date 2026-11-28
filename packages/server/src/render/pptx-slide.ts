import type { PptxText } from '@openpaper/core';

/**
 * OpenPaper fork extension: runs inside the render page for PPTX export.
 *
 * Finds the text layers of an artboard that PowerPoint can show as they look (plain fills, no
 * rotation, gradients, outlines, shadows or ellipsis), reads their boxes and runs, and hides them,
 * so the screenshot taken next holds everything else. Text it skips stays in the picture.
 */
export function collectSlideTextScript(boardId: string): { texts: PptxText[]; skipped: number } {
  const board = document.querySelector(`[data-op-id="${CSS.escape(boardId)}"]`) as HTMLElement | null;
  if (!board) return { texts: [], skipped: 0 };
  const br = board.getBoundingClientRect();
  const sx = board.offsetWidth ? br.width / board.offsetWidth : 1;
  const sy = board.offsetHeight ? br.height / board.offsetHeight : 1;

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const colors = new Map<string, { hex: string; alpha: number }>();
  const colorOf = (css: string) => {
    let hit = colors.get(css);
    if (hit) return hit;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    const hex = `#${[r, g, b].map((v) => (v ?? 0).toString(16).padStart(2, '0')).join('')}`;
    hit = { hex, alpha: (a ?? 255) / 255 };
    colors.set(css, hit);
    return hit;
  };
  const px = (v: string) => {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const transformed = (s: CSSStyleDeclaration) => {
    if (!s.transform || s.transform === 'none') return s.rotate !== 'none' && !!s.rotate;
    const m = new DOMMatrix(s.transform);
    return Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3;
  };
  const caseOf = (text: string, s: CSSStyleDeclaration) =>
    s.textTransform === 'uppercase'
      ? text.toUpperCase()
      : s.textTransform === 'lowercase'
        ? text.toLowerCase()
        : s.textTransform === 'capitalize'
          ? text.replace(/(^|\s)(\S)/g, (_m, a: string, b: string) => a + b.toUpperCase())
          : text;

  const texts: PptxText[] = [];
  const hide: HTMLElement[] = [];
  let skipped = 0;
  for (const el of Array.from(board.querySelectorAll<HTMLElement>('div[data-op-id]'))) {
    // Text layers: only text, spans and line breaks inside.
    if (!el.textContent?.trim()) continue;
    if (Array.from(el.children).some((c) => c.tagName !== 'SPAN' && c.tagName !== 'BR')) continue;
    if (el.querySelector('[data-op-id]')) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;

    // Effective opacity, and anything on the way up that PowerPoint text can't show.
    let opacity = 1;
    let plain = !s.writingMode.startsWith('vertical') && s.textOverflow !== 'ellipsis';
    for (let at: HTMLElement | null = el; at && plain; at = at === board ? null : at.parentElement) {
      const as = getComputedStyle(at);
      opacity *= Number(as.opacity) || 0;
      if (transformed(as) || (as.filter && as.filter !== 'none') || (as.mixBlendMode && as.mixBlendMode !== 'normal')) plain = false;
    }
    const styled = [el, ...Array.from(el.querySelectorAll<HTMLElement>('span'))].map((x) => getComputedStyle(x));
    for (const ss of styled) {
      const clip = ss.backgroundClip || ss.getPropertyValue('-webkit-background-clip');
      if (clip === 'text' || (ss.textShadow && ss.textShadow !== 'none') || px(ss.getPropertyValue('-webkit-text-stroke-width')) > 0) plain = false;
      const fill = ss.getPropertyValue('-webkit-text-fill-color');
      if (fill && fill !== ss.color && colorOf(fill).alpha === 0) plain = false;
      // A background on a run (highlight) belongs to the picture; a background on the layer is fine (it stays in it).
      if (ss !== s && colorOf(ss.backgroundColor).alpha > 0) plain = false;
    }
    if (!plain || opacity <= 0) {
      if (opacity > 0) skipped++;
      continue;
    }

    // Runs, split into paragraphs at line breaks.
    const paragraphs: PptxText['paragraphs'] = [[]];
    const pre = /^(pre|pre-wrap|pre-line|break-spaces)$/.test(s.whiteSpace);
    const add = (text: string, ss: CSSStyleDeclaration) => {
      const c = colorOf(ss.color);
      const parts = pre ? text.split('\n') : [text.replace(/\s+/g, ' ')];
      parts.forEach((part, i) => {
        if (i > 0) paragraphs.push([]);
        if (!part) return;
        const va = ss.verticalAlign;
        paragraphs[paragraphs.length - 1]!.push({
          text: caseOf(part, ss),
          font: ss.fontFamily.split(',')[0]!.trim().replace(/^["']|["']$/g, ''),
          size: px(ss.fontSize),
          bold: Number(ss.fontWeight) >= 600,
          italic: ss.fontStyle === 'italic' || ss.fontStyle.startsWith('oblique'),
          underline: ss.textDecorationLine.includes('underline'),
          strike: ss.textDecorationLine.includes('line-through'),
          color: c.hex,
          alpha: c.alpha * opacity,
          ...(va === 'super' ? { baseline: 30 } : va === 'sub' ? { baseline: -25 } : {}),
          ...(px(ss.letterSpacing) ? { letterSpacing: px(ss.letterSpacing) } : {}),
        });
      });
    };
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) add(node.textContent ?? '', s);
      else if (node instanceof HTMLBRElement) paragraphs.push([]);
      else if (node instanceof HTMLElement) {
        const ss = getComputedStyle(node);
        for (const inner of Array.from(node.childNodes)) {
          if (inner instanceof HTMLBRElement) paragraphs.push([]);
          else add(inner.textContent ?? '', ss);
        }
      }
    }
    // Collapsed white space at the ends of the layer.
    if (!pre) {
      const firstRun = paragraphs[0]?.[0];
      if (firstRun) firstRun.text = firstRun.text.replace(/^\s+/, '');
      const lastPara = paragraphs[paragraphs.length - 1];
      const lastRun = lastPara?.[lastPara.length - 1];
      if (lastRun) lastRun.text = lastRun.text.replace(/\s+$/, '');
    }

    // The text's own box: the content box across, the lines' extent down.
    const range = document.createRange();
    range.selectNodeContents(el);
    const rr = range.getBoundingClientRect();
    // Lines by height (raised runs like footnote marks have their own boxes, so tops don't count lines).
    const lineBox = s.lineHeight !== 'normal' ? px(s.lineHeight) : px(s.fontSize) * 1.25;
    const left = r.left + (px(s.borderLeftWidth) + px(s.paddingLeft)) * sx;
    const right = r.right - (px(s.borderRightWidth) + px(s.paddingRight)) * sx;
    const align = s.textAlign === 'center' ? 'center' : s.textAlign === 'right' || s.textAlign === 'end' ? 'right' : s.textAlign === 'justify' ? 'justify' : 'left';
    texts.push({
      x: (left - br.left) / sx,
      y: ((rr.height ? rr.top : r.top) - br.top) / sy,
      width: Math.max(1, (right - left) / sx),
      height: Math.max(1, (rr.height || r.height) / sy),
      align,
      ...(s.lineHeight !== 'normal' ? { lineHeight: px(s.lineHeight) } : {}),
      singleLine: rr.height / sy < lineBox * 1.5 && paragraphs.length === 1,
      paragraphs,
    });
    hide.push(el);
  }
  for (const el of hide) el.style.visibility = 'hidden';
  return { texts, skipped };
}
