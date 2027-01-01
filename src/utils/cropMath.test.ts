import {
  containRect,
  FULL_CROP,
  flipCropHorizontal,
  isFullCrop,
  MIN_CROP_FRACTION,
  moveCrop,
  moveCropCorner,
  rotateCropLeft,
  toPixelCrop,
} from './cropMath';

describe('containRect', () => {
  it('letterboxes a wide image in a tall box', () => {
    expect(containRect(200, 100, 100, 200)).toEqual({ left: 0, top: 75, width: 100, height: 50 });
  });
  it('returns an empty rect before layout', () => {
    expect(containRect(200, 100, 0, 0).width).toBe(0);
  });
});

describe('moveCropCorner', () => {
  it('moves the dragged corner and keeps the opposite one', () => {
    expect(moveCropCorner(FULL_CROP, 'topLeft', 0.2, 0.1)).toEqual({
      x: 0.2,
      y: 0.1,
      width: 0.8,
      height: 0.9,
    });
  });
  it('stays inside the image and never shrinks below the minimum', () => {
    const shrunk = moveCropCorner(FULL_CROP, 'bottomRight', -2, -2);
    expect(shrunk.width).toBeCloseTo(MIN_CROP_FRACTION);
    expect(shrunk.height).toBeCloseTo(MIN_CROP_FRACTION);
    expect(moveCropCorner(FULL_CROP, 'topRight', 1, -1)).toEqual(FULL_CROP);
  });
});

describe('moveCrop', () => {
  it('slides the crop but not past the edges', () => {
    const half = { x: 0, y: 0, width: 0.5, height: 0.5 };
    expect(moveCrop(half, 0.2, 0.9)).toEqual({ x: 0.2, y: 0.5, width: 0.5, height: 0.5 });
  });
});

describe('toPixelCrop / isFullCrop', () => {
  it('rounds to whole pixels inside the image', () => {
    expect(toPixelCrop({ x: 0.25, y: 0.5, width: 0.5, height: 0.5 }, 1000, 800)).toEqual({
      originX: 250,
      originY: 400,
      width: 500,
      height: 400,
    });
  });
  it('knows an untouched crop', () => {
    expect(isFullCrop(FULL_CROP)).toBe(true);
    expect(isFullCrop({ x: 0.1, y: 0, width: 0.9, height: 1 })).toBe(false);
  });
});

describe('rotateCropLeft / flipCropHorizontal', () => {
  const topLeft = { x: 0, y: 0, width: 0.25, height: 0.5 };
  it('moves a top-left crop to the bottom-left when rotating left', () => {
    expect(rotateCropLeft(topLeft)).toEqual({ x: 0, y: 0.75, width: 0.5, height: 0.25 });
  });
  it('comes back after four turns', () => {
    const r = rotateCropLeft(rotateCropLeft(rotateCropLeft(rotateCropLeft(topLeft))));
    expect(r).toEqual(topLeft);
  });
  it('mirrors a crop left to right', () => {
    expect(flipCropHorizontal(topLeft)).toEqual({ x: 0.75, y: 0, width: 0.25, height: 0.5 });
    expect(flipCropHorizontal(FULL_CROP)).toEqual(FULL_CROP);
  });
});
