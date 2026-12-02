/**
 * The picture above the time while swiping to seek: a tile of Stash's
 * scrubber sprite, or the video's own frame from a second, muted video
 * element seeking along. Kept for one scene; reset() drops it.
 */

import { cueAt, isDirectStream, parseThumbsVtt, thumbsUrl, type Cue } from "./seek";

// the preview's width: a share of the player, capped
const WIDTH_SHARE = 0.4;
const MAX_WIDTH = 320;

let thumbs: string | null = null;
let cues: Cue[] = [];
let frameSrc: string | null = null;
let frame: HTMLVideoElement | null = null;
// a frame was decoded; until then the sprite shows
let frameShown = false;
let seeking = false;
let wanted: number | null = null;

/** Drops the sprite and the second video: another scene, or the player went away. */
export function reset(): void {
  thumbs = null;
  cues = [];
  dropFrame();
}

function dropFrame(): void {
  if (frame) {
    frame.removeAttribute("src");
    // stops the download
    frame.load();
    frame.remove();
  }
  frame = null;
  frameSrc = null;
  frameShown = false;
  seeking = false;
  wanted = null;
}

/** Called as a swipe starts: fetches what the preview needs, once per scene. */
export function prepare(src: string, useFrame: boolean): void {
  const url = thumbsUrl(src);
  if (url && url !== thumbs) {
    thumbs = url;
    cues = [];
    fetch(url, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.text() : ""))
      .then((text) => {
        // no sprite generated, or another scene by now: nothing to show
        if (thumbs === url) cues = parseThumbsVtt(text, url);
      })
      .catch(() => undefined);
  }
  if (!useFrame || !isDirectStream(src)) {
    dropFrame();
    return;
  }
  if (frameSrc === src && frame) return;
  dropFrame();
  frameSrc = src;
  const v = document.createElement("video");
  v.className = "inzvp-seek-frame";
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  v.crossOrigin = "anonymous";
  v.addEventListener("seeked", () => {
    if (v !== frame) return;
    seeking = false;
    if (!frameShown) {
      frameShown = true;
      v.parentElement?.classList.add("inzvp-has-frame");
    }
    if (wanted !== null && Math.abs(wanted - v.currentTime) > 0.05) seekFrame(wanted);
  });
  v.addEventListener("error", () => v === frame && dropFrame());
  v.src = src;
  frame = v;
}

// one seek at a time; the latest wish wins when it finishes
function seekFrame(t: number): void {
  const v = frame;
  if (!v) return;
  wanted = t;
  if (seeking) return;
  seeking = true;
  v.currentTime = t;
}

/** Shows time t in el, sized for a player width; hides it when there is nothing to show. */
export function render(el: HTMLElement, t: number, playerWidth: number): void {
  const cue = cueAt(cues, t);
  const width = Math.min(MAX_WIDTH, playerWidth * WIDTH_SHARE);
  if (frame && frame.parentElement !== el) {
    el.appendChild(frame);
    el.classList.toggle("inzvp-has-frame", frameShown);
  }
  if (frame) seekFrame(t);

  let sprite = el.querySelector<HTMLElement>(".inzvp-seek-sprite");
  if (cue) {
    if (!sprite) {
      sprite = document.createElement("div");
      sprite.className = "inzvp-seek-sprite";
      el.prepend(sprite);
    }
    const k = width / cue.w;
    const st = sprite.style;
    st.width = `${cue.w}px`;
    st.height = `${cue.h}px`;
    st.background = `url("${cue.url}") no-repeat -${cue.x}px -${cue.y}px`;
    st.transform = `scale(${k})`;
    el.style.width = `${width}px`;
    el.style.height = `${cue.h * k}px`;
  } else {
    sprite?.remove();
    const v = frame;
    const aspect = v && v.videoWidth ? v.videoHeight / v.videoWidth : 9 / 16;
    el.style.width = `${width}px`;
    el.style.height = `${width * aspect}px`;
  }
  el.hidden = !cue && !(frame && frameShown);
}
