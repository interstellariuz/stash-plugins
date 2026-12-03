/**
 * INZ Videoplayer: PotPlayer-style mouse zoom and pan for the scene player, and an
 * MX Player-style layer for mobile devices.
 *
 *   - Ctrl + drag right and down: zoom into the rectangle, fitted by its larger side;
 *     any other direction resets to the fit mode.
 *   - Alt + drag: move the video freely, off screen too.
 *   - Fit mode button: fit to screen -> crop -> 100% (one video pixel per screen pixel).
 *   - Mobile: the fit and rotate buttons sit in a bar at the top of the player; a scene
 *     opens in crop; fullscreen keeps the orientation the screen is in; the rotate
 *     button turns it 90 degrees and back; a horizontal swipe stops the picture and
 *     seeks, 180 s per player width, showing the target time, the change and the scrubber sprite's
 *     picture in place of the video.
 *
 * Works on the DOM like inzLightbox: capture listeners on window run before
 * video.js's own, and the <video> is placed through CSS variables on the player.
 * Position is kept as a fraction of the player box, so translate() percentages
 * carry it through fullscreen and resizes unchanged.
 */

import { savePluginSettings, watchPluginConfig } from "../../shared/config";
import { readJson, writeJson } from "../../shared/storage";
import * as preview from "./preview";
import { formatDelta, formatTime, seekTarget } from "./seek";
import { missingDefaults, parseSettings, PLUGIN_ID } from "./settings";

// s = 1 is Stash's own fit; x, y are fractions of the player box
interface View {
  s: number;
  x: number;
  y: number;
}

interface Gesture {
  mode: "rect" | "pan";
  x0: number;
  y0: number;
  v0: View;
  moved: boolean;
}

interface Swipe {
  id: number;
  x0: number;
  y0: number;
  start: number;
  duration: number;
  target: number;
  // the horizontal move passed SLOP_TOUCH; the swipe is ours from here on
  seeking: boolean;
  // the playback rate the swipe froze to 0, given back after it; null when it was paused
  frozenRate: number | null;
}

type FitMode = "fit" | "crop" | "native";
type Orient = "landscape" | "portrait";

const SLOP = 4;
const SLOP_TOUCH = 10;
// a right-down drag thinner than this is ignored rather than zoomed absurdly far
const MIN_RECT = 8;
// Hard limit on the zoomed video's size in device pixels: the GPU gets the whole
// scaled quad, clip or not, and an 8K video ~60000 px wide reset the NVIDIA driver
// (TDR). 16384 is D3D11's largest texture side. Enforced on every view change, as
// the player's size and the stream's resolution change under a kept view.
const MAX_LAYER_PX = 16384;
// within it, zoom stops at 8x8 screen pixels per video pixel; low-res video still
// gets 4x of the fit
const MAX_NATIVE = 8;
const MIN_MAX_SCALE = 4;
const TOAST_MS = 900;
const IDENTITY: View = { s: 1, x: 0, y: 0 };
// mouse gestures do not start on the player's own controls
const CONTROLS = ".vjs-control-bar, .vjs-menu, .vjs-modal-dialog, .vjs-big-play-button, .vjs-button, button, .inzvp-topbar";
// a swipe may start on Stash's big centre buttons: moving cancels their tap
const SWIPE_EXCLUDE = ".vjs-control-bar, .vjs-menu, .vjs-modal-dialog, .inzvp-topbar";
const STORE_KEY = "inzVideoplayer";
const LEGACY_STORE_KEY = "inzVideoZoom";

