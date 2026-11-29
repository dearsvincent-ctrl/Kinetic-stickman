import { swipe as swipeSlider } from "./slider-locks-browser.mjs";
import assert from "node:assert/strict";
import {
  advance,
  read,
  open,
  close,
  setRange,
  until,
} from "./v087-polish-browser.mjs";
import {
  AIRBORNE_PARAMETERS,
  AIRBORNE_SETTINGS_KEY,
} from "../src/sandbox/AirborneAnimationSettings.js";
import { SANDBOX_PARAMETERS } from "../src/sandbox/PhysicsSandbox.js";
import { unlockSlider, expandDeveloperSections } from "./slider-test-utils.mjs";
const tune = async (p, id, value) =>
  setRange(
    p,
    "physics",
    SANDBOX_PARAMETERS.find((x) => x.id === id),
    value,
  );
const jump = async (p) => {
  await p.locator("#jump-button").tap();
  await advance(p, 300);
};
export async function checkAirbornePosing(p, native) {
  await p.goto(new URL("?sandbox=1&practice=1", p.url()).href, {
    waitUntil: "networkidle",
  });
  await advance(p, 150);
  await open(p, "airborne-animation");
  for (const q of AIRBORNE_PARAMETERS) {
    assert.equal(
      await p.locator("#airborne-animation-" + q.id).isDisabled(),
      true,
    );
    assert.equal(
      await p
        .locator(`[data-slider-lock="airborne-animation-${q.id}"]`)
        .count(),
      1,
    );
  }
  const cdp = await p.context().newCDPSession(p);
  const scroll = p.locator(".physics-scroll"),
    slider = p.locator("#airborne-animation-strength");
  await slider.evaluate((n) => n.scrollIntoView({ block: "center" }));
  const initialValue = await slider.inputValue(),
    scrollBefore = await scroll.evaluate((n) => n.scrollTop);
  await swipeSlider(p, cdp, "airborne-animation-strength", 2, -80);
  assert.equal(await slider.inputValue(), initialValue);
  assert.ok(
    (await scroll.evaluate((n) => n.scrollTop)) > scrollBefore + 10,
    "locked airborne range permits native scrolling",
  );
  await unlockSlider(p, "airborne-animation-strength");
  await swipeSlider(p, cdp, "airborne-animation-strength", 65, 0);
  assert.notEqual(
    await slider.inputValue(),
    initialValue,
    "only an unlocked horizontal gesture adjusts the new visual setting",
  );
  await cdp.detach();
  await setRange(p, "airborne-animation", AIRBORNE_PARAMETERS[0], 1.2);
  assert.equal(
    await p.locator("#airborne-animation-armTrailing").isDisabled(),
    true,
  );
  await p.locator("#airborne-animation-reset").click();
  await close(p);
  await open(p, "airborne-animation");
  assert.ok(await p.locator("#airborne-animation-strength").isDisabled());
  await close(p);
  await jump(p);
  let s = await read(p);
  assert.equal(s.polish.airborne.phase, "airborne");
  assert.ok(s.polish.airborne.weight > 0.8);
  assert.ok(s.polish.airborne.vertical > 0);
  assert.ok(s.polish.airborne.speed < 0.01);
  assert.ok(s.polish.airborne.landing < 0.01);
  await p.screenshot({ path: "test-results/v094-vertical-ascent.png" });
  console.log(
    "PASS: v094 vertical ascent, independent locks, reset and relocking",
  );
  await advance(p, 1100);
  await p.keyboard.down("Shift");
  await p.keyboard.down("w");
  await advance(p, 2600);
  await jump(p);
  s = await read(p);
  assert.ok(s.polish.airborne.speed > 4.9);
  assert.ok(s.polish.airborne.weight > 0.8);
  await p.screenshot({ path: "test-results/v094-running-jump.png" });
  // A second Jump owns body rotation. Held direction no longer steers its
  // quaternion, but horizontal input remains live during the authored flip.
  await p.locator("#jump-button").tap();
  await advance(p, 130);
  s = await read(p);
  assert.equal(s.polish.airborne.suppressed, true);
  await p.screenshot({ path: "test-results/v094-flip-priority.png" });
  await p.locator("#punch-button").tap();
  await advance(p, 100);
  assert.equal((await read(p)).polish.strike.action, "punch");
  assert.equal((await read(p)).polish.airborne.suppressed, true);
  await p.locator("#kick-button").tap();
  await advance(p, 100);
  await p.keyboard.up("w");
  await p.keyboard.up("Shift");
  await advance(p, 1400);
  console.log(
    "PASS: v094 run jump, double-jump flip and manual aerial attacks",
  );
  // Real live sliders, not writes into game state, exercise independent extreme
  // ground speed and acceleration. Jump launch strength remains unchanged.
  for (const scale of [3, 5, 20, 50, 100]) {
    await p.locator("#battle-status [data-respawn]").click();
    await advance(p, 100);
    await tune(p, "movement", scale);
    await tune(p, "groundAcceleration", 100);
    await close(p);
    await p.keyboard.down("Shift");
    await p.keyboard.down("s");
    await advance(p, 450);
    await jump(p);
    s = await read(p);
    assert.ok(
      s.polish.airborne.speed > 5.2 * scale * 0.8,
      `actual ${scale}x speed ${s.polish.airborne.speed}`,
    );
    assert.ok(Number.isFinite(s.polish.airborne.weight));
    assert.ok(s.camera.cameraPosition.every(Number.isFinite));
    if (scale === 100) {
      await p.screenshot({ path: "test-results/v094-100x-airflow.png" });
      await p.mouse.move(570, 160);
      await p.mouse.down();
      await p.mouse.move(690, 160, { steps: 4 });
      await p.mouse.up();
      await advance(p, 100);
      await p.screenshot({ path: "test-results/v094-100x-airflow-side.png" });
    }
    await p.keyboard.up("s");
    await p.keyboard.up("Shift");
    await advance(p, 1100);
    console.log(`PASS: v094 ${scale}x actual-speed jump and finite camera`);
  }
  await open(p, "airborne-animation");
  await p.locator("#airborne-animation-enabled").uncheck();
  await close(p);
  await p.reload({ waitUntil: "networkidle" });
  await advance(p, 100);
  await open(p, "airborne-animation");
  assert.equal(
    await p.locator("#airborne-animation-enabled").isChecked(),
    false,
  );
  for (const q of AIRBORNE_PARAMETERS)
    assert.ok(await p.locator("#airborne-animation-" + q.id).isDisabled());
  await p.locator("#physics-reset").click();
  await p.locator("#airborne-animation-reset").click();
  await close(p);
  await jump(p);
  assert.ok((await read(p)).polish.airborne.weight > 0.8);
  await advance(p, 1100);
  await p.locator("#game-mode").selectOption("tag");
  await advance(p, 150);
  await jump(p);
  assert.ok((await read(p)).polish.airborne.weight > 0.8);
  await p.locator("#game-mode").selectOption("combat");
  console.log(
    "PASS: v094 aerodynamic vertical/run/extreme jumps, flip/combat priority, camera stability, persisted comparison/reset, mode compatibility and independent locked controls",
  );
}
