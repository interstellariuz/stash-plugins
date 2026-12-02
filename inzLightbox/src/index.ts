/**
 * INZ Lightbox: zoom, pan, hotkeys and touch gestures for Stash's image lightbox.
 *
 * Stash's Lightbox and LightboxImage are not patchable, so this works on the DOM:
 *   - capture listeners on window run before React's root listeners and take wheel,
 *     mouse, pointer and touch input on the lightbox images away from Stash;
 *   - the current image's wrapper, and its mounted neighbours', are positioned through
 *     CSS variables, which the stylesheet applies with !important over React's inline
 *     transform;
 *   - navigation goes back to Stash as synthetic ArrowLeft/ArrowRight keydowns, so
 *     paging, slideshow and chapters stay Stash's own; a touch swipe only moves the
 *     carousel with a transform on top of Stash's left.
 * On touch, tap zones navigate by default; the changeBySwipe setting switches to flicks.
 * Stash's lightbox options are read from its always-rendered hidden inline form.
 */

import { savePluginSettings, watchPluginConfig } from "../../shared/config";
import {
  aimed,
  centered,
  clampScale,
  clampView,
  comfortScale,
  coverScale,
  defaultScale,
  fitScreenScale,
  fromNorm,
  isFlick,
  sameView,
  scrollAxis,
  stepScale,
  toNorm,
  visibleCenter,
  zoomAt,
  type DisplayMode,
  type Size,
  type View,
} from "./geometry";
import { patchKeySettings } from "./keys";
import { applySettings, missingDefaults, PLUGIN_ID, settings, settingsLoaded, type Action } from "./settings";
import { flushViews, recallView, rememberView, type SavedView } from "./store";

type Media = HTMLImageElement | HTMLVideoElement;
/** Stash's display modes plus the plugin's comfort fit */
type Mode = DisplayMode | "COMFORT";

const ZOOM_KEY_STEP = 1.15;
const ZOOM_WHEEL_STEP = 1.1;
// Stash's SCROLL_INFINITE_THRESHOLD: smaller deltas come from a trackpad or a
// free-spinning wheel and are applied directly
const WHEEL_SMOOTH_PX = 10;
const WHEEL_GROUP_MS = 250;
const WHEEL_ZOOM_FACTOR = 700;
// ctrl+wheel is a trackpad pinch in Chromium
const PINCH_WHEEL_FACTOR = 100;
const WHEEL_PAN_STEP = 100;
// exponential approach in log scale: ~95% of the way in ~140 ms
const ZOOM_TAU = 45;
const TWEEN_MS = 250;
const KEY_REPEAT_MS = 80;
const CLICK_SLOP = 4;
const CLICK_MS = 250;
const TAP_SLOP = 10;
const TAP_MS = 300;
// tap zones: this share at each side navigates, the middle toggles the bars
const TAP_ZONE = 0.3;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP = 30;
// double tap zooms to this much of fit to screen, at least filling the screen
const DOUBLE_TAP_ZOOM = 2.5;
const SWIPE_SLOP = 10;
// drag past the last slide moves this share of the finger
const SWIPE_EDGE_DRAG = 0.3;
const SWIPE_SAMPLE_MS = 100;
const SWIPE_MIN_MS = 160;
const SWIPE_MAX_MS = 320;
const SWIPE_BACK_MS = 200;
// Stash renders the new index in a task of its own; past this the swipe springs back
const SWIPE_NAV_WAIT_MS = 300;
// Stash's carousel transition (400 ms) and a margin
const SLIDE_MS = 450;
const INDICATOR_MS = 800;
const OPTION_SETTLE_MS = 50;
// a fullscreen exit this soon after a click came from a button, not from Esc or Back
const EXIT_BY_CLICK_MS = 1000;

interface Owned {
  box: HTMLElement;
  wrapper: HTMLElement;
  media: Media;
  key: string;
  nat: Size;
  size: Size;
  v: View;
  /** changed from the opening view */
  touched: boolean;
  /** panned or zoomed by the user: placements keep its spot instead of aiming */
  moved: boolean;
  /** the Space cycle: the next step, and where it started */
  fill?: { next: number; prev: View; prevMoved: boolean };
  resize: ResizeObserver;
}

/** The view an image opens with */
interface Placement {
  v: View;
  touched: boolean;
  moved: boolean;
}

