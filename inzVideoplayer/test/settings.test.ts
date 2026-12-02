import assert from "node:assert/strict";
import { test } from "node:test";

import { missingDefaults, parseSettings } from "../src/settings";

test("parseSettings: defaults", () => {
  assert.deepEqual(parseSettings({}), {
    keepOrientation: true,
    cropOnTouch: true,
    swipeSeek: true,
    seekPreview: true,
    seekPreviewFrame: false,
  });
});

test("parseSettings: set values win, non-booleans are ignored", () => {
  const s = parseSettings({ keepOrientation: false, seekPreviewFrame: true, swipeSeek: "no" });
  assert.equal(s.keepOrientation, false);
  assert.equal(s.seekPreviewFrame, true);
  assert.equal(s.swipeSeek, true);
});

test("missingDefaults: only the default-on settings not yet set", () => {
  assert.deepEqual(missingDefaults({}), {
    keepOrientation: true,
    cropOnTouch: true,
    swipeSeek: true,
    seekPreview: true,
  });
  assert.deepEqual(missingDefaults({ keepOrientation: false, cropOnTouch: true, swipeSeek: true, seekPreview: false }), {});
});
