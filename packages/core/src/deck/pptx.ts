import { strToU8, zipSync, type Zippable } from 'fflate';

/**
 * OpenPaper fork extension: PowerPoint (.pptx) files.
 *
 * Each slide is a picture of the artboard (everything but its text) with the text on top as
 * PowerPoint text boxes, so the slide looks like the canvas and its words stay editable. The server
 * measures and renders the slides; this file only writes the Office Open XML package.
 */

export interface PptxRun {
  text: string;
  /** First font family. */
  font?: string;
  /** CSS pixels. */
  size: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** #rrggbb */
  color?: string;
  /** 0–1 */
  alpha?: number;
  /** Raised or lowered (sup / sub), in percent of the font size. */
  baseline?: number;
  /** CSS pixels. */
  letterSpacing?: number;
}

export interface PptxText {
  /** Box in artboard pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  /** CSS pixels (line box height). */
  lineHeight?: number;
  /** One line in the browser: PowerPoint does not wrap it either. */
  singleLine?: boolean;
  /** Paragraphs, each a list of runs. */
  paragraphs: PptxRun[][];
}

export interface PptxSlide {
  /** Artboard size in pixels. */
  width: number;
  height: number;
  /** The slide picture (PNG). Omitted: a blank slide with only the text. */
  image?: Uint8Array;
  texts: PptxText[];
  notes?: string;
  name?: string;
}

export interface PptxOptions {
  title?: string;
  /** Slide width in EMU (default 13.333 in, PowerPoint's widescreen size). */
  slideWidthEmu?: number;
}

const WIDE = 12_192_000;
const PX_EMU = 9525;
const MIN_SIDE = 914_400;
const MAX_SIDE = 51_206_400;

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // XML 1.0 forbids most control characters.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

function rels(items: Array<{ id: string; type: string; target: string }>): string {
  return `${XML}<Relationships xmlns="${PKG_REL}">${items.map((r) => `<Relationship Id="${r.id}" Type="${REL}/${r.type}" Target="${r.target}"/>`).join('')}</Relationships>`;
}

const THEME = `${XML}<a:theme xmlns:a="${NS_A}" name="OpenPaper"><a:themeElements><a:clrScheme name="OpenPaper"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="2F5D8A"/></a:accent1><a:accent2><a:srgbClr val="9A5A17"/></a:accent2><a:accent3><a:srgbClr val="2E6B57"/></a:accent3><a:accent4><a:srgbClr val="5A4F9A"/></a:accent4><a:accent5><a:srgbClr val="B03A2E"/></a:accent5><a:accent6><a:srgbClr val="6B7280"/></a:accent6><a:hlink><a:srgbClr val="2F5D8A"/></a:hlink><a:folHlink><a:srgbClr val="5A4F9A"/></a:folHlink></a:clrScheme><a:fontScheme name="OpenPaper"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="OpenPaper"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const CLR_MAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
const EMPTY_TREE = `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>`;

const MASTER = `${XML}<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">${EMPTY_TREE.replace('<p:cSld>', '<p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>')}<p:clrMap ${CLR_MAP}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`;
const LAYOUT = `${XML}<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="blank" preserve="1">${EMPTY_TREE.replace('<p:cSld>', '<p:cSld name="Blank">')}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const NOTES_MASTER = `${XML}<p:notesMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">${EMPTY_TREE}<p:clrMap ${CLR_MAP}/></p:notesMaster>`;

function emu(px: number, scale: number): number {
  return Math.max(0, Math.round(px * PX_EMU * scale));
}

