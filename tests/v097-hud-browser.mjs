import assert from "node:assert/strict";
import { advance, read } from "./v087-polish-browser.mjs";
const trial = (p) =>
  p.locator("#trial-hud").evaluate((n) => JSON.parse(n.dataset.trial));
async function wait(p, fn, label) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await advance(p, 30);
  }
  assert.fail(label);
}
async function expand(p) {
  if (await p.locator("#trial-hud-tab").isVisible()) {
    await p.locator("#trial-hud-tab").click();
    await advance(p, 260);
  }
  if (await p.locator("#trial-hud-preferences").evaluate((n) => n.open))
    await p.locator("#trial-hud-preferences-title").click();
}
const touch = (id, p) => ({
  id,
  x: p.x,
  y: p.y,
  radiusX: 7,
  radiusY: 7,
  force: 1,
});
async function north(p) {
  return p.locator("#joystick").evaluate((n) => {
    const b = n.getBoundingClientRect(),
      r = Math.min(b.width, b.height) * 0.34,
      x = b.x + b.width / 2,
      y = b.y + b.height / 2 - r;
    return {
      x,
      y,
      clear: !!document.elementFromPoint(x, y)?.closest("#joystick"),
    };
  });
}
function footprints(n) {
  const actual = n.getBoundingClientRect(),
    old = n.cloneNode(true);
  // Same CSS and legacy HUD subtree from v0.9.6. Ghost-only content is
  // removed and the original course button label restored for comparison.
  old.querySelector("#trial-race-status")?.remove();
  old.querySelector("#trial-ghost-library")?.remove();
  old.querySelector("#trial-options").textContent = "Courses & results";
  old.style.visibility = "hidden";
  old.style.pointerEvents = "none";
  old.inert = true;
  n.after(old);
  const legacy = old.getBoundingClientRect(),
    out = {
      actual: [actual.width, actual.height],
      legacy: [legacy.width, legacy.height],
    };
  old.remove();
  return out;
}
export async function checkGhostHudAndRetries(p, native) {
  await p.locator("#game-mode").selectOption("trials");
  await advance(p, 120);
  let choices = await p
    .locator("#ghost-opponent option")
    .evaluateAll((ns) => ns.map((n) => n.value).filter(Boolean));
  if (!choices.length) {
    // Isolated local runner uses the same genuine physical recording produced
    // by the full course checks; the CI suite already has compatible saves.
    await p
      .locator("#ghost-import-file")
      .setInputFiles("test-results/v097-physical.kinetic-ghost.json");
    await wait(
      p,
      async () => (await p.locator(".ghost-entry").count()) > 0,
      "Native recording fixture import",
    );
    const restore = p
      .getByRole("button", { name: "Restore this course…", exact: true })
      .first();
    if (await restore.count()) {
      p.once("dialog", (d) => d.accept());
      await restore.click();
    }
    await wait(
      p,
      async () => (await p.locator("#ghost-opponent option").count()) > 1,
      "Compatible saved opponent",
    );
    choices = await p
      .locator("#ghost-opponent option")
      .evaluateAll((ns) => ns.map((n) => n.value).filter(Boolean));
  }
  const selected = choices[0];
  await p.locator("#ghost-opponent").selectOption(selected);
  await wait(
    p,
    async () =>
      (await p.locator("#trial-racing-mode").inputValue()) === "saved",
    "Saved racing mode",
  );
  const count = Number(
    (await p.locator("#ghost-storage").textContent()).split("/")[0],
  );
  await p.locator("#trial-close").click();
  await expand(p);
  const measurements = [];
  for (const size of [
    { width: 844, height: 390 },
    { width: 667, height: 375 },
    { width: 915, height: 412 },
  ]) {
    await p.setViewportSize(size);
    await advance(p, 120);
    await p.locator("#battle-status [data-respawn]").click();
    await advance(p, 120);
    await expand(p);
    const comparison = await p.locator("#trial-hud").evaluate(footprints);
    measurements.push({ size, ...comparison });
    assert.ok(comparison.actual[0] <= comparison.legacy[0] + 0.5);
    assert.ok(
      comparison.actual[1] <= comparison.legacy[1] + 0.5,
      "Default HUD must not grow beyond its original footprint",
    );
    const point = await north(p);
    assert.equal(
      point.clear,
      true,
      "Expanded default HUD leaves forward joystick touch clear",
    );
    const j = touch(1, point),
      before = await read(p);
    await native("touchStart", [j], [j]);
    // Allow the unchanged progressive ground acceleration to build movement.
    await advance(p, 550);
    assert.ok(
      Math.hypot(
        (await read(p)).position[0] - before.position[0],
        (await read(p)).position[2] - before.position[2],
      ) > 0.03,
      "Forward joystick causes physical movement",
    );
    const free = await p.evaluate(() => {
      for (let y = 90; y < innerHeight * 0.65; y += 18)
        for (let x = innerWidth * 0.78; x < innerWidth - 28; x += 18)
          if (document.elementFromPoint(x, y)?.closest("#camera-surface"))
            return { x, y };
      return null;
    });
    assert.ok(free, "Camera touch region remains available");
    const c = touch(9, free),
      turned = { ...c, x: c.x + 24, y: c.y + 4 },
      yaw = (await read(p)).camera.yaw;
    await native("touchStart", [j, c], [c]);
    await native("touchMove", [j, turned], [turned]);
    await native("touchEnd", [turned], [turned]);
    await advance(p, 150);
    assert.ok(
      Math.abs((await read(p)).camera.yaw - yaw) > 0.01,
      "Independent camera finger works while joystick is held",
    );
    await native("touchEnd", [j], [j]);
    await advance(p, 100);
    await p.locator("#trial-collapse").click();
    await advance(p, 260);
    assert.ok(
      await p
        .locator("#trial-hud")
        .evaluate((n) => n.inert && n.getBoundingClientRect().right <= 0),
    );
    assert.equal((await north(p)).clear, true);
    assert.ok(await p.locator("#trial-hud-tab").isVisible());
    await p.locator("#trial-hud-tab").click();
    await advance(p, 260);
    assert.equal((await trial(p)).state, "ready");
    assert.equal((await north(p)).clear, true);
  }
  console.log(
    "PASS: v097 original default HUD footprint, forward joystick, simultaneous manual camera and complete retraction at three Android landscape sizes",
    JSON.stringify(measurements),
  );
  await p.setViewportSize({ width: 844, height: 390 });
  await advance(p, 120);
  await expand(p);
  // Start from expanded options deliberately: retry must fold them before
  // layout constraints are recalculated, retaining the saved joystick anchor.
  await p.locator("#trial-hud-preferences-title").click();
  for (let i = 0; i < 3; i++) {
    await p.locator("#trial-start").click();
    await advance(p, 80);
  }
  await advance(p, 3350);
  await wait(
    p,
    async () => (await trial(p)).state === "armed",
    "Final rapid retry arms once loading completes",
  );
  let state = await trial(p);
  assert.equal(state.elapsed, 0);
  assert.equal(state.ghostTime, 0);
  assert.equal(state.ghostVisible, false);
  assert.equal(state.ghostMode, "saved");
  assert.equal(state.ghostOpponent.entryId, selected);
  assert.equal(state.ghostSaved, count);
  assert.equal(
    await p.locator("#trial-hud-preferences").evaluate((n) => n.open),
    false,
  );
  assert.equal((await north(p)).clear, true);
  const saved = { best: state.bestTime, latest: state.latestTime };
  for (let i = 0; i < 2; i++) {
    await p.locator("#trial-start").click();
    await advance(p, 3300);
    await wait(
      p,
      async () => (await trial(p)).state === "armed",
      "Repeated armed retry",
    );
    state = await trial(p);
    assert.equal(state.ghostOpponent.entryId, selected);
    assert.equal(state.ghostSaved, count);
    assert.equal(state.bestTime, saved.best);
    assert.equal(state.latestTime, saved.latest);
    assert.equal(state.elapsed, 0);
  }
  await p.screenshot({ path: "test-results/v097-hud-input-landscape.png" });
  await p.locator("#game-mode").selectOption("combat");
  await advance(p, 120);
  console.log(
    "PASS: v097 rapid consecutive retries, selected-ghost retention, zero playback during countdown, original joystick anchor, no incomplete-run best/latest replacement and mode restoration",
  );
}
