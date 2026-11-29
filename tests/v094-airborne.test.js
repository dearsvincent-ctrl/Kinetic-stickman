import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { Stickman } from "../src/character/Stickman.js";
import { CharacterAnimator } from "../src/character/CharacterAnimator.js";
import { AerodynamicAnimator } from "../src/character/AerodynamicAnimator.js";
import {
  AIRBORNE_DEFAULTS,
  AIRBORNE_PARAMETERS,
  AIRBORNE_SETTINGS_KEY,
  sanitizeAirborneSettings,
  loadAirborneSettings,
  saveAirborneSettings,
} from "../src/sandbox/AirborneAnimationSettings.js";
import {
  normalizeConfiguration,
  CONFIG_DEFAULTS,
} from "../src/sandbox/SandboxConfigurations.js";
import { SETTING_CATALOG } from "../src/sandbox/SettingsRegistry.js";
import { CharacterController } from "../src/movement/CharacterController.js";
import { TraversalWorld } from "../src/world/TraversalWorld.js";
import { CharacterProgression } from "../src/progression/CharacterProgression.js";
import { progressionEffects } from "../src/progression/ProgressionEffects.js";

function setup(settings) {
  const rig = new Stickman(),
    aero = new AerodynamicAnimator(rig, settings);
  const feet = [-1, 1].map((sign) => ({
    target: new Vector3(sign * 0.16, 0.1, 0),
    anchor: new Vector3(),
    planted: false,
    pitch: 0,
  }));
  const jump = {
    phase: "airborne",
    verticalVelocity: 0,
    elapsed: 0.5,
    timeToLanding: 8,
  };
  return { rig, aero, feet, jump };
}
const pose = () => ({
  hipY: 0.94,
  hipYaw: 0,
  spinePitch: 0,
  spineYaw: 0,
  headPitch: 0,
  arms: [
    { x: 0.7, y: 0, z: 0, elbow: 1 },
    { x: 0.7, y: 0, z: 0, elbow: 1 },
  ],
});
function settle(a, v, context = {}, hz = 60) {
  for (let k = 0; k < hz; k++) {
    a.aero.plan(1 / hz, a.jump, a.feet, v, context);
  }
  const p = pose();
  a.aero.apply(p, { guardWeight: 0, spineRoll: 0 });
  return p;
}
const near = (a, b, e = 1e-8) => assert.ok(Math.abs(a - b) < e, `${a} ~ ${b}`);

