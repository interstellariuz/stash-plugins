import assert from "node:assert/strict";
import { test } from "node:test";

import { keyCode, missingDefaults, parseSettings } from "../src/settings";

test("keyCode: letters, digits, aliases, F-keys, codes as given", () => {
  assert.equal(keyCode("z"), "KeyZ");
  assert.equal(keyCode("5"), "Digit5");
  assert.equal(keyCode(" up "), "ArrowUp");
  assert.equal(keyCode("plus"), "Equal");
  assert.equal(keyCode("f11"), "F11");
  assert.equal(keyCode("NumpadAdd"), "NumpadAdd");
  assert.equal(keyCode(""), null);
});

test("parseSettings: defaults", () => {
  const s = parseSettings({});
  assert.equal(s.preloadAhead, 2);
  assert.equal(s.preloadBehind, 1);
  assert.equal(s.keys.get("Space"), "fill");
  assert.equal(s.keys.get("KeyZ"), "original");
  assert.equal(s.keys.get("KeyV"), "comfortFit");
  assert.equal(s.keys.get("KeyB"), "keepView");
  for (const on of ["autoFullscreen", "barsOnHover", "changeBySwipe", "comfortFit", "aimUpper"] as const) {
    assert.equal(s[on], true, on);
  }
  for (const on of ["preload", "remember", "smooth", "indicator"] as const) assert.equal(s[on], true, on);
  assert.equal(s.keepView, false);
});

test("parseSettings: default-on switches stay off once set off", () => {
  const s = parseSettings({
    autoFullscreen: false,
    barsOnHover: false,
    comfortFit: false,
    aimUpper: false,
    preload: false,
    rememberZoom: false,
    smoothZoom: false,
    zoomIndicator: false,
  });
  for (const off of ["autoFullscreen", "barsOnHover", "comfortFit", "aimUpper"] as const) {
    assert.equal(s[off], false, off);
  }
  for (const off of ["preload", "remember", "smooth", "indicator"] as const) assert.equal(s[off], false, off);
});

test("parseSettings: the earlier negative keys until the new ones are set", () => {
  const old = parseSettings({ disablePreload: true, disableRememberZoom: true, disableSmoothZoom: true, hideZoomIndicator: true });
  for (const off of ["preload", "remember", "smooth", "indicator"] as const) assert.equal(old[off], false, off);
  assert.equal(parseSettings({ disablePreload: false }).preload, true);
  assert.equal(parseSettings({ disablePreload: true, preload: true }).preload, true);
});

const ALL_ON = {
  aimUpper: true,
  autoFullscreen: true,
  barsOnHover: true,
  changeBySwipe: true,
  comfortFit: true,
  preload: true,
  rememberZoom: true,
  smoothZoom: true,
  zoomIndicator: true,
};

test("missingDefaults: only the unset ones, earlier keys carried over", () => {
  assert.deepEqual(missingDefaults({}), ALL_ON);
  assert.deepEqual(missingDefaults({ ...ALL_ON, changeBySwipe: undefined, swipeNav: false }), { changeBySwipe: false });
  assert.deepEqual(missingDefaults({ ...ALL_ON, preload: undefined, disablePreload: true }), { preload: false });
  assert.deepEqual(missingDefaults({ ...ALL_ON, aimUpper: false }), {});
});

test("parseSettings: comfort fit and aim", () => {
  const s = parseSettings({ comfortFit: true, aimUpper: true, changeBySwipe: true, keyComfortFit: "none" });
  assert.equal(s.changeBySwipe, true);
  // 1.2.0's key, until the new one is set
  assert.equal(parseSettings({ swipeNav: true }).changeBySwipe, true);
  assert.equal(parseSettings({ swipeNav: false }).changeBySwipe, false);
  assert.equal(parseSettings({ swipeNav: true, changeBySwipe: false }).changeBySwipe, false);
  assert.equal(s.comfortFit, true);
  assert.equal(s.aimUpper, true);
  assert.equal(s.keys.has("KeyV"), false);
});

test("parseSettings: key lists, none, first action wins, counts clamped", () => {
  const s = parseSettings({ keyFill: "none", keyZoomIn: "w, ArrowUp", keyZoomOut: "w", preloadAhead: 9, preloadBehind: -1 });
  assert.equal(s.keys.has("Space"), false);
  assert.equal(s.keys.get("KeyW"), "zoomIn");
  assert.equal(s.keys.get("ArrowUp"), "zoomIn");
  assert.equal(s.preloadAhead, 5);
  assert.equal(s.preloadBehind, 0);
});
