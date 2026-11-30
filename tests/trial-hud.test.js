import test from "node:test";
import assert from "node:assert/strict";
import {
  TRIAL_HUD_KEY,
  TRIAL_HUD_DEFAULTS,
  loadTrialHud,
  saveTrialHud,
  sanitizeTrialHud,
  TrialHudSwipe,
} from "../src/ui/TrialHudPreferences.js";
const memory = () => {
  const data = new Map();
  return {
    data,
    getItem: (k) => data.get(k),
    setItem: (k, v) => data.set(k, v),
  };
};
test("trial HUD defaults auto-retract with optional compact display and finish results", () => {
  assert.deepEqual(loadTrialHud(memory()), TRIAL_HUD_DEFAULTS);
  assert.equal(TRIAL_HUD_DEFAULTS.autoRetract, true);
  assert.equal(TRIAL_HUD_DEFAULTS.collapsed, false);
});
test("HUD presentation preferences round-trip independently from trial rules and records", () => {
  const s = memory();
  s.setItem("kinetic.agility-trials.settings.v1", "course");
  const p = {
    ...TRIAL_HUD_DEFAULTS,
    collapsed: true,
    autoRetract: false,
    compact: false,
    autoResults: false,
    position: { x: 0.3, y: 0.4 },
  };
  assert.equal(saveTrialHud(s, p), true);
  assert.deepEqual(loadTrialHud(s), p);
  assert.equal(s.getItem("kinetic.agility-trials.settings.v1"), "course");
  assert.equal(s.data.size, 2);
});
test("invalid, unsupported, missing and unavailable HUD storage falls back safely", () => {
  const s = memory();
  for (const v of ["{", "null", '{"version":99,"collapsed":true}']) {
    s.setItem(TRIAL_HUD_KEY, v);
    assert.deepEqual(loadTrialHud(s), TRIAL_HUD_DEFAULTS);
  }
  assert.deepEqual(loadTrialHud(null), TRIAL_HUD_DEFAULTS);
  const denied = {
    getItem() {
      throw Error();
    },
    setItem() {
      throw Error();
    },
  };
  assert.deepEqual(loadTrialHud(denied), TRIAL_HUD_DEFAULTS);
  assert.equal(saveTrialHud(denied, TRIAL_HUD_DEFAULTS), false);
  assert.equal(saveTrialHud(null, TRIAL_HUD_DEFAULTS), false);
});
test("HUD layout uses finite relative coordinates and validates booleans", () => {
  const p = sanitizeTrialHud({
    version: 1,
    collapsed: "false",
    compact: 0,
    position: { x: 4, y: -1 },
  });
  assert.equal(p.collapsed, false);
  assert.equal(p.compact, true);
  assert.deepEqual(p.position, { x: 1, y: 0 });
  assert.equal(
    sanitizeTrialHud({ version: 1, position: { x: NaN, y: Infinity } })
      .position,
    null,
  );
});
test("panel swipe claims horizontal movement only after directional threshold", () => {
  const s = new TrialHudSwipe();
  s.start(1, 200, 100);
  assert.deepEqual(s.move(1, 195, 101), { claimed: false, dx: -5 });
  assert.deepEqual(s.move(1, 155, 104), { claimed: true, dx: -45 });
  assert.equal(s.end(1), true);
  assert.equal(s.pointer, null);
});
test("vertical scroll, taps and cancellation cannot collapse a panel", () => {
  const s = new TrialHudSwipe();
  s.start(1, 200, 100);
  assert.equal(s.end(1), false);
  s.start(1, 200, 100);
  assert.equal(s.move(1, 195, 150).claimed, false);
  assert.equal(s.move(1, 100, 150).claimed, false);
  assert.equal(s.end(1), false);
  s.start(1, 200, 100);
  s.move(1, 150, 100);
  assert.equal(s.end(1, true), false);
});
test("panel gesture ignores simultaneous joystick and camera pointers", () => {
  const s = new TrialHudSwipe();
  s.start(2, 200, 100);
  s.start(3, 400, 200);
  assert.equal(s.move(3, 100, 200), null);
  assert.equal(s.end(3), null);
  assert.equal(s.pointer.id, 2);
  assert.equal(s.move(2, 140, 103).claimed, true);
  assert.equal(s.end(2), true);
});
