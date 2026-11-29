import assert from "node:assert/strict";
import {
  ANIMATION_DEFAULTS,
  ANIMATION_PARAMETERS,
  ANIMATION_SETTINGS_KEY,
} from "../src/sandbox/AnimationSettings.js";
import { SANDBOX_PARAMETERS } from "../src/sandbox/PhysicsSandbox.js";
import {
  advance,
  open,
  close,
  setRange,
  read,
} from "./v087-polish-browser.mjs";
import { unlockSlider, expandDeveloperSections } from "./slider-test-utils.mjs";
import { swipe } from "./slider-locks-browser.mjs";
import { stick } from "./acrobatic-browser.mjs";
const sample = (p) =>
  p
    .locator("#running-animation-diagnostics")
    .evaluate((n) => JSON.parse(n.dataset.pose));
const tune = (p, id, value) =>
  setRange(
    p,
    "physics",
    SANDBOX_PARAMETERS.find((x) => x.id === id),
    value,
  );
export async function checkSuperhumanRunning(p, native) {
  await p.goto(new URL("?sandbox=1&practice=1", p.url()).href, {
    waitUntil: "networkidle",
  });
  await advance(p, 150);
  assert.equal(await p.locator(".version b").textContent(), "0.9.4.1");
  await open(p, "animation-polish");
  await p.locator("#animation-polish-reset").click();
  assert.equal(
    await p.locator("#animation-polish input[type=range]").count(),
    9,
  );
  assert.equal(
    await p.locator("#animation-polish select").count(),
    0,
    "no running-style presets or classes",
  );
  for (const param of ANIMATION_PARAMETERS) {
    const id = "animation-polish-" + param.id;
    await close(p);
    await open(p, "animation-polish");
    assert.ok(await p.locator("#" + id).isDisabled());
    const input = await unlockSlider(p, id);
    assert.ok(
      await p
        .locator("#animation-polish input[type=range]:not(#" + id + ")")
        .evaluateAll((ns) => ns.every((n) => n.disabled)),
    );
    await input.press("End");
    const value = await input.inputValue();
    await p.locator('[data-slider-lock="' + id + '"]').click();
    assert.equal(await input.inputValue(), value);
    assert.ok(await input.isDisabled());
    await p.locator("#animation-polish-reset").click();
  }
  const id = "animation-polish-runningCadence",
    cdp = await p.context().newCDPSession(p),
    range = p.locator("#" + id),
    scroll = p.locator(".physics-scroll");
  await close(p);
  await open(p, "animation-polish");
  await range.evaluate((n) => n.scrollIntoView({ block: "center" }));
  const beforeScroll = await scroll.evaluate((n) => n.scrollTop),
    v = await range.inputValue();
  await swipe(p, cdp, id, 2, -80);
  assert.equal(await range.inputValue(), v);
  assert.ok((await scroll.evaluate((n) => n.scrollTop)) > beforeScroll + 10);
  await unlockSlider(p, id);
  await swipe(p, cdp, id, 75, 0);
  assert.notEqual(await range.inputValue(), v);
  await cdp.detach();
  await p.locator("#animation-polish-reset").click();
  await setRange(
    p,
    "animation-polish",
    ANIMATION_PARAMETERS.find((x) => x.id === "runningCadence"),
    1.5,
  );
  await p.locator("#developer-build-name").fill("Phase C running");
  await p.locator("#developer-build-save").click();
  const savedCadence = await range.inputValue();
  await setRange(
    p,
    "animation-polish",
    ANIMATION_PARAMETERS.find((x) => x.id === "runningCadence"),
    0.5,
  );
  await p.locator("#developer-build-load").click();
  assert.equal(await range.inputValue(), savedCadence);
  assert.ok(await range.isDisabled());
  await p.reload({ waitUntil: "networkidle" });
  await advance(p, 120);
  await open(p, "animation-polish");
  assert.equal(await range.inputValue(), savedCadence);
  assert.ok(await range.isDisabled());
  await p.locator("#animation-polish-reset").click();
  await close(p);
  console.log(
    "PASS: v0941 nine individually locked running sliders, native vertical/horizontal gestures, live edits, relock/reset, named config and refresh persistence",
  );
  const measurements = [];
  let lastRate = 0;
  for (const speed of [5.2, 30, 60, 80, 90, 100, 150, 200, 520]) {
    await p.locator("#battle-status [data-respawn]").click();
    await tune(p, "movement", speed / 5.2);
    await tune(p, "groundAcceleration", 100);
    await close(p);
    const route = await stick(p, native);
    await route.move(0, -1);
    await advance(p, 550);
    let lo = Infinity,
      hi = -Infinity;
    const frame = [];
    for (let k = 0; k < 24; k++) {
      await advance(p, 17);
      const a = await sample(p);
      lo = Math.min(lo, a.feet[1][1]);
      hi = Math.max(hi, a.feet[1][1]);
      frame.push(a.rates.samplePhase);
    }
    const a = await sample(p);
    assert.ok(a.rates.actualSpeed > speed * 0.98, `real speed ${speed}`);
    assert.ok(a.rates.cadence > lastRate, `progressive rate at ${speed}`);
    lastRate = a.rates.cadence;
    assert.ok(hi - lo > 0.12, `visible foot motion at ${speed}: ${hi - lo}`);
    assert.equal(a.contactResets, 0, "continuous movement never resets feet");
    assert.ok(frame.at(-1) > frame[0]);
    measurements.push({
      speed: a.rates.actualSpeed,
      cadence: a.rates.cadence,
      footRange: hi - lo,
    });
    if ([80, 100, 200, 520].includes(speed))
      await p.screenshot({ path: `test-results/v0941-run-${speed}.png` });
    if (speed === 100) {
      await route.enter("brake");
      await advance(p, 150);
      assert.equal((await read(p)).polish.braking.engaged, true);
      assert.equal((await sample(p)).trailSegments, 0);
      await route.tap("jump");
      await advance(p, 230);
      assert.ok((await read(p)).polish.airborne.weight > 0.5);
      assert.equal((await sample(p)).trailSegments, 0);
      await route.tap("punch");
      await advance(p, 200);
      await route.tap("kick");
      await advance(p, 250);
    }
    if (speed === 520) {
      assert.ok(a.trailSegments > 0);
      await p.mouse.move(550, 160);
      await p.mouse.down();
      await p.mouse.move(700, 160, { steps: 4 });
      await p.mouse.up();
      await advance(p, 100);
      await p.screenshot({ path: "test-results/v0941-superhuman-side.png" });
    }
    await route.stop();
    console.log(
      `PASS: v0941 actual ${speed} speed running, ${a.rates.cadence.toFixed(2)} cycles/s, ankle range ${(hi - lo).toFixed(3)}m`,
    );
  }
  await open(p, "animation-polish");
  await setRange(
    p,
    "animation-polish",
    ANIMATION_PARAMETERS.find((x) => x.id === "runningCadence"),
    4,
  );
  await setRange(
    p,
    "animation-polish",
    ANIMATION_PARAMETERS.find((x) => x.id === "cadenceGrowth"),
    3,
  );
  await setRange(
    p,
    "animation-polish",
    ANIMATION_PARAMETERS.find((x) => x.id === "limbTrailIntensity"),
    0,
  );
  await close(p);
  await p.locator("#battle-status [data-respawn]").click();
  const r = await stick(p, native);
  await r.move(0, -1);
  await advance(p, 700);
  const extreme = await sample(p);
  assert.ok(extreme.rates.aliasLimited);
  assert.equal(extreme.trailSegments, 0);
  await r.stop();
  await open(p, "animation-polish");
  await p.locator("#animation-polish-reset").click();
  await p.locator("#physics-reset").click();
  await close(p);
  await p.locator("#game-mode").selectOption("tag");
  await advance(p, 120);
  await p.locator("#game-mode").selectOption("combat");
  console.log(
    "PASS: v0941 superhuman cycles, Brake/Jump/aerodynamic/attack handoffs, manual camera, exposure opt-out and mode compatibility",
    JSON.stringify(measurements),
  );
}