test("v094 airborne defaults/ranges/registry/config migration and independent storage are complete", () => {
  assert.ok(AIRBORNE_DEFAULTS.enabled);
  assert.equal(AIRBORNE_PARAMETERS.length, 7);
  for (const p of AIRBORNE_PARAMETERS) {
    const d = SETTING_CATALOG.get(`airborne-animation-${p.id}`);
    assert.equal(d.default, AIRBORNE_DEFAULTS[p.id]);
    assert.equal(d.category, "visuals");
    assert.equal(d.family, "airborne");
    assert.equal(
      sanitizeAirborneSettings({ [p.id]: Infinity })[p.id],
      AIRBORNE_DEFAULTS[p.id],
    );
    assert.equal(sanitizeAirborneSettings({ [p.id]: 1e9 })[p.id], p.max);
  }
  assert.deepEqual(
    normalizeConfiguration({
      version: 1,
      values: { physics: { movement: 20 } },
    }).values.airborne,
    AIRBORNE_DEFAULTS,
  );
  const map = new Map([["kinetic.physics-sandbox.v1", "preserve"]]);
  const storage = {
    getItem: (k) => map.get(k),
    setItem: (k, v) => map.set(k, v),
  };
  assert.ok(
    saveAirborneSettings(storage, { armTrailing: 1.4, enabled: false }),
  );
  assert.equal(loadAirborneSettings(storage).armTrailing, 1.4);
  assert.equal(loadAirborneSettings(storage).enabled, false);
  assert.equal(map.get("kinetic.physics-sandbox.v1"), "preserve");
  assert.ok(map.has(AIRBORNE_SETTINGS_KEY));
  assert.equal(loadAirborneSettings({ getItem: () => "{invalid" }), null);
  assert.equal(saveAirborneSettings(null, {}), false);
  assert.equal(CONFIG_DEFAULTS.airborne.strength, 1);
});
test("v094 fast forward airflow trails arms/feet instead of a chair, without moving the root", () => {
  const a = setup();
  a.rig.root.position.y = 12;
  const before = a.rig.root.position.clone(),
    q = a.rig.root.quaternion.clone();
  const p = settle(a, new Vector3(0, 0, -80));
  assert.ok(p.spinePitch < -0.45);
  assert.ok(p.arms.every((x) => x.x < -0.7 && x.elbow < 0.6));
  assert.ok(a.aero.feet.every((f) => f.z > 0.2 && f.y < 0.3));
  assert.deepEqual(a.rig.root.position, before);
  assert.deepEqual(a.rig.root.quaternion.toArray(), q.toArray());
});
test("v094 vertical ascent, apex and descent differ continuously; landing waits for predicted contact", () => {
  const a = setup();
  a.jump.verticalVelocity = 8;
  let p = settle(a, new Vector3());
  near(p.spinePitch, 0);
  assert.ok(p.arms[0].x < 0);
  const up = a.aero.up;
  a.jump.verticalVelocity = 0;
  p = settle(a, new Vector3());
  assert.ok(a.aero.up < up * 0.001);
  assert.ok(Math.abs(p.arms[0].x) < 0.01);
  a.jump.verticalVelocity = -12;
  p = settle(a, new Vector3());
  assert.ok(a.aero.down > 0.7);
  assert.equal(a.aero.landing, 0);
  a.jump.timeToLanding = 0.08;
  settle(a, new Vector3());
  assert.ok(a.aero.landing > 0.8);
  a.jump.timeToLanding = 5;
  settle(a, new Vector3());
  assert.ok(a.aero.landing < 0.001);
});
test("v094 sideways/backwards airflow uses body orientation and actual velocity, never forces facing", () => {
  const a = setup(),
    b = setup();
  const pa = settle(a, new Vector3(80, 0, 0));
  assert.ok(a.aero.roll < -0.15);
  near(pa.spinePitch, 0);
  b.rig.root.rotation.y = Math.PI / 2;
  const pb = settle(b, new Vector3(-80, 0, 0));
  assert.ok(pb.spinePitch < -0.45);
  near(b.rig.root.rotation.y, Math.PI / 2);
  const c = setup();
  const pc = settle(c, new Vector3(0, 0, 80));
  assert.ok(pc.spinePitch > 0.45);
  assert.ok(c.aero.feet.every((f) => f.z < -0.2));
});
for (const [name, ctx] of Object.entries({
  flip: { rotation: { phase: "backflip" } },
  punch: { combat: { attack: { active: true } } },
  kick: { combat: { attack: { active: true } } },
  dash: { dash: { active: true } },
  climb: { parkour: { attached: true } },
  wallJump: {
    parkour: { attached: false, lastExit: "wall-jump", jumpAge: 0.1 },
  },
  freeflow: { freeflow: { active: true } },
}))
  test(`v094 ${name} immediately owns ankle/upper-body targets over default airflow`, () => {
    const a = setup();
    settle(a, new Vector3(0, 0, -30));
    const before = a.feet.map((f) => f.target.clone()),
      p = pose(),
      old = structuredClone(p);
    a.aero.plan(1 / 60, a.jump, a.feet, new Vector3(0, 0, -30), ctx);
    a.aero.apply(p, { guardWeight: 0, spineRoll: 0 });
    assert.deepEqual(p, old);
    a.feet.forEach((f, i) => assert.deepEqual(f.target, before[i]));
    assert.equal(a.aero.diagnostics.suppressed, true);
  });
test("v094 Block retains guard, disable returns exact legacy baseline, grounded/landing do not overwrite poses", () => {
  const a = setup();
  settle(a, new Vector3(0, 0, -50));
  const p = pose();
  a.aero.apply(p, { guardWeight: 1, spineRoll: 0 });
  assert.equal(p.arms[0].x, 0.7);
  a.aero.configure({ enabled: false });
  settle(a, new Vector3(0, 0, -50));
  assert.ok(a.aero.weight < 0.001);
  for (const phase of ["takeoff", "landing", "grounded"]) {
    a.jump.phase = phase;
    const before = pose(),
      p = structuredClone(before);
    a.aero.plan(1 / 30, a.jump, a.feet, new Vector3(0, 0, -50));
    a.aero.apply(p, { guardWeight: 0 });
    assert.deepEqual(p, before);
  }
});
for (const hz of [30, 60, 144])
  for (const scale of [1, 3, 5, 20, 50, 100])
    test(`v094 aerodynamic IK bounded at ${scale}x / ${hz}Hz through travel changes and landing`, () => {
      const rig = new Stickman(),
        anim = new CharacterAnimator(rig);
      anim.aerodynamics.configure({});
      rig.root.position.y = 20;
      const jump = {
        phase: "airborne",
        verticalVelocity: 5,
        elapsed: 0.3,
        sequence: 1,
        config: { gravity: 16, height: 1.95 },
        timeToLanding: 10,
        flightLaunchVelocity: 8,
      };
      for (let k = 0; k < hz; k++) {
        const velocity = new Vector3(
          Math.sin((k / hz) * 4) * 5.2 * scale,
          0,
          -Math.cos((k / hz) * 4) * 5.2 * scale,
        );
        jump.verticalVelocity = 5 - (10 * k) / hz;
        jump.elapsed += 1 / hz;
        rig.root.position.addScaledVector(velocity, 1 / hz);
        const pos = rig.root.position.clone(),
          q = rig.root.quaternion.clone();
        anim.update(1 / hz, {
          speed: velocity.length(),
          jump,
          sandbox: true,
          movement: { velocity },
          rotation: { phase: "idle" },
        });
        assert.deepEqual(rig.root.position, pos);
        assert.deepEqual(rig.root.quaternion.toArray(), q.toArray());
        rig.root.updateMatrixWorld(true);
        for (const j of Object.values(rig.joints)) {
          assert.ok([...j.position, ...j.quaternion].every(Number.isFinite));
          near(j.quaternion.length(), 1, 1e-6);
        }
        for (const side of ["left", "right"]) {
          const hip = rig.joints[side + "Hip"].getWorldPosition(new Vector3()),
            knee = rig.joints[side + "Knee"].getWorldPosition(new Vector3()),
            ankle = rig.joints[side + "Ankle"].getWorldPosition(new Vector3());
          near(hip.distanceTo(knee), 0.44, 1e-6);
          near(knee.distanceTo(ankle), 0.43, 1e-6);
          assert.ok(hip.distanceTo(ankle) < 0.871);
        }
      }
      assert.ok(anim.aerodynamics.speedCue <= 1);
    });
