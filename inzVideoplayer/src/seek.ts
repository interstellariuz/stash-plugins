/**
 * Swipe seek arithmetic and Stash's scrubber sprite VTT. No DOM, no Stash:
 * the tests import it directly.
 */

/** Seconds a swipe across the whole player width moves */
export const SECONDS_PER_WIDTH = 120;

export interface Cue {
  start: number;
  end: number;
  /** sprite image, absolute */
  url: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where a swipe of dx pixels from start lands; right is forward. */
export function seekTarget(start: number, dx: number, width: number, duration: number): number {
  if (!(width > 0)) return start;
  const t = start + (dx / width) * SECONDS_PER_WIDTH;
  const max = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  return Math.min(Math.max(t, 0), max);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** hh:mm:ss, whole seconds rounded down */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/** [+hh:mm:ss] or [-hh:mm:ss]; the sign follows the rounded value */
export function formatDelta(seconds: number): string {
  const whole = Math.trunc(seconds);
  return `[${whole < 0 ? "-" : "+"}${formatTime(Math.abs(whole))}]`;
}

/**
 * The scene's sprite VTT, next to its stream: /scene/<id>/stream... becomes
 * /scene/<id>/vtt/thumbs, keeping any path prefix and the apikey parameter.
 */
export function thumbsUrl(streamSrc: string): string | null {
  let url: URL;
  try {
    url = new URL(streamSrc);
  } catch {
    return null;
  }
  const m = /^(.*\/scene\/\d+)\//.exec(url.pathname);
  if (!m) return null;
  const out = new URL(`${m[1]}/vtt/thumbs`, url.origin);
  const key = url.searchParams.get("apikey");
  if (key) out.searchParams.set("apikey", key);
  return out.toString();
}

function parseTimestamp(text: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(text.trim());
  if (!m) return null;
  const ms = m[4] ? Number(m[4].padEnd(3, "0")) : 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + ms / 1000;
}

/** Cues of a sprite VTT: "a --> b" followed by "<image>#xywh=x,y,w,h", image resolved against base. */
export function parseThumbsVtt(text: string, base: string): Cue[] {
  const cues: Cue[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const arrow = lines[i].indexOf("-->");
    if (arrow < 0) continue;
    const start = parseTimestamp(lines[i].slice(0, arrow));
    const end = parseTimestamp(lines[i].slice(arrow + 3).trim().split(/\s+/)[0] ?? "");
    const def = /^(.*)#xywh=(\d+),(\d+),(\d+),(\d+)$/i.exec((lines[i + 1] ?? "").trim());
    if (start === null || end === null || !def) continue;
    let url: string;
    try {
      url = new URL(def[1], base).toString();
    } catch {
      continue;
    }
    cues.push({ start, end, url, x: +def[2], y: +def[3], w: +def[4], h: +def[5] });
    i++;
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** The cue showing time t; past the last one, the last one. */
export function cueAt(cues: Cue[], t: number): Cue | null {
  if (!cues.length) return null;
  let lo = 0;
  let hi = cues.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cues[mid].start <= t) lo = mid;
    else hi = mid - 1;
  }
  return cues[lo];
}

/** A file served as is, where a second video element can seek freely; not a live transcode. */
export function isDirectStream(src: string): boolean {
  try {
    return /\/stream$/.test(new URL(src).pathname);
  } catch {
    return false;
  }
}