/** Zoom relative to fit to screen and the image point at the box centre */
interface Kept {
  k: number;
  cx: number;
  cy: number;
  moved: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface Swipe {
  /** the carousel follows the finger past the image edge */
  engaged: boolean;
  /** the finger's overflow past the image edge */
  raw: number;
  /** the carousel's offset: raw, or less of it past the last slide */
  offset: number;
  samples: { t: number; x: number }[];
  /** where the finger and the image started, so a flick can undo its pan */
  x0: number;
  y0: number;
  owner: Owned | null;
  v0: View | null;
  moved0: boolean;
}

const found = document.getElementsByClassName("Lightbox");
const touchQuery = matchMedia("(hover: none) and (pointer: coarse)");
let lb: HTMLElement | null = null;
let carousel: HTMLElement | null = null;
let owned: Owned | null = null;
const awaited = new WeakSet<Media>();
// zoom relative to the default, carried to the next image when Stash keeps zoom
// on nav and nothing is remembered
let carry = 1;
// the view handed to the next image in keep-view mode
let kept: Kept | null = null;
const preloaded = new Map<string, HTMLImageElement>();
// the slide just left keeps its view while it slides out
let lastReleased: HTMLElement | null = null;
let releasedTimer: number | undefined;
let preplaceFrame = 0;
// mouse input moves the image freely, as Stash's drag does; touch keeps it in bounds
let freePan = !touchQuery.matches;
let fullscreenTried = false;
let fullscreenPending = false;
let fullscreenOwned = false;
let lastPress = -Infinity;
let saving: Promise<void> = Promise.resolve();

let anim: { target: number; ax: number; ay: number; last: number; frame: number } | null = null;
let tween: { frame: number } | null = null;
let wheelLast = -Infinity;
let wheelGroupSmooth = false;
let lastKeyZoom = 0;

let drag: { owner: Owned | null; start: View | null; x0: number; y0: number; t0: number; moved: boolean } | null =
  null;
let suppressClick = false;
let pressClosedOptions = false;

let touching = false;
let touchBase: { owner: Owned; v0: View; p0: Point; d0: number } | null = null;
let tap: { x: number; y: number; t: number; ok: boolean } | null = null;
let touchClosedOptions = false;
let lastTap: { x: number; y: number; t: number } | null = null;
let tapTimer: number | undefined;
let swipe: Swipe | null = null;
let swipeOffset = 0;
// a committed swipe waiting for Stash to move the carousel
let settle: { left: string; offset: number; v: number; timer: number } | null = null;
let swipeTimer: number | undefined;

let indicator: HTMLElement | null = null;
let indicatorText: Text | null = null;
let indicatorTimer: number | undefined;
let optionSeq = 0;

/* ---------------------------------------------------------------- *
 * DOM lookups
 * ---------------------------------------------------------------- */

// the selects carry no reliable id, their option values identify them
function optionsSelect(value: string): HTMLSelectElement | undefined {
  return lb
    ?.querySelector(".Lightbox-header-options-inline")
    ?.querySelector<HTMLOptionElement>(`option[value="${value}"]`)?.parentElement as HTMLSelectElement | undefined;
}

function stashOptions() {
  const form = lb?.querySelector(".Lightbox-header-options-inline");
  const select = optionsSelect;
  const check = (id: string) => form?.querySelector<HTMLInputElement>(`input#${id}`)?.checked ?? false;
  return {
    displayMode: (select("FIT_X")?.value || "FIT_XY") as DisplayMode,
    scaleUp: check("scaleUp"),
    resetZoomOnNav: check("resetZoomOnNav"),
    panY: select("PAN_Y")?.value === "PAN_Y",
  };
}

function currentIndex(c: HTMLElement): number {
  // Stash sets left: -index * 100vw
  const left = parseFloat(c.style.left);
  return Number.isFinite(left) ? Math.max(0, Math.round(-left / 100)) : 0;
}

function mediaIn(slot: Element | undefined): Media | null {
  return (
    slot?.querySelector<Media>(
      ".Lightbox-carousel-image-wrapper > img, .Lightbox-carousel-image-wrapper > video"
    ) ?? null
  );
}

function naturalSize(m: Media): Size | null {
  if (m instanceof HTMLVideoElement) {
    return m.videoWidth > 0 ? { w: m.videoWidth, h: m.videoHeight } : null;
  }
  return m.complete && m.naturalWidth > 0 ? { w: m.naturalWidth, h: m.naturalHeight } : null;
}

function boxSize(el: HTMLElement): Size | null {
  const w = el.clientWidth;
  const h = el.clientHeight;
  return w > 0 && h > 0 ? { w, h } : null;
}

function imageKey(m: Media): string {
  const src = m.currentSrc || m.src;
  try {
    return new URL(src, location.href).pathname;
  } catch {
    return src;
  }
}

// The current slide covers the display; the display does not move with the
// carousel, so a swipe or a slide transition does not shift the point.
function local(o: Owned, cx: number, cy: number): Point {
  const r = (lb?.querySelector(".Lightbox-display") ?? o.box).getBoundingClientRect();
  return { x: cx - r.left, y: cy - r.top };
}

function isMediaTarget(t: EventTarget | null): boolean {
  return (
    t instanceof Element && (t.tagName === "IMG" || t.tagName === "VIDEO") && !!t.closest(".Lightbox-carousel")
  );
}

function within(t: EventTarget | null, selector: string): boolean {
  return t instanceof Element && !!lb?.contains(t) && !!t.closest(selector);
}

function isEditable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return true;
  return t instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "reset"].includes(t.type);
}

/* ---------------------------------------------------------------- *
 * Ownership of the current image
 * ---------------------------------------------------------------- */

function sync(): void {
  if (!lb) return;
  const c = lb.querySelector<HTMLElement>(".Lightbox-carousel");
  if (c !== carousel) {
    carouselObserver.disconnect();
    endSwipe();
    carousel = c;
    if (c) carouselObserver.observe(c, { attributes: true, attributeFilter: ["style"] });
  }
  injectOptions();

  const index = carousel ? currentIndex(carousel) : 0;
  if (carousel) preload(carousel, index);
  const media = carousel ? mediaIn(carousel.children[index]) : null;
  if (!owned || owned.media !== media || !media.isConnected) {
    // Stash's popover stays open over a new photo otherwise
    if (owned && owned.media !== media) closeOptions();
    release();
    if (media) take(media);
  }
  if (carousel) preplace(carousel, index);
}

/* ---------------------------------------------------------------- *
 * Preloading
 * ---------------------------------------------------------------- */

// Stash mounts only the neighbouring slides and knows the rest only in its
// React props: the Lightbox component's images, found up the carousel's fiber.
function lightboxImages(c: HTMLElement): any[] | null {
  const k = Object.keys(c).find((key) => key.startsWith("__reactFiber$"));
  let f = k ? (c as any)[k] : null;
  for (let i = 0; f && i < 40; i++, f = f.return) {
    const images = f.memoizedProps?.images;
    if (Array.isArray(images)) return images.length === c.children.length ? images : null;
  }
  return null;
}

function preloadUrl(image: any): string | null {
  const file = image?.visual_files?.[0];
  // Stash's isVideo: a clip would download whole
  if (file?.__typename === "VideoFile" && file.video_codec !== "gif") return null;
  const url = image?.paths?.image;
  return typeof url === "string" && url ? url : null;
}

// Fetched into the HTTP cache (the URLs are immutable) and decoded, so a slide
// arrives ready; mounted neighbours are decoded too.
function preload(c: HTMLElement, index: number): void {
  lb?.classList.toggle("inzlb-preload", settings.preload);
  if (!settings.preload) {
    clearPreload();
    return;
  }
  for (const d of [-1, 1]) {
    const m = mediaIn(c.children[index + d]);
    if (m instanceof HTMLImageElement && m.complete && m.naturalWidth > 0) m.decode().catch(() => {});
  }
  const images = lightboxImages(c);
  const want: string[] = [];
  if (images) {
    const offsets: number[] = [];
    for (let d = 1; d <= settings.preloadAhead; d++) offsets.push(d);
    for (let d = 1; d <= settings.preloadBehind; d++) offsets.push(-d);
    for (const d of offsets) {
      const url = preloadUrl(images[index + d]);
      if (url) want.push(url);
    }
  }
  for (const [url, img] of preloaded) {
    if (want.includes(url)) continue;
    // cancels a download still running for an image left behind
    if (!img.complete) img.removeAttribute("src");
    preloaded.delete(url);
  }
  for (const url of want) {
    if (preloaded.has(url)) continue;
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    img.decode().catch(() => {});
    preloaded.set(url, img);
  }
}

function clearPreload(): void {
  for (const img of preloaded.values()) if (!img.complete) img.removeAttribute("src");
  preloaded.clear();
}

function whenLoaded(media: Media): void {
  if (awaited.has(media)) return;
  awaited.add(media);
  media.addEventListener(media instanceof HTMLVideoElement ? "loadedmetadata" : "load", () => sync(), {
    once: true,
  });
}

function keptFrom(o: Owned): Kept {
  const norm = toNorm(o.v, o.nat, o.size);
  return { k: o.v.s / fitScreenScale(o.nat, o.size), cx: norm.cx, cy: norm.cy, moved: o.moved };
}

