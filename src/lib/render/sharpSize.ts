/**
 * How sharp the photo has to be drawn, and which part of it.
 *
 * The stage is the 3:2 sheet the photo sits on. Everything on it is measured in stage units (960 × 640), but it can
 * be drawn at any size: `width` pixels wide means every unit is width / 960 pixels.
 */
import { STAGE_H, STAGE_W } from './canvasEngine';

/** 8 times "Fit": past the real pixels of most photos. */
export const MAX_ZOOM = 8;

/** Graphics memory and time both have an end. This is a 24-megapixel sheet. */
const MOST_PIXELS = 24e6;
/** At least this much, however slow the computer is. */
const LEAST_PIXELS = 1.5e6;
/** The app may not stand still longer than this for a sharp picture. */
const MOST_MS = 400;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The stage at zoom 1, in CSS pixels, so that it covers whole screen pixels (and its height does too). */
export function fitWidth(boardW: number, boardH: number, photoW: number, photoShare: number, dpr: number): number {
  const room = Math.min(boardW, boardH * (STAGE_W / STAGE_H));
  // A small photo is not blown up to fill a big window
  const real = photoW / Math.max(1e-4, photoShare) / dpr;
  const css = Math.max(60, Math.min(room, Math.max(STAGE_W, real)));
  return (Math.floor((css * dpr) / 6) * 6) / dpr;
}

/** `pace`: milliseconds the last picture took for each megapixel of the sheet. */
export function sharpWidth(onScreen: number, photoW: number, photoShare: number, pace: number): number {
  const pixels = Math.max(LEAST_PIXELS, Math.min(MOST_PIXELS, (MOST_MS / Math.max(0.1, pace)) * 1e6));
  const most = Math.sqrt(pixels * (STAGE_W / STAGE_H));
  // More pixels than the photo has show nothing more of it. Text and shapes are always drawn sharp, up to a point
  const real = Math.max(photoW / Math.max(1e-4, photoShare), 2 * STAGE_W);
  return Math.max(3, Math.round(Math.min(onScreen, most, real) / 3) * 3);
}

export const sheetHeight = (width: number) => (width * STAGE_H) / STAGE_W;

/** The part of the sheet that is on screen, 0..1. Null when none of it is. */
export function visiblePart(left: number, top: number, w: number, h: number, boardW: number, boardH: number) {
  const x0 = Math.max(0, -left / w),
    y0 = Math.max(0, -top / h);
  const x1 = Math.min(1, (boardW - left) / w),
    y1 = Math.min(1, (boardH - top) / h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** What is on screen with some room around it, so a small move needs no new picture. In sheet pixels. */
export function regionFor(seen: Box, width: number): Box {
  const height = sheetHeight(width);
  const mx = seen.w * 0.3,
    my = seen.h * 0.3;
  const x0 = Math.floor(Math.max(0, seen.x - mx) * width),
    y0 = Math.floor(Math.max(0, seen.y - my) * height);
  const x1 = Math.ceil(Math.min(1, seen.x + seen.w + mx) * width),
    y1 = Math.ceil(Math.min(1, seen.y + seen.h + my) * height);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function covers(region: Box, width: number, seen: Box): boolean {
  const height = sheetHeight(width);
  return (
    region.x <= seen.x * width + 1 &&
    region.y <= seen.y * height + 1 &&
    region.x + region.w >= (seen.x + seen.w) * width - 1 &&
    region.y + region.h >= (seen.y + seen.h) * height - 1
  );
}
