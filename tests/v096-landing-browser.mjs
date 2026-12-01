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
  LANDING_PARAMETERS,
  LANDING_DEFAULTS,
  LANDING_SETTINGS_KEY,
} from "../src/sandbox/LandingSettings.js";
import { SANDBOX_PARAMETERS } from "../src/sandbox/PhysicsSandbox.js";
import { unlockSlider } from "./slider-test-utils.mjs";
import { swipe } from "./slider-locks-browser.mjs";
import { stick } from "./acrobatic-browser.mjs";
const tune = (p, id, value) =>
  setRange(
    p,
    "physics",
    SANDBOX_PARAMETERS.find((v) => v.id === id),
    value,
  );
const sample = (p) => read(p);
async function respawn(p) {
  await p.locator("#battle-status [data-respawn]").click();
  await advance(p, 100);
}
async function landing(p, before, limit = 2500) {
  return until(
    p,
    (s) => s.polish.landingEffects.events > before,
    "one resolved touchdown",
    { limit, step: 20 },
  );
}
export async function checkDynamicLanding(p, native) {
  await p.goto(new URL("?sandbox=1&practice=1", p.url()).href, {
    waitUntil: "networkidle",
  });
  await advance(p, 150);
  assert.equal(await p.locator(".version b").textContent(), "0.9.6");
  await open(p, "landing-impact");
  await p.locator("#landing-impact-reset").click();
  await p.locator("#physics-reset").click();
  for (const q of LANDING_PARAMETERS) {
    const n = p.locator("#landing-impact-" + q.id);
    assert.ok(await n.isDisabled());
    assert.equal(
      await p
        .locator('[data-slider-lock="landing-impact-' + q.id + '"]')
        .count(),
      1,
    );
    assert.equal(Number(await n.inputValue()), LANDING_DEFAULTS[q.id]);
  }
  const cdp = await p.context().newCDPSession(p),
    slider = p.locator("#landing-impact-compression");
  await slider.evaluate((n) => n.scrollIntoView({ block: "center" }));
  const before = await slider.inputValue(),
    scroll = await p.locator(".physics-scroll").evaluate((n) => n.scrollTop);
  await swipe(p, cdp, "landing-impact-compression", 2, -80);
  assert.equal(await slider.inputValue(), before);
  assert.ok(
    (await p.locator(".physics-scroll").evaluate((n) => n.scrollTop)) >
      scroll + 8,
  );
  await unlockSlider(p, "landing-impact-compression");
  await swipe(p, cdp, "landing-impact-compression", 65, 0);
  assert.notEqual(await slider.inputValue(), before);
  assert.ok(await p.locator("#landing-impact-responsiveness").isDisabled());
  await cdp.detach();
  await setRange(
    p,
    "landing-impact",
    LANDING_PARAMETERS.find((q) => q.id === "compression"),
    1.5,
  );
  await setRange(
    p,
    "landing-impact",
    LANDING_PARAMETERS.find((q) => q.id === "shockwaveSize"),
    2,
  );
  await p.locator("#developer-build-name").fill("Landing visual test");
  await p.locator("#developer-build-save").click();
  await p.locator("#landing-impact-reset").click();
  assert.equal(await slider.inputValue(), "1");
  await p.locator("#developer-build-load").click();
  assert.equal(await slider.inputValue(), "1.5");
  assert.equal(
    await p.locator("#landing-impact-shockwaveSize").inputValue(),
    "2",
  );
  assert.ok(await slider.isDisabled());
  await close(p);
  await p.reload({ waitUntil: "networkidle" });
  await advance(p, 100);
  await open(p, "landing-impact");
  assert.equal(await slider.inputValue(), "1.5");
  for (const q of LANDING_PARAMETERS)
    assert.ok(await p.locator("#landing-impact-" + q.id).isDisabled());
  await p.locator("#landing-impact-reset").click();
  await close(p);
  await respawn(p);
  let s = await sample(p),
    seq = s.polish.landingEffects.events;
  await p.locator("#jump-button").tap();
  await advance(p, 300);
  s = await sample(p);
  assert.equal(s.polish.landingEffects.events, seq);
  s = await landing(p, seq);
  const light = s.polish.landingImpact.strength;
  assert.ok(s.polish.landingImpact.normalSpeed > 5);
  assert.equal(s.polish.landingEffects.waves, 0);
  await advance(p, 100);
  assert.ok((await sample(p)).polish.landing.compression > 0.015);
  await p.screenshot({ path: "test-results/v096-light-landing.png" });
  seq = s.polish.landingEffects.events;
  await advance(p, 650);
  assert.equal((await sample(p)).polish.landingEffects.events, seq);
  await p.locator("#jump-button").tap();
  await advance(p, 180);
  assert.ok(
    (await sample(p)).position[1] > 0,
    "Immediate jump remains responsive after the existing take-off anticipation",
  );
  await advance(p, 1000);
  console.log(
    "PASS: v096 locked native scrolling/horizontal unlock, named configuration + refresh, ordinary landing and immediate re-jump without repeated effects",
  );
  let previous = light;
  for (const scale of [3, 5, 20, 50, 100]) {
    await respawn(p);
    await tune(p, "movement", scale);
    await tune(p, "groundAcceleration", 100);
    await tune(p, "jumpHeight", scale);
    await tune(p, "gravity", scale);
    await close(p);
    await p.keyboard.down("Shift");
    await p.keyboard.down("s");
    await advance(p, 450);
    const travel = (await sample(p)).camera.velocity;
    seq = (await sample(p)).polish.landingEffects.events;
    await p.locator("#jump-button").tap();
    await advance(p, 240);
    s = await sample(p);
    assert.ok(s.position[1] > 0);
    assert.equal(s.polish.landingEffects.events, seq);
    s = await landing(p, seq);
    assert.ok(s.polish.landingImpact.strength >= previous - 0.05);
    previous = s.polish.landingImpact.strength;
    assert.ok(
      s.polish.landingImpact.horizontalSpeed >
        Math.hypot(travel[0], travel[2]) * 0.45,
    );
    assert.ok(
      Math.hypot(...s.camera.velocity) > scale * 2,
      "Landing must not zero horizontal velocity",
    );
    assert.ok(s.polish.landingEffects.dust <= 32);
    assert.ok(s.polish.landingEffects.waves <= 4);
    assert.ok(s.polish.landingEffects.marks <= 8);
    assert.ok(s.camera.cameraPosition.every(Number.isFinite));
    if (scale >= 20) {
      assert.ok(s.polish.landingEffects.waves > 0);
      assert.ok(s.polish.landingCamera.active);
    }
    await advance(p, 80);
    assert.ok((await sample(p)).polish.landing.compression > 0.04);
    if (scale === 100)
      await p.screenshot({
        path: "test-results/v096-superhuman-momentum-landing.png",
      });
    await p.keyboard.up("s");
    await p.keyboard.up("Shift");
    await advance(p, 350);
    s = await sample(p);
    assert.ok(s.camera.velocity.every(Number.isFinite));
    assert.equal(s.polish.landingCamera.active, false);
    console.log(
      "PASS: v096 " +
        scale +
        "× combined vertical / horizontal landing, retained contact momentum, bounded effects and finite camera",
    );
  }
  // A purely vertical extreme impact remains visible around the player.
  await respawn(p);
  await tune(p, "movement", 1);
  await tune(p, "jumpHeight", 100);
  await tune(p, "gravity", 100);
  await close(p);
  seq = (await sample(p)).polish.landingEffects.events;
  await p.locator("#jump-button").tap();
  s = await landing(p, seq);
  assert.ok(s.polish.landingImpact.normalSpeed > 500);
  assert.ok(s.polish.landingImpact.horizontalSpeed < 0.01);
  assert.ok(s.polish.landingEffects.waves > 0);
  assert.ok(s.polish.landingEffects.marks > 0);
  await advance(p, 100);
  assert.ok((await sample(p)).polish.landing.compression > 0.1);
  await p.screenshot({
    path: "test-results/v096-extreme-vertical-landing.png",
  });
  console.log(
    "PASS: v096 stationary superhuman impact, deep compression, radial dust/wave/mark and controlled camera",
  );
  await open(p, "landing-impact");
  await p.locator("#physics-reset").click();
  await close(p);
  await respawn(p);
  await p.keyboard.down("Shift");
  await p.keyboard.down("s");
  await advance(p, 3200);
  seq = (await sample(p)).polish.landingEffects.events;
  await p.locator("#jump-button").tap();
  await advance(p, 300);
  await p.keyboard.up("s");
  await p.keyboard.up("Shift");
  s = await landing(p, seq);
  assert.ok(s.polish.landingImpact.horizontalSpeed > 3);
  await advance(p, 150);
  assert.ok(
    Math.hypot(...(await sample(p)).camera.velocity) > 2,
    "Baseline passive coasting continues after a moving landing",
  );
  console.log(
    "PASS: v096 baseline running jump, released-input momentum and passive deceleration",
  );
  await tune(p, "movement", 3);
  await tune(p, "jumpHeight", 3);
  await tune(p, "gravity", 3);
  await close(p);
  await respawn(p);
  const touch = await stick(p, native);
  await touch.move(0, -1);
  await advance(p, 650);
  seq = (await sample(p)).polish.landingEffects.events;
  await touch.tap("jump");
  await advance(p, 280);
  await touch.enter("brake");
  assert.equal((await sample(p)).polish.braking.engaged, false);
  await landing(p, seq);
  await advance(p, 80);
  s = await sample(p);
  assert.ok(s.polish.braking.engaged);
  await touch.stop();
  await touch.tap("punch");
  await until(
    p,
    (s) => s.polish.strike.action === "punch",
    "Punch during landing",
    { limit: 400 },
  );
  // Hold Kick through the existing punch recovery; no new attack queue or
  // timing rules are introduced by landing presentation.
  await touch.enter("kick");
  await until(
    p,
    (s) => s.polish.strike.action === "kick",
    "Kick follows the manual punch",
    { limit: 800 },
  );
  await touch.releaseAction();
  console.log(
    "PASS: v096 native joystick/Jump/Brake landing and immediate manual Punch/Kick",
  );
  await open(p, "landing-impact");
  await p.locator("#landing-impact-dustEnabled").uncheck();
  await p.locator("#landing-impact-shockwaveEnabled").uncheck();
  await p.locator("#landing-impact-marksEnabled").uncheck();
  await p.locator("#landing-impact-cameraEnabled").uncheck();
  await close(p);
  await respawn(p);
  seq = (await sample(p)).polish.landingEffects.events;
  await p.locator("#jump-button").tap();
  s = await landing(p, seq);
  assert.equal(s.polish.landingEffects.dust, 0);
  assert.equal(s.polish.landingEffects.waves, 0);
  assert.equal(s.polish.landingEffects.marks, 0);
  assert.equal(s.polish.landingCamera.active, false);
  await open(p, "landing-impact");
  await p.locator("#landing-impact-reset").click();
  await p.locator("#physics-reset").click();
  await close(p);
  await p.locator("#game-mode").selectOption("trials");
  await advance(p, 100);
  await p.locator("#trial-dialog-start").click();
  await advance(p, 3250);
  const steer = await stick(p, native);
  await steer.move(0, 1);
  await advance(p, 2400);
  const trial = () =>
    p.locator("#trial-hud").evaluate((n) => JSON.parse(n.dataset.trial));
  assert.equal((await trial()).state, "running");
  assert.equal((await trial()).valid, true);
  const elapsed = (await trial()).elapsed;
  seq = (await sample(p)).polish.landingEffects.events;
  await steer.tap("jump");
  await landing(p, seq);
  await advance(p, 100);
  assert.equal((await trial()).state, "running");
  assert.equal((await trial()).valid, true);
  assert.ok((await trial()).elapsed > elapsed);
  assert.ok(await p.locator("#trial-hud-tab").isVisible());
  await steer.stop();
  await p.locator("#game-mode").selectOption("tag");
  await advance(p, 120);
  await p.locator("#game-mode").selectOption("combat");
  await advance(p, 120);
  assert.ok(
    await p.evaluate(
      (k) => localStorage.getItem(k) !== null,
      LANDING_SETTINGS_KEY,
    ),
  );
  console.log(
    "PASS: v096 independent visual toggles, Agility Trials timing/validity + retractable HUD, mode restoration; Chromium touch emulation, no physical Android device",
  );
}