/** Keep-view takes the current image's view (or the last one's), else the remembered one, else the mode's. */
function placement(nat: Size, size: Size, key: string, from: Owned | null): Placement {
  const k = settings.keepView ? (from ? keptFrom(from) : kept) : null;
  let saved: SavedView | null = null;
  if (k) {
    const s = clampScale(k.k * fitScreenScale(nat, size), nat, size);
    // a spot the user never chose: the aim fits this image's shape better
    if (!k.moved && settings.aimUpper) return { v: aimed(s, nat, size), touched: true, moved: false };
    saved = { s, cx: k.cx, cy: k.cy, moved: k.moved };
  } else if (settings.remember) {
    saved = recallView(key);
  }
  if (saved) return { v: clampView(fromNorm(saved, nat, size), nat, size, freePan), touched: true, moved: saved.moved };
  return { v: startView(nat, size), touched: false, moved: false };
}

function take(media: Media): void {
  const nat = naturalSize(media);
  const wrapper = media.parentElement;
  const box = wrapper?.parentElement;
  if (!nat || !wrapper || !box) {
    whenLoaded(media);
    return;
  }
  const size = boxSize(box);
  if (!size) return;

  const key = imageKey(media);
  const p = placement(nat, size, key, null);
  const resize = new ResizeObserver(onResize);
  const o: Owned = { box, wrapper, media, key, nat, size, v: p.v, touched: p.touched, moved: p.moved, resize };
  owned = o;
  box.classList.add("inzlb-owned");
  apply(o, o.v);
  resize.observe(box);
}

// Neighbours wait at the view they will open with, so they slide in without a jump.
function preplace(c: HTMLElement, index: number): void {
  for (const d of [-1, 1]) {
    const media = mediaIn(c.children[index + d]);
    const wrapper = media?.parentElement;
    const box = wrapper?.parentElement;
    if (!media || !wrapper || !box || box === lastReleased) continue;
    const nat = naturalSize(media);
    if (!nat) {
      whenLoaded(media);
      continue;
    }
    const size = boxSize(box);
    if (!size) continue;
    box.classList.add("inzlb-owned");
    paint(box, wrapper, nat, size, placement(nat, size, imageKey(media), owned).v);
  }
}

function schedulePreplace(): void {
  if (preplaceFrame) return;
  preplaceFrame = requestAnimationFrame(() => {
    preplaceFrame = 0;
    if (lb && carousel) preplace(carousel, currentIndex(carousel));
  });
}

// The released box keeps its class and variables, so the image slides out
// as it was rather than snapping back to Stash's placement.
function release(): void {
  stopAnim();
  const o = owned;
  if (!o) return;
  owned = null;
  o.resize.disconnect();
  // Space acts on this photo only: what is carried is the view before its cycle
  carry = (o.fill?.prev.s ?? o.v.s) / modeScale(o.nat, o.size);
  kept = keptFrom(o);
  lastReleased = o.box;
  clearTimeout(releasedTimer);
  releasedTimer = window.setTimeout(() => {
    lastReleased = null;
    schedulePreplace();
  }, SLIDE_MS);
  flushViews();
}

function currentMode(): Mode {
  return settings.comfortFit ? "COMFORT" : stashOptions().displayMode;
}

function modeScale(nat: Size, size: Size, mode: Mode = currentMode()): number {
  const { scaleUp } = stashOptions();
  return mode === "COMFORT" ? comfortScale(nat, size, scaleUp) : defaultScale(nat, size, mode, scaleUp);
}

function startView(nat: Size, size: Size): View {
  const opts = stashOptions();
  let s = modeScale(nat, size);
  if (!opts.resetZoomOnNav && !settings.remember) s = clampScale(s * carry, nat, size);
  return settings.aimUpper ? aimed(s, nat, size) : clampView(centered(s, nat, size), nat, size);
}

function paint(box: HTMLElement, wrapper: HTMLElement, nat: Size, size: Size, v: View): void {
  const st = wrapper.style;
  st.setProperty("--inzlb-x", `${v.x}px`);
  st.setProperty("--inzlb-y", `${v.y}px`);
  st.setProperty("--inzlb-s", `${v.s}`);
  const movable = freePan || nat.w * v.s > size.w + 0.5 || nat.h * v.s > size.h + 0.5;
  box.classList.toggle("inzlb-pan", movable);
}

function apply(o: Owned, v: View): void {
  o.v = v;
  paint(o.box, o.wrapper, o.nat, o.size, v);
}

/** A change to the current image: clamped, remembered, indicated. */
function commit(v: View, moved: boolean, keepFill = false): void {
  const o = owned;
  if (!o) return;
  const prevS = o.v.s;
  apply(o, clampView(v, o.nat, o.size, freePan));
  o.touched = true;
  o.moved = moved;
  if (!keepFill) o.fill = undefined;
  if (settings.remember) rememberView(o.key, { ...toNorm(o.v, o.nat, o.size), moved });
  if (settings.keepView) schedulePreplace();
  if (o.v.s !== prevS) showIndicator(`${Math.round(o.v.s * 100)}%`);
}

/** The user's own pan or zoom; one that changes nothing leaves the image unmoved. */
function update(v: View): void {
  const o = owned;
  if (!o) return;
  const c = clampView(v, o.nat, o.size, freePan);
  if (c.s === o.v.s && c.x === o.v.x && c.y === o.v.y) return;
  commit(c, true);
}

function zoomTo(s: number, ax: number, ay: number): void {
  const o = owned;
  if (!o) return;
  update(zoomAt(o.v, clampScale(s, o.nat, o.size), ax, ay));
}

function onResize(): void {
  const o = owned;
  if (!o) return;
  const size = boxSize(o.box);
  if (!size || (size.w === o.size.w && size.h === o.size.h)) return;
  const norm = toNorm(o.v, o.nat, o.size);
  o.size = size;
  apply(o, o.touched ? clampView(fromNorm(norm, o.nat, size), o.nat, size, freePan) : startView(o.nat, size));
  schedulePreplace();
}

// The display mode changed: the current image takes its opening view.
function resetCurrent(): void {
  const o = owned;
  if (!o) return;
  stopAnim();
  o.touched = false;
  o.moved = false;
  o.fill = undefined;
  apply(o, startView(o.nat, o.size));
  schedulePreplace();
}

/* ---------------------------------------------------------------- *
 * Smooth zoom
 * ---------------------------------------------------------------- */

function animateZoom(factor: number, ax: number, ay: number): void {
  const o = owned;
  if (!o) return;
  if (!settings.smooth) {
    zoomTo(stepScale(o.v.s, factor), ax, ay);
    return;
  }
  if (tween) stopAnim();
  const target = clampScale(stepScale(anim ? anim.target : o.v.s, factor), o.nat, o.size);
  if (anim) {
    Object.assign(anim, { target, ax, ay });
    return;
  }
  anim = { target, ax, ay, last: performance.now(), frame: requestAnimationFrame(step) };
}

