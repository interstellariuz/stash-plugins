/**
 * Plugin settings (inzLightbox.yml) and the values in effect. Read live and
 * written back through shared/config.ts, by index.ts.
 */


export const PLUGIN_ID = "inzLightbox";

export type Action =
  | "fill"
  | "zoomIn"
  | "zoomOut"
  | "original"
  | "fitScreen"
  | "fitWidth"
  | "comfortFit"
  | "keepView";

export interface Settings {
  autoFullscreen: boolean;
  /** desktop: header and footer over the photo, shown while the mouse is on them */
  barsOnHover: boolean;
  remember: boolean;
  smooth: boolean;
  indicator: boolean;
  /** the next image takes the previous one's zoom and position */
  keepView: boolean;
  /** comfort fit replaces Stash's display mode */
  comfortFit: boolean;
  /** placements that overflow aim at the upper part, until the user moves the image */
  aimUpper: boolean;
  /** touch: a flick changes the photo instead of the tap zones */
  changeBySwipe: boolean;
  /** off: Stash's own loading, slides off screen not rendered either */
  preload: boolean;
  /** images loaded and decoded ahead of / behind the current one */
  preloadAhead: number;
  preloadBehind: number;
  /** KeyboardEvent.code -> action */
  keys: Map<string, Action>;
}

/** [setting, action, default] */
export const KEY_SETTINGS: [string, Action, string][] = [
  ["keyFill", "fill", "Space"],
  ["keyZoomIn", "zoomIn", "ArrowUp"],
  ["keyZoomOut", "zoomOut", "ArrowDown"],
  ["keyOriginal", "original", "Z"],
  ["keyFitScreen", "fitScreen", "X"],
  ["keyFitWidth", "fitWidth", "C"],
  ["keyComfortFit", "comfortFit", "V"],
  ["keyKeepView", "keepView", "B"],
];

const KEY_ALIASES: Record<string, string> = {
  space: "Space",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  enter: "Enter",
  tab: "Tab",
  backspace: "Backspace",
  minus: "Minus",
  equal: "Equal",
  plus: "Equal",
  pageup: "PageUp",
  pagedown: "PageDown",
  home: "Home",
  end: "End",
  insert: "Insert",
  delete: "Delete",
};

/** "z" -> KeyZ, "5" -> Digit5, aliases as above; anything else is taken as a code. */
export function keyCode(token: string): string | null {
  const t = token.trim();
  if (!t) return null;
  if (/^[a-z]$/i.test(t)) return `Key${t.toUpperCase()}`;
  if (/^[0-9]$/.test(t)) return `Digit${t}`;
  if (/^f([1-9]|1[0-2])$/i.test(t)) return t.toUpperCase();
  return KEY_ALIASES[t.toLowerCase()] ?? t;
}

function parseKeys(raw: unknown, fallback: string): string[] {
  const text = typeof raw === "string" && raw.trim() ? raw : fallback;
  if (text.trim().toLowerCase() === "none") return [];
  return text
    .split(",")
    .map(keyCode)
    .filter((c): c is string => c !== null);
}

function count(raw: unknown, fallback: number): number {
  return typeof raw === "number" && Number.isFinite(raw) ? Math.min(5, Math.max(0, Math.round(raw))) : fallback;
}

// On by default. Stash shows an unset BOOLEAN as off, so missingDefaults()
// gives the values to write once, which makes its checkboxes agree.
const DEFAULT_ON = [
  "aimUpper",
  "autoFullscreen",
  "barsOnHover",
  "changeBySwipe",
  "comfortFit",
  "preload",
  "rememberZoom",
  "smoothZoom",
  "zoomIndicator",
] as const;
type DefaultOn = (typeof DEFAULT_ON)[number];

// earlier keys, read until the new one is set: [key, true means off]
const LEGACY: Partial<Record<DefaultOn, [string, boolean]>> = {
  changeBySwipe: ["swipeNav", false],
  preload: ["disablePreload", true],
  rememberZoom: ["disableRememberZoom", true],
  smoothZoom: ["disableSmoothZoom", true],
  zoomIndicator: ["hideZoomIndicator", true],
};

function on(raw: Record<string, unknown>, name: DefaultOn): boolean {
  if (typeof raw[name] === "boolean") return raw[name] as boolean;
  const legacy = LEGACY[name];
  if (legacy && typeof raw[legacy[0]] === "boolean") return raw[legacy[0]] !== legacy[1];
  return true;
}

/** The default-on settings never set yet, with the value they take. */
export function missingDefaults(raw: Record<string, unknown>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const name of DEFAULT_ON) if (typeof raw[name] !== "boolean") out[name] = on(raw, name);
  return out;
}

export function parseSettings(raw: Record<string, unknown>): Settings {
  const keys = new Map<string, Action>();
  for (const [name, action, fallback] of KEY_SETTINGS) {
    for (const code of parseKeys(raw[name], fallback)) {
      if (!keys.has(code)) keys.set(code, action);
    }
  }
  return {
    autoFullscreen: on(raw, "autoFullscreen"),
    barsOnHover: on(raw, "barsOnHover"),
    remember: on(raw, "rememberZoom"),
    smooth: on(raw, "smoothZoom"),
    indicator: on(raw, "zoomIndicator"),
    keepView: raw.keepView === true,
    comfortFit: on(raw, "comfortFit"),
    aimUpper: on(raw, "aimUpper"),
    // named to sort near the top of Stash's settings list (sorted by key)
    changeBySwipe: on(raw, "changeBySwipe"),
    preload: on(raw, "preload"),
    preloadAhead: count(raw.preloadAhead, 2),
    preloadBehind: count(raw.preloadBehind, 1),
    keys,
  };
}

export let settings: Settings = parseSettings({});
export let settingsLoaded = false;

export function applySettings(raw: Record<string, unknown>): void {
  settings = parseSettings(raw);
  settingsLoaded = true;
}
