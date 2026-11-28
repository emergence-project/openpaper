import { describe, expect, it } from 'vitest';
import { moved, reorderPatches, type Slide } from './slide-order.ts';

const slide = (id: string, x: number, y: number): Slide => ({ id, name: id, x, y, width: 100, height: 50, notes: '' });

describe('slide order (fork extension)', () => {
  const slides = [slide('a', 0, 0), slide('b', 200, 0), slide('c', 0, 100), slide('d', 200, 100)];

  it('moves an item in a list', () => {
    expect(moved(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moved(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('gives each moved slide the canvas spot of its new place', () => {
    const patches = reorderPatches(slides, ['d', 'a', 'b', 'c']);
    expect(patches).toEqual([
      { nodeIds: ['d'], styles: { left: '0px', top: '0px' } },
      { nodeIds: ['a'], styles: { left: '200px', top: '0px' } },
      { nodeIds: ['b'], styles: { left: '0px', top: '100px' } },
      { nodeIds: ['c'], styles: { left: '200px', top: '100px' } },
    ]);
  });

  it('leaves slides that keep their place alone', () => {
    expect(reorderPatches(slides, ['b', 'a', 'c', 'd'])).toHaveLength(2);
    expect(reorderPatches(slides, ['a', 'b', 'c', 'd'])).toEqual([]);
  });
});
