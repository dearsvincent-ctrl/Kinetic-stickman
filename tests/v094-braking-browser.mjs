import assert from "node:assert/strict";
import { advance, read } from "./v087-polish-browser.mjs";
import { expandDeveloperSections, unlockSlider } from "./slider-test-utils.mjs";
const point = async (p, id) => {
  const r = await p.locator("#" + id).boundingBox();
  assert.ok(r, id);
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
const touch = (id, p) => ({ id, ...p, radiusX: 7, radiusY: 7, force: 1 });
export async function checkActiveBraking(p, native) {
  await p.goto(new URL("?sandbox=1&practice=1", p.url()).href, {
    waitUntil: "networkidle",
  });
  await advance(p, 150);
  const ids = await p
    .locator("[data-layout-control]")
    .evaluateAll((ns) => ns.map((n) => n.dataset.layoutControl));
  assert.ok(ids.includes("brake"));
  assert.equal(
    await p.locator("#brake-button").getAttribute("data-touch-behavior"),
    "HOLD",
  );
  const j = await point(p, "joystick"),
    b = await p.locator("#joystick").boundingBox(),
    r = Math.min(b.width, b.height) * 0.34;
  let fingers = [touch(1, { x: j.x + r, y: j.y })];
  await native("touchStart", fingers);
  await advance(p, 2800);
  assert.ok(Number(await p.locator("#speed-value").textContent()) > 5.1);
  const brake = touch(2, await point(p, "brake-button"));
  fingers.push(brake);
  await native("touchStart", fingers, [brake]);
  await advance(p, 500);
  assert.ok(Number(await p.locator("#speed-value").textContent()) < 0.02);
  assert.equal(
    await p.locator("#brake-button").getAttribute("aria-pressed"),
    "true",
  );
  const stopped = await read(p);
  assert.ok(stopped.polish.braking.stoppingTime < 0.5);
  assert.ok(stopped.polish.braking.stoppingDistance < 1.2);
  await native("touchEnd", [brake], [brake]);
  fingers = fingers.filter((f) => f.id !== 2);
  await advance(p, 300);
  assert.ok(
    Number(await p.locator("#speed-value").textContent()) > 0.3,
    "release immediately resumes propulsion",
  );
  fingers.push(brake);
  await native("touchStart", fingers, [brake]);
  const jump = touch(3, await point(p, "jump-button"));
  fingers.push(jump);
  await native("touchStart", fingers, [jump]);
  await native("touchEnd", [jump], [jump]);
  fingers = fingers.filter((f) => f.id !== 3);
  await advance(p, 200);
  assert.ok((await read(p)).position[1] > 0.2);
  assert.equal(
    (await read(p)).polish.braking.active,
    false,
    "held brake never adds airborne drag",
  );
  await advance(p, 900);
  assert.equal(
    (await read(p)).polish.braking.engaged,
    true,
    "holding through touchdown resumes ground braking",
  );
  const punch = touch(2, await point(p, "punch-button"));
  fingers[fingers.findIndex((f) => f.id === 2)] = punch;
  await native("touchMove", fingers, [punch]);
  await advance(p, 120);
  assert.equal(
    await p.locator("#brake-button").getAttribute("aria-pressed"),
    "false",
  );
  assert.equal(
    await p.locator("#stance-label").getAttribute("data-action"),
    "punch",
  );
  await native("touchCancel", [], fingers);
  assert.equal(
    await p.locator("#brake-button").getAttribute("aria-pressed"),
    "false",
  );
  await advance(p, 300);
  await p.locator("#physics-toggle").click();
  await expandDeveloperSections(p);
  for (const id of [
    "physics-brakingStrength",
    "progression-lab-ground-activeBraking",
    "progression-lab-ground-activeBrakingGrowth",
  ]) {
    assert.ok(await p.locator("#" + id).isDisabled());
    assert.equal(await p.locator('[data-slider-lock="' + id + '"]').count(), 1);
  }
  const slider = await unlockSlider(p, "physics-brakingStrength");
  await slider.press("End");
  assert.ok(
    await p.locator("#progression-lab-ground-activeBraking").isDisabled(),
  );
  await p.locator("#physics-close").click();
  await p.locator("#physics-toggle").click();
  assert.ok(await slider.isDisabled());
  await p.locator("#physics-reset").click();
  await p.locator("#physics-close").click();
  for (const size of [
    { width: 844, height: 390 },
    { width: 740, height: 320 },
    { width: 390, height: 844 },
  ]) {
    await p.setViewportSize(size);
    await advance(p, 120);
    const a = await p.locator("#brake-button").boundingBox();
    assert.ok(
      a.x >= 0 &&
        a.y >= 0 &&
        a.x + a.width <= size.width &&
        a.y + a.height <= size.height,
      JSON.stringify(a),
    );
    for (const id of [
      "jump-button",
      "block-button",
      "punch-button",
      "kick-button",
      "reset-camera",
    ]) {
      const q = await p.locator("#" + id).boundingBox();
      assert.ok(
        !(
          a.x < q.x + q.width &&
          a.x + a.width > q.x &&
          a.y < q.y + q.height &&
          a.y + a.height > q.y
        ),
        `brake avoids ${id}`,
      );
    }
    await p.screenshot({
      path: `test-results/v094-brake-${size.width}x${size.height}.png`,
    });
  }
  await p.setViewportSize({ width: 844, height: 390 });
  console.log(
    "PASS: v094 native HOLD brake, simultaneous joystick, three-finger jump/landing, slide-to-Punch, cancellation, independent locks and responsive HUD",
  );
}