function step(now: number): void {
  const o = owned;
  const a = anim;
  if (!o || !a) {
    anim = null;
    return;
  }
  const dt = Math.max(0, now - a.last);
  a.last = now;
  const cur = Math.log(o.v.s);
  const goal = Math.log(a.target);
  const done = Math.abs(goal - cur) < 0.002;
  const next = done ? a.target : Math.exp(cur + (goal - cur) * (1 - Math.exp(-dt / ZOOM_TAU)));
  update(zoomAt(o.v, next, a.ax, a.ay));
  if (done) anim = null;
  else a.frame = requestAnimationFrame(step);
}

// A zoom about the one point both views keep in place, or a plain move when the scale stays.
function animateTo(target: View, moved: boolean): void {
  const o = owned;
  if (!o) return;
  stopAnim();
  if (!settings.smooth) {
    commit(target, moved);
    return;
  }
  const from = o.v;
  const k = target.s / from.s;
  const still = Math.abs(k - 1) < 1e-3;
  const ax = still ? 0 : (target.x - from.x * k) / (1 - k);
  const ay = still ? 0 : (target.y - from.y * k) / (1 - k);
  const t0 = performance.now();
  const frame = (now: number) => {
    if (owned !== o) {
      tween = null;
      return;
    }
    const p = Math.min(1, (now - t0) / TWEEN_MS);
    const e = 1 - (1 - p) ** 3;
    const v =
      p >= 1
        ? target
        : still
          ? { s: from.s, x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e }
          : zoomAt(from, from.s * k ** e, ax, ay);
    commit(v, moved);
    tween = p < 1 ? { frame: requestAnimationFrame(frame) } : null;
  };
  tween = { frame: requestAnimationFrame(frame) };
}

function stopAnim(): void {
  if (anim) cancelAnimationFrame(anim.frame);
  anim = null;
  if (tween) cancelAnimationFrame(tween.frame);
  tween = null;
}

/* ---------------------------------------------------------------- *
 * Zoom indicator
 * ---------------------------------------------------------------- */

function showIndicator(text: string): void {
  if (!settings.indicator || !lb) return;
  if (!indicator || !indicator.isConnected) {
    indicator = document.createElement("div");
    indicator.className = "inzlb-zoom";
    // updated through nodeValue: characterData is not observed, childList is
    indicatorText = document.createTextNode("");
    indicator.appendChild(indicatorText);
    lb.appendChild(indicator);
  }
  indicatorText!.nodeValue = text;
  indicator.classList.add("inzlb-show");
  clearTimeout(indicatorTimer);
  indicatorTimer = window.setTimeout(() => indicator?.classList.remove("inzlb-show"), INDICATOR_MS);
}

/* ---------------------------------------------------------------- *
 * Navigation and fullscreen
 * ---------------------------------------------------------------- */

function nav(dir: -1 | 1): void {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: dir < 0 ? "ArrowLeft" : "ArrowRight", bubbles: true })
  );
}

function requestFullscreen(): void {
  const target = lb;
  if (!target || !document.fullscreenEnabled || document.fullscreenElement) return;
  fullscreenPending = false;
  // rejected without user activation: retried on the next input inside the lightbox
  const retry = () => {
    if (lb === target) fullscreenPending = true;
  };
  try {
    target.requestFullscreen().catch(retry);
  } catch {
    retry();
  }
}

function openFullscreenOnce(): void {
  if (fullscreenTried || !settingsLoaded || !lb) return;
  fullscreenTried = true;
  if (settings.autoFullscreen) requestFullscreen();
}

function retryFullscreen(t: EventTarget | null): void {
  if (fullscreenPending && within(t, ".Lightbox-display")) requestFullscreen();
}

