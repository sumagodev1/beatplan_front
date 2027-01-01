/** Design review at the end of Phase 11, M1: a list that opens from a button is inside the window. */
import { describe, expect, it } from 'vitest';
import { placeBeside } from './place';

const button = (top: number, left = 300) => ({ top, bottom: top + 32, left, right: left + 120 });
const view = { width: 1280, height: 800 };
const list = (height: number) => ({ width: 320, height });

describe('placeBeside', () => {
  it('goes under the button while it fits there', () => {
    expect(placeBeside(button(100), list(300), 'start', view)).toEqual({ left: 300, width: 320, top: 138, maxHeight: 600 });
  });
  it('goes above it near the lower edge, and is as high as the room there', () => {
    expect(placeBeside(button(700), list(300), 'start', view)).toMatchObject({ bottom: 106, maxHeight: 600 });
    expect(placeBeside(button(480), list(900), 'start', view)).toMatchObject({ bottom: 326, maxHeight: 466 });
  });
  it('stays under the button, lower and scrolling, when there is more room than above', () => {
    expect(placeBeside(button(300), list(900), 'start', view)).toMatchObject({ top: 338, maxHeight: 454 });
  });
  it('takes the height of a window that is too low for both', () => {
    expect(placeBeside(button(180), list(500), 'start', { width: 640, height: 360 })).toMatchObject({ top: 8, maxHeight: 344 });
  });
  it('never leaves the window at the sides', () => {
    expect(placeBeside(button(100, 1200), list(100), 'start', view).left).toBe(952);
    expect(placeBeside(button(100, 10), list(100), 'end', { width: 300, height: 700 })).toMatchObject({ left: 8, width: 284 });
  });
});
