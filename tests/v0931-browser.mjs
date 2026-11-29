import assert from "node:assert/strict";
import {
  PROGRESSION_KEY,
  STATISTICS,
} from "../src/progression/ProgressionCatalog.js";
import { PROGRESSION_LAB_KEY } from "../src/progression/ProgressionLab.js";
import { stick } from "./acrobatic-browser.mjs";
import { advance, read, setRange, close } from "./v087-polish-browser.mjs";
import { expandDeveloperSections, unlockSlider } from "./slider-test-utils.mjs";
const saved = (p) =>
  p.evaluate((k) => JSON.parse(localStorage.getItem(k)), PROGRESSION_KEY);
async function press(p, id) {
  if (process.env.KINETIC_TEST_TRACE) console.log("v0931 action", id);
  const n = p.locator("#" + id);
  const ancestors = await n.evaluate((n) => {
    const a = [];
    for (let q = n.parentElement; q; q = q.parentElement)
      if (q.tagName === "DETAILS" && !q.open) a.unshift(q.id);
    return a;
  });
  for (const a of ancestors) await p.locator("#" + a + " > summary").click();
  await n.click();
  await advance(p);
}
async function character(p) {
  await p.locator("#settings-button").click();
  await p.locator("#character-button").click();
  await advance(p);
}
async function confirm(p, id, accept, match) {
  p.once("dialog", (d) => {
    assert.match(d.message(), match);
    return accept ? d.accept() : d.dismiss();
  });
  await press(p, id);
}
const overview = (p) => p.locator("#progression-overview").textContent();
const allOne = async (p) => {
  for (const d of STATISTICS)
    assert.match(
      await p.locator("#progression-stat-" + d.id).textContent(),
      /Attribute 1 \//,
    );
  assert.equal(await p.locator("#progression-stat-runningSpeed").count(), 0);
};
export async function checkGroundRefinement(p, native) {
  if (process.env.KINETIC_TEST_TRACE) console.log("v0931 begin");
  await p.evaluate(
    ([key, lab]) => {
      localStorage.removeItem(lab);
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 2,
          level: 8,
          experience: 51,
          points: 100,
          upgrades: {
            runningSpeed: 2,
            maximumVelocity: 4,
            jumpStrength: 2,
            agility: 2,
          },
          unlocked: ["doubleJump", "parkour", "freeflow", "aerialReserve"],
          selected: ["aerialReserve"],
        }),
      );
      localStorage.setItem("kinetic.v0931-preservation", "preserve");
    },
    [PROGRESSION_KEY, PROGRESSION_LAB_KEY],
  );
  await p.goto(new URL("?practice=1", p.url()).href, {
    waitUntil: "networkidle",
  });
  await advance(p, 150);
  await character(p);
  assert.match(await overview(p), /MAIN.*Level 8.*XP 51.*103 upgrade points/);
  assert.match(
    await p.locator("#progression-notice").textContent(),
    /Running Speed.*3/,
  );
  let main = await saved(p);
  assert.equal(main.version, 3);
  assert.ok(!("runningSpeed" in main.upgrades));
  await press(p, "character-new-temporary");
  assert.match(
    await overview(p),
    /FRESH TEMPORARY.*Level 1.*XP 0.*3 upgrade points/,
  );
  await allOne(p);
  await p.locator("#character-temporary-tools > summary").click();
  await p.locator("#character-temporary-level").fill("12");
  await p.locator("#character-temporary-xp").fill("42");
  await press(p, "character-apply-level");
  await p.locator("#character-temporary-points").fill("100");
  await press(p, "character-grant-points");
  await p.locator("#character-temporary-attribute").selectOption("agility");
  await p.locator("#character-temporary-value").fill("7");
  await press(p, "character-apply-attribute");
  assert.match(
    await p.locator("#progression-stat-agility").textContent(),
    /Attribute 7/,
  );
  assert.match(await overview(p), /Level 12.*XP 42/);
  assert.deepEqual(await saved(p), main);
  await confirm(p, "character-clone-current", false, /unsaved temporary/);
  assert.match(await overview(p), /FRESH TEMPORARY.*Level 12/);
  await p.locator("#character-experimental-builds > summary").click();
  await p.locator("#character-build-name").fill("Fresh agile");
  await press(p, "character-save-build");
  assert.match(await overview(p), /Fresh agile/);
  assert.ok(!(await overview(p)).includes("unsaved"));
  await p.locator("#character-build-name").fill("Agile renamed");
  await press(p, "character-rename-build");
  assert.equal(
    await p.locator("#character-build-select option").textContent(),
    "Agile renamed",
  );
  await press(p, "character-clone-current");
  assert.match(await overview(p), /CLONED TEMPORARY.*Level 8.*XP 51/);
  assert.match(
    await p.locator("#progression-stat-maximumVelocity").textContent(),
    /Attribute 5/,
  );
  await press(p, "character-load-build");
  assert.match(
    await overview(p),
    /SAVED EXPERIMENTAL BUILD.*Agile renamed.*Level 12.*XP 42/,
  );
  await press(p, "character-redistribute-temporary");
  assert.match(await overview(p), /Level 12.*XP 42/);
  await allOne(p);
  await confirm(p, "character-reset-temporary", true, /ONLY the temporary/);
  assert.match(await overview(p), /Level 1.*XP 0.*3 upgrade points/);
  assert.deepEqual(await saved(p), main);
  await confirm(p, "character-return-main", false, /unsaved temporary/);
  assert.match(await overview(p), /SAVED EXPERIMENTAL/);
  await confirm(p, "character-discard-temporary", true, /unsaved temporary/);
  assert.match(await overview(p), /MAIN.*Level 8.*XP 51/);
  assert.deepEqual(await saved(p), main);
  await confirm(p, "character-redistribute-main", false, /Redistribute MAIN/);
  assert.deepEqual(await saved(p), main);
  await confirm(p, "character-redistribute-main", true, /Redistribute MAIN/);
  const respec = await saved(p);
  assert.equal(respec.level, 8);
  assert.equal(respec.experience, 51);
  assert.ok(respec.points > main.points);
  assert.ok(!respec.unlocked.includes("aerialReserve"));
  assert.deepEqual(respec.selected, []);
  await allOne(p);
  await confirm(p, "character-redistribute-main", true, /Redistribute MAIN/);
  assert.deepEqual(await saved(p), respec);
  await confirm(p, "character-reset-main", false, /Reset MAIN/);
  assert.equal((await saved(p)).level, 8);
  await confirm(p, "character-reset-main", true, /Reset MAIN/);
  const reset = await saved(p);
  assert.equal(reset.level, 1);
  assert.equal(reset.experience, 0);
  assert.equal(reset.points, 3);
  await allOne(p);
  await p.locator("#progression-close").click();
  await p.reload({ waitUntil: "networkidle" });
  await advance(p, 160);
  assert.deepEqual(await saved(p), reset);
  assert.equal(
    await p.evaluate(() => localStorage.getItem("kinetic.v0931-preservation")),
    "preserve",
  );
  assert.equal(
    await p.evaluate(
      (k) => JSON.parse(localStorage.getItem(k)).builds.length,
      PROGRESSION_LAB_KEY,
    ),
    1,
  );
  // Actual reset physics, not just labels. Native joystick also verifies the
  // provisional 2–3s acceleration and fine-magnitude speed intent.
  const s = await stick(p, native);
  await s.move(1, 0);
  await advance(p, 1000);
  const one = Number(await p.locator("#speed-value").textContent());
  assert.ok(one > 1.7 && one < 2.4, `base speed after 1s: ${one}`);
  await advance(p, 1800);
  assert.ok(Number(await p.locator("#speed-value").textContent()) > 5.1);
  await s.move(0.15, 0);
  await advance(p, 1800);
  assert.ok(Number(await p.locator("#speed-value").textContent()) < 0.8);
  await s.stop();
  await advance(p, 700);
  console.log(
    "PASS: v0931 main migration/refunds, confirmed reset/respec, real base acceleration, fresh/clone identities, temporary grants/assignments, build rename/load, dirty cancellation and safe return",
  );
  await p.goto(new URL("?sandbox=1&practice=1", p.url()).href, {
    waitUntil: "networkidle",
  });
  await advance(p, 150);
  await p.locator("#physics-toggle").click();
  await expandDeveloperSections(p);
  const id = "progression-lab-ground-acceleration";
  assert.ok(await p.locator("#" + id).isDisabled());
  const range = await unlockSlider(p, id);
  await range.press("ArrowRight");
  await advance(p);
  assert.equal(
    await p.evaluate(
      (k) => JSON.parse(localStorage.getItem(k)).draft.ground.acceleration,
      PROGRESSION_LAB_KEY,
    ),
    2.01,
  );
  assert.ok(await p.locator("#progression-lab-ground-braking").isDisabled());
  // Native predominantly vertical swipe on the new unlocked range must pan
  // the panel while preserving both its value and every other slider lock.
  await range.evaluate((n) => n.scrollIntoView({ block: "center" }));
  const rb = await range.boundingBox(),
    scroll = p.locator(".physics-scroll"),
    top = await scroll.evaluate((n) => n.scrollTop),
    oldValue = await range.inputValue(),
    cdp = await p.context().newCDPSession(p);
  const touch = (n) => ({
    id: 77,
    x: rb.x + rb.width * 0.4,
    y: rb.y + rb.height / 2 - n * 12,
    radiusX: 7,
    radiusY: 7,
    force: 1,
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [touch(0)],
  });
  for (let n = 1; n <= 6; n++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [touch(n)],
    });
    await advance(p, 20);
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await advance(p, 100);
  assert.ok((await scroll.evaluate((n) => n.scrollTop)) > top + 10);
  assert.equal(await range.inputValue(), oldValue);
  await cdp.detach();
  await press(p, "progression-ground-diagnostics");
  await advance(p, 120);
  assert.match(
    await p.locator("#progression-ground-readout").textContent(),
    /Actual.*requested/,
  );
  await p.locator("#physics-close").click();
  await p.locator("#physics-toggle").click();
  assert.ok(await p.locator("#" + id).isDisabled());
  await p.locator("#physics-close").click();
  await character(p);
  await press(p, "character-new-temporary");
  if (!(await p.locator("#character-temporary-tools").evaluate((n) => n.open)))
    await p.locator("#character-temporary-tools > summary").click();
  await p
    .locator("#character-temporary-attribute")
    .selectOption("maximumVelocity");
  await p.locator("#character-temporary-value").fill("7");
  await press(p, "character-apply-attribute");
  await p.locator("#progression-close").click();
  const t = await stick(p, native);
  await t.move(1, 0);
  await advance(p, 1000);
  const lowAcceleration = await read(p);
  assert.ok(
    lowAcceleration.polish.ground.currentSpeed < 2.5,
    "pure progression source does not inherit hidden sandbox speed",
  );
  await t.stop();
  await advance(p, 700);
  await character(p);
  await confirm(p, "character-return-main", true, /unsaved temporary/);
  await p.locator("#progression-close").click();
  assert.deepEqual(await saved(p), reset);
  await setRange(p, "physics", { id: "movement", log: true }, 100);
  await setRange(p, "physics", { id: "groundAcceleration", log: true }, 100);
  await setRange(p, "physics", { id: "agility", log: true }, 100);
  await close(p);
  const fastest = await stick(p, native);
  await fastest.move(-1, 0);
  await advance(p, 350);
  const hundred = await read(p);
  assert.ok(
    hundred.polish.ground.currentSpeed > 500,
    "Actual 100x ground travel reaches configured velocity with explicit acceleration",
  );
  assert.ok(hundred.position.every(Number.isFinite));
  await fastest.stop();
  await advance(p, 350);
  await setRange(p, "physics", { id: "movement", log: true }, 20);
  await setRange(p, "physics", { id: "groundAcceleration", log: true }, 100);
  await setRange(p, "physics", { id: "agility", log: true }, 100);
  await close(p);
  const fast = await stick(p, native);
  await fast.move(1, 0);
  await advance(p, 260);
  let state = await read(p);
  assert.ok(state.polish.ground.currentSpeed > 95);
  // Reduce acceleration only after gaining momentum. The held joystick and
  // actual speed remain unchanged while the independent slider is adjusted.
  await setRange(p, "physics", { id: "groundAcceleration", log: true }, 1);
  await close(p);
  await fast.move(-1, 0);
  await advance(p, 90);
  state = await read(p);
  assert.ok(
    Math.abs(Math.abs(state.polish.ground.currentHeading) - Math.PI) < 0.15,
  );
  assert.ok(
    state.polish.ground.currentSpeed > 95,
    "high agility redirects without requiring base acceleration braking",
  );
  await fast.tap("punch");
  await advance(p, 100);
  await fast.tap("jump");
  await advance(p, 200);
  assert.ok((await read(p)).position.every(Number.isFinite));
  await fast.stop();
  for (const size of [
    { width: 844, height: 390 },
    { width: 740, height: 320 },
    { width: 390, height: 844 },
  ]) {
    await p.setViewportSize(size);
    await advance(p, 100);
    await character(p);
    if (!(await p.locator("#character-management").evaluate((n) => n.open)))
      await p.locator("#character-management > summary").click();
    const b = await p.locator("#progression-dialog").boundingBox();
    assert.ok(
      b.x >= 0 &&
        b.y >= 0 &&
        b.x + b.width <= size.width + 1 &&
        b.y + b.height <= size.height + 1,
    );
    await p.screenshot({
      path: `test-results/v0931-character-${size.width}x${size.height}.png`,
    });
    await p.locator("#progression-close").click();
  }
  await p.setViewportSize({ width: 844, height: 390 });
  assert.deepEqual(await saved(p), reset);
  console.log(
    "PASS: v0931 independent ground-slider locks/relocking, live curve diagnostics, pure progression tests, 20x turning, manual aerial combat and mobile character management",
  );
}