// Esc (or Back on a phone) closes the lightbox too. The browser takes them in
// fullscreen and only exits it, so the exit itself is the signal; Stash's toggle
// and close buttons exit right after a click and are left alone. On desktop only
// with auto fullscreen; on touch always, Back is the only way out there.
function onFullscreenChange(): void {
  const el = document.fullscreenElement;
  if (el) {
    fullscreenOwned = !!lb?.contains(el);
    return;
  }
  const was = fullscreenOwned;
  fullscreenOwned = false;
  if (!was || !lb?.isConnected || !(settings.autoFullscreen || touchQuery.matches)) return;
  if (performance.now() - lastPress < EXIT_BY_CLICK_MS || document.hidden || !document.hasFocus()) return;
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

/* ---------------------------------------------------------------- *
 * Stash's options popover
 * ---------------------------------------------------------------- */

// Stash's rootClose waits for a document click, which touch input here never
// produces and a drag suppresses; its own cog button closes it instead.
function closeOptions(): boolean {
  if (!lb?.querySelector(".popover")) return false;
  lb.querySelector<HTMLButtonElement>(".Lightbox-header-options-icon button")?.click();
  return true;
}

/* ---------------------------------------------------------------- *
 * The plugin's own controls in Stash's lightbox options
 *
 * Only in the popover: the hidden inline copy of the form is where
 * stashOptions() reads Stash's values, and a second display-mode select
 * there would be found first.
 * ---------------------------------------------------------------- */

type Switch = "autoFullscreen" | "keepView" | "comfortFit" | "changeBySwipe" | "barsOnHover";
// in the popover's own section, below Stash's options
const SWITCHES: [Switch, string][] = [
  ["keepView", "Keep zoom and position on navigation"],
  ["changeBySwipe", "Swipe to change photos"],
  ["autoFullscreen", "Auto fullscreen"],
];
// shown on touch devices only
const TOUCH_SWITCHES: Switch[] = ["changeBySwipe"];
const MODE_NOTE = "Set in the INZ Lightbox section below, where Comfort fit is one of the modes.";
const RESET_ZOOM_NOTE =
  "No effect while Remember zoom is on (INZ Lightbox settings): a photo seen before opens at its " +
  "own remembered zoom, a new one in the display mode.";

function syncClasses(): void {
  lb?.classList.toggle("inzlb-touch", touchQuery.matches);
  lb?.classList.toggle("inzlb-hover-bars", settings.barsOnHover);
}

function selectHolding(root: Element, value: string): HTMLSelectElement | null {
  return root.querySelector<HTMLOptionElement>(`select:not(.inzlb-mode) > option[value="${value}"]`)
    ?.parentElement as HTMLSelectElement | null;
}

function injectOptions(): void {
  const pop = lb?.querySelector(".popover");
  // the plugin's section after Stash's last option
  const scrollGroup = pop && selectHolding(pop, "PAN_Y")?.closest(".row")?.parentElement;
  if (pop && scrollGroup?.parentElement && !scrollGroup.parentElement.querySelector(":scope > .inzlb-section")) {
    const stashMode = selectHolding(pop, "FIT_X");
    const title = document.createElement("div");
    title.className = "inzlb-section";
    title.textContent = "INZ Lightbox";
    scrollGroup.after(
      title,
      ...(stashMode ? [buildModeRow(stashMode)] : []),
      ...SWITCHES.map(([name, label]) => buildOption(name, label))
    );
  }
  syncOptionChecks();
}

// Display mode with comfort fit among Stash's modes; Stash's own select stays, disabled.
function buildModeRow(stash: HTMLSelectElement): HTMLElement {
  const id = `inzlb-mode-${++optionSeq}`;
  const row = document.createElement("div");
  row.className = "form-group row inzlb-option";
  row.innerHTML =
    `<div class="col-4"><label class="col-form-label" for="${id}"></label></div>` +
    `<div class="col-8"><select id="${id}" class="inzlb-mode"></select></div>`;
  row.querySelector("label")!.textContent = stash.closest(".row")?.querySelector("label")?.textContent || "Display mode";
  const select = row.querySelector("select")!;
  select.className = `${stash.className} inzlb-mode`;
  for (const o of Array.from(stash.options)) select.add(new Option(o.text, o.value));
  select.add(new Option("Comfort fit", "COMFORT"));
  select.addEventListener("change", () => {
    const m = select.value as Mode;
    // leaves keep-view, as the keys do
    setSwitches({ comfortFit: m === "COMFORT", keepView: false });
    setDisplayMode(stashModeUnder(m));
    window.setTimeout(resetCurrent, OPTION_SETTLE_MS);
  });
  return row;
}

function buildOption(name: Switch, label: string): HTMLElement {
  const id = `inzlb-${name}-${++optionSeq}`;
  const wrap = document.createElement("div");
  wrap.className = "form-group inzlb-option";
  if (TOUCH_SWITCHES.includes(name)) wrap.classList.add("inzlb-option-touch");
  wrap.innerHTML =
    `<div class="mb-1 row form-group"><div class="col"><div class="form-check">` +
    `<input type="checkbox" class="form-check-input" id="${id}">` +
    `<label class="form-check-label" for="${id}"></label>` +
    `</div></div></div>`;
  wrap.querySelector("label")!.textContent = label;
  const input = wrap.querySelector("input")!;
  input.dataset.inzlb = name;
  input.checked = settings[name];
  input.addEventListener("change", () => setSwitches({ [name]: input.checked }));
  return wrap;
}

// Saved in one write, and after any write still running.
function setSwitches(values: Partial<Record<Switch, boolean>>): void {
  const changed: Partial<Record<Switch, boolean>> = {};
  for (const [name, on] of Object.entries(values) as [Switch, boolean][]) {
    if (settings[name] === on) continue;
    settings[name] = on;
    changed[name] = on;
  }
  if (!Object.keys(changed).length) return;
  syncOptionChecks();
  syncClasses();
  schedulePreplace();
  saving = saving
    .then(() => savePluginSettings(PLUGIN_ID, changed))
    .catch((e) => console.error("inzLightbox: save", e));
}

function syncOptionChecks(): void {
  if (!lb) return;
  lb.querySelectorAll<HTMLInputElement>(".inzlb-option input[data-inzlb]").forEach((i) => {
    i.checked = settings[i.dataset.inzlb as Switch] ?? false;
  });
  const mode = currentMode();
  lb.querySelectorAll<HTMLSelectElement>("select.inzlb-mode").forEach((s) => {
    if (s.value !== mode) s.value = mode;
  });
  // Stash's own select shows its own mode, the one under comfort fit, and is set from the plugin's
  const pop = lb.querySelector(".popover");
  const stashMode = pop && selectHolding(pop, "FIT_X");
  if (stashMode) {
    stashMode.disabled = true;
    stashMode.title = MODE_NOTE;
  }
  // Stash's own "Reset zoom level when changing image" does nothing while photos remember theirs
  lb.querySelectorAll<HTMLInputElement>(".popover input#resetZoomOnNav").forEach((i) => {
    i.disabled = settings.remember;
    const check = i.closest<HTMLElement>(".form-check");
    if (check) check.title = settings.remember ? RESET_ZOOM_NOTE : "";
  });
}

function setKeepView(on: boolean): void {
  if (settings.keepView === on) return;
  setSwitches({ keepView: on });
  showIndicator(on ? "Keep zoom: on" : "Keep zoom: off");
}

/* ---------------------------------------------------------------- *
 * Mouse and wheel
 * ---------------------------------------------------------------- */

function onWheel(e: WheelEvent): void {
  if (!within(e.target, ".Lightbox-display")) return;
  // also stops Stash's edge-of-image navigation in PanY and shift+wheel
  e.preventDefault();
  e.stopPropagation();
  const o = owned;
  if (!o) return;
  freePan = true;

  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? o.size.h : 1;
  let dy = e.deltaY * unit;
  let dx = e.deltaX * unit;
  // shift+wheel arrives as horizontal scroll in most browsers
  if (e.shiftKey && !dy) {
    dy = dx;
    dx = 0;
  }
  const p = local(o, e.clientX, e.clientY);

  if (e.ctrlKey) {
    stopAnim();
    zoomTo(stepScale(o.v.s, Math.exp(-dy / PINCH_WHEEL_FACTOR)), p.x, p.y);
    return;
  }

  const small = e.deltaMode === 0 && Math.abs(dy || dx) < WHEEL_SMOOTH_PX;
  if (e.timeStamp - wheelLast > WHEEL_GROUP_MS) wheelGroupSmooth = small;
  wheelLast = e.timeStamp;
  const smooth = wheelGroupSmooth || small;

  const zoom = stashOptions().panY === e.shiftKey;
  if (zoom) {
    if (!dy) return;
    if (smooth) {
      stopAnim();
      zoomTo(stepScale(o.v.s, Math.exp(-dy / WHEEL_ZOOM_FACTOR)), p.x, p.y);
    } else {
      animateZoom(dy < 0 ? ZOOM_WHEEL_STEP : 1 / ZOOM_WHEEL_STEP, p.x, p.y);
    }
    return;
  }
  stopAnim();
  const sy = smooth ? -dy : -Math.sign(dy) * WHEEL_PAN_STEP;
  const sx = smooth ? -dx : -Math.sign(dx) * WHEEL_PAN_STEP;
  update({
    s: o.v.s,
    x: scrollAxis(o.v.x, sx, o.nat.w * o.v.s, o.size.w),
    y: scrollAxis(o.v.y, sy, o.nat.h * o.v.s, o.size.h),
  });
}

function suppressNextClick(): void {
  suppressClick = true;
  window.setTimeout(() => (suppressClick = false), 0);
}

function onMouseDown(e: MouseEvent): void {
  retryFullscreen(e.target);
  // a press beside the open popover only closes it
  if (e.button === 0 && within(e.target, ".Lightbox-display") && closeOptions()) {
    e.preventDefault();
    e.stopPropagation();
    pressClosedOptions = true;
    return;
  }
  if (!isMediaTarget(e.target)) return;
  e.stopPropagation();
  if (e.button !== 0) return;
  // no text selection, no native image drag
  e.preventDefault();
  stopAnim();
  freePan = true;
  drag = { owner: owned, start: owned?.v ?? null, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, moved: false };
}

function endDrag(): void {
  drag = null;
  lb?.classList.remove("inzlb-grabbing");
}

function onMouseMove(e: MouseEvent): void {
  const d = drag;
  if (!d) return;
  if (!(e.buttons & 1)) {
    // released outside the window
    endDrag();
    return;
  }
  e.stopPropagation();
  const dx = e.clientX - d.x0;
  const dy = e.clientY - d.y0;
  // total displacement, not the last step: Stash's per-step check let a fast drag count as a click
  if (!d.moved && Math.hypot(dx, dy) > CLICK_SLOP) {
    d.moved = true;
    lb?.classList.add("inzlb-grabbing");
  }
  if (d.moved && d.start && owned && owned === d.owner) {
    update({ s: d.start.s, x: d.start.x + dx, y: d.start.y + dy });
  }
}

function onMouseUp(e: MouseEvent): void {
  if (pressClosedOptions && e.button === 0) {
    pressClosedOptions = false;
    e.stopPropagation();
    // nor navigation, nor Stash's click-to-close beside the photo
    suppressNextClick();
    return;
  }
  const d = drag;
  if (!d || e.button !== 0) return;
  endDrag();
  e.stopPropagation();
  if (d.moved) {
    // a drag ending over the background must not reach Stash's click-to-close
    suppressNextClick();
    return;
  }
  if (e.timeStamp - d.t0 > CLICK_MS) return;
  const display = lb?.querySelector(".Lightbox-display")?.getBoundingClientRect();
  const mid = display ? display.left + display.width / 2 : window.innerWidth / 2;
  nav(e.clientX < mid ? -1 : 1);
}

function onClick(e: MouseEvent): void {
  // a click, not a press: a press cancelled by Android's Back gesture is none
  // only a button or link: dragging the photo ends in a click as well
  if (e.isTrusted && e.target instanceof Element && e.target.closest("button, a")) lastPress = performance.now();
  if (!suppressClick) return;
  suppressClick = false;
  e.preventDefault();
  e.stopPropagation();
}

// Stash's own pinch runs on pointer events of the image
function onPointer(e: PointerEvent): void {
  if (e.type === "pointerdown") retryFullscreen(e.target);
  if (isMediaTarget(e.target)) e.stopPropagation();
}

/* ---------------------------------------------------------------- *
 * Touch: pan, pinch, swipe, taps
 * ---------------------------------------------------------------- */

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// A new base on every change in the number of fingers: the remaining finger
// carries on from where it is instead of jumping to it.
function rebase(list: TouchList): void {
  const o = owned;
  if (!o || list.length === 0) {
    touchBase = null;
    return;
  }
  const a = local(o, list[0].clientX, list[0].clientY);
  if (list.length === 1) {
    touchBase = { owner: o, v0: o.v, p0: a, d0: 0 };
    return;
  }
  const b = local(o, list[1].clientX, list[1].clientY);
  touchBase = { owner: o, v0: o.v, p0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d0: Math.max(1, distance(a, b)) };
}

function onTouchStart(e: TouchEvent): void {
  if (!within(e.target, ".Lightbox-carousel")) return;
  // no compatibility mouse events, double-tap zoom or selection callout
  e.preventDefault();
  e.stopPropagation();
  stopAnim();
  freePan = false;
  if (!touching) {
    touching = true;
    // the whole gesture only closes the popover
    touchClosedOptions = closeOptions();
    // a slide still running ends where it is going
    if (settle || swipeTimer !== undefined) endSwipe();
    const t = e.touches[0];
    tap = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: e.timeStamp, ok: true } : null;
    lastTap = settings.changeBySwipe ? lastTap : null;
    swipe = settings.changeBySwipe
      ? {
          engaged: false,
          raw: 0,
          offset: 0,
          samples: [{ t: e.timeStamp, x: t.clientX }],
          x0: t.clientX,
          y0: t.clientY,
          owner: owned,
          v0: owned?.v ?? null,
          moved0: owned?.moved ?? false,
        }
      : null;
  } else {
    if (tap) tap.ok = false;
    // a second finger pinches instead
    if (swipe?.engaged) springBack();
    swipe = null;
  }
  rebase(e.touches);
}

