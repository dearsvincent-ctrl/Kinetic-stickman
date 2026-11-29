import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { Stickman } from "../src/character/Stickman.js";
import { CharacterAnimator } from "../src/character/CharacterAnimator.js";
import { LocomotionAnimator } from "../src/character/LocomotionAnimator.js";
import { RunningLimbTrails } from "../src/character/RunningLimbTrails.js";
import {
  RUNNING_LIMITS,
  displayCadence,
  superhumanCadence,
} from "../src/character/RunningClock.js";
import {
  ANIMATION_DEFAULTS,
  ANIMATION_PARAMETERS,
  ANIMATION_SETTINGS_KEY,
  sanitizeAnimationSettings,
  loadAnimationSettings,
  saveAnimationSettings,
} from "../src/sandbox/AnimationSettings.js";
import { normalizeConfiguration } from "../src/sandbox/SandboxConfigurations.js";
import { SETTING_CATALOG } from "../src/sandbox/SettingsRegistry.js";
import { CharacterController } from "../src/movement/CharacterController.js";
import { CharacterProgression } from "../src/progression/CharacterProgression.js";
import { progressionEffects } from "../src/progression/ProgressionEffects.js";
import { TraversalWorld } from "../src/world/TraversalWorld.js";
import { movementSubsteps } from "../src/sandbox/PhysicsSandbox.js";
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ~ ${b}`);
const fixture = (settings, adaptive = true) => {
  const c = new Stickman(),
    a = new CharacterAnimator(c, { adaptiveRunning: adaptive });
  a.configureRunning(settings);
  return { c, a };
};
function step(f, speed, dt = 1 / 60, context = {}) {
  f.c.root.position.z -= speed * dt;
  const p = f.c.root.position.clone(),
    q = f.c.root.quaternion.toArray();
  f.a.update(dt, { speed, ...context });
  assert.deepEqual(f.c.root.position, p);
  assert.deepEqual(f.c.root.quaternion.toArray(), q);
}
const settle = (f, speed, hz = 60, ctx = {}) => {
  for (let k = 0; k < hz * 2; k++) step(f, speed, 1 / hz, ctx);
};
const footY = (f) =>
  f.c.joints.rightAnkle.getWorldPosition(new Vector3()).y - f.c.root.position.y;

test("v0941 nine canonical settings migrate old aggression and retain named config/storage isolation", () => {
  assert.equal(ANIMATION_PARAMETERS.length, 9);
  const old = sanitizeAnimationSettings({ sprintAggression: 1.35 });
  assert.equal(old.sprintAggression, 1.35);
  for (const p of ANIMATION_PARAMETERS) {
    assert.equal(
      SETTING_CATALOG.get("animation-polish-" + p.id).default,
      ANIMATION_DEFAULTS[p.id],
    );
    assert.equal(
      sanitizeAnimationSettings({ [p.id]: NaN })[p.id],
      ANIMATION_DEFAULTS[p.id],
    );
    assert.equal(sanitizeAnimationSettings({ [p.id]: 1e6 })[p.id], p.max);
  }
  const store = new Map([["physics", "untouched"]]),
    storage = {
      getItem: (k) => store.get(k),
      setItem: (k, v) => store.set(k, v),
    };
  assert.ok(saveAnimationSettings(storage, old));
  assert.deepEqual(loadAnimationSettings(storage), old);
  assert.equal(store.get("physics"), "untouched");
  assert.ok(store.has(ANIMATION_SETTINGS_KEY));
  assert.equal(loadAnimationSettings({ getItem: () => "{bad" }), null);
  assert.equal(saveAnimationSettings(null, {}), false);
  assert.deepEqual(
    normalizeConfiguration({
      version: 1,
      values: { animation: { sprintAggression: 1.35 } },
    }).values.animation,
    old,
  );
});
test("v0941 lower-speed authored walk/run/sprint poses remain exactly equal to the legacy contact path", () => {
  const fast = fixture(),
    old = fixture({}, false);
  for (const s of [0, 0.65, 1.3, 2.6, 5.2, 2, 0])
    for (let k = 0; k < 100; k++) {
      step(fast, s);
      step(old, s);
      for (const name of Object.keys(fast.c.joints)) {
        assert.deepEqual(
          fast.c.joints[name].quaternion.toArray(),
          old.c.joints[name].quaternion.toArray(),
        );
        assert.deepEqual(
          fast.c.joints[name].position,
          old.c.joints[name].position,
        );
      }
    }
});
for (const hz of [30, 60, 144])
  for (const sandbox of [false, true])
    test(`v0941 visible turnover through 30/60/80/90/100/150/200/520 at ${hz}Hz, sandbox=${sandbox}`, () => {
      let previous = 0;
      for (const speed of [30, 60, 80, 90, 100, 150, 200, 520]) {
        const f = fixture();
        settle(f, speed, hz, { sandbox });
        let lo = 1e6,
          hi = -1e6,
          handLo = 1e6,
          handHi = -1e6;
        for (let k = 0; k < hz; k++) {
          step(f, speed, 1 / hz, { sandbox });
          const y = footY(f);
          lo = Math.min(lo, y);
          hi = Math.max(hi, y);
          handLo = Math.min(handLo, f.c.joints.leftShoulder.rotation.x);
          handHi = Math.max(handHi, f.c.joints.leftShoulder.rotation.x);
          for (const j of Object.values(f.c.joints)) {
            assert.ok([...j.position, ...j.quaternion].every(Number.isFinite));
            near(j.quaternion.length(), 1);
          }
        }
        assert.ok(hi - lo > 0.18, `feet must cycle at ${speed}: ${hi - lo}`);
        assert.ok(handHi - handLo > 0.2, `arms cycle at ${speed}`);
        assert.equal(
          f.a.contactResets,
          0,
          "steady fast travel is not mistaken for teleportation",
        );
        assert.ok(f.a.locomotion.cadence > previous);
        previous = f.a.locomotion.cadence;
        f.c.dispose();
      }
    });
test("v0941 cadence uses actual velocity, with independent stride and frequency growth", () => {
  const g = new LocomotionAnimator();
  for (let k = 0; k < 300; k++)
    g.update(1 / 60, { speed: 6, actualSpeed: 100 });
  assert.ok(g.cadence > 6);
  const values = [30, 60, 80, 90, 100, 150, 200, 520].map((s) =>
    superhumanCadence(s, 2.1, 1, 1),
  );
  for (let i = 1; i < values.length; i++) assert.ok(values[i] > values[i - 1]);
  assert.equal(superhumanCadence(520, 2.1, 1, 0), 2.1);
  assert.ok(superhumanCadence(520, 2.1, 2, 1) > values.at(-1));
  assert.ok(superhumanCadence(520, 2.1, 1, 2) > values.at(-1));
});
for (const fps of [30, 60, 144])
  test(`v0941 extreme cadence avoids frame resonance at ${fps}fps and exposes its truthful clock`, () => {
    const f = fixture({ runningCadence: 4, cadenceGrowth: 3 });
    settle(f, 520, 60, { renderDt: 1 / fps });
    const begin = f.a.locomotion.phase;
    let lo = 1e6,
      hi = -1e6;
    // Match the game's 60Hz simulation and a 30Hz display. Direct high-Hz sampling
    // separately checks the procedural planner at 144Hz.
    const hz = fps === 30 ? 60 : fps;
    for (let k = 0; k < hz * 2; k++) {
      step(f, 520, 1 / hz, { renderDt: 1 / fps });
      if (fps !== 30 || k % 2 === 0) {
        lo = Math.min(lo, footY(f));
        hi = Math.max(hi, footY(f));
      }
    }
    near(f.a.locomotion.phase - begin, 160, 0.01);
    assert.ok(f.a.locomotion.sampleCadence <= 0.4 / Math.max(1 / hz, 1 / fps));
    assert.ok(f.a.locomotion.diagnostics.aliasLimited);
    assert.ok(hi - lo > 0.2, `resolved limbs keep moving: ${hi - lo}`);
    assert.ok(f.a.locomotion.posePhase > 0);
  });
test("v0941 requested clock has frame-consistent progression; presentation limits stay monotonic", () => {
  const phases = [];
  for (const hz of [30, 60, 144]) {
    const g = new LocomotionAnimator();
    for (let k = 0; k < hz * 3; k++)
      g.update(1 / hz, { speed: 6, actualSpeed: 200 });
    const p = g.phase;
    for (let k = 0; k < hz; k++)
      g.update(1 / hz, { speed: 6, actualSpeed: 200 });
    phases.push(g.phase - p);
  }
  for (const p of phases) near(p, phases[0], 1e-6);
  for (const hz of [30, 60, 144]) {
    let last = 0;
    for (const r of [1, 4, 10, 15, 30, 60, 80]) {
      const shown = displayCadence(r, 1 / hz);
      assert.ok(shown > last);
      assert.ok(shown <= 0.4 * hz);
      last = shown;
    }
  }
});
test("v0941 running controls independently affect turnover, arms, lean, stride and response", () => {
  const normal = fixture(),
    cadence = fixture({ runningCadence: 2 }),
    growth = fixture({ cadenceGrowth: 2 }),
    stride = fixture({ strideLength: 1.3 }),
    armSpeed = fixture({ armSwingSpeed: 2 }),
    arms = fixture({ armSwingIntensity: 0 }),
    lean = fixture({ forwardTorsoLean: 0 }),
    aggressive = fixture({ sprintAggression: 1.5 });
  for (const f of [
    normal,
    cadence,
    growth,
    stride,
    armSpeed,
    arms,
    lean,
    aggressive,
  ])
    settle(f, 100);
  assert.ok(cadence.a.locomotion.cadence > normal.a.locomotion.cadence);
  assert.ok(growth.a.locomotion.cadence > normal.a.locomotion.cadence);
  assert.ok(stride.a.locomotion.stride > normal.a.locomotion.stride);
  assert.ok(armSpeed.a.locomotion.armCadence > normal.a.locomotion.armCadence);
  assert.ok(Math.abs(arms.c.joints.leftShoulder.rotation.x) < 0.02);
  assert.ok(Math.abs(lean.c.joints.spine.rotation.x) < 0.03);
  assert.ok(aggressive.a.pose.spinePitch < normal.a.pose.spinePitch);
  const slow = fixture({ animationResponsiveness: 0.3 }),
    quick = fixture({ animationResponsiveness: 3 });
  step(slow, 100);
  step(quick, 100);
  assert.ok(quick.a.locomotion.runBlend > slow.a.locomotion.runBlend);
});
test("v0941 optional trails are pooled, bounded, joint-length-safe and suppressible", () => {
  const f = fixture({
      runningCadence: 4,
      cadenceGrowth: 3,
      limbTrailIntensity: 1.5,
    }),
    fx = new RunningLimbTrails(f.c);
  settle(f, 520);
  const pos = fx.positions,
    col = fx.colors;
  for (let k = 0; k < 100; k++) {
    step(f, 520);
    fx.update(1 / 60, f.a, true);
    assert.equal(fx.positions, pos);
    assert.equal(fx.colors, col);
    assert.equal(fx.segments, 64);
    assert.ok([...pos].every(Number.isFinite));
    for (let i = 0; i < pos.length; i += 6) {
      const d = Math.hypot(
        pos[i] - pos[i + 3],
        pos[i + 1] - pos[i + 4],
        pos[i + 2] - pos[i + 5],
      );
      assert.ok(d <= 0.441 && d >= 0.31);
    }
  }
  fx.update(1 / 60, f.a, false);
  assert.equal(fx.mesh.visible, false);
  assert.equal(fx.segments, 0);
  f.a.configureRunning({ limbTrailIntensity: 0 });
  fx.update(1 / 60, f.a, true);
  assert.equal(fx.mesh.visible, false);
  fx.dispose();
  fx.dispose();
});
test("v0941 animation controls preserve actual acceleration, coasting, agility, brake and jump trajectories", () => {
  for (const movement of [1, 3, 5, 20, 50, 100]) {
    const actors = [
      {},
      Object.fromEntries(ANIMATION_PARAMETERS.map((p) => [p.id, p.max])),
    ].map((settings) => {
      const f = fixture(settings);
      f.controller = new CharacterController(
        f.c.root,
        new TraversalWorld(1e8, [], []),
        { parkour: false },
      );
      f.controller.applyMovementConfig(
        progressionEffects(new CharacterProgression(), {
          sandbox: true,
          physics: { movement },
        }).movement,
      );
      return f;
    });
    for (let k = 0; k < 160; k++) {
      for (const f of actors) {
        if (k === 20 || k === 40) f.controller.requestJump();
        const i = {
          move: { x: Math.sin(k * 0.05) * 0.8, y: 0.8 },
          braking: k > 100 && k < 130,
        };
        const count = movementSubsteps(f.controller, 1 / 60);
        for (let n = 0; n < count; n++)
          f.controller.update(1 / (60 * count), i, 0);
        f.a.update(1 / 60, {
          speed: f.controller.speed,
          movement: f.controller,
          jump: f.controller.jump,
          braking: f.controller.braking,
        });
      }
      assert.deepEqual(actors[0].c.root.position, actors[1].c.root.position);
      assert.deepEqual(
        actors[0].controller.velocity,
        actors[1].controller.velocity,
      );
      assert.equal(
        actors[0].controller.jump.verticalVelocity,
        actors[1].controller.jump.verticalVelocity,
      );
    }
  }
});
test("v0941 discontinuity recovery is reserved for unexpected repositioning, not normal high speed", () => {
  const f = fixture();
  settle(f, 100);
  assert.equal(f.a.contactResets, 0);
  f.c.root.position.x += 500;
  f.a.update(1 / 60, { speed: 100 });
  assert.equal(f.a.contactResets, 1);
  step(f, 100);
  assert.equal(f.a.contactResets, 1);
});

test("v0941 collision-resolved terminal stops do not strand anchors behind a continuously moved root", () => {
  const f = fixture();
  settle(f, 520);
  f.c.root.position.z -= 4;
  f.a.update(1 / 60, { speed: 0 });
  assert.equal(f.a.contactResets, 0);
  for (const foot of f.a.footList)
    assert.ok(
      Math.hypot(
        foot.target.x - f.c.root.position.x,
        foot.target.z - f.c.root.position.z,
      ) < 0.7,
    );
});
test("v0941 a sudden 60-to-30Hz display change immediately avoids cadence resonance without resetting phase", () => {
  const g = new LocomotionAnimator();
  g.settings = sanitizeAnimationSettings({
    runningCadence: 4,
    cadenceGrowth: 3,
  });
  for (let k = 0; k < 300; k++)
    g.update(1 / 60, { speed: 6, actualSpeed: 520 });
  const phase = g.posePhase;
  g.update(1 / 60, { speed: 6, actualSpeed: 520, renderDt: 1 / 30 });
  assert.ok(g.sampleCadence <= 12);
  assert.ok(g.posePhase > phase);
  assert.ok(g.posePhase - phase <= 0.2);
});

test("v0941 fast arm drive opposes each leg instead of marching on the same side", () => {
  for (const speed of [100, 520]) {
    const f = fixture();
    settle(f, speed);
    const rows = [];
    for (let k = 0; k < 240; k++) {
      step(f, speed, 1 / 120);
      const foot =
        f.c.joints.leftAnkle.getWorldPosition(new Vector3()).z -
        f.c.root.position.z;
      rows.push([foot, f.c.joints.leftShoulder.rotation.x]);
    }
    const mean = rows.reduce(
      (m, r) => [m[0] + r[0] / rows.length, m[1] + r[1] / rows.length],
      [0, 0],
    );
    let cov = 0,
      x = 0,
      y = 0;
    for (const [a, b] of rows) {
      cov += (a - mean[0]) * (b - mean[1]);
      x += (a - mean[0]) ** 2;
      y += (b - mean[1]) ** 2;
    }
    assert.ok(
      cov / Math.sqrt(x * y) > 0.6,
      `rear leg / forward arm correlation at ${speed}`,
    );
  }
});

test("v0941 restoring default arm speed smoothly rejoins opposite-leg timing without phase resets", () => {
  const g = new LocomotionAnimator();
  g.settings = sanitizeAnimationSettings({ armSwingSpeed: 1.7 });
  for (let k = 0; k < 180; k++)
    g.update(1 / 60, { speed: 6, actualSpeed: 200 });
  g.settings = sanitizeAnimationSettings();
  const before = g.posePhase;
  for (let k = 0; k < 240; k++) {
    const prior = g.armPhase;
    g.update(1 / 60, { speed: 6, actualSpeed: 200, renderDt: 1 / 30 });
    assert.ok(Math.abs(g.armPhase - prior) < 0.42);
  }
  const delta = Math.atan2(
    Math.sin((g.armPhase - g.posePhase) * Math.PI * 2),
    Math.cos((g.armPhase - g.posePhase) * Math.PI * 2),
  );
  assert.ok(Math.abs(delta) < 0.01);
  assert.ok(g.posePhase > before);
});

test("v0941 superhuman sharp turns and reversals retain bounded cycling goals without resetting contacts", () => {
  for (const speed of [30, 100, 200, 520])
    for (const hz of [30, 60, 144]) {
      const f = fixture();
      settle(f, speed, hz);
      for (let k = 0; k < hz; k++) {
        const angle =
          k < hz / 3 ? 0 : k < (hz * 2) / 3 ? Math.PI * 0.5 : Math.PI;
        f.c.root.rotation.y = angle;
        const v = new Vector3(
          -Math.sin(angle) * speed,
          0,
          -Math.cos(angle) * speed,
        );
        f.c.root.position.addScaledVector(v, 1 / hz);
        const p = f.c.root.position.clone(),
          q = f.c.root.quaternion.toArray();
        f.a.update(1 / hz, { speed, movement: { velocity: v } });
        assert.deepEqual(f.c.root.position, p);
        assert.deepEqual(f.c.root.quaternion.toArray(), q);
        for (const foot of f.a.footList)
          assert.ok(foot.target.distanceTo(f.c.root.position) < 0.9);
        for (const j of Object.values(f.c.joints)) {
          assert.ok([...j.quaternion].every(Number.isFinite));
          near(j.quaternion.length(), 1);
        }
      }
      assert.equal(f.a.contactResets, 0);
    }
});
