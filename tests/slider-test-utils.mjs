import { SANDBOX_PARAMETERS } from "../src/sandbox/PhysicsSandbox.js";
import assert from "node:assert/strict";

/** Native adjustment requires the player's explicit, individual unlock.
 * Programmatic value/input fixtures intentionally bypass touch interaction. */
export async function unlockSlider(page, id) {
  const slider = page.locator(`#${id}`);
  // Ranges may live in nested collapsible settings. Open their real UI first;
  // scrolling a descendant of a closed details element cannot reveal it.
  const closed = await slider.evaluate((node) => {
    const ids = [];
    for (let parent = node.parentElement; parent; parent = parent.parentElement)
      if (parent.tagName === "DETAILS" && !parent.open && parent.id)
        ids.unshift(parent.id);
    return ids;
  });
  for (const section of closed)
    await page.locator(`details[id="${section}"] > summary`).click();
  await slider.evaluate((node) =>
    node.scrollIntoView({ block: "center", inline: "nearest" }),
  );
  if (await slider.isDisabled())
    await page.locator(`[data-slider-lock="${id}"]`).click();
  assert.equal(
    await slider.isDisabled(),
    false,
    `${id} is individually unlocked`,
  );
  return slider;
}

/** Historical gameplay fixtures tune many sections. Expand through the real
 * navigation UI; focused workbench checks separately verify compact defaults. */
export async function expandDeveloperSections(page) {
  if (
    (await page.locator("#developer-expand-all").count()) &&
    !(await page.locator("#physics-panel").evaluate((n) => n.hidden))
  )
    await page.locator("#developer-expand-all").click();
}

/** Preserve every original physics widget and any newly registered movement
 * parameter; inventory assertions must not freeze the pre-braking count. */
export async function assertPhysicsInventory(page) {
  const expected = SANDBOX_PARAMETERS.filter(
    (p) => p.group !== "combat" && p.group !== "abilities",
  ).map((p) => `physics-${p.id}`);
  const actual = await page
    .locator('#physics-fields .physics-row input[type="range"]')
    .evaluateAll((inputs) => inputs.map((input) => input.id));
  assert.deepEqual(
    actual,
    expected,
    "Original physics sliders plus registered movement controls remain accessible exactly once",
  );
}
