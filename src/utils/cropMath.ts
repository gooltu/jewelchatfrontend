/** A crop as fractions of the image (0..1), origin top-left. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CropCorner = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';

export const FULL_CROP: CropRect = { x: 0, y: 0, width: 1, height: 1 };
/** Smallest crop side, as a fraction of the image side. */
export const MIN_CROP_FRACTION = 0.1;

/** Where an image drawn with `contentFit="contain"` lands inside a box. */
export function containRect(
  imageWidth: number,
  imageHeight: number,
  boxWidth: number,
  boxHeight: number,
): { left: number; top: number; width: number; height: number } {
  if (imageWidth <= 0 || imageHeight <= 0 || boxWidth <= 0 || boxHeight <= 0) {
    return { left: 0, top: 0, width: 0, height: 0 };
  }
  const scale = Math.min(boxWidth / imageWidth, boxHeight / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return { left: (boxWidth - width) / 2, top: (boxHeight - height) / 2, width, height };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Moves one corner of `start` by (dx, dy), given as fractions of the image,
 * keeping the opposite corner fixed, the crop inside the image and each side
 * at least MIN_CROP_FRACTION.
 */
export function moveCropCorner(
  start: CropRect,
  corner: CropCorner,
  dx: number,
  dy: number,
): CropRect {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;
  if (corner === 'topLeft' || corner === 'bottomLeft') {
    left = clamp(left + dx, 0, right - MIN_CROP_FRACTION);
  } else {
    right = clamp(right + dx, left + MIN_CROP_FRACTION, 1);
  }
  if (corner === 'topLeft' || corner === 'topRight') {
    top = clamp(top + dy, 0, bottom - MIN_CROP_FRACTION);
  } else {
    bottom = clamp(bottom + dy, top + MIN_CROP_FRACTION, 1);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Moves the whole crop by (dx, dy) fractions, kept inside the image. */
export function moveCrop(start: CropRect, dx: number, dy: number): CropRect {
  return {
    ...start,
    x: clamp(start.x + dx, 0, 1 - start.width),
    y: clamp(start.y + dy, 0, 1 - start.height),
  };
}

export function isFullCrop(rect: CropRect): boolean {
  const eps = 0.001;
  return rect.x < eps && rect.y < eps && rect.width > 1 - eps && rect.height > 1 - eps;
}

/** The crop in whole pixels of an image of this size, for expo-image-manipulator. */
export function toPixelCrop(
  rect: CropRect,
  imageWidth: number,
  imageHeight: number,
): { originX: number; originY: number; width: number; height: number } {
  const originX = Math.round(rect.x * imageWidth);
  const originY = Math.round(rect.y * imageHeight);
  return {
    originX,
    originY,
    width: Math.max(1, Math.min(imageWidth - originX, Math.round(rect.width * imageWidth))),
    height: Math.max(1, Math.min(imageHeight - originY, Math.round(rect.height * imageHeight))),
  };
}

/** The same crop after the image turns 90° counter-clockwise (Rotate left). */
export function rotateCropLeft(rect: CropRect): CropRect {
  return { x: rect.y, y: 1 - rect.x - rect.width, width: rect.height, height: rect.width };
}

/** The same crop after the image is mirrored left to right (Flip). */
export function flipCropHorizontal(rect: CropRect): CropRect {
  return { ...rect, x: 1 - rect.x - rect.width };
}