test("v094 enabling/disabling visual airflow leaves complete jump/air-steering/landing trajectories identical", () => {
  for (const scale of [1, 3, 5, 20, 50, 100]) {
    const actors = [false, true].map((enabled) => {
      const rig = new Stickman(),
        move = new CharacterController(
          rig.root,
          new TraversalWorld(1e8, [], []),
          { parkour: false },
        ),
        anim = new CharacterAnimator(rig);
      move.applyMovementConfig(
        progressionEffects(new CharacterProgression(), {
          sandbox: true,
          physics: { movement: scale },
        }).movement,
      );
      anim.aerodynamics.configure({ enabled });
      return { rig, move, anim };
    });
    for (let k = 0; k < 160; k++) {
      for (const a of actors) {
        if (k === 2 || k === 22) a.move.requestJump();
        const input = { move: { x: Math.sin(k * 0.03) * 0.7, y: 0.8 } };
        a.move.update(1 / 60, input, 0);
        a.anim.update(1 / 60, {
          speed: a.move.speed,
          jump: a.move.jump,
          movement: a.move,
          sandbox: true,
        });
      }
      assert.deepEqual(actors[0].move.velocity, actors[1].move.velocity);
      assert.deepEqual(
        actors[0].rig.root.position,
        actors[1].rig.root.position,
      );
      assert.equal(
        actors[0].move.jump.verticalVelocity,
        actors[1].move.jump.verticalVelocity,
      );
    }
  }
});

test("v094 aerodynamic cues use consistent exponential response across render rates", () => {
  const values = [];
  for (const hz of [30, 60, 144]) {
    const a = setup();
    settle(a, new Vector3(0, 0, -26), {}, hz);
    values.push([a.aero.pitch, a.aero.weight, a.aero.speedCue]);
  }
  for (const v of values)
    for (let k = 0; k < v.length; k++) near(v[k], values[0][k], 0.001);
});
test("v094 repeated takeoff/landing transitions preserve bounded joint continuity and immediate movement", () => {
  for (const hz of [30, 60, 144]) {
    const rig = new Stickman(),
      move = new CharacterController(
        rig.root,
        new TraversalWorld(1e8, [], []),
        { parkour: false },
      ),
      anim = new CharacterAnimator(rig);
    move.applyMovementConfig(
      progressionEffects(new CharacterProgression()).movement,
    );
    anim.aerodynamics.configure({});
    let previous = null;
    const phases = new Set();
    for (let k = 0; k < hz * 4; k++) {
      if (k === Math.round(hz / 2) || k === hz * 2)
        assert.ok(move.requestJump());
      move.update(1 / hz, { move: { x: 0, y: 1 } }, 0);
      anim.update(1 / hz, {
        speed: move.speed,
        jump: move.jump,
        movement: move,
      });
      phases.add(move.jump.phase);
      const qs = Object.values(rig.joints).map((j) => j.quaternion.clone());
      if (previous)
        for (let i = 0; i < qs.length; i++)
          assert.ok(
            qs[i].angleTo(previous[i]) < 1.3,
            `${hz}Hz ${move.jump.phase} joint ${i}`,
          );
      previous = qs;
    }
    for (const phase of ["takeoff", "airborne", "landing", "grounded"])
      assert.ok(phases.has(phase));
    assert.ok(move.speed > 5);
  }
});

test("v094 character presentation resets clear old airflow and braking without losing preferences", () => {
  const rig = new Stickman(),
    a = new CharacterAnimator(rig);
  a.aerodynamics.configure({ strength: 1.3 });
  a.aerodynamics.weight = 1;
  a.aerodynamics.speedCue = 1;
  a.brakingAnimation.weight = 1;
  a.initialized = false;
  const pos = rig.root.position.clone();
  a.update(1 / 60, { speed: 0 });
  assert.equal(a.aerodynamics.weight, 0);
  assert.equal(a.aerodynamics.speedCue, 0);
  assert.equal(a.brakingAnimation.weight, 0);
  assert.equal(a.aerodynamics.config.strength, 1.3);
  assert.deepEqual(rig.root.position, pos);
});
