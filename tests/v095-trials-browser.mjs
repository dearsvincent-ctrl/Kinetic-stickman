import assert from "node:assert/strict";
import {
  TRIAL_PARAMETERS,
  TRIAL_LAYOUTS,
} from "../src/trials/TrialSettings.js";
import { createTrialCourse } from "../src/trials/TrialCourse.js";
import {
  magnitudeForSpeed,
  createAnalogueProfile,
} from "../src/movement/AnalogueLocomotion.js";
import { PROGRESSION_KEY } from "../src/progression/ProgressionCatalog.js";
import { stick } from "./acrobatic-browser.mjs";
import {
  advance,
  read,
  open,
  close,
  setRange,
} from "./v087-polish-browser.mjs";
import { unlockSlider } from "./slider-test-utils.mjs";
import { swipe } from "./slider-locks-browser.mjs";
const trial = (p) =>
  p.locator("#trial-hud").evaluate((n) => JSON.parse(n.dataset.trial));
async function press(p, id) {
  const n = p.locator("#" + id);
  const ancestors = await n.evaluate((n) => {
    const a = [];
    for (let q = n.parentElement; q; q = q.parentElement)
      if (q.tagName === "DETAILS" && !q.open) a.unshift(q.id);
    return a;
  });
  for (const a of ancestors) await p.locator("#" + a + " > summary").click();
  await n.click();
}
async function start(p) {
  await p.locator("#trial-dialog-start").click();
  await advance(p, 1500);
  assert.equal((await trial(p)).state, "countdown");
  await advance(p, 1700);
  assert.equal((await trial(p)).state, "armed");
  const b = await read(p);
  assert.deepEqual(b.position, [0, 0, 106]);
}
async function drive(
  p,
  native,
  course,
  { limit = 130000, maxGates = Infinity } = {},
) {
  const s = await stick(p, native),
    profile = createAnalogueProfile({
      walkSpeed: 1.3,
      runSpeed: 2.6,
      sprintSpeed: 5.2,
    }),
    events = [];
  let braking = false;
  for (let ms = 0; ms < limit; ms += 100) {
    const t = await trial(p);
    if (t.state === "finished") {
      await native("touchCancel", [], []);
      return { state: t, events };
    }
    if (t.index >= maxGates) {
      await s.stop();
      return { state: t, events };
    }
    assert.ok(["armed", "running"].includes(t.state), JSON.stringify(t));
    const state = await read(p),
      pos = state.position,
      yaw = state.camera.yaw,
      v = state.camera.velocity,
      speed = Number(await p.locator("#speed-value").textContent()),
      gate =
        t.state === "armed"
          ? course.start
          : (course.gates[t.index] ?? course.finish);
    const tx = gate.x + gate.nx * (gate.type === "stop" ? 0 : 1),
      tz = gate.z + gate.nz * (gate.type === "stop" ? 0 : 1),
      dx = tx - pos[0],
      dz = tz - pos[2],
      dist = Math.hypot(dx, dz),
      angle =
        speed > 0.1
          ? Math.acos(
              Math.max(
                -1,
                Math.min(
                  1,
                  (v[0] * dx + v[2] * dz) /
                    (Math.hypot(v[0], v[2]) * Math.max(dist, 0.001) || 1),
                ),
              ),
            )
          : 0;
    const stop = gate.type === "stop" && dist < 1.25,
      brake = stop || angle > 1,
      desired = stop ? 0 : Math.min(5.2, dist * 1.8, angle > 0.4 ? 1.8 : 5.2),
      mag = magnitudeForSpeed(desired, profile),
      thumb = mag > 0 ? 0.1 + 0.9 * mag : 0;
    await s.move(
      dist > 0.01
        ? ((dx * Math.cos(yaw) - dz * Math.sin(yaw)) / dist) * thumb
        : 0,
      dist > 0.01
        ? ((-dx * Math.sin(yaw) - dz * Math.cos(yaw)) / dist) * thumb
        : 0,
    );
    if (brake && !braking) await s.enter("brake");
    else if (!brake && braking) await s.releaseAction();
    braking = brake;
    await advance(p, 100);
    const next = await trial(p);
    if (next.index !== t.index && next.index % 4 === 0)
      console.log("v095 native route", course.id, next.index, next.valid);
    if (next.index !== t.index)
      events.push({
        gate: next.index,
        valid: next.valid,
        position: (await read(p)).position,
      });
  }
  await s.stop();
  assert.fail(
    "Native trial route timed out: " + JSON.stringify(await trial(p)),
  );
}
export async function checkAgilityTrials(p, native) {
  await p.goto(new URL("?sandbox=1", p.url()).href, {
    waitUntil: "networkidle",
  });
  await advance(p, 150);
  assert.equal(await p.locator(".version b").textContent(), "0.9.7");
  const original = await p.evaluate(
    (k) => localStorage.getItem(k),
    PROGRESSION_KEY,
  );
  await open(p, "agility-trials");
  for (const param of TRIAL_PARAMETERS)
    assert.ok(await p.locator("#agility-trials-" + param.id).isDisabled());
  const cadence = await unlockSlider(p, "agility-trials-poleCount");
  assert.ok(await p.locator("#agility-trials-spacing").isDisabled());
  await cadence.press("Home");
  const cdp = await p.context().newCDPSession(p);
  const before = await cadence.inputValue();
  await swipe(p, cdp, "agility-trials-poleCount", 2, -80);
  assert.equal(await cadence.inputValue(), before);
  await cdp.detach();
  for (const [id, value] of [
    ["poleCount", 12],
    ["spacing", 8],
    ["lengthScale", 0.7],
    ["lateralOffset", 2],
  ])
    await setRange(
      p,
      "agility-trials",
      TRIAL_PARAMETERS.find((x) => x.id === id),
      value,
    );
  await p.locator("#developer-build-name").fill("Trial course tuning");
  await p.locator("#developer-build-save").click();
  await p.locator("#agility-trials-reset").click();
  assert.equal(await cadence.inputValue(), "20");
  await p.locator("#developer-build-load").click();
  assert.equal(await cadence.inputValue(), "12");
  assert.equal(await p.locator("#agility-trials-spacing").inputValue(), "8");
  assert.ok(await cadence.isDisabled());
  await close(p);
  await open(p, "agility-trials");
  assert.ok(await cadence.isDisabled());
  await close(p);
  // Existing main-character progression test provides a baseline without physics overrides.
  await p.locator("#settings-button").click();
  await p.locator("#character-button").click();
  await press(p, "character-test-main");
  await p.locator("#progression-close").click();
  await advance(p, 100);
  console.log("v095 browser: settings and baseline character prepared");
  await p.locator("#game-mode").selectOption("trials");
  await advance(p, 100);
  assert.ok(await p.locator("#trial-dialog").isVisible());
  assert.equal(await p.locator("#trial-course option").count(), 6);
  assert.deepEqual((await read(p)).enemies, []);
  for (const layout of Object.keys(TRIAL_LAYOUTS)) {
    await p.locator("#trial-course").selectOption(layout);
    assert.match(
      await p.locator("#trial-course-info").textContent(),
      /12 gates/,
    );
  }
  await p.locator("#trial-course").selectOption("wide");
  await p.screenshot({ path: "test-results/v095-course-menu.png" });
  await start(p);
  const cfg = {
    poleCount: 12,
    spacing: 8,
    lengthScale: 0.7,
    lateralOffset: 2,
    layout: "wide",
  };
  await drive(p, native, createTrialCourse(cfg));
  await advance(p, 100);
  assert.ok(await p.locator("#trial-dialog").isVisible());
  assert.match(await p.locator("#trial-results").textContent(), /VALID FINISH/);
  assert.match(
    await p.locator("#trial-comparison").textContent(),
    /Compatible best/,
  );
  assert.match(
    await p.locator("#trial-comparison").textContent(),
    /progression/,
  );
  await p.screenshot({ path: "test-results/v095-valid-results.png" });
  console.log(
    "PASS: v095 native full baseline slalom, valid result and compatible best",
  );
  const records = await p.evaluate(() =>
    JSON.parse(localStorage.getItem("kinetic.agility-trials.summaries.v2")),
  );
  assert.equal(records.records.length, 1);
  assert.equal(
    records.records[0].replay.length,
    0,
    "Large recordings moved to IndexedDB",
  );
  await p.locator("#ghost-save-name").fill("Native wide personal best");
  await p.locator("#ghost-save-best").click();
  for (
    let i = 0;
    i < 40 &&
    !(await p.locator("#ghost-storage").textContent()).startsWith("1/50");
    i++
  )
    await advance(p, 30);
  assert.match(await p.locator("#ghost-storage").textContent(), /1\/50/);
  assert.deepEqual(
    await p.evaluate((k) => localStorage.getItem(k), PROGRESSION_KEY),
    original,
    "Trials never change main XP, points or upgrades",
  );
  await start(p);
  await drive(p, native, createTrialCourse(cfg), { maxGates: 2 });
  assert.equal((await trial(p)).ghostVisible, true);
  if (await p.locator("#trial-hud-tab").isVisible()) {
    await p.locator("#trial-hud-tab").click();
    await advance(p, 250);
  }
  await p.locator("#trial-options").click();
  const paused = await trial(p);
  assert.equal(paused.state, "running");
  await advance(p, 500);
  assert.equal(
    (await trial(p)).elapsed,
    paused.elapsed,
    "Menu preserves progress and pauses the official clock",
  );
  assert.equal((await trial(p)).ghostTime, paused.ghostTime);
  assert.equal(await p.locator("#trial-ghost").isChecked(), true);
  await p.locator("#trial-close").click();
  if (await p.locator("#trial-hud-tab").isVisible()) {
    await p.locator("#trial-hud-tab").click();
    await advance(p, 250);
  }
  if (!(await p.locator("#trial-hud-preferences").evaluate((n) => n.open)))
    await p.locator("#trial-hud-preferences-title").click();
  await p.locator("#trial-hud-autoResults").uncheck();
  await p.locator("#trial-options").click();
  await p.locator("#trial-course").selectOption("stop");
  await start(p);
  console.log(
    "PASS: v095 native compatible ghost and preserved menu pause; starting stop course",
  );
  const stopped = await drive(
    p,
    native,
    createTrialCourse({ ...cfg, layout: "stop" }),
  );
  assert.equal(stopped.state.valid, true);
  assert.equal(
    await p.locator("#trial-dialog").isVisible(),
    false,
    "Finish can leave the viewport clear",
  );
  assert.ok(await p.locator("#trial-hud-tab").isVisible());
  await p.locator("#trial-hud-tab").click();
  await advance(p, 250);
  if (!(await p.locator("#trial-hud-preferences").evaluate((n) => n.open)))
    await p.locator("#trial-hud-preferences-title").click();
  await p.locator("#trial-hud-autoResults").check();
  await p.locator("#trial-options").click();
  assert.match(await p.locator("#trial-results").textContent(), /VALID FINISH/);
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await p.locator("#trial-dialog-start").isVisible());
  await p.setViewportSize({ width: 844, height: 390 });
  await p.locator("#trial-close").click();
  await p.locator("#game-mode").selectOption("tag");
  await advance(p, 150);
  assert.ok((await read(p)).enemies.length > 0);
  await p.locator("#game-mode").selectOption("combat");
  await advance(p, 150);
  assert.ok((await read(p)).enemies.length > 0);
  assert.equal(await p.locator("#trial-hud").isVisible(), false);
  await p.reload({ waitUntil: "networkidle" });
  await advance(p, 100);
  await p.locator("#settings-button").click();
  await p.locator("#character-button").click();
  await press(p, "character-test-main");
  await p.locator("#progression-close").click();
  await p.locator("#game-mode").selectOption("trials");
  await advance(p, 100);
  assert.equal(await p.locator("#trial-course").inputValue(), "stop");
  assert.match(
    await p.locator("#trial-comparison").textContent(),
    /Compatible best/,
  );
  p.once("dialog", (d) => d.accept());
  await p.locator("#trial-reset-best").click();
  for (
    let i = 0;
    i < 40 &&
    !(await p.locator("#trial-comparison").textContent()).includes(
      "No compatible personal best",
    );
    i++
  )
    await advance(p, 30);
  assert.match(
    await p.locator("#trial-comparison").textContent(),
    /No compatible personal best/,
  );
  await p.screenshot({ path: "test-results/v095-trials.png" });
  console.log(
    "PASS: v095 native countdown, all course selections, baseline physical slalom/stop-zone finishes, active Brake, per-slider locks/vertical scroll, named tuning, preserved menu pause, persistent best/ghost capture and persistence, main-character isolation, landscape/portrait and Combat/Tag restoration",
  );
}
