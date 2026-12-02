import assert from "node:assert/strict";
import { test } from "node:test";

import {
  aimed,
  clampScale,
  clampView,
  comfortScale,
  defaultScale,
  fromNorm,
  isFlick,
  sameView,
  scrollAxis,
  stepScale,
  toNorm,
  visibleCenter,
  zoomAt,
} from "../src/geometry";

const img = { w: 2000, h: 1000 };
const box = { w: 1000, h: 800 };

test("defaultScale follows Stash's display modes", () => {
  assert.equal(defaultScale(img, box, "FIT_XY", true), 0.5);
  assert.equal(defaultScale(img, box, "FIT_X", true), 0.5);
  assert.equal(defaultScale(img, box, "ORIGINAL", true), 1);
  // smaller than the box and no scale-up: natural size
  assert.equal(defaultScale({ w: 100, h: 100 }, box, "FIT_XY", false), 1);
  assert.equal(defaultScale({ w: 100, h: 100 }, box, "FIT_XY", true), 8);
});

test("clampScale keeps zoom between a tenth of fit and 16x", () => {
  assert.equal(clampScale(0.001, img, box), 0.05);
  assert.equal(clampScale(100, img, box), 16);
  assert.equal(clampScale(2, img, box), 2);
});

test("clampView: strict centres a smaller image and allows no empty band", () => {
  assert.deepEqual(clampView({ s: 0.25, x: 0, y: 0 }, img, box), { s: 0.25, x: 250, y: 275 });
  assert.deepEqual(clampView({ s: 1, x: 50, y: -900 }, img, box), { s: 1, x: 0, y: -200 });
});

test("clampView: free keeps a strip on screen", () => {
  const v = clampView({ s: 1, x: 5000, y: 0 }, img, box, true);
  assert.equal(v.x, 1000 - 100);
});

test("zoomAt keeps the point under the anchor", () => {
  const v = zoomAt({ s: 1, x: 0, y: 0 }, 2, 100, 50);
  assert.deepEqual(v, { s: 2, x: -100, y: -50 });
});

test("stepScale stops at 100% when crossing it", () => {
  assert.equal(stepScale(0.9, 1.2), 1);
  assert.equal(stepScale(1.1, 0.8), 1);
  assert.equal(stepScale(1, 2), 2);
});

test("scrollAxis stops at the edge and does not jump back", () => {
  assert.equal(scrollAxis(0, 50, 2000, 1000), 0);
  assert.equal(scrollAxis(-950, -100, 2000, 1000), -1000);
  assert.equal(scrollAxis(-1200, -10, 2000, 1000), -1200);
});

test("toNorm and fromNorm round-trip", () => {
  const v = { s: 1.5, x: -300, y: -100 };
  const back = fromNorm(toNorm(v, img, box), img, box);
  assert.ok(Math.abs(back.x - v.x) < 1e-9 && Math.abs(back.y - v.y) < 1e-9 && back.s === v.s);
});

test("visibleCenter: the box centre when nothing is visible", () => {
  assert.deepEqual(visibleCenter({ s: 1, x: 5000, y: 5000 }, img, box), { x: 500, y: 400 });
  assert.deepEqual(visibleCenter({ s: 1, x: 0, y: 0 }, { w: 500, h: 400 }, box), { x: 250, y: 200 });
});

const landscape = { w: 1600, h: 900 };
const portrait = { w: 900, h: 1600 };

test("defaultScale: fit horizontally fills the height on a portrait screen", () => {
  assert.equal(defaultScale({ w: 3000, h: 2000 }, portrait, "FIT_X", true), 0.8);
  assert.equal(defaultScale({ w: 3000, h: 2000 }, portrait, "FIT_X", false), 0.8);
  assert.equal(defaultScale({ w: 2000, h: 3000 }, landscape, "FIT_X", true), 0.8);
});

test("comfortScale: same orientation fills the long side, other orientation fit + 10%", () => {
  // landscape photo on a landscape screen: side margins filled
  assert.equal(comfortScale({ w: 3000, h: 2000 }, landscape, true), 1600 / 3000);
  // portrait photo on a landscape screen: fit to screen plus 10%
  assert.ok(Math.abs(comfortScale({ w: 2000, h: 3000 }, landscape, true) - 0.3 * 1.1) < 1e-12);
  // portrait photo on a portrait screen: top and bottom filled
  assert.equal(comfortScale({ w: 2000, h: 3000 }, portrait, true), 1600 / 3000);
  // landscape photo on a portrait screen
  assert.ok(Math.abs(comfortScale({ w: 3000, h: 2000 }, portrait, true) - 0.3 * 1.1) < 1e-12);
  // a panorama already fills the width at fit to screen
  assert.equal(comfortScale({ w: 4000, h: 1000 }, landscape, true), 0.4);
});

test("comfortScale: without scale-up, not past 100% and small images stay natural", () => {
  assert.equal(comfortScale({ w: 1200, h: 800 }, landscape, false), 1);
  assert.equal(comfortScale({ w: 1000, h: 500 }, landscape, false), 1);
  assert.equal(comfortScale({ w: 1000, h: 500 }, landscape, true), 1.6);
});

test("aimed: the middle of the second fifth at the centre, in bounds, centred where it fits", () => {
  const n = { w: 1000, h: 4000 };
  // 100%: image y 1200 at box y 400
  assert.deepEqual(aimed(1, n, box), { s: 1, x: 0, y: 400 - 1200 });
  // a small overflow keeps the top edge at the top, no empty band
  assert.deepEqual(aimed(0.25, n, box), { s: 0.25, x: 375, y: 0 });
  // fits: centred
  assert.deepEqual(aimed(0.1, n, box), { s: 0.1, x: 450, y: 200 });
});

test("sameView: tolerates rounding, not a visible change", () => {
  assert.ok(sameView({ s: 1, x: 10, y: 10 }, { s: 1.001, x: 10.5, y: 9.6 }));
  assert.ok(!sameView({ s: 1, x: 10, y: 10 }, { s: 1.02, x: 10, y: 10 }));
  assert.ok(!sameView({ s: 1, x: 10, y: 10 }, { s: 1, x: 12, y: 10 }));
});

test("isFlick: quick, long enough, mostly horizontal, still going that way", () => {
  assert.equal(isFlick(-80, 10, -0.9), true);
  assert.equal(isFlick(120, -30, 0.6), true);
  // slow drag, however long
  assert.equal(isFlick(-600, 0, -0.2), false);
  // mostly vertical
  assert.equal(isFlick(60, 80, 1.2), false);
  // flung back against the drag
  assert.equal(isFlick(-200, 0, 0.9), false);
  // too short
  assert.equal(isFlick(20, 0, 1.5), false);
});
