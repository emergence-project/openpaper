import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildPptx, pptxSlideSize } from './pptx.ts';

// OpenPaper fork extension: PowerPoint files.

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

describe('buildPptx', () => {
  it('sizes 1920×1080 slides as 13.33 × 7.5 in', () => {
    expect(pptxSlideSize(1920, 1080)).toMatchObject({ cx: 12_192_000, cy: 6_858_000 });
  });

  it('writes a picture, text boxes and notes per slide', () => {
    const files = unzipSync(
      buildPptx(
        [
          {
            width: 1920,
            height: 1080,
            image: PNG,
            name: 'cover',
            notes: 'Say hello\nslowly & clearly',
            texts: [
              {
                x: 128,
                y: 200,
                width: 800,
                height: 140,
                align: 'center',
                lineHeight: 140,
                singleLine: true,
                paragraphs: [[{ text: 'Hello <world>', font: 'Fraunces', size: 120, bold: true, color: '#1c2230' }, { text: '2', size: 60, baseline: 30 }]],
              },
            ],
          },
          { width: 1920, height: 1080, texts: [] },
        ],
        { title: 'Deck' }
      )
    );
    const slide = strFromU8(files['ppt/slides/slide1.xml']!);
    expect(slide).toContain('r:embed="rId2"');
    expect(slide).toContain('<a:t>Hello &lt;world&gt;</a:t>');
    expect(slide).toContain('sz="6000"'); // 120 px × 0.75 × 2/3 scale = 60 pt
    expect(slide).toContain('typeface="Fraunces"');
    expect(slide).toContain('<a:srgbClr val="1C2230">');
    expect(slide).toContain('baseline="30000"');
    expect(slide).toContain('algn="ctr"');
    expect(slide).toContain('wrap="none"');
    expect(files['ppt/media/slide1.png']).toEqual(PNG);
    expect(strFromU8(files['ppt/notesSlides/notesSlide1.xml']!)).toContain('<a:t>slowly &amp; clearly</a:t>');
    expect(files['ppt/notesSlides/notesSlide2.xml']).toBeUndefined();
    expect(files['ppt/media/slide2.png']).toBeUndefined();
    const pres = strFromU8(files['ppt/presentation.xml']!);
    expect(pres).toContain('<p:sldSz cx="12192000" cy="6858000"/>');
    expect(pres.match(/<p:sldId /g)).toHaveLength(2);
    expect(strFromU8(files['[Content_Types].xml']!)).toContain('/ppt/notesSlides/notesSlide1.xml');
  });
});