const FIT_MODES: FitMode[] = ["fit", "crop", "native"];
const FIT_LABEL: Record<FitMode, string> = { fit: "Fit to screen", crop: "Crop", native: "100%" };
// MX Player's: a rounded frame with arrows out of the centre, a square inset in it
// (100%), or a fill inset in it (crop)
const FRAME = `<rect x="2" y="4" width="20" height="16" rx="3.5" fill="none" stroke="currentColor" stroke-width="2"/>`;
const svg = (inner: string) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">${FRAME}${inner}</svg>`;
const FIT_ICON: Record<FitMode, string> = {
  fit: svg(
    `<path d="M11 12H6.5m0 0 2.5-2.5M6.5 12l2.5 2.5M13 12h4.5m0 0L15 9.5m2.5 2.5L15 14.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  ),
  native: svg(`<rect x="8" y="8" width="8" height="8" rx="1.5" fill="currentColor"/>`),
  crop: svg(`<rect x="5.5" y="7.5" width="13" height="9" rx="1.5" fill="currentColor"/>`),
};
const ORIENT_LABEL: Record<Orient, string> = { landscape: "Landscape", portrait: "Portrait" };
const ROTATE_ICON =
  `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M16.48 2.52c3.27 1.55 5.61 4.72 5.97 8.48h1.5C23.44 4.84 18.29 0 12 0l-.66.03 3.81 3.81 1.33-1.32zm-6.25-.77a1.49 1.49 0 0 0-2.12 0L1.75 8.11a1.49 1.49 0 0 0 0 2.12l12.02 12.02c.59.59 1.54.59 2.12 0l6.36-6.36c.59-.59.59-1.54 0-2.12L10.23 1.75zm4.6 19.44L2.81 9.17l6.36-6.36 12.02 12.02-6.36 6.36zm-7.31.29C4.25 19.94 1.91 16.76 1.55 13H.05C.56 19.16 5.71 24 12 24l.66-.03-3.81-3.81-1.33 1.32z"/></svg>`;

const found = document.getElementsByClassName("video-js");
const mobileQuery = matchMedia("(pointer: coarse)");
let settings = parseSettings({});
let player: HTMLElement | null = null;
let view: View = IDENTITY;
// a gesture moved the view off the fit mode's placement
let custom = false;
let sceneKey: string | null = null;
let gesture: Gesture | null = null;
let swipe: Swipe | null = null;
let overlay: HTMLElement | null = null;
let seekBox: HTMLElement | null = null;
let suppressClick = false;
// Alt released after an Alt gesture would open the browser menu
let swallowAlt = false;
let hover = false;
let toast: HTMLElement | null = null;
let toastTimer: number | undefined;
let resize: ResizeObserver | null = null;

// the remembered fit mode; on mobile with cropOnMobile each scene starts in crop instead
let storedFit: FitMode = loadFit();
let fitMode: FitMode = storedFit;

// The orientation this fullscreen session holds, decided once on entry: null when
// orientation is left to Stash. Asked for by the rotate button before fullscreen.
let session: { orient: Orient | null } | null = null;
let pendingOrient: Orient | null = null;
let lockOrig: ((o: string) => Promise<void>) | null = null;

/* ---------------------------------------------------------------- *
 * Storage
 * ---------------------------------------------------------------- */

function loadFit(): FitMode {
  const saved = (readJson("local", STORE_KEY) ?? readJson("local", LEGACY_STORE_KEY) ?? {}) as { fitMode?: unknown };
  return FIT_MODES.includes(saved.fitMode as FitMode) ? (saved.fitMode as FitMode) : "fit";
}

function store(): void {
  // private mode or blocked storage: the choice lasts for this page only
  writeJson("local", STORE_KEY, { fitMode: storedFit });
}

/* ---------------------------------------------------------------- *
 * Lookups
 * ---------------------------------------------------------------- */

function video(): HTMLVideoElement | null {
  return player?.querySelector<HTMLVideoElement>("video.vjs-tech") ?? null;
}

// video.js puts the player object on its element
function vjs(): any {
  return (player as any)?.player ?? null;
}

// videojs-vr renders into a canvas next to the tech; zooming the hidden video is pointless
function isVr(): boolean {
  return !!player?.querySelector(":scope > canvas");
}

function usable(v: HTMLVideoElement | null): v is HTMLVideoElement {
  return !!v && v.videoWidth > 0 && !isVr();
}

// /scene/<id>/stream..., the same for every stream of one scene
function keyOf(v: HTMLVideoElement): string {
  const src = v.currentSrc || v.src;
  const m = /\/scene\/(\d+)\//.exec(src);
  return m ? m[1] : src;
}

function isFullscreen(): boolean {
  const el = document.fullscreenElement;
  return !!el && !!player && (el === player || el.contains(player));
}

// phones and tablets: a finger is the pointer
function isMobile(): boolean {
  return mobileQuery.matches;
}

function currentOrient(): Orient {
  return (screen.orientation?.type ?? "").startsWith("portrait") ? "portrait" : "landscape";
}

/** Time and length as video.js sees them: Stash's transcodes offset the element's own. */
function currentTime(): number {
  const p = vjs();
  return p ? p.currentTime() : video()?.currentTime ?? 0;
}

function duration(): number {
  const p = vjs();
  return p ? p.duration() : video()?.duration ?? NaN;
}

/* ---------------------------------------------------------------- *
 * View
 * ---------------------------------------------------------------- */

/** Largest scale that keeps the zoomed player box within MAX_LAYER_PX. */
function safeScale(): number {
  const p = player;
  const side = p ? Math.max(p.clientWidth, p.clientHeight) * devicePixelRatio : 0;
  return side > 0 ? MAX_LAYER_PX / side : 1;
}

/** Scaled down about the player's centre to the safe scale, when beyond it. */
function bounded(v: View): View {
  const lim = safeScale();
  if (v.s <= lim) return v;
  const k = lim / v.s;
  return { s: lim, x: 0.5 - (0.5 - v.x) * k, y: 0.5 - (0.5 - v.y) * k };
}

function apply(next: View): void {
  const v = bounded(next);
  view = v;
  if (!player) return;
  const on = v.s !== 1 || v.x !== 0 || v.y !== 0;
  player.classList.toggle("inzvp-on", on);
  const st = player.style;
  if (!on) {
    st.removeProperty("--inzvp-x");
    st.removeProperty("--inzvp-y");
    st.removeProperty("--inzvp-s");
    return;
  }
  st.setProperty("--inzvp-x", `${v.x * 100}%`);
  st.setProperty("--inzvp-y", `${v.y * 100}%`);
  st.setProperty("--inzvp-s", `${v.s}`);
}

/** Scale showing one video pixel per device pixel; null until the video's size is known. */
function nativeScale(): number | null {
  const v = video();
  const p = player;
  if (!p || !usable(v) || !p.clientWidth || !p.clientHeight) return null;
  return 1 / (Math.min(p.clientWidth / v.videoWidth, p.clientHeight / v.videoHeight) * devicePixelRatio);
}

function maxScale(): number {
  const n = nativeScale();
  return Math.min(safeScale(), n === null ? MIN_MAX_SCALE : Math.max(MIN_MAX_SCALE, n * MAX_NATIVE));
}

/** The fit mode's placement, centred; Stash's fit until the video's size is known. */
function modeView(): View {
  const v = video();
  const p = player;
  const n = nativeScale();
  if (fitMode === "fit" || !p || !v || n === null) return IDENTITY;
  const rw = p.clientWidth / v.videoWidth;
  const rh = p.clientHeight / v.videoHeight;
  // crop fills the box; native shows one video pixel per device pixel
  const s = fitMode === "crop" ? Math.max(rw, rh) / Math.min(rw, rh) : n;
  return { s, x: (1 - s) / 2, y: (1 - s) / 2 };
}

function resetView(): void {
  custom = false;
  apply(modeView());
}

/** Fit rectangle r (player pixels) into the box, centred, on top of the current view. */
function zoomToRect(r: { l: number; t: number; w: number; h: number }, W: number, H: number): void {
  const want = view.s * Math.min(W / r.w, H / r.h);
  const max = Math.max(maxScale(), view.s);
  const s = Math.min(max, want);
  if (want > max) showToast(`Max zoom ${Math.round(s * 100)}%`);
  // the element point under the rectangle's centre goes to the box centre
  const px = (r.l + r.w / 2 - view.x * W) / view.s;
  const py = (r.t + r.h / 2 - view.y * H) / view.s;
  custom = true;
  apply({ s, x: (W / 2 - px * s) / W, y: (H / 2 - py * s) / H });
}

// a kept view is checked again: a larger player lowers the safe scale
function onResize(): void {
  apply(custom ? view : modeView());
}

/* ---------------------------------------------------------------- *
 * Overlays
 * ---------------------------------------------------------------- */

function drawRect(l: number, t: number, w: number, h: number, zoom: boolean): void {
  if (!player) return;
  if (!overlay || !overlay.isConnected) {
    overlay = document.createElement("div");
    overlay.className = "inzvp-rect";
    player.appendChild(overlay);
  }
  overlay.classList.toggle("inzvp-rect-reset", !zoom);
  const st = overlay.style;
  st.left = `${l}px`;
  st.top = `${t}px`;
  st.width = `${w}px`;
  st.height = `${h}px`;
}

function removeRect(): void {
  overlay?.remove();
  overlay = null;
}

function showToast(text: string): void {
  if (!player) return;
  if (!toast || !toast.isConnected) {
    toast = document.createElement("div");
    toast.className = "inzvp-toast";
    player.appendChild(toast);
  }
  toast.textContent = text;
  toast.classList.add("inzvp-show");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast?.classList.remove("inzvp-show"), TOAST_MS);
}

/* ---------------------------------------------------------------- *
 * Buttons: in the control bar for a mouse, in a top bar on mobile
 * ---------------------------------------------------------------- */

function orientSupported(): boolean {
  const so = screen.orientation as any;
  // desktop browsers have lock() but always refuse it
  return typeof so?.lock === "function" && isMobile();
}

function makeButton(cls: string, onPress: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `vjs-control vjs-button ${cls}`;
  b.innerHTML = `<span class="inzvp-icon" aria-hidden="true"></span><span class="vjs-control-text" aria-live="polite"></span>`;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    // the bars stay up a while after a press, as after one on the control bar
    vjs()?.userActive?.(true);
    onPress();
  });
  return b;
}

