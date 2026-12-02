/**
 * View math. A view places the image's top-left corner at (x, y) inside the
 * box, scaled by s: s = 1 is 100%, natural pixels.
 */


export interface Size {
  w: number;
  h: number;
}

export interface View {
  s: number;
  x: number;
  y: number;
}

/** Scale plus the image point at the box centre, as fractions of the image size. */
export interface NormView {
  s: number;
  cx: number;
  cy: number;
}

export type DisplayMode = "ORIGINAL" | "FIT_XY" | "FIT_X";

export function fitScreenScale(n: Size, b: Size): number {
  return Math.min(b.w / n.w, b.h / n.h);
}

export function fitWidthScale(n: Size, b: Size): number {
  return b.w / n.w;
}

export function coverScale(n: Size, b: Size): number {
  return Math.max(b.w / n.w, b.h / n.h);
}

/** Fit to the screen's long side: on a portrait screen fit width equals fit to screen for most photos. */
export function fitLongSideScale(n: Size, b: Size): number {
  return b.h > b.w ? b.h / n.h : fitWidthScale(n, b);
}

/**
 * Stash's calculateDefaultZoom (LightboxImage.tsx), except that Fit horizontally
 * fills the height on a portrait screen.
 */
export function defaultScale(n: Size, b: Size, mode: DisplayMode, scaleUp: boolean): number {
  if (!scaleUp && n.w < b.w && n.h < b.h) return 1;
  switch (mode) {
    case "ORIGINAL":
      return 1;
    case "FIT_X":
      return scaleUp ? fitLongSideScale(n, b) : Math.min(fitLongSideScale(n, b), 1);
    default:
      return scaleUp ? fitScreenScale(n, b) : Math.min(fitScreenScale(n, b), 1);
  }
}

/** Comfort fit's zoom past fit to screen when photo and screen differ in orientation. */
export const COMFORT_ZOOM = 1.1;

/**
 * Comfort fit: a photo shaped like the screen fills its long side (the side
 * margins on a landscape screen), any other is fit to screen plus 10%.
 */
export function comfortScale(n: Size, b: Size, scaleUp: boolean): number {
  if (!scaleUp && n.w < b.w && n.h < b.h) return 1;
  const fit = fitScreenScale(n, b);
  const same = n.w >= n.h === b.w >= b.h;
  const s = same ? Math.max(fit, b.w >= b.h ? b.w / n.w : b.h / n.h) : fit * COMFORT_ZOOM;
  return scaleUp ? s : Math.min(s, 1);
}

export function clampScale(s: number, n: Size, b: Size): number {
  const fit = fitScreenScale(n, b);
  const min = Math.min(fit, 1) * 0.1;
  const max = Math.max(16, fit * 8);
  return Math.min(max, Math.max(min, s));
}

/** Free movement keeps this share of the box (or the whole image when smaller) on screen. */
const KEEP_SHARE = 0.1;
const KEEP_MIN_PX = 64;

// Strict: larger than the box, no empty band at either edge; smaller, centred.
// Free: anywhere, as Stash's own drag, but a strip stays on screen to grab it back by.
function clampAxis(pos: number, size: number, box: number, free: boolean): number {
  if (free) {
    const keep = Math.min(size, Math.max(KEEP_MIN_PX, box * KEEP_SHARE));
    return Math.min(box - keep, Math.max(keep - size, pos));
  }
  if (size <= box) return (box - size) / 2;
  return Math.min(0, Math.max(box - size, pos));
}

export function clampView(v: View, n: Size, b: Size, free = false): View {
  return { s: v.s, x: clampAxis(v.x, n.w * v.s, b.w, free), y: clampAxis(v.y, n.h * v.s, b.h, free) };
}

/** Scroll along one axis up to the image edge; a position already past it does not jump back. */
export function scrollAxis(pos: number, delta: number, size: number, box: number): number {
  const lo = Math.min(0, box - size);
  const hi = Math.max(0, box - size);
  const next = pos + delta;
  if (delta > 0 && next > hi) return Math.max(pos, hi);
  if (delta < 0 && next < lo) return Math.min(pos, lo);
  return next;
}

/** Scale by factor, stopping at 100% when the step would cross it. */
export function stepScale(s: number, factor: number): number {
  const next = s * factor;
  return (s < 1 && next > 1) || (s > 1 && next < 1) ? 1 : next;
}

/** Centre of the visible part of the image, in box coordinates; the box centre when none is. */
export function visibleCenter(v: View, n: Size, b: Size): { x: number; y: number } {
  const mid = (pos: number, size: number, box: number) => {
    const lo = Math.max(0, pos);
    const hi = Math.min(box, pos + size);
    return hi > lo ? (lo + hi) / 2 : box / 2;
  };
  return { x: mid(v.x, n.w * v.s, b.w), y: mid(v.y, n.h * v.s, b.h) };
}

export function centered(s: number, n: Size, b: Size): View {
  return { s, x: (b.w - n.w * s) / 2, y: (b.h - n.h * s) / 2 };
}

/** The aim point, as fractions of the image: the middle of the second fifth from the top. */
export const AIM = { x: 0.5, y: 0.3 };

/** The aim point at the box centre, kept in bounds; centred on an axis where the image fits. */
export function aimed(s: number, n: Size, b: Size): View {
  return clampView({ s, x: b.w / 2 - AIM.x * n.w * s, y: b.h / 2 - AIM.y * n.h * s }, n, b);
}

/** No visible difference: within 0.5% in scale and a pixel in position. */
export function sameView(a: View, b: View): boolean {
  return Math.abs(a.s - b.s) <= 0.005 * Math.max(a.s, b.s) && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;
}

const FLICK_SPEED = 0.5;
const FLICK_MIN_PX = 30;
const FLICK_AXIS = 1.5;

/**
 * A released drag that changes the photo: quick (px/ms at release), long enough,
 * mostly horizontal and still moving the way it went. A slower drag only pans.
 */
export function isFlick(dx: number, dy: number, velocity: number): boolean {
  return (
    Math.abs(dx) >= FLICK_MIN_PX &&
    Math.abs(dx) > FLICK_AXIS * Math.abs(dy) &&
    Math.sign(velocity) === Math.sign(dx) &&
    Math.abs(velocity) >= FLICK_SPEED
  );
}

/** Rescale keeping the image point under (ax, ay) in place. */
export function zoomAt(v: View, s: number, ax: number, ay: number): View {
  const k = s / v.s;
  return { s, x: ax - (ax - v.x) * k, y: ay - (ay - v.y) * k };
}

export function toNorm(v: View, n: Size, b: Size): NormView {
  return { s: v.s, cx: (b.w / 2 - v.x) / (n.w * v.s), cy: (b.h / 2 - v.y) / (n.h * v.s) };
}

export function fromNorm(nv: NormView, n: Size, b: Size): View {
  return { s: nv.s, x: b.w / 2 - nv.cx * n.w * nv.s, y: b.h / 2 - nv.cy * n.h * nv.s };
}