function runXml(r: PptxRun, scale: number): string {
  // Points: px × 0.75, scaled like the slide; PowerPoint wants hundredths, at least 1 pt.
  const sz = Math.max(100, Math.min(400_000, Math.round(r.size * 0.75 * scale * 100)));
  const attrs = [
    `lang="en-US"`,
    `sz="${sz}"`,
    r.bold ? 'b="1"' : 'b="0"',
    r.italic ? 'i="1"' : '',
    r.underline ? 'u="sng"' : '',
    r.strike ? 'strike="sngStrike"' : '',
    r.baseline ? `baseline="${Math.round(r.baseline * 1000)}"` : '',
    r.letterSpacing ? `spc="${Math.round(r.letterSpacing * 0.75 * scale * 100)}"` : '',
    'dirty="0"',
  ]
    .filter(Boolean)
    .join(' ');
  const alpha = r.alpha !== undefined && r.alpha < 1 ? `<a:alpha val="${Math.round(Math.max(0, r.alpha) * 100_000)}"/>` : '';
  const fill = r.color ? `<a:solidFill><a:srgbClr val="${r.color.replace('#', '').toUpperCase()}">${alpha}</a:srgbClr></a:solidFill>` : '';
  const font = r.font ? `<a:latin typeface="${esc(r.font)}"/><a:ea typeface="${esc(r.font)}"/><a:cs typeface="${esc(r.font)}"/>` : '';
  return `<a:r><a:rPr ${attrs}>${fill}${font}</a:rPr><a:t>${esc(r.text)}</a:t></a:r>`;
}

const ALIGN = { left: 'l', center: 'ctr', right: 'r', justify: 'just' } as const;