function ensureButtons(): void {
  const p = player;
  if (!p) return;
  if (isMobile()) {
    p.querySelector(".vjs-control-bar .inzvp-fit-button")?.remove();
    if (p.querySelector(":scope > .inzvp-topbar")) return;
    const top = document.createElement("div");
    top.className = "inzvp-topbar";
    top.appendChild(makeButton("inzvp-fit-button", cycleFit));
    if (orientSupported()) {
      const rot = makeButton("inzvp-orient-button", toggleOrient);
      rot.querySelector(".inzvp-icon")!.innerHTML = ROTATE_ICON;
      top.appendChild(rot);
    }
    p.appendChild(top);
  } else {
    p.querySelector(":scope > .inzvp-topbar")?.remove();
    const bar = p.querySelector(".vjs-control-bar");
    if (!bar || bar.querySelector(".inzvp-fit-button")) return;
    bar.insertBefore(makeButton("inzvp-fit-button", cycleFit), bar.querySelector(".vjs-fullscreen-control"));
  }
  labelButtons(true);
}

function labelButtons(force = false): void {
  const fit = player?.querySelector(".inzvp-fit-button");
  if (fit instanceof HTMLElement && (force || fit.dataset.mode !== fitMode)) {
    fit.dataset.mode = fitMode;
    fit.querySelector(".inzvp-icon")!.innerHTML = FIT_ICON[fitMode];
    fit.querySelector(".vjs-control-text")!.textContent = `Fit mode: ${FIT_LABEL[fitMode]}`;
    fit.setAttribute("title", `Fit mode: ${FIT_LABEL[fitMode]}`);
  }
  const rot = player?.querySelector(".inzvp-orient-button");
  if (rot) {
    const held = session?.orient;
    const text = held ? `Orientation: ${ORIENT_LABEL[held]} (rotate)` : "Rotate";
    rot.querySelector(".vjs-control-text")!.textContent = text;
    rot.setAttribute("title", text);
    rot.classList.toggle("inzvp-orient-set", !!held);
  }
}

