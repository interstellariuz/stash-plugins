import assert from "node:assert/strict";
import { test } from "node:test";

import { missingDefaults, parseSettings } from "../src/settings";

test("parseSettings: defaults", () => {
  assert.deepEqual(parseSettings({}), { keepOrientation: true, cropOnMobile: true, seekPreview: true });
});

test("parseSettings: set values win, non-booleans are ignored", () => {
  const s = parseSettings({ keepOrientation: false, seekPreview: "no" });
  assert.equal(s.keepOrientation, false);
  assert.equal(s.seekPreview, true);
});

test("missingDefaults: only the default-on settings not yet set", () => {
  assert.deepEqual(missingDefaults({}), { keepOrientation: true, cropOnMobile: true, seekPreview: true });
  assert.deepEqual(missingDefaults({ keepOrientation: false, cropOnMobile: true, seekPreview: false }), {});
});
