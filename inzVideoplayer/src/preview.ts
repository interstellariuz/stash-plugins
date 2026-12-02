/**
 * The picture while swiping to seek: the scrubber sprite's tile for the target
 * time, drawn over the whole video in its place, the fit mode and zoom included
 * (the same CSS transform as the <video>). Loaded once per scene; reset() drops it.
 */

import { cueAt, parseThumbsVtt, spriteSource, type Cue } from "./seek";

let vtt: string | null = null;
let cues: Cue[] = [];
let frame: HTMLElement | null = null;

/** Another scene, or the player went away. */
export function reset(): void {
  vtt = null;
  cues = [];
  hide();
}

/** Fetches the scene's sprite VTT, once per scene; the sprite image is fetched along. */
export function prepare(streamSrc: string): void {
  const src = spriteSource(streamSrc);
  if (!src || src.vtt === vtt) return;
  const url = src.vtt;
  vtt = url;
  cues = [];
  fetch(url, { credentials: "same-origin" })
    .then((r) => (r.ok ? r.text() : ""))
    .then((text) => {
      // another scene by now: not this one's
      if (vtt !== url) return;
      cues = parseThumbsVtt(text, src.base, src.apikey);
      // no sprite generated: nothing to show, only the time
      if (cues.length) new Image().src = cues[0].url;
    })
    .catch(() => undefined);
}

/**
 * Shows the tile for time t over the video: placed in the player box the way
 * the video's picture is (contained, centred, aspect = video width / height),
 * under the same transform. False when there is no tile to show.
 */
export function render(player: HTMLElement, tech: HTMLElement, t: number, aspect: number | null): boolean {
  const cue = cueAt(cues, t);
  if (!cue) {
    hide();
    return false;
  }
  if (!frame || !frame.isConnected) {
    frame = document.createElement("div");
    frame.className = "inzvp-seek-frame";
    frame.innerHTML = `<div class="inzvp-seek-tile"></div>`;
    // right above the video, under the controls and the time
    tech.after(frame);
  }
  const W = player.clientWidth;
  const H = player.clientHeight;
  const a = aspect && aspect > 0 ? aspect : cue.w / cue.h;
  const cw = W / H > a ? H * a : W;
  const ch = W / H > a ? H : W / a;
  const st = (frame.firstElementChild as HTMLElement).style;
  st.left = `${(W - cw) / 2}px`;
  st.top = `${(H - ch) / 2}px`;
  st.width = `${cue.w}px`;
  st.height = `${cue.h}px`;
  st.background = `url("${cue.url}") no-repeat -${cue.x}px -${cue.y}px`;
  st.transform = `scale(${cw / cue.w}, ${ch / cue.h})`;
  return true;
}

export function hide(): void {
  frame?.remove();
  frame = null;
}