function onTouchMove(e: TouchEvent): void {
  if (!touching) return;
  e.preventDefault();
  e.stopPropagation();
  if (touchClosedOptions) return;
  const list = e.touches;
  if (!list.length) return;
  if (tap?.ok && (list.length > 1 || Math.hypot(list[0].clientX - tap.x, list[0].clientY - tap.y) > TAP_SLOP)) {
    tap.ok = false;
  }
  const o = owned;
  const base = touchBase;
  if (!o || !base || base.owner !== o) return;

  const a = local(o, list[0].clientX, list[0].clientY);
  if (base.d0 === 0) {
    const want = { s: base.v0.s, x: base.v0.x + a.x - base.p0.x, y: base.v0.y + a.y - base.p0.y };
    if (swipe) {
      swipe.samples.push({ t: e.timeStamp, x: list[0].clientX });
      while (swipe.samples.length > 2 && e.timeStamp - swipe.samples[0].t > SWIPE_SAMPLE_MS) swipe.samples.shift();
      dragSwipe(swipe, o, want, a.x - base.p0.x, a.y - base.p0.y);
    }
    update(want);
    return;
  }
  if (list.length < 2) return;
  const b = local(o, list[1].clientX, list[1].clientY);
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const s = clampScale((base.v0.s * distance(a, b)) / base.d0, o.nat, o.size);
  const k = s / base.v0.s;
  // the image point under the starting midpoint follows the current midpoint
  update({ s, x: m.x - (base.p0.x - base.v0.x) * k, y: m.y - (base.p0.y - base.v0.y) * k });
}

function onTouchEnd(e: TouchEvent): void {
  if (!touching) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.touches.length > 0) {
    if (tap) tap.ok = false;
    rebase(e.touches);
    return;
  }
  touching = false;
  touchBase = null;
  const t = tap;
  tap = null;
  const sw = swipe;
  swipe = null;
  retryFullscreen(e.target);
  if (touchClosedOptions) {
    touchClosedOptions = false;
    return;
  }
  const end = e.changedTouches[0];
  if (sw && e.type === "touchend" && end && flickAway(sw, end.clientX - sw.x0, end.clientY - sw.y0, e.timeStamp)) {
    return;
  }
  // a slow drag only pans: the peek springs back
  if (sw?.engaged) {
    springBack();
    return;
  }
  if (e.type !== "touchend" || !t?.ok || e.timeStamp - t.t >= TAP_MS) return;
  if (settings.changeBySwipe) onTap(t.x, t.y, e.timeStamp);
  else zoneTap(t.x);
}

// Tap mode: the sides navigate, the middle toggles the bars; no double tap, so no wait.
function zoneTap(x: number): void {
  const r = lb?.querySelector(".Lightbox-display")?.getBoundingClientRect();
  const share = (x - (r?.left ?? 0)) / (r?.width || window.innerWidth);
  if (share < TAP_ZONE) nav(-1);
  else if (share > 1 - TAP_ZONE) nav(1);
  else lb?.classList.toggle("inzlb-bars-hidden");
}