// mobile: crop for every scene, the button changing the current one only
function cropPerScene(): boolean {
  return isMobile() && settings.cropOnMobile;
}

function cycleFit(): void {
  fitMode = FIT_MODES[(FIT_MODES.indexOf(fitMode) + 1) % FIT_MODES.length];
  if (!cropPerScene()) {
    storedFit = fitMode;
    store();
  }
  labelButtons();
  resetView();
  const v = video();
  // 100% names the zoom it needs over Stash's fit: 200% for 4K on a 1080p screen
  const extra = fitMode === "native" && usable(v) ? ` (${Math.round(view.s * 100)}% zoom)` : "";
  showToast(FIT_LABEL[fitMode] + extra);
}

/* ---------------------------------------------------------------- *
 * Orientation
 * ---------------------------------------------------------------- */

/**
 * The orientation the current fullscreen session holds, decided at its first
 * call: what the rotate button asked for, else the screen's own with
 * keepOrientation, else none (Stash's handling).
 */
function sessionOrient(): Orient | null {
  if (!isFullscreen()) return null;
  if (!session) {
    const keep = settings.keepOrientation && orientSupported() ? currentOrient() : null;
    session = { orient: pendingOrient ?? keep };
    pendingOrient = null;
    labelButtons();
  }
  return session.orient;
}

