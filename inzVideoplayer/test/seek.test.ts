import assert from "node:assert/strict";
import { test } from "node:test";

import { cueAt, formatDelta, formatTime, parseThumbsVtt, seekTarget, spriteSource } from "../src/seek";

test("seekTarget: 180 s per width, right forward, clamped to the video", () => {
  assert.equal(seekTarget(100, 500, 1000, 3600), 190);
  assert.equal(seekTarget(100, -250, 1000, 3600), 55);
  assert.equal(seekTarget(10, -1000, 1000, 3600), 0);
  assert.equal(seekTarget(3590, 1000, 1000, 3600), 3600);
  assert.equal(seekTarget(100, 50, 0, 3600), 100);
  assert.equal(seekTarget(100, 1000, 1000, NaN), 280);
});

test("formatTime: hh:mm:ss, rounded down", () => {
  assert.equal(formatTime(0), "00:00:00");
  assert.equal(formatTime(59.9), "00:00:59");
  assert.equal(formatTime(3723), "01:02:03");
  assert.equal(formatTime(-5), "00:00:00");
  assert.equal(formatTime(NaN), "00:00:00");
  assert.equal(formatTime(754, false), "12:34");
  assert.equal(formatTime(3723, false), "01:02:03");
});

test("formatDelta: signed, in brackets, hours only from an hour on", () => {
  assert.equal(formatDelta(30.4), "[+00:30]");
  assert.equal(formatDelta(-90), "[-01:30]");
  assert.equal(formatDelta(-0.4), "[+00:00]");
  assert.equal(formatDelta(3599), "[+59:59]");
  assert.equal(formatDelta(3661), "[+01:01:01]");
});

test("spriteSource: the VTT next to the stream, images from /scene/, prefix and apikey kept", () => {
  assert.deepEqual(spriteSource("http://h:9999/scene/12/stream"), {
    vtt: "http://h:9999/scene/12/vtt/thumbs",
    base: "http://h:9999/scene/",
    apikey: null,
  });
  assert.deepEqual(spriteSource("https://h/stash/scene/7/stream.mp4?resolution=ORIGINAL&apikey=k1&start=30"), {
    vtt: "https://h/stash/scene/7/vtt/thumbs?apikey=k1",
    base: "https://h/stash/scene/",
    apikey: "k1",
  });
  assert.equal(spriteSource("http://h/image/3/thumbnail"), null);
  assert.equal(spriteSource("not a url"), null);
});

test("parseThumbsVtt: cues with sprite tiles, images resolved against the VTT", () => {
  const vtt = [
    "WEBVTT",
    "",
    "00:00:05.000 --> 00:00:10.000",
    "abc_sprite.jpg#xywh=160,0,160,90",
    "",
    "00:00:00.000 --> 00:00:05.000",
    "abc_sprite.jpg#xywh=0,0,160,90",
    "",
    "01:00:00,500 --> 01:00:05.000 align:start",
    "/x/other.jpg#xywh=0,90,160,90",
    "",
    "00:00:20.000 --> 00:00:25.000",
    "no tile here",
  ].join("\r\n");
  const cues = parseThumbsVtt(vtt, "http://h/scene/");
  assert.equal(cues.length, 3);
  // Stash names the image <hash>_sprite.jpg and serves it at /scene/<hash>_sprite.jpg
  assert.deepEqual(cues[0], { start: 0, end: 5, url: "http://h/scene/abc_sprite.jpg", x: 0, y: 0, w: 160, h: 90 });
  assert.equal(cues[1].x, 160);
  assert.equal(cues[2].start, 3600.5);
  assert.equal(cues[2].url, "http://h/x/other.jpg");
  assert.equal(parseThumbsVtt(vtt, "http://h/scene/", "k1")[0].url, "http://h/scene/abc_sprite.jpg?apikey=k1");
  assert.deepEqual(parseThumbsVtt("", "http://h/"), []);
});

test("cueAt: the cue holding the time, the last one past the end, the first before it", () => {
  const cue = (start: number) => ({ start, end: start + 5, url: "u", x: start, y: 0, w: 1, h: 1 });
  const cues = [cue(0), cue(5), cue(10)];
  assert.equal(cueAt(cues, 0)?.x, 0);
  assert.equal(cueAt(cues, 7.5)?.x, 5);
  assert.equal(cueAt(cues, 10)?.x, 10);
  assert.equal(cueAt(cues, 99)?.x, 10);
  assert.equal(cueAt(cues, -1)?.x, 0);
  assert.equal(cueAt([], 3), null);
});