// Swipe mode: one tap toggles the bars once no second tap follows; two taps zoom.
function onTap(x: number, y: number, t: number): void {
  const prev = lastTap;
  clearTimeout(tapTimer);
  if (prev && t - prev.t < DOUBLE_TAP_MS && Math.hypot(x - prev.x, y - prev.y) < DOUBLE_TAP_SLOP) {
    lastTap = null;
    doubleTap(x, y);
    return;
  }
  lastTap = { x, y, t };
  tapTimer = window.setTimeout(() => {
    lastTap = null;
    lb?.classList.toggle("inzlb-bars-hidden");
  }, DOUBLE_TAP_MS);
}

// Zoomed in: back to the opening view; otherwise in towards the tap.
function doubleTap(cx: number, cy: number): void {
  const o = owned;
  if (!o) return;
  const start = startView(o.nat, o.size);
  if (o.v.s > start.s * 1.01) {
    animateTo(start, false);
    return;
  }
  const p = local(o, cx, cy);
  const s = clampScale(
    Math.max(coverScale(o.nat, o.size), fitScreenScale(o.nat, o.size) * DOUBLE_TAP_ZOOM),
    o.nat,
    o.size
  );
  animateTo(clampView(zoomAt(o.v, s, p.x, p.y), o.nat, o.size, freePan), true);
}

// The part of a one-finger drag the image cannot follow, past its edge, moves the carousel.
function dragSwipe(sw: Swipe, o: Owned, want: View, mx: number, my: number): void {
  const over = want.x - clampView(want, o.nat, o.size, false).x;
  if (!sw.engaged) {
    if (Math.abs(over) <= SWIPE_SLOP || Math.abs(mx) <= Math.abs(my)) return;
    sw.engaged = true;
    if (tap) tap.ok = false;
    lb?.classList.remove("inzlb-settle");
    lb?.classList.add("inzlb-swipe");
  }
  // continuous through the slop, so engaging does not jump
  sw.raw = over > 0 ? Math.max(0, over - SWIPE_SLOP) : Math.min(0, over + SWIPE_SLOP);
  const c = carousel;
  const neighbour = c?.children[(c ? currentIndex(c) : 0) + (sw.raw > 0 ? -1 : 1)];
  sw.offset = neighbour ? sw.raw : sw.raw * SWIPE_EDGE_DRAG;
  setSwipeOffset(sw.offset);
}

function setSwipeOffset(px: number): void {
  swipeOffset = px;
  lb?.style.setProperty("--inzlb-dx", `${px}px`);
}

/** px/ms over the last moments; a finger held still before lifting gives 0 */
function velocity(sw: Swipe, now: number): number {
  const first = sw.samples[0];
  const last = sw.samples[sw.samples.length - 1];
  return last.t > first.t && now - last.t < SWIPE_SAMPLE_MS ? (last.x - first.x) / (last.t - first.t) : 0;
}

// A flick changes the photo at any zoom. The pan it made is undone in state only:
// the photo slides out as it is and is remembered as it was before.
function flickAway(sw: Swipe, dx: number, dy: number, now: number): boolean {
  const v = velocity(sw, now);
  const c = carousel;
  if (!c || !isFlick(dx, dy, v)) return false;
  const o = owned;
  if (o && o === sw.owner && sw.v0) {
    o.v = sw.v0;
    o.moved = sw.moved0;
    o.fill = undefined;
    if (settings.remember) rememberView(o.key, { ...toNorm(o.v, o.nat, o.size), moved: o.moved });
  }
  lb?.classList.remove("inzlb-settle");
  lb?.classList.add("inzlb-swipe");
  // also past the last slide: Stash wraps or switches the page
  const timer = window.setTimeout(() => {
    // no navigation came: show the view the state now holds
    if (owned) apply(owned, owned.v);
    springBack();
  }, SWIPE_NAV_WAIT_MS);
  settle = { left: c.style.left, offset: swipeOffset, v, timer };
  nav(dx > 0 ? -1 : 1);
  return true;
}

// Stash moved the carousel by whole slides: the transform takes that up, so the
// photos stay where the finger left them, then eases to 0.
function onCarouselStyle(): void {
  const c = carousel;
  const s = settle;
  if (!c || !s || c.style.left === s.left) return;
  settle = null;
  clearTimeout(s.timer);
  const from = s.offset + ((parseFloat(s.left) - parseFloat(c.style.left)) * window.innerWidth) / 100;
  const ms = Math.abs(s.v) > 0.01 ? Math.abs(from / s.v) : SWIPE_MAX_MS;
  slideTo(from, Math.min(SWIPE_MAX_MS, Math.max(SWIPE_MIN_MS, ms)));
}

function slideTo(from: number, ms: number): void {
  const l = lb;
  const c = carousel;
  if (!l || !c) return;
  l.classList.remove("inzlb-settle");
  setSwipeOffset(from);
  // the start offset is laid out before the transition begins
  c.getBoundingClientRect();
  l.style.setProperty("--inzlb-ms", `${Math.round(ms)}ms`);
  l.classList.add("inzlb-settle");
  setSwipeOffset(0);
  clearTimeout(swipeTimer);
  swipeTimer = window.setTimeout(endSwipe, ms + 50);
}

function springBack(): void {
  if (settle) clearTimeout(settle.timer);
  settle = null;
  slideTo(swipeOffset, SWIPE_BACK_MS);
}

function endSwipe(): void {
  if (settle) clearTimeout(settle.timer);
  settle = null;
  clearTimeout(swipeTimer);
  swipeTimer = undefined;
  swipeOffset = 0;
  lb?.classList.remove("inzlb-swipe", "inzlb-settle");
  lb?.style.removeProperty("--inzlb-dx");
  lb?.style.removeProperty("--inzlb-ms");
}

/* ---------------------------------------------------------------- *
 * Keys
 * ---------------------------------------------------------------- */

function onKeyDown(e: KeyboardEvent): void {
  if (!lb) return;
  if (fullscreenPending && e.isTrusted && e.key !== "Escape") requestFullscreen();
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (isEditable(e.target) || document.body.classList.contains("modal-open")) return;
  const action = settings.keys.get(e.code);
  if (!action) return;
  e.preventDefault();
  e.stopPropagation();
  // a focused button would take Space as a click
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused !== document.body && lb.contains(focused)) focused.blur();
  freePan = true;
  if (owned) run(action, owned, e);
}

function onKeyUp(e: KeyboardEvent): void {
  if (!lb || e.ctrlKey || e.altKey || e.metaKey || isEditable(e.target)) return;
  if (settings.keys.has(e.code)) e.preventDefault();
}

// Switches Stash's own display mode, as picking it in the options would:
// Stash stores it and React's onChange takes the synthetic event.
function setDisplayMode(mode: DisplayMode): void {
  const select = optionsSelect("FIT_X");
  if (!select || select.value === mode) return;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, mode);
  select.dispatchEvent(new Event("change", { bubbles: true }));
  syncOptionChecks();
}