function lock(o: Orient, announceFailure: boolean): void {
  const so = screen.orientation as any;
  const fn = lockOrig ?? ((x: string) => so.lock(x));
  Promise.resolve()
    .then(() => fn(o))
    .catch(() => announceFailure && showToast("This browser cannot lock the orientation"));
}

function applyOrient(): void {
  const o = sessionOrient();
  if (o) lock(o, false);
}

// Only when the screen is off the held orientation: a lock call that changes
// nothing is not made, in case it is what disturbs the browser.
function restoreOrient(): void {
  const o = sessionOrient();
  if (o && currentOrient() !== o) lock(o, false);
}

function toggleOrient(): void {
  const next: Orient = currentOrient() === "portrait" ? "landscape" : "portrait";
  if (!isFullscreen()) {
    // entering fullscreen locks it, in onFullscreenChange or in Stash's own lock call
    pendingOrient = next;
    const p = vjs();
    Promise.resolve()
      .then(() => (p ? p.requestFullscreen() : player?.requestFullscreen()))
      .catch(() => (pendingOrient = null));
    return;
  }
  sessionOrient();
  session!.orient = next;
  labelButtons();
  showToast(ORIENT_LABEL[next]);
  lock(next, true);
}

// videojs-mobile-ui locks landscape on entering fullscreen (lockToLandscapeOnEnter)
// and on turning the device while playing. While a fullscreen session holds an
// orientation, those calls lock that one instead, so the screen never turns there
// and back.
function wrapLock(): void {
  const so = screen.orientation as any;
  if (!so || typeof so.lock !== "function") return;
  const orig = so.lock.bind(so) as (o: string) => Promise<void>;
  try {
    so.lock = (o: string) => orig(sessionOrient() ?? o);
    lockOrig = orig;
  } catch {
    // read-only: Stash's lock lands first and onFullscreenChange's follows
  }
}

// videojs-mobile-ui leaves fullscreen when the device turns to portrait and locks
// landscape when it turns back; while a fullscreen session holds an orientation, its
// handler is held off. It assigns screen.orientation.onchange on every scene load,
// so the property is replaced by one that keeps the handler and calls it when allowed.
function guardOrientation(): void {
  const so = screen.orientation as any;
  if (!so || !orientSupported()) return;
  let handler: ((e: Event) => void) | null = typeof so.onchange === "function" ? so.onchange : null;
  try {
    so.onchange = null;
    Object.defineProperty(so, "onchange", {
      configurable: true,
      get: () => handler,
      set: (h: unknown) => {
        handler = typeof h === "function" ? (h as (e: Event) => void) : null;
      },
    });
  } catch {
    return;
  }
  so.addEventListener("change", (e: Event) => {
    if (session?.orient && isFullscreen()) {
      // something else turned the screen: back to the held orientation
      if (currentOrient() !== session.orient) applyOrient();
      return;
    }
    handler?.call(so, e);
  });
}