function textXml(t: PptxText, id: number, scale: number): string {
  const align = t.align && t.align !== 'left' ? ` algn="${ALIGN[t.align]}"` : '';
  const spacing = t.lineHeight ? `<a:lnSpc><a:spcPts val="${Math.max(100, Math.round(t.lineHeight * 0.75 * scale * 100))}"/></a:lnSpc>` : '';
  const paras = t.paragraphs
    .map((runs) => {
      const last = runs[runs.length - 1];
      const end = last ? `<a:endParaRPr lang="en-US" sz="${Math.max(100, Math.round(last.size * 0.75 * scale * 100))}" dirty="0"/>` : '';
      return `<a:p><a:pPr${align}>${spacing}</a:pPr>${runs.filter((r) => r.text).map((r) => runXml(r, scale)).join('')}${end}</a:p>`;
    })
    .join('');
  // A little wider than the browser's box: PowerPoint's text measures differently and would wrap early.
  const extra = t.singleLine ? Math.max(8, t.width * 0.08) : Math.max(4, t.width * 0.02);
  const x = t.align === 'center' ? t.x - extra / 2 : t.align === 'right' ? t.x - extra : t.x;
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x, scale)}" y="${emu(t.y, scale)}"/><a:ext cx="${emu(t.width + extra, scale)}" cy="${emu(t.height, scale)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="${t.singleLine ? 'none' : 'square'}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}

function slideXml(s: PptxSlide, scale: number): string {
  let id = 2;
  const pic = s.image
    ? `<p:pic><p:nvPicPr><p:cNvPr id="${id++}" name="Slide picture" descr="${esc(s.name ?? 'Slide')}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(s.width, scale)}" cy="${emu(s.height, scale)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
    : '';
  const texts = s.texts.map((t) => textXml(t, id++, scale)).join('');
  return `${XML}<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">${EMPTY_TREE.replace('<p:grpSpPr/>', `<p:grpSpPr/>${pic}${texts}`).replace('<p:cSld>', s.name ? `<p:cSld name="${esc(s.name)}">` : '<p:cSld>')}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

function notesXml(text: string): string {
  const paras = text
    .split(/\r?\n/)
    .map((line) => `<a:p>${line ? `<a:r><a:rPr lang="en-US" dirty="0"/><a:t>${esc(line)}</a:t></a:r>` : ''}</a:p>`)
    .join('');
  const tree = `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp></p:spTree></p:cSld>`;
  return `${XML}<p:notes xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">${tree}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

/** Slide size in EMU for slides of `width`×`height` pixels, and the px → EMU scale. */
export function pptxSlideSize(width: number, height: number, slideWidthEmu = WIDE): { cx: number; cy: number; scale: number } {
  let scale = slideWidthEmu / (width * PX_EMU);
  let cy = Math.round(height * PX_EMU * scale);
  if (cy > MAX_SIDE) scale *= MAX_SIDE / cy;
  if (cy < MIN_SIDE) scale *= MIN_SIDE / cy;
  cy = Math.round(height * PX_EMU * scale);
  return { cx: Math.round(width * PX_EMU * scale), cy, scale };
}

/** The .pptx file for these slides. Slide size follows the first slide; others are scaled to its width. */
export function buildPptx(slides: PptxSlide[], opts: PptxOptions = {}): Uint8Array {
  if (!slides.length) throw new Error('No slides to write');
  const first = slides[0]!;
  const size = pptxSlideSize(first.width, first.height, opts.slideWidthEmu);
  const hasNotes = slides.some((s) => s.notes?.trim());
  const files: Zippable = {};
  const put = (path: string, text: string) => (files[path] = strToU8(text));

  const overrides: string[] = [
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
  ];
  if (hasNotes) {
    overrides.push('<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>');
    overrides.push('<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>');
  }

  const presRels = [
    { id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' },
    { id: 'rId2', type: 'theme', target: 'theme/theme1.xml' },
  ];
  if (hasNotes) presRels.push({ id: 'rId3', type: 'notesMaster', target: 'notesMasters/notesMaster1.xml' });
  const slideIds: string[] = [];

  slides.forEach((s, i) => {
    const n = i + 1;
    // Every slide uses the first slide's scale, so text sizes stay the same across slides.
    const scale = size.cx / (s.width * PX_EMU);
    put(`ppt/slides/slide${n}.xml`, slideXml(s, scale));
    overrides.push(`<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
    const r = [{ id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }];
    if (s.image) {
      files[`ppt/media/slide${n}.png`] = s.image;
      r.push({ id: 'rId2', type: 'image', target: `../media/slide${n}.png` });
    }
    if (s.notes?.trim()) {
      r.push({ id: 'rId3', type: 'notesSlide', target: `../notesSlides/notesSlide${n}.xml` });
      put(`ppt/notesSlides/notesSlide${n}.xml`, notesXml(s.notes));
      put(
        `ppt/notesSlides/_rels/notesSlide${n}.xml.rels`,
        rels([
          { id: 'rId1', type: 'notesMaster', target: '../notesMasters/notesMaster1.xml' },
          { id: 'rId2', type: 'slide', target: `../slides/slide${n}.xml` },
        ])
      );
      overrides.push(`<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
    }
    put(`ppt/slides/_rels/slide${n}.xml.rels`, rels(r));
    const rid = `rId${100 + n}`;
    presRels.push({ id: rid, type: 'slide', target: `slides/slide${n}.xml` });
    slideIds.push(`<p:sldId id="${255 + n}" r:id="${rid}"/>`);
  });

  put(
    '[Content_Types].xml',
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${overrides.join('')}</Types>`
  );
  put(
    '_rels/.rels',
    rels([
      { id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml' },
      { id: 'rId2', type: 'metadata/core-properties', target: 'docProps/core.xml' },
      { id: 'rId3', type: 'extended-properties', target: 'docProps/app.xml' },
    ]).replace(`${REL}/metadata/core-properties`, 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties')
  );
  put(
    'docProps/core.xml',
    `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(opts.title ?? 'Slides')}</dc:title><dc:creator>OpenPaper</dc:creator></cp:coreProperties>`
  );
  put(
    'docProps/app.xml',
    `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>OpenPaper</Application><Slides>${slides.length}</Slides></Properties>`
  );
  put(
    'ppt/presentation.xml',
    `${XML}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${hasNotes ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst>' : ''}<p:sldIdLst>${slideIds.join('')}</p:sldIdLst><p:sldSz cx="${size.cx}" cy="${size.cy}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle/></p:presentation>`
  );
  put('ppt/_rels/presentation.xml.rels', rels(presRels));
  put('ppt/slideMasters/slideMaster1.xml', MASTER);
  put(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    rels([
      { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
      { id: 'rId2', type: 'theme', target: '../theme/theme1.xml' },
    ])
  );
  put('ppt/slideLayouts/slideLayout1.xml', LAYOUT);
  put('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]));
  put('ppt/theme/theme1.xml', THEME);
  if (hasNotes) {
    put('ppt/notesMasters/notesMaster1.xml', NOTES_MASTER);
    put('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([{ id: 'rId1', type: 'theme', target: '../theme/theme2.xml' }]));
    put('ppt/theme/theme2.xml', THEME);
  }
  return zipSync(files, { level: 6 });
}