// Stash's mode under comfort fit: not Original, where Stash disables its scale-up
function stashModeUnder(m: Mode): DisplayMode {
  if (m !== "COMFORT") return m;
  const current = stashOptions().displayMode;
  return current === "ORIGINAL" ? "FIT_XY" : current;
}

function run(action: Action, o: Owned, e: KeyboardEvent): void {
  const { x: cx, y: cy } = visibleCenter(o.v, o.nat, o.size);
  // Aimed while the user has not moved the image; otherwise about the centre of
  // its visible part, so an image moved off-centre stays where it is.
  const target = (s: number) =>
    settings.aimUpper && !o.moved ? aimed(s, o.nat, o.size) : zoomAt(o.v, s, cx, cy);
  // the mode for every image, and the current one rescaled to it in place
  const mode = (m: Mode) => {
    setSwitches({ keepView: false, comfortFit: m === "COMFORT" });
    setDisplayMode(stashModeUnder(m));
    // the whole-image modes start over: the next Z or C aims again
    if (m === "FIT_XY" || m === "COMFORT") o.moved = false;
    commit(target(modeScale(o.nat, o.size, m)), o.moved);
    // also when nothing changed, so a repeated key visibly did something
    showIndicator(`${Math.round(o.v.s * 100)}%`);
  };
  if (action === "zoomIn" || action === "zoomOut") {
    // auto-repeat at the OS rate would zoom far too fast
    if (e.repeat && e.timeStamp - lastKeyZoom < KEY_REPEAT_MS) return;
    lastKeyZoom = e.timeStamp;
    animateZoom(action === "zoomIn" ? ZOOM_KEY_STEP : 1 / ZOOM_KEY_STEP, cx, cy);
    return;
  }
  if (e.repeat) return;
  stopAnim();
  switch (action) {
    case "original":
      mode("ORIGINAL");
      break;
    case "fitScreen":
      mode("FIT_XY");
      break;
    case "fitWidth":
      mode("FIT_X");
      break;
    case "comfortFit":
      mode("COMFORT");
      break;
    case "keepView":
      setKeepView(!settings.keepView);
      break;
    case "fill": {
      // fill the screen -> 100% -> back to where the cycle started; a step that
      // would change nothing (100% after Z) is skipped, so every press does something
      const f = o.fill ?? (o.fill = { next: 0, prev: o.v, prevMoved: o.moved });
      for (let i = 0; i < 3; i++) {
        const stepNo = f.next;
        f.next = (stepNo + 1) % 3;
        const v = stepNo === 0 ? target(coverScale(o.nat, o.size)) : stepNo === 1 ? target(1) : f.prev;
        if (sameView(clampView(v, o.nat, o.size, freePan), o.v)) continue;
        if (stepNo === 2) commit(v, f.prevMoved);
        else commit(v, o.moved, true);
        break;
      }
      break;
    }
  }
}

// Display mode or scale-up changed in Stash's options: re-place the current image.
// The keys' own synthetic change has placed it already.
function onChange(e: Event): void {
  if (!e.isTrusted) return;
  const t = e.target;
  if (!(t instanceof HTMLElement) || !lb?.contains(t) || t.closest(".inzlb-option")) return;
  const isMode = t instanceof HTMLSelectElement && !!t.querySelector('option[value="FIT_X"]');
  if (!isMode && t.id !== "scaleUp") return;
  // picking a display mode leaves keep-view and comfort fit, as Z/X/C do
  if (isMode) setSwitches({ keepView: false, comfortFit: false });
  // Stash's form re-renders with the new value after its state update
  window.setTimeout(() => {
    resetCurrent();
    syncOptionChecks();
  }, OPTION_SETTLE_MS);
}

/* ---------------------------------------------------------------- *
 * Lifecycle
 * ---------------------------------------------------------------- */

const LISTENERS: [string, (e: any) => void][] = [
  ["wheel", onWheel],
  ["mousedown", onMouseDown],
  ["mousemove", onMouseMove],
  ["mouseup", onMouseUp],
  ["click", onClick],
  ["pointerdown", onPointer],
  ["pointermove", onPointer],
  ["pointerup", onPointer],
  ["pointercancel", onPointer],
  ["touchstart", onTouchStart],
  ["touchmove", onTouchMove],
  ["touchend", onTouchEnd],
  ["touchcancel", onTouchEnd],
  ["keydown", onKeyDown],
  ["keyup", onKeyUp],
  ["change", onChange],
];
const LISTEN = { capture: true, passive: false };

const carouselObserver = new MutationObserver(() => {
  onCarouselStyle();
  sync();
});

function attach(el: HTMLElement): void {
  lb = el;
  fullscreenTried = false;
  kept = null;
  fullscreenPending = false;
  fullscreenOwned = !!document.fullscreenElement && el.contains(document.fullscreenElement);
  syncClasses();
  for (const [type, fn] of LISTENERS) window.addEventListener(type, fn, LISTEN);
  document.addEventListener("fullscreenchange", onFullscreenChange);
  sync();
  openFullscreenOnce();
}

function detach(): void {
  release();
  endSwipe();
  for (const [type, fn] of LISTENERS) window.removeEventListener(type, fn, LISTEN);
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  fullscreenOwned = false;
  carouselObserver.disconnect();
  clearPreload();
  carousel = null;
  lb = null;
  endDrag();
  pressClosedOptions = false;
  touching = false;
  touchBase = null;
  tap = null;
  swipe = null;
  touchClosedOptions = false;
  lastTap = null;
  clearTimeout(tapTimer);
  lastReleased = null;
  clearTimeout(releasedTimer);
  cancelAnimationFrame(preplaceFrame);
  preplaceFrame = 0;
  indicator = null;
  indicatorText = null;
  clearTimeout(indicatorTimer);
  fullscreenPending = false;
}

function onDomChange(): void {
  const el = (found[0] as HTMLElement | undefined) ?? null;
  if (el !== lb) {
    if (lb) detach();
    if (el) attach(el);
  } else if (lb) {
    sync();
  }
}

patchKeySettings();

let defaultsWritten = false;
watchPluginConfig(PLUGIN_ID, (raw) => {
  applySettings(raw);
  // once per page load, so a failing write is not retried on every change
  const missing = missingDefaults(raw);
  if (!defaultsWritten && Object.keys(missing).length) {
    defaultsWritten = true;
    saving = saving
      .then(() => savePluginSettings(PLUGIN_ID, missing))
      .catch((e) => console.error("inzLightbox: defaults", e));
  }
  if (!lb) return;
  syncOptionChecks();
  syncClasses();
  if (carousel) preload(carousel, currentIndex(carousel));
  schedulePreplace();
  openFullscreenOnce();
});
touchQuery.addEventListener("change", syncClasses);
new MutationObserver(onDomChange).observe(document.body, { childList: true, subtree: true });
window.addEventListener("pagehide", () => flushViews());
onDomChange();