// after video.js's and mobile-ui's own fullscreenchange handlers, so this lock wins
function onFullscreenChange(): void {
  if (isFullscreen()) {
    window.setTimeout(applyOrient, 0);
    return;
  }
  const held = session?.orient;
  session = null;
  pendingOrient = null;
  labelButtons();
  if (held) {
    try {
      (screen.orientation as any)?.unlock();
    } catch {
      // nothing locked
    }
  }
}

/* ---------------------------------------------------------------- *
 * Mouse
 * ---------------------------------------------------------------- */

function endGesture(): void {
  gesture = null;
  removeRect();
  player?.classList.remove("inzvp-drawing", "inzvp-grabbing");
}

function setHoverMods(e: MouseEvent | KeyboardEvent | null): void {
  const p = player;
  if (!p) return;
  p.classList.toggle("inzvp-ctrl", !!e && hover && e.ctrlKey && !e.altKey);
  p.classList.toggle("inzvp-alt", !!e && hover && e.altKey && !e.ctrlKey);
}

function onMouseDown(e: MouseEvent): void {
  const p = player;
  if (!p || e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey === e.altKey) return;
  const t = e.target;
  if (!(t instanceof Element) || !p.contains(t) || t.closest(CONTROLS)) return;
  if (!usable(video())) return;
  // no text selection, no native drag; video.js sees nothing of the gesture
  e.preventDefault();
  e.stopPropagation();
  const mode = e.ctrlKey ? "rect" : "pan";
  if (mode === "pan") swallowAlt = true;
  gesture = { mode, x0: e.clientX, y0: e.clientY, v0: view, moved: false };
}

function onMouseMove(e: MouseEvent): void {
  hover = !!player && e.target instanceof Node && player.contains(e.target);
  setHoverMods(e);
  const g = gesture;
  const p = player;
  if (!g || !p) return;
  if (!(e.buttons & 1)) {
    // released outside the window
    endGesture();
    return;
  }
  e.stopPropagation();
  const dx = e.clientX - g.x0;
  const dy = e.clientY - g.y0;
  if (!g.moved && Math.hypot(dx, dy) > SLOP) {
    g.moved = true;
    p.classList.add(g.mode === "rect" ? "inzvp-drawing" : "inzvp-grabbing");
  }
  if (!g.moved) return;
  if (g.mode === "pan") {
    custom = true;
    apply({ s: g.v0.s, x: g.v0.x + dx / p.clientWidth, y: g.v0.y + dy / p.clientHeight });
    return;
  }
  const r = p.getBoundingClientRect();
  drawRect(Math.min(g.x0, e.clientX) - r.left, Math.min(g.y0, e.clientY) - r.top, Math.abs(dx), Math.abs(dy), dx > 0 && dy > 0);
}

function onMouseUp(e: MouseEvent): void {
  const g = gesture;
  const p = player;
  if (!g || e.button !== 0) return;
  endGesture();
  if (!g.moved || !p) return;
  e.stopPropagation();
  // the click that follows must not reach video.js's play/pause toggle
  suppressClick = true;
  window.setTimeout(() => (suppressClick = false), 0);
  if (g.mode !== "rect") return;
  const dx = e.clientX - g.x0;
  const dy = e.clientY - g.y0;
  if (dx > 0 && dy > 0) {
    if (dx < MIN_RECT || dy < MIN_RECT) return;
    const r = p.getBoundingClientRect();
    zoomToRect({ l: g.x0 - r.left, t: g.y0 - r.top, w: dx, h: dy }, p.clientWidth, p.clientHeight);
  } else {
    resetView();
  }
}

function onClick(e: MouseEvent): void {
  if (!suppressClick) return;
  suppressClick = false;
  e.preventDefault();
  e.stopPropagation();
}

function onKey(e: KeyboardEvent): void {
  setHoverMods(e);
  if (e.type === "keyup" && e.key === "Alt" && swallowAlt) {
    swallowAlt = false;
    e.preventDefault();
  }
}

function onBlur(): void {
  endGesture();
  endSwipe(false);
  setHoverMods(null);
}

/* ---------------------------------------------------------------- *
 * Swipe to seek
 * ---------------------------------------------------------------- */

function touchOf(e: TouchEvent, id: number): Touch | null {
  for (const t of Array.from(e.changedTouches)) if (t.identifier === id) return t;
  return null;
}

