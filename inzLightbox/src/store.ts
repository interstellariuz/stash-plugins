/**
 * Per-photo views in sessionStorage: one JSON map, written debounced, oldest
 * entries dropped past STORE_MAX. The lightbox works without storage.
 */


import { readJson, writeJson } from "../../shared/storage";
import type { NormView } from "./geometry";

const STORE_KEY = "inzLightbox:v1";
const STORE_MAX = 500;
const WRITE_DELAY = 300;

/** A remembered view; moved: the user panned or zoomed it, so no aim applies */
export interface SavedView extends NormView {
  moved: boolean;
}

interface Entry extends NormView {
  t: number;
  // absent in entries written before 1.1.0: taken as moved
  m?: 0 | 1;
}

let entries: Record<string, Entry> | null = null;
let timer: number | undefined;

function load(): Record<string, Entry> {
  if (entries) return entries;
  const parsed = readJson("session", STORE_KEY);
  entries = parsed && typeof parsed === "object" ? (parsed as Record<string, Entry>) : {};
  return entries;
}

export function recallView(key: string): SavedView | null {
  const e = load()[key];
  if (!e) return null;
  const valid = [e.s, e.cx, e.cy].every((x) => typeof x === "number" && Number.isFinite(x));
  return valid && e.s > 0 ? { s: e.s, cx: e.cx, cy: e.cy, moved: e.m !== 0 } : null;
}

export function rememberView(key: string, v: SavedView): void {
  load()[key] = { s: v.s, cx: v.cx, cy: v.cy, m: v.moved ? 1 : 0, t: Date.now() };
  if (timer !== undefined) clearTimeout(timer);
  timer = window.setTimeout(flushViews, WRITE_DELAY);
}

export function flushViews(): void {
  if (timer === undefined) return;
  clearTimeout(timer);
  timer = undefined;
  const all = load();
  const keys = Object.keys(all);
  if (keys.length > STORE_MAX) {
    keys.sort((a, b) => all[a].t - all[b].t);
    for (const k of keys.slice(0, keys.length - STORE_MAX)) delete all[k];
  }
  // quota exceeded or storage blocked: views stay in memory for this page
  writeJson("session", STORE_KEY, all);
}
