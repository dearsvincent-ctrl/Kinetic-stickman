import assert from "node:assert/strict";
import { stick } from "./acrobatic-browser.mjs";
import { advance, read } from "./v087-polish-browser.mjs";
const trial = (p) =>
  p.locator("#trial-hud").evaluate((n) => JSON.parse(n.dataset.trial));
const prefs = (p) =>
  p.evaluate(() =>
    JSON.parse(localStorage.getItem("kinetic.agility-trials.hud.v1")),
  );
async function expand(p) {
  if (await p.locator("#trial-hud-tab").isVisible())
    await p.locator("#trial-hud-tab").click();
  await advance(p, 250);
}
async function options(p) {
  await expand(p);
  if (!(await p.locator("#trial-hud-preferences").evaluate((n) => n.open)))
    await p.locator("#trial-hud-preferences-title").click();
}
async function collapsed(p) {
  await advance(p, 260);
  assert.equal(
    await p.locator("#trial-hud").getAttribute("data-collapsed"),
    "true",
  );
  assert.ok(await p.locator("#trial-hud-tab").isVisible());
  assert.ok(
    await p
      .locator("#trial-hud")
      .evaluate((n) => n.inert && n.getBoundingClientRect().right <= 0),
    "Full inert panel leaves the viewport",
  );
}
export async function checkTrialHud(p, native) {
  await p.goto(new URL("?sandbox=1", p.url()).href, {
    waitUntil: "networkidle",
  });
  await advance(p, 150);
  await p.locator("#game-mode").selectOption("trials");
  await advance(p, 100);
  await p.locator("#trial-dialog-start").click();
  await advance(p, 3250);
  assert.equal((await trial(p)).state, "armed");
  const s = await stick(p, native);
  await s.move(0, 1);
  for (let i = 0; i < 60 && (await trial(p)).state === "armed"; i++)
    await advance(p, 100);
  assert.equal(
    (await trial(p)).state,
    "running",
    JSON.stringify(await read(p)),
  );
  console.log("PASS: default start-gate auto-retraction");
  await collapsed(p);
  assert.ok(await p.locator("#trial-compact").isVisible());
  await p.screenshot({ path: "test-results/v095-trial-hud-collapsed.png" });
  const before = await trial(p),
    pos = (await read(p)).position;
  // A second pointer reopens the panel while the first keeps steering.
  const tab = await p.locator("#trial-hud-tab").boundingBox();
  const joy = await p.locator("#joystick").boundingBox();
  const j = {
    id: 1,
    x: joy.x + joy.width / 2,
    y: joy.y + joy.height / 2 - Math.min(joy.width, joy.height) * 0.34,
    radiusX: 7,
    radiusY: 7,
    force: 1,
  };
  const f = {
    id: 7,
    x: tab.x + tab.width / 2,
    y: tab.y + tab.height / 2,
    radiusX: 7,
    radiusY: 7,
    force: 1,
  };
  await native("touchStart", [j, f], [f]);
  await native("touchEnd", [f], [f]);
  await advance(p, 260);
  assert.equal(
    await p.locator("#trial-hud").getAttribute("data-collapsed"),
    "false",
  );
  await p.screenshot({ path: "test-results/v095-trial-hud-expanded.png" });
  const after = await trial(p);
  assert.equal(after.state, "running");
  assert.ok(after.elapsed > before.elapsed);
  assert.equal(after.valid, before.valid);
  assert.equal(after.missed, before.missed);
  assert.ok(
    (await read(p)).position[2] > pos[2],
    "Steering continues while expanding",
  );
  await s.stop();
  // Horizontal touch swipe, deliberately starting on Retry: must not click it.
  const r = await p.locator("#trial-start").boundingBox();
  const cdp = await p.context().newCDPSession(p);
  const q = (x, y) => ({ id: 8, x, y, radiusX: 7, radiusY: 7, force: 1 });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [q(r.x + r.width / 2, r.y + r.height / 2)],
  });
  for (let i = 1; i <= 6; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [q(r.x + r.width / 2 - i * 12, r.y + r.height / 2)],
    });
    await advance(p, 16);
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();
  await collapsed(p);
  assert.equal((await trial(p)).state, "running", "Swipe cannot trigger Retry");
  assert.equal((await trial(p)).valid, before.valid);
  const yaw = (await read(p)).camera.yaw;
  assert.equal(
    await p.evaluate(() => document.elementFromPoint(480, 180)?.id),
    "camera-surface",
  );
  const cam = { id: 9, x: 480, y: 180, radiusX: 7, radiusY: 7, force: 1 };
  await native("touchStart", [cam], [cam]);
  const turned = { ...cam, x: 515, y: 185 };
  await native("touchMove", [turned], [turned]);
  await native("touchEnd", [turned], [turned]);
  await advance(p, 100);
  assert.ok(
    Math.abs((await read(p)).camera.yaw - yaw) > 0.01,
    "Off-screen panel cannot intercept camera drag",
  );
  assert.equal((await trial(p)).state, "running");

  console.log(
    "PASS: ongoing trial timing, independent steering, panel swipe and no Retry activation",
  );
  await options(p);
  await p.locator("#trial-hud-compact").uncheck();
  await p.locator("#trial-collapse").click();
  await collapsed(p);
  assert.equal(await p.locator("#trial-compact").isVisible(), false);
  await options(p);
  await p.locator("#trial-hud-autoRetract").uncheck();
  await p.locator("#trial-hud-compact").check();
  await p.locator("#trial-start").click();
  await advance(p, 3250);
  assert.equal(
    await p.locator("#trial-hud-preferences").evaluate((n) => n.open),
    false,
    "Retry folds HUD options without changing their preferences",
  );
  const again = await stick(p, native);
  await again.move(0, 1);
  for (let i = 0; i < 60 && (await trial(p)).state === "armed"; i++)
    await advance(p, 100);
  await again.stop();
  assert.equal((await trial(p)).state, "running");
  assert.equal(
    await p.locator("#trial-hud").getAttribute("data-collapsed"),
    "false",
    "Auto-hide can be disabled",
  );
  await p.locator("#trial-collapse").click();
  await collapsed(p);
  console.log("PASS: optional compact HUD and automatic retraction disabled");
  // Optional compact display participates in the existing layout editor; cancel is safe.
  await p.locator("#settings-button").click();
  await p.locator("#edit-controls-button").click();
  await advance(p, 100);
  const origin = await p.locator("#trial-compact").boundingBox();
  await p.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
  await p.mouse.down();
  await p.mouse.move(430, 210, { steps: 6 });
  await p.mouse.up();
  const moved = await p.locator("#trial-compact").boundingBox();
  assert.ok(
    Math.hypot(moved.x - origin.x, moved.y - origin.y) > 20,
    "Compact HUD can be repositioned",
  );
  await p.locator("#layout-cancel").click();
  assert.equal((await prefs(p)).position, null);
  await p.locator("#settings-button").click();
  await p.locator("#edit-controls-button").click();
  const a = await p.locator("#trial-compact").boundingBox();
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(430, 210, { steps: 6 });
  await p.mouse.up();
  await p.locator("#layout-save").click();
  assert.ok((await prefs(p)).position);
  const saved = await prefs(p);
  await p.reload({ waitUntil: "networkidle" });
  await advance(p, 120);
  await p.locator("#game-mode").selectOption("trials");
  await advance(p, 120);
  await p.locator("#trial-close").click();
  await collapsed(p);
  assert.deepEqual(await prefs(p), saved);
  assert.ok(await p.locator("#trial-compact").isVisible());
  for (const size of [
    { width: 667, height: 375 },
    { width: 915, height: 412 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    await p.setViewportSize(size);
    await advance(p, 100);
    for (const id of ["trial-hud-tab", "trial-compact"]) {
      const b = await p.locator("#" + id).boundingBox();
      assert.ok(
        b.x >= 0 &&
          b.y >= 0 &&
          b.x + b.width <= size.width + 0.5 &&
          b.y + b.height <= size.height + 0.5,
        id + " stays visible",
      );
    }
  }
  await p.locator("#settings-button").click();
  await p.locator("#edit-controls-button").click();
  await p.locator("#layout-reset").click();
  await p.locator("#layout-save").click();
  assert.equal((await prefs(p)).position, null);
  // Restore default presentation before the existing full physical course regressions.
  await options(p);
  await p.locator("#trial-hud-autoRetract").check();
  await p.locator("#trial-hud-autoResults").uncheck();
  assert.equal((await prefs(p)).autoResults, false);
  await p.locator("#trial-hud-autoResults").check();
  await p.locator("#game-mode").selectOption("combat");
  await advance(p, 100);
  assert.equal(await p.locator("#trial-hud-tab").isVisible(), false);
  assert.equal(await p.locator("#trial-compact").isVisible(), false);
  await p.screenshot({ path: "test-results/v095-retractable-hud.png" });
  console.log(
    "PASS: retractable trial HUD, default start-gate auto-hide, ongoing steering and timing, swipe over Retry without activation, saved visibility preferences, optional compact HUD, layout drag/save/cancel/reset, refresh and landscape/portrait bounds",
  );
}