function onTouchStart(e: TouchEvent): void {
  // a second finger: not a swipe
  if (swipe) endSwipe(false);
  const p = player;
  if (!p || e.touches.length !== 1) return;
  const t = e.target;
  if (!(t instanceof Element) || !p.contains(t) || t.closest(SWIPE_EXCLUDE) || isVr()) return;
  const v = video();
  const d = duration();
  if (!v || !(d > 0) || !Number.isFinite(d)) return;
  const touch = e.touches[0];
  const start = currentTime();
  // video.js still gets the touchstart: a touch that never becomes a swipe is its tap
  swipe = {
    id: touch.identifier,
    x0: touch.clientX,
    y0: touch.clientY,
    start,
    duration: d,
    target: start,
    seeking: false,
    frozenRate: null,
  };
}

function onTouchMove(e: TouchEvent): void {
  const s = swipe;
  const p = player;
  if (!s || !p) return;
  const touch = touchOf(e, s.id);
  if (!touch) return;
  const dx = touch.clientX - s.x0;
  const dy = touch.clientY - s.y0;
  if (!s.seeking) {
    if (Math.hypot(dx, dy) <= SLOP_TOUCH) return;
    if (Math.abs(dx) <= Math.abs(dy)) {
      // vertical: the page scrolls
      swipe = null;
      return;
    }
    s.seeking = true;
    s.frozenRate = freeze();
    const v = video();
    if (settings.seekPreview && v) preview.prepare(v.currentSrc || v.src);
    p.classList.add("inzvp-seeking");
  }
  if (e.cancelable) e.preventDefault();
  e.stopPropagation();
  s.target = seekTarget(s.start, dx, p.clientWidth, s.duration);
  drawSeek(s);
}

function onTouchEnd(e: TouchEvent): void {
  const s = swipe;
  if (!s || !touchOf(e, s.id)) return;
  if (!s.seeking) {
    swipe = null;
    return;
  }
  // no tap for video.js, no click after it
  if (e.cancelable) e.preventDefault();
  e.stopPropagation();
  endSwipe(e.type === "touchend");
}

function endSwipe(commit: boolean): void {
  const s = swipe;
  swipe = null;
  player?.classList.remove("inzvp-seeking");
  seekBox?.remove();
  seekBox = null;
  preview.hide();
  if (!s?.seeking) return;
  if (commit) {
    // one seek, through video.js: Stash's transcodes reload the stream on each
    const p = vjs();
    if (p) p.currentTime(s.target);
    else {
      const v = video();
      if (v) v.currentTime = s.target;
    }
  }
  if (s.frozenRate !== null) unfreeze(s.frozenRate);
}

// The swipe stops the picture and the sound with playback rate 0 rather than a
// pause: a pause and the play after it fire the events on which the browser and
// mobile-ui touch the screen orientation. The rate is set on the element, so
// video.js keeps its own.
function freeze(): number | null {
  const v = video();
  if (!v || v.paused || v.playbackRate === 0) return null;
  const rate = v.playbackRate;
  v.playbackRate = 0;
  return rate;
}

function unfreeze(rate: number): void {
  const v = video();
  if (v && v.playbackRate === 0) v.playbackRate = rate;
}

function drawSeek(s: Swipe): void {
  const p = player;
  if (!p) return;
  if (!seekBox || !seekBox.isConnected) {
    seekBox = document.createElement("div");
    seekBox.className = "inzvp-seek";
    seekBox.innerHTML = `<div class="inzvp-seek-time"></div><div class="inzvp-seek-delta"></div>`;
    p.appendChild(seekBox);
  }
  const v = video();
  if (settings.seekPreview && v) preview.render(p, v, s.target, v.videoWidth ? v.videoWidth / v.videoHeight : null);
  else preview.hide();
  // hours only for a video that has them
  seekBox.querySelector(".inzvp-seek-time")!.textContent = formatTime(s.target, s.duration >= 3600);
  seekBox.querySelector(".inzvp-seek-delta")!.textContent = formatDelta(s.target - s.start);
}

