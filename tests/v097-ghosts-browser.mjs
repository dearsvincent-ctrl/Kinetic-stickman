import assert from "node:assert/strict";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { chromium } from "playwright";
import { existsSync } from "node:fs";
import { openBrowser } from "./browser-driver.mjs";
import { advance, read, close, setRange } from "./v087-polish-browser.mjs";
import { stick } from "./acrobatic-browser.mjs";
import { SANDBOX_PARAMETERS } from "../src/sandbox/PhysicsSandbox.js";
import { ANIMATION_PARAMETERS } from "../src/sandbox/AnimationSettings.js";
import { LANDING_PARAMETERS } from "../src/sandbox/LandingSettings.js";
import { PROGRESSION_KEY } from "../src/progression/ProgressionCatalog.js";
import { importGhost, GHOST_LIMITS } from "../src/trials/ghosts/GhostFormat.js";
import { GhostPlayback } from "../src/trials/ghosts/GhostPlayback.js";
import { Stickman } from "../src/character/Stickman.js";
const trial = (p) =>
  p.locator("#trial-hud").evaluate((n) => JSON.parse(n.dataset.trial));
async function wait(p, fn, label, limit = 100) {
  for (let i = 0; i < limit; i++) {
    if (await fn()) return;
    await advance(p, 30);
  }
  assert.fail(label);
}
const entry = (p, name) => p.locator(".ghost-entry").filter({ hasText: name });
async function library(p) {
  if (!(await p.locator("#ghost-library-details").evaluate((n) => n.open)))
    await p.locator("#ghost-library-details > summary").click();
}
export async function checkGhostLibrary(p, native) {
  assert.equal(
    (await trial(p)).latestTime > 0,
    true,
    "Use the physically recorded stop-course completion from the full trials checks",
  );
  const startCount = (await trial(p)).ghostSaved,
    originalCharacter = await p.evaluate(
      (k) => localStorage.getItem(k),
      PROGRESSION_KEY,
    );
  await p.locator("#ghost-save-name").fill("Permanent physical stop run");
  await p.locator("#ghost-save-latest").click();
  await wait(
    p,
    async () =>
      Number(
        (await p.locator("#ghost-storage").textContent()).split("/")[0],
      ) ===
      startCount + 1,
    "Physical latest save",
  );
  await library(p);
  let row = entry(p, "Permanent physical stop run");
  assert.equal(await row.count(), 1);
  await p.locator("#ghost-filter").selectOption("current");
  assert.equal(await entry(p, "Permanent physical stop run").count(), 1);
  assert.equal(await entry(p, "Native wide personal best").count(), 0);
  await p.locator("#ghost-filter").selectOption("all");
  for (const sort of ["time", "course", "date"]) {
    await p.locator("#ghost-sort").selectOption(sort);
    assert.ok((await p.locator(".ghost-entry").count()) >= 2);
  }
  const downloadEvent = p.waitForEvent("download");
  await row.getByRole("button", { name: "Export", exact: true }).click();
  const download = await downloadEvent;
  const path = "test-results/v097-physical.kinetic-ghost.json";
  await download.saveAs(path);
  const text = await readFile(path, "utf8"),
    recording = importGhost(text),
    originalData = recording.data;
  assert.ok(recording.meta.poseCount > 10);
  assert.ok(recording.meta.sampleCount > 10);
  assert.equal(recording.meta.origin, "imported");
  const measurement = {
    duration: recording.meta.duration,
    officialTime: recording.meta.time,
    trajectorySamples: originalData.track.length / 9,
    poseSamples: originalData.poseTimes.length,
    binaryBytes: recording.meta.byteLength,
    portableBytes: Buffer.byteLength(text),
    fiftyDistinctEquivalentBytes: recording.meta.byteLength * 50,
    budget: GHOST_LIMITS.budget,
  };
  await writeFile(
    "test-results/v097-storage-measurements.json",
    JSON.stringify(measurement, null, 2),
  );
  console.log(
    "PASS: v097 actual physical recording export and measured storage",
    JSON.stringify(measurement),
  );
  await row.locator("[data-ghost-rename]").fill("Protected renamed recording");
  await row.getByRole("button", { name: "Rename", exact: true }).click();
  await wait(
    p,
    async () => (await entry(p, "Protected renamed recording").count()) === 1,
    "Rename persisted",
  );
  const again = p.waitForEvent("download");
  await entry(p, "Protected renamed recording")
    .getByRole("button", { name: "Export", exact: true })
    .click();
  const d2 = await again;
  await d2.saveAs("test-results/v097-renamed.kinetic-ghost.json");
  const renamed = importGhost(
    await readFile("test-results/v097-renamed.kinetic-ghost.json", "utf8"),
  );
  assert.deepEqual(renamed.data, originalData);
  assert.equal(renamed.meta.time, recording.meta.time);
  assert.equal(
    await p.evaluate((k) => localStorage.getItem(k), PROGRESSION_KEY),
    originalCharacter,
  );
  await p.screenshot({ path: "test-results/v097-library.png" });

  const other = await openBrowser(new URL("?sandbox=1", p.url()).href),
    q = other.page;
  try {
    await q.locator("#game-mode").selectOption("trials");
    await advance(q, 120);
    const unrelatedBefore = await q.evaluate(() =>
      Object.fromEntries(
        Object.keys(localStorage)
          .filter((k) => !k.startsWith("kinetic.agility-trials."))
          .sort()
          .map((k) => [k, localStorage.getItem(k)]),
      ),
    );
    const beforeCharacter = await q.evaluate(
      (k) => localStorage.getItem(k),
      PROGRESSION_KEY,
    );
    await q.locator("#ghost-import-file").setInputFiles(path);
    await wait(
      q,
      async () => (await entry(q, "Permanent physical stop run").count()) === 1,
      "Android-compatible import file picker",
    );
    assert.match(
      await entry(q, "Permanent physical stop run").textContent(),
      /imported/,
    );
    assert.equal((await trial(q)).bestTime, null);
    assert.equal((await trial(q)).latestTime, null);
    q.once("dialog", (d) => d.accept());
    await entry(q, "Permanent physical stop run")
      .getByRole("button", { name: "Restore this course…", exact: true })
      .click();
    await wait(
      q,
      async () =>
        (await q.locator("#trial-racing-mode").inputValue()) === "saved",
      "Explicit compatible course restoration",
    );
    assert.equal(await q.locator("#trial-course").inputValue(), "stop");
    assert.equal(
      await q.evaluate((k) => localStorage.getItem(k), PROGRESSION_KEY),
      beforeCharacter,
    );
    assert.deepEqual(
      await q.evaluate(() =>
        Object.fromEntries(
          Object.keys(localStorage)
            .filter((k) => !k.startsWith("kinetic.agility-trials."))
            .sort()
            .map((k) => [k, localStorage.getItem(k)]),
        ),
      ),
      unrelatedBefore,
      "Import/course restore never applies progression or developer preferences",
    );
    await q.locator("#trial-close").click();
    for (const [id, value] of [
      ["movement", 20],
      ["brakingStrength", 100],
    ])
      await setRange(
        q,
        "physics",
        SANDBOX_PARAMETERS.find((v) => v.id === id),
        value,
      );
    await setRange(
      q,
      "animation-polish",
      ANIMATION_PARAMETERS.find((v) => v.id === "runningCadence"),
      3,
    );
    await setRange(
      q,
      "landing-impact",
      LANDING_PARAMETERS.find((v) => v.id === "compression"),
      2,
    );
    await close(q);
    if (await q.locator("#trial-hud-tab").isVisible()) {
      await q.locator("#trial-hud-tab").click();
      await advance(q, 250);
    }
    await q.locator("#trial-options").click();
    await q.locator("#trial-dialog-start").click();
    await advance(q, 3250);
    assert.equal((await trial(q)).state, "armed");
    const s = await stick(q, other.native);
    await s.move(0, 0.4);
    for (let i = 0; i < 40 && (await trial(q)).state === "armed"; i++)
      await advance(q, 100);
    assert.equal((await trial(q)).state, "running");
    await s.enter("brake");
    await s.move(0, 0);
    await advance(q, 200);
    await s.stop();
    const ghost = new Stickman(),
      expected = new GhostPlayback(ghost);
    expected.set(recording);
    for (let i = 0; i < 5; i++) {
      await advance(q, 300);
      const state = await trial(q);
      assert.equal(state.ghostMode, "saved");
      assert.equal(state.ghostVisible, true);
      assert.ok(Math.abs(state.ghostTime - state.elapsed) < 1e-7);
      expected.sample(state.elapsed);
      for (let j = 0; j < 3; j++)
        assert.ok(
          Math.abs(state.ghostPosition[j] - ghost.root.position.toArray()[j]) <
            1e-6,
        );
      for (let j = 0; j < 4; j++)
        assert.ok(
          Math.abs(
            state.ghostLeg[j] - ghost.joints.leftHip.quaternion.toArray()[j],
          ) < 1e-5,
        );
    }
    if (await q.locator("#trial-hud-tab").isVisible()) {
      await q.locator("#trial-hud-tab").click();
      await advance(q, 250);
    }
    await q.locator("#trial-options").click();
    await advance(q, 120);
    const paused = await trial(q);
    await advance(q, 500);
    assert.equal((await trial(q)).elapsed, paused.elapsed);
    assert.equal((await trial(q)).ghostTime, paused.ghostTime);
    await q.locator("#trial-racing-mode").selectOption("disabled");
    await advance(q, 100);
    assert.equal((await trial(q)).ghostVisible, false);
    assert.equal((await trial(q)).state, "running");
    await q.locator("#trial-racing-mode").selectOption("saved");
    await advance(q, 100);
    assert.equal((await trial(q)).ghostMode, "saved");
    await q.locator("#trial-close").click();
    await advance(q, (recording.meta.duration + 0.5) * 1000);
    let state = await trial(q);
    assert.equal(
      state.state,
      "running",
      "Waiting at the start does not advance checkpoints",
    );
    assert.equal(state.ghostVisible, true);
    assert.equal(state.ghostFinished, true);
    assert.equal(state.ghostTime, recording.meta.duration);
    const end = state.ghostPosition;
    await advance(q, 500);
    assert.deepEqual((await trial(q)).ghostPosition, end);
    assert.equal((await trial(q)).valid, true);
    await q.reload({ waitUntil: "networkidle" });
    await advance(q, 120);
    await q.locator("#game-mode").selectOption("trials");
    await advance(q, 120);
    assert.equal(await q.locator("#trial-racing-mode").inputValue(), "saved");
    assert.equal(
      (await trial(q)).bestTime,
      null,
      "Imported runs never become local bests",
    );
    assert.equal(
      await q.evaluate((k) => localStorage.getItem(k), PROGRESSION_KEY),
      beforeCharacter,
    );
    await q.locator("#ghost-import-file").setInputFiles(path);
    await wait(
      q,
      async () =>
        Number(
          (await q.locator("#ghost-storage").textContent()).split("/")[0],
        ) === 2,
      "Duplicate import gets a separate ID",
    );
    await q.locator("#ghost-import-file").setInputFiles({
      name: "bad.kinetic-ghost.json",
      mimeType: "application/json",
      buffer: Buffer.from('{"format":"malicious","version":999}'),
    });
    await wait(
      q,
      async () =>
        /Unsupported/.test(await q.locator("#ghost-notice").textContent()),
      "Malformed import notification",
    );
    await q.locator("#ghost-import-file").setInputFiles({
      name: "huge.kinetic-ghost.json",
      mimeType: "application/json",
      buffer: Buffer.alloc(GHOST_LIMITS.file + 1, 32),
    });
    await wait(
      q,
      async () => /24 MiB/.test(await q.locator("#ghost-notice").textContent()),
      "Oversized file rejected before parsing",
    );
    assert.match(await q.locator("#ghost-storage").textContent(), /^2\/50/);
    const untrusted = JSON.parse(text);
    untrusted.meta.name = '<img src=x onerror="window.__ghostInjected=1">';
    await q.locator("#ghost-import-file").setInputFiles({
      name: "text-only.kinetic-ghost.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(untrusted)),
    });
    await wait(
      q,
      async () =>
        (await q.locator("#ghost-storage").textContent()).startsWith("3/50"),
      "Untrusted metadata renders only as text",
    );
    assert.equal(await q.locator(".ghost-entry img").count(), 0);
    assert.equal(await q.evaluate(() => window.__ghostInjected), undefined);
    console.log(
      "PASS: v097 separate-browser import, explicit course restoration, original build/pose/trajectory under 20× movement + changed animation, official start, paused menus, disabled/saved switching, held finish, refresh and duplicate/malformed/oversized files",
    );

    assert.deepEqual(other.errors, [], "No imported recording runtime errors");
    await q.screenshot({ path: "test-results/v097-imported-library.png" });
  } finally {
    await other.browser.close();
  }
  await checkProcessRestart(new URL("?", p.url()).href, path);
  await p.reload({ waitUntil: "networkidle" });
  await advance(p, 120);
  await p.locator("#game-mode").selectOption("trials");
  await advance(p, 120);
  await library(p);
  assert.equal(await entry(p, "Protected renamed recording").count(), 1);
  assert.equal(
    await p.evaluate((k) => localStorage.getItem(k), PROGRESSION_KEY),
    originalCharacter,
  );
  // Real IndexedDB atomic abort: a deliberately conflicting immutable blob
  // rolls back the staged header/catalog update, preserving all existing data.
  const atomic = await p.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open("kinetic.agility-trials.ghosts", 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const snapshot = () =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(
            ["headers", "data", "saved", "state"],
            "readonly",
          ),
          h = tx.objectStore("headers").getAllKeys(),
          d = tx.objectStore("data").getAllKeys(),
          s = tx.objectStore("saved").getAllKeys(),
          c = tx.objectStore("state").get("catalog");
        tx.oncomplete = () =>
          resolve({
            headers: h.result,
            data: d.result,
            saved: s.result,
            catalog: c.result,
          });
        tx.onerror = () => reject(tx.error);
      });
    const before = await snapshot();
    const aborted = await new Promise((resolve) => {
      const tx = db.transaction(["headers", "data", "state"], "readwrite");
      tx.objectStore("headers").add({ id: "deliberately-aborted-header" });
      tx.objectStore("state").put(
        { ...before.catalog, revision: before.catalog.revision + 1 },
        "catalog",
      );
      tx.objectStore("data").add({ id: before.data[0], data: null });
      tx.onabort = () => resolve(true);
      tx.oncomplete = () => resolve(false);
    });
    const after = await snapshot();
    db.close();
    return { aborted, before, after };
  });
  assert.equal(atomic.aborted, true);
  assert.deepEqual(atomic.after, atomic.before);
  for (
    let count = Number(
      (await p.locator("#ghost-storage").textContent()).split("/")[0],
    );
    count < 50;
    count++
  ) {
    await p.locator("#ghost-save-name").fill("Capacity " + count);
    await p.locator("#ghost-save-latest").click();
    await wait(
      p,
      async () =>
        Number(
          (await p.locator("#ghost-storage").textContent()).split("/")[0],
        ) ===
        count + 1,
      "Persist saved slot " + (count + 1),
    );
  }
  assert.ok(await p.locator("#ghost-save-latest").isDisabled());
  assert.ok(await p.locator("#ghost-save-best").isDisabled());
  assert.ok((await p.locator(".ghost-entry").count()) <= 10);
  const chosen = p
      .locator(".ghost-entry")
      .filter({ hasText: /Capacity \d+/ })
      .first(),
    chosenId = await chosen.getAttribute("data-ghost-id");
  await p.locator("#ghost-opponent").selectOption(chosenId);
  await wait(
    p,
    async () =>
      (await p.locator("#trial-racing-mode").inputValue()) === "saved",
    "Select capacity entry",
  );
  p.once("dialog", (d) => d.accept());
  await chosen.locator("[data-ghost-delete]").click();
  await wait(
    p,
    async () =>
      (await p.locator("#ghost-storage").textContent()).startsWith("49/50"),
    "Isolated deletion and selected-opponent fallback",
  );
  assert.equal(
    await p.locator("#trial-racing-mode").inputValue(),
    (await trial(p)).bestTime === null ? "disabled" : "automatic",
  );
  await p.locator("#ghost-import-file").setInputFiles(path);
  await wait(
    p,
    async () =>
      (await p.locator("#ghost-storage").textContent()).startsWith("50/50"),
    "Import final slot",
  );
  await p.locator("#ghost-import-file").setInputFiles(path);
  await wait(
    p,
    async () => /full/.test(await p.locator("#ghost-notice").textContent()),
    "Full import never evicts a save",
  );
  const savedNames = await p.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const r = indexedDB.open("kinetic.agility-trials.ghosts", 1);
      r.onsuccess = () => resolve(r.result);
    });
    return new Promise((resolve) => {
      const tx = db.transaction("saved", "readonly"),
        r = tx.objectStore("saved").getAll();
      tx.oncomplete = () => {
        db.close();
        resolve(r.result.map((s) => s.name));
      };
    });
  });
  assert.ok(savedNames.includes("Protected renamed recording"));
  assert.equal(savedNames.length, 50);
  console.log(
    "PASS: v097 actual IndexedDB interrupted-transaction rollback, all 50 native save slots, paginated metadata library, independent selected deletion/fallback and full-capacity import protection",
  );
  for (const size of [
    { width: 667, height: 375 },
    { width: 915, height: 412 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    await p.setViewportSize(size);
    await advance(p, 50);
    assert.ok(await p.locator("#trial-close").isVisible());
    assert.ok(
      await p
        .locator("#ghost-library")
        .evaluate((n) => n.scrollWidth <= n.clientWidth + 2),
    );
  }
  await p.locator("#trial-close").click();
  await p.locator("#game-mode").selectOption("combat");
  await advance(p, 100);
  assert.ok((await read(p)).enemies.length > 0);
  console.log(
    "PASS: v097 protected renamed native recording survives separate session, saved character data unchanged, responsive landscape/portrait library and Combat Mode restore",
  );
}

async function checkProcessRestart(url, path) {
  const profile = await mkdtemp("/tmp/kinetic-v097-persistent-");
  let expectedId;
  for (let pass = 0; pass < 2; pass++) {
    const context = await chromium.launchPersistentContext(profile, {
      executablePath:
        process.env.CHROMIUM_PATH ||
        (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
      headless: true,
      args: ["--no-sandbox", "--enable-unsafe-swiftshader"],
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      isMobile: true,
    });
    const page = context.pages()[0] ?? (await context.newPage()),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      await page.goto(url, { waitUntil: "networkidle" });
      await page.waitForSelector("#loading", { state: "detached" });
      await page.locator("#game-mode").selectOption("trials");
      if (pass === 0) {
        await page.locator("#ghost-import-file").setInputFiles(path);
        await page.locator(".ghost-entry").waitFor({ state: "visible" });
        page.once("dialog", (d) => d.accept());
        await page
          .getByRole("button", { name: "Restore this course…", exact: true })
          .click();
        await page.waitForFunction(() =>
          document
            .querySelector("#ghost-times")
            .textContent.includes("Selected:"),
        );
        expectedId = await page.locator("#ghost-opponent").inputValue();
        assert.ok(expectedId);
      } else {
        await page.waitForFunction(() =>
          document
            .querySelector("#ghost-times")
            .textContent.includes("Selected:"),
        );
        assert.equal(
          await page.locator("#trial-racing-mode").inputValue(),
          "saved",
        );
        assert.equal(
          await page.locator("#ghost-opponent").inputValue(),
          expectedId,
        );
        assert.match(
          await page.locator("#ghost-storage").textContent(),
          /^1\/50/,
        );
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log(
    "PASS: v097 actual browser process close/relaunch with the same disk profile preserves IndexedDB recording, course and saved-opponent selection",
  );
}

export async function checkGhostLibraryShortcut(p) {
  await p.locator("#game-mode").selectOption("trials");
  await advance(p, 120);
  await p.locator("#trial-open-library").click();
  assert.equal(
    await p.locator("#ghost-library-details").evaluate((n) => n.open),
    true,
  );
  await p.locator("#trial-close").click();
  if (await p.locator("#trial-hud-tab").isVisible()) {
    await p.locator("#trial-hud-tab").click();
    await advance(p, 250);
  }
  if (!(await p.locator("#trial-hud-preferences").evaluate((n) => n.open)))
    await p.locator("#trial-hud-preferences-title").click();
  await p.locator("#trial-ghost-library").click();
  assert.ok(await p.locator("#trial-dialog").isVisible());
  assert.equal(
    await p.locator("#ghost-library-details").evaluate((n) => n.open),
    true,
  );
  await p.locator("#trial-close").click();
  await p.locator("#game-mode").selectOption("combat");
  await advance(p, 100);
  console.log(
    "PASS: v097 direct HUD/dialog Ghost Library controls open the same dismissible/retractable menu without resetting trials or records",
  );
}