/* ---------------------------------------------------------------- *
 * Media
 * ---------------------------------------------------------------- */

// media events do not bubble, but capture on window still sees them
function onLoadStart(e: Event): void {
  const v = video();
  if (e.target !== v || !v) return;
  const key = keyOf(v);
  if (key !== sceneKey) {
    sceneKey = key;
    startScene();
  }
  restoreOrient();
}

function startScene(): void {
  fitMode = cropPerScene() ? "crop" : storedFit;
  labelButtons();
  preview.reset();
  resetView();
}

// the fit mode needs the video's size, unknown at loadstart
function onMetadata(e: Event): void {
  if (e.target !== video()) return;
  apply(custom ? view : modeView());
  restoreOrient();
}

// mobile-ui unlocks on "ended"; the lock comes back after its handler
function onEnded(e: Event): void {
  if (e.target === video()) window.setTimeout(applyOrient, 0);
}

/* ---------------------------------------------------------------- *
 * Lifecycle
 * ---------------------------------------------------------------- */

const LISTENERS: [string, (e: any) => void][] = [
  ["mousedown", onMouseDown],
  ["mousemove", onMouseMove],
  ["mouseup", onMouseUp],
  ["click", onClick],
  ["keydown", onKey],
  ["keyup", onKey],
  ["touchstart", onTouchStart],
  ["touchmove", onTouchMove],
  ["touchend", onTouchEnd],
  ["touchcancel", onTouchEnd],
  ["loadstart", onLoadStart],
  ["loadedmetadata", onMetadata],
  ["ended", onEnded],
];
const LISTEN = { capture: true, passive: false };

function syncClasses(): void {
  player?.classList.toggle("inzvp-swipe", isMobile());
}

function attach(el: HTMLElement): void {
  player = el;
  view = IDENTITY;
  custom = false;
  const v = video();
  sceneKey = v && (v.currentSrc || v.src) ? keyOf(v) : null;
  fitMode = cropPerScene() ? "crop" : storedFit;
  for (const [type, fn] of LISTENERS) window.addEventListener(type, fn, LISTEN);
  window.addEventListener("blur", onBlur);
  document.addEventListener("fullscreenchange", onFullscreenChange);
  resize = new ResizeObserver(onResize);
  resize.observe(el);
  ensureButtons();
  syncClasses();
  apply(modeView());
}

function detach(): void {
  endGesture();
  endSwipe(false);
  for (const [type, fn] of LISTENERS) window.removeEventListener(type, fn, LISTEN);
  window.removeEventListener("blur", onBlur);
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  resize?.disconnect();
  resize = null;
  clearTimeout(toastTimer);
  toast = null;
  preview.reset();
  player = null;
  session = null;
  pendingOrient = null;
  hover = false;
  swallowAlt = false;
}

function onDomChange(): void {
  let el: HTMLElement | null = null;
  for (const c of Array.from(found)) {
    if (c instanceof HTMLElement && c.closest(".VideoPlayer")) {
      el = c;
      break;
    }
  }
  if (el === player) {
    // video.js builds the control bar after the element is in the page
    if (player) ensureButtons();
    return;
  }
  if (player) detach();
  if (el) attach(el);
}

// a hybrid device switching between mouse and finger moves the buttons
function onPointerKind(): void {
  if (!player) return;
  player.querySelectorAll(".inzvp-fit-button, .inzvp-topbar").forEach((b) => b.remove());
  ensureButtons();
  syncClasses();
}

let defaultsWritten = false;
watchPluginConfig(PLUGIN_ID, (raw) => {
  settings = parseSettings(raw);
  // once per page load, so a failing write is not retried on every change
  const missing = missingDefaults(raw);
  if (!defaultsWritten && Object.keys(missing).length) {
    defaultsWritten = true;
    savePluginSettings(PLUGIN_ID, missing).catch((e) => console.error(`${PLUGIN_ID}: defaults`, e));
  }
  syncClasses();
});

wrapLock();
guardOrientation();
mobileQuery.addEventListener("change", onPointerKind);
new MutationObserver(onDomChange).observe(document.body, { childList: true, subtree: true });
onDomChange();
