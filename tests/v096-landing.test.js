import { CharacterProgression } from "../src/progression/CharacterProgression.js";
import { progressionEffects } from "../src/progression/ProgressionEffects.js";
import test from "node:test";
import assert from "node:assert/strict";
import { Group, Vector3, PerspectiveCamera } from "three";
import { LandingImpact } from "../src/movement/LandingImpact.js";
import { CharacterController } from "../src/movement/CharacterController.js";
import { TraversalWorld } from "../src/world/TraversalWorld.js";
import { box } from "../src/world/TraversalGeometry.js";
import { Stickman } from "../src/character/Stickman.js";
import { CharacterAnimator } from "../src/character/CharacterAnimator.js";
import { LandingAnimator } from "../src/character/LandingAnimator.js";
import { SpeedEffects } from "../src/world/SpeedEffects.js";
import {
  LandingEffects,
  LANDING_EFFECT_LIMITS,
} from "../src/world/LandingEffects.js";
import { CameraImpact } from "../src/camera/CameraImpact.js";
import { FollowCamera } from "../src/camera/FollowCamera.js";
import {
  LANDING_DEFAULTS,
  LANDING_PARAMETERS,
  LANDING_TOGGLES,
  LANDING_SETTINGS_KEY,
  sanitizeLandingSettings,
  loadLandingSettings,
  saveLandingSettings,
} from "../src/sandbox/LandingSettings.js";
import { normalizeConfiguration } from "../src/sandbox/SandboxConfigurations.js";
import { SETTING_CATALOG } from "../src/sandbox/SettingsRegistry.js";
import { trialCompatibility } from "../src/trials/TrialRecords.js";
import { AcrobaticPresenter } from "../src/character/AcrobaticPresenter.js";
import { BodyRotation } from "../src/movement/BodyRotation.js";
import { CombatController } from "../src/combat/CombatController.js";
import { createAdaptiveTechniques } from "../src/combat/AdaptiveTechniques.js";
import {
  sampleLocalStrike,
  worldStrike,
} from "../src/combat/TechniqueGeometry.js";
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≈ ${b}`);
const input = (x = 0, y = 0, braking = false) => ({
  move: { x, y },
  movementMagnitude: Math.hypot(x, y),
  braking,
});
const event = (
  down = 20,
  speed = 0,
  stability = 1,
  normal = new Vector3(0, 1, 0),
) =>
  new LandingImpact().record(
    new Vector3(0, 0, 100),
    new Vector3(0, -down, -speed),
    normal,
    stability,
  );
function actor({ height = 5, down = 0, speed = 0, rooftop = 0 } = {}) {
  const rig = new Stickman(),
    world = new TraversalWorld(
      1000,
      [],
      rooftop ? [box("roof", 0, 100, 30, rooftop, 30)] : [],
    ),
    c = new CharacterController(rig.root, world, { parkour: false });
  c.applyMovementConfig(
    progressionEffects(new CharacterProgression(), {
      sandbox: true,
      physics: {},
    }).movement,
  );
  rig.root.position.set(0, height, 100);
  c.jump.phase = "airborne";
  c.jump.height = height;
  c.jump.floorHeight = 0;
  c.jump.verticalVelocity = -down;
  c.jump.jumpCount = 1;
  c.velocity.z = -speed;
  const a = new CharacterAnimator(rig);
  a.landingAnimation.configure();
  return { rig, c, a };
}
function tick(f, dt = 1 / 60, controls = input(), animate = true) {
  f.c.update(dt, controls, 0);
  if (animate)
    f.a.update(dt, {
      speed: f.c.speed,
      jump: f.c.jump,
      movement: f.c,
      braking: f.c.braking,
    });
}
function untilLanding(f, dt = 1 / 60, controls = input()) {
  for (let i = 0; i < 3000 && !f.c.landingImpact.valid; i++)
    tick(f, dt, controls);
  assert.ok(f.c.landingImpact.valid);
  return f.c.landingImpact;
}
function peak(e, settings = {}, context = {}) {
  const c = new Stickman(),
    a = new LandingAnimator(c);
  a.configure(settings);
  let p = 0;
  for (let i = 0; i < 90; i++) {
    a.plan(
      1 / 120,
      e,
      { phase: "grounded" },
      null,
      context.combat,
      context.blocking,
      context.braking,
      context.parkour,
      context.freeflow,
    );
    p = Math.max(p, a.compression);
  }
  return p;
}
test("v096 impact severity is continuously graduated from actual normal velocity, not launch height", () => {
  let prev = 0;
  for (const speed of [0, 1, 3, 6.5, 10, 15, 25, 40, 100, 500, 10000]) {
    const e = event(speed);
    assert.ok(e.strength >= prev);
    assert.ok(e.strength <= 4.5);
    prev = e.strength;
  }
  assert.ok(peak(event(6.5)) < peak(event(15)));
  assert.ok(peak(event(15)) < peak(event(40)));
  assert.ok(peak(event(40)) < peak(event(150)));
});
test("v096 horizontal momentum and stability affect balance without turning a glancing touch into a vertical explosion", () => {
  assert.ok(event(20, 30).strength > event(20, 0).strength);
  assert.ok(event(0.1, 10000).strength < 0.1);
  assert.ok(event(30, 0, 10).strength < event(30, 0, 1).strength);
  const e = event(30, 20);
  near(e.angle, Math.atan2(20, 30));
  near(e.horizontalSpeed, 20);
  near(e.normalSpeed, 30);
  const slope = new Vector3(0, 1, 1).normalize(),
    v = new Vector3(0, -10, -10),
    s = new LandingImpact().record(new Vector3(), v, slope);
  near(s.normalSpeed, Math.sqrt(200));
  near(s.tangent.length(), 0);
});
for (const hz of [30, 60, 144])
  for (const [height, speed, roof] of [
    [1.2, 0, 0],
    [20, 30, 0],
    [400, 520, 0],
    [30, 5, 10],
  ])
    test(`v096 ${height}m / ${speed}m/s landing at ${hz}Hz captures real contact once and remains finite`, () => {
      const f = actor({ height, speed, rooftop: roof }),
        e = untilLanding(f, 1 / hz);
      near(e.normalSpeed, Math.sqrt(36 * (height - roof)), 1e-3);
      near(e.position.y, roof, 1e-5);
      assert.ok(e.horizontalSpeed >= 0);
      const seq = e.sequence;
      for (let i = 0; i < hz; i++) tick(f, 1 / hz);
      assert.equal(e.sequence, seq);
      for (const n of Object.values(f.rig.joints))
        assert.ok(
          n.position.toArray().every(Number.isFinite) &&
            n.quaternion.toArray().every(Number.isFinite),
        );
      assert.ok(f.rig.joints.hips.position.y >= 0.49);
    });
test("v096 grounded updates and starting positions cannot synthesize impact events", () => {
  const f = actor({ height: 0 });
  f.c.jump.phase = "grounded";
  f.c.jump.height = 0;
  for (let i = 0; i < 120; i++) tick(f);
  assert.equal(f.c.landingImpact.sequence, 0);
});
test("v096 huge horizontal touchdown retains momentum and Brake only acts after real ground contact", () => {
  const free = actor({ height: 1, down: 10, speed: 200 }),
    brake = actor({ height: 1, down: 10, speed: 200 });
  untilLanding(free, 1 / 120, input());
  untilLanding(brake, 1 / 120, input(0, 0, true));
  assert.ok(free.c.velocity.length() > 100);
  assert.ok(brake.c.velocity.length() > 100);
  const before = brake.c.velocity.length();
  for (let i = 0; i < 30; i++) tick(brake, 1 / 120, input(0, 0, true));
  assert.ok(brake.c.velocity.length() < before);
  assert.ok(brake.c.braking.engaged);
});
test("v096 immediate re-jump, steering and parkour can interrupt compression without any eligibility lock", () => {
  const f = actor({ height: 10, speed: 15 });
  untilLanding(f);
  assert.equal(f.c.requestJump(), true);
  for (let i = 0; i < 30; i++) tick(f, 1 / 120, input(1, 0));
  assert.ok(f.c.jump.airborne);
  assert.ok(f.c.velocity.x > 0);
  assert.ok(f.a.landingAnimation.weight < 0.04);
  const a = new LandingAnimator(f.rig);
  a.configure();
  const e = event(100);
  for (let i = 0; i < 12; i++) a.plan(1 / 120, e, { phase: "landing" });
  for (let i = 0; i < 20; i++)
    a.plan(1 / 120, e, { phase: "grounded" }, null, null, false, null, {
      attached: true,
    });
  assert.ok(a.weight < 0.03);
});
test("v096 punches, kicks and Block retain arm ownership during landing", () => {
  for (const action of ["punch", "kick", "block"]) {
    const a = new LandingAnimator(new Stickman());
    a.configure();
    const e = event(80);
    for (let i = 0; i < 15; i++) a.plan(1 / 120, e, { phase: "landing" });
    const pose = {
        hipY: 0.955,
        hipX: 0,
        hipZ: 0,
        spinePitch: 0,
        spineRoll: 0,
        spineYaw: 0,
        headPitch: 0,
        arms: [
          { x: 0.4, z: 0.5, elbow: 1 },
          { x: 0.3, z: 0.6, elbow: 1.5 },
        ],
      },
      arms = structuredClone(pose.arms);
    a.plan(
      1 / 120,
      e,
      { phase: "landing" },
      null,
      { attack: { active: action !== "block" } },
      action === "block",
    );
    a.apply(pose);
    assert.deepEqual(pose.arms, arms);
    assert.ok(pose.hipY < 0.955);
  }
});
test("v096 landing settings have ten independent finite controls, canonical registry entries and independent persistence", () => {
  assert.equal(LANDING_PARAMETERS.length, 10);
  const data = new Map(),
    s = { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) };
  const values = sanitizeLandingSettings({
    ...LANDING_DEFAULTS,
    compression: 1.8,
    shockwaveSize: 3,
    marksEnabled: false,
  });
  assert.equal(saveLandingSettings(s, values), true);
  assert.deepEqual(loadLandingSettings(s), values);
  assert.deepEqual([...data.keys()], [LANDING_SETTINGS_KEY]);
  for (const p of LANDING_PARAMETERS) {
    assert.equal(
      SETTING_CATALOG.get("landing-impact-" + p.id).family,
      "landing",
    );
    assert.equal(
      SETTING_CATALOG.get("landing-impact-" + p.id).category,
      "visuals",
    );
  }
  for (const [k] of LANDING_TOGGLES) assert.equal(typeof values[k], "boolean");
  assert.deepEqual(
    sanitizeLandingSettings({ compression: NaN, responsiveness: Infinity }),
    LANDING_DEFAULTS,
  );
  assert.equal(
    loadLandingSettings({
      getItem() {
        throw Error();
      },
    }),
    null,
  );
  assert.equal(saveLandingSettings(null, values), false);
  const old = normalizeConfiguration({ version: 1, values: {} });
  assert.deepEqual(old.values.landing, LANDING_DEFAULTS);
  const restored = normalizeConfiguration({
    version: 1,
    values: { landing: values },
  });
  assert.deepEqual(restored.values.landing, values);
});
test("v096 presentation controls have no authority over actual movement trajectories", () => {
  const a = actor({ height: 50, speed: 150 }),
    b = actor({ height: 50, speed: 150 });
  b.a.landingAnimation.configure({
    compression: 0,
    poseIntensity: 2,
    sensitivity: 3,
    responsiveness: 40,
    dustIntensity: 3,
    cameraShake: 2,
  });
  for (let i = 0; i < 600; i++) {
    const controls =
      i < 140 ? input(0.8, 0.6) : i < 230 ? input(0, 0, true) : input();
    tick(a, 1 / 120, controls);
    tick(b, 1 / 120, controls);
    assert.deepEqual(a.rig.root.position, b.rig.root.position);
    assert.deepEqual(a.c.velocity, b.c.velocity);
    assert.equal(a.c.jump.verticalVelocity, b.c.jump.verticalVelocity);
  }
});
test("v096 all effect channels are pooled, bounded, one-shot and cosmetic under rapid extreme landings", () => {
  const dust = new SpeedEffects(),
    cam = new CameraImpact(),
    fx = new LandingEffects(dust, cam),
    e = event(1000, 1000),
    p = e.position.clone(),
    v = e.velocity.clone();
  fx.configure();
  fx.update(1 / 60, e);
  assert.equal(fx.events, 1);
  assert.ok(fx.diagnostics.waves > 0);
  assert.ok(fx.diagnostics.marks > 0);
  assert.ok(fx.diagnostics.dust <= 32);
  assert.ok(cam.active);
  for (let i = 0; i < 60; i++) fx.update(1 / 60, e);
  assert.equal(fx.events, 1);
  assert.deepEqual(e.position, p);
  assert.deepEqual(e.velocity, v);
  for (let i = 0; i < 100; i++) {
    e.record(p, v, new Vector3(0, 1, 0));
    fx.update(1 / 120, e);
  }
  assert.equal(fx.waves.length, LANDING_EFFECT_LIMITS.waves);
  assert.equal(fx.marks.length, LANDING_EFFECT_LIMITS.marks);
  for (const q of [...fx.waves, ...fx.marks])
    assert.ok(q.mesh.scale.toArray().every(Number.isFinite));
  fx.configure({
    dustEnabled: false,
    shockwaveEnabled: false,
    marksEnabled: false,
    cameraEnabled: false,
  });
  e.record(p, v, new Vector3(0, 1, 0));
  fx.update(1 / 60, e);
  assert.equal(fx.diagnostics.dust, 0);
  assert.equal(fx.diagnostics.waves, 0);
  assert.equal(fx.diagnostics.marks, 0);
  assert.equal(cam.active, false);
  fx.dispose();
  dust.dispose();
});
test("v096 landing camera impulse recovers exactly without changing yaw, pitch or FOV", () => {
  const camera = new PerspectiveCamera(52, 2, 0.1, 2000),
    follow = new FollowCamera(camera, new Vector3());
  const yaw = follow.yaw,
    pitch = follow.pitch,
    fov = camera.fov;
  follow.landingImpact.trigger(2, 0.22);
  for (let i = 0; i < 60; i++) follow.update(1 / 60, new Vector3());
  assert.equal(follow.landingImpact.active, false);
  near(follow.landingImpact.offset.length(), 0);
  near(follow.yaw, yaw);
  near(follow.pitch, pitch);
  near(camera.fov, fov);
});
test("v096 new presentation controls independently affect poses, dust, waves, marks and camera without hidden speed changes", () => {
  const e = event(70, 25),
    rig = new Stickman();
  const pose = () => ({
    hipY: 0.955,
    hipX: 0,
    hipZ: 0,
    spinePitch: 0,
    spineRoll: 0,
    spineYaw: 0,
    headPitch: 0,
    arms: [
      { x: 0, z: 0, elbow: 0 },
      { x: 0, z: 0, elbow: 0 },
    ],
  });
  const sample = (settings) => {
    const a = new LandingAnimator(rig);
    a.configure(settings);
    for (let i = 0; i < 18; i++) a.plan(1 / 120, e, { phase: "landing" });
    const p = pose();
    a.apply(p);
    return { a, p };
  };
  assert.ok(
    sample({ compression: 2 }).a.compression >
      sample({ compression: 0.3 }).a.compression,
  );
  assert.ok(
    Math.abs(sample({ poseIntensity: 2 }).p.spinePitch) >
      Math.abs(sample({ poseIntensity: 0.1 }).p.spinePitch),
  );
  const balancePose = sample({ armBalance: 1 }).p;
  assert.ok(
    balancePose.arms[0].z < 0 && balancePose.arms[1].z > 0,
    "Balance shoulders open away from the torso",
  );
  assert.ok(
    Math.abs(sample({ armBalance: 2 }).p.arms[0].z) >
      Math.abs(sample({ armBalance: 0 }).p.arms[0].z),
  );
  assert.notEqual(
    sample({ responsiveness: 4 }).a.weight,
    sample({ responsiveness: 40 }).a.weight,
  );
  assert.ok(
    sample({ sensitivity: 2 }).a.compression >
      sample({ sensitivity: 0.1 }).a.compression,
  );
  const sampleFx = (settings) => {
    const dust = new SpeedEffects(),
      cam = new CameraImpact(),
      fx = new LandingEffects(dust, cam);
    fx.configure(settings);
    fx.update(1 / 120, e);
    return { dust, cam, fx };
  };
  const a = sampleFx({
      dustIntensity: 0.1,
      shockwaveSize: 0.5,
      shockwaveIntensity: 0.5,
      markIntensity: 0.5,
      cameraShake: 0.5,
    }),
    b = sampleFx({
      dustIntensity: 2,
      shockwaveSize: 2,
      shockwaveIntensity: 2,
      markIntensity: 2,
      cameraShake: 2,
    });
  assert.ok(b.fx.diagnostics.dust > a.fx.diagnostics.dust);
  assert.ok(b.fx.waves[0].radius > a.fx.waves[0].radius);
  assert.ok(b.fx.waves[0].opacity > a.fx.waves[0].opacity);
  assert.ok(b.fx.marks[0].opacity > a.fx.marks[0].opacity);
  assert.ok(b.cam.activeStrength > a.cam.activeStrength);
  a.fx.dispose();
  a.dust.dispose();
  b.fx.dispose();
  b.dust.dispose();
});
test("v096 landing dust is independent of running dust controls and trails follow incoming travel", () => {
  const dust = new SpeedEffects();
  dust.configure({ dustIntensity: 0, dustDensity: 0 });
  const e = event(50, 40);
  assert.ok(dust.emitLandingDust(e, 3, 1, 1) > 0);
  const active = dust.dust.filter((p) => p.active);
  assert.ok(active.every((p) => p.opacity > 0));
  assert.ok(
    active.reduce((n, p) => n + p.vz, 0) > 0,
    "Forward travel leaves dust behind",
  );
  dust.dispose();
});
test("v096 repeated real landings reset once per contact and never corrupt rapid movement transitions", () => {
  const f = actor({ height: 1, down: 5, speed: 20 });
  untilLanding(f);
  let sequence = f.c.landingImpact.sequence;
  for (let n = 0; n < 8; n++) {
    assert.ok(f.c.requestJump());
    for (let k = 0; k < 240 && f.c.landingImpact.sequence === sequence; k++)
      tick(f, 1 / 120, input(0.3, 0.8));
    assert.equal(f.c.landingImpact.sequence, sequence + 1);
    sequence++;
  }
});
test("v096 extreme compression retains rigid leg lengths and bounded joint orientations", () => {
  const f = actor({ height: 100, down: 150, speed: 60 });
  f.a.landingAnimation.configure({
    compression: 2,
    poseIntensity: 2,
    sensitivity: 3,
  });
  untilLanding(f);
  for (let i = 0; i < 80; i++) {
    tick(f, 1 / 120, input());
    for (const side of ["left", "right"]) {
      const hip = f.rig.joints[side + "Hip"].getWorldPosition(new Vector3()),
        knee = f.rig.joints[side + "Knee"].getWorldPosition(new Vector3()),
        ankle = f.rig.joints[side + "Ankle"].getWorldPosition(new Vector3());
      near(hip.distanceTo(knee), f.rig.dimensions.upperLeg, 1e-4);
      near(knee.distanceTo(ankle), f.rig.dimensions.lowerLeg, 1e-4);
      assert.ok(ankle.y >= f.c.jump.floorHeight - 0.05);
    }
  }
});
test("v096 early front/back/side-flip landings preserve head clearance and recover without physical snapping", async () => {
  const { BodyRotation } = await import("../src/movement/BodyRotation.js"),
    { AcrobaticPresenter } = await import(
      "../src/character/AcrobaticPresenter.js"
    ),
    { CombatController } = await import("../src/combat/CombatController.js");
  for (const kind of ["frontflip", "backflip", "leftflip", "rightflip"])
    for (const progress of [0.2, 0.5, 0.8]) {
      const f = actor({ height: 10 }),
        r = new BodyRotation(),
        combat = new CombatController(),
        presenter = new AcrobaticPresenter(f.rig, f.a);
      f.a.landingAnimation.configure({ compression: 2, sensitivity: 3 });
      r.start(kind, 0);
      for (let i = 0; i < Math.ceil(r.automatic.duration * progress * 120); i++)
        r.update(1 / 120, f.c, input(), 0);
      f.c.root.position.y = f.c.jump.height = 0.02;
      f.c.jump.verticalVelocity = -150;
      for (let i = 0; i < 100; i++) {
        f.c.update(1 / 120, input(), 0);
        r.update(1 / 120, f.c, input(), 0);
        presenter.begin(combat, f.c);
        const root = f.rig.root.position.clone();
        f.a.update(1 / 120, {
          speed: f.c.speed,
          jump: f.c.jump,
          movement: f.c,
          combat,
          rotation: r,
        });
        presenter.apply(1 / 120, r, combat, f.c);
        assert.deepEqual(f.rig.root.position, root);
        const head = f.rig.joints.head.getWorldPosition(new Vector3());
        assert.ok(head.y > 0.14, `${kind} ${progress} head ${head.y}`);
      }
      assert.equal(r.phase, "idle");
    }
});
test("v096 recovery banking follows actual steered velocity while leaving Agility and motion untouched", () => {
  const c = new Stickman(),
    a = new LandingAnimator(c);
  a.configure();
  const e = event(50, 20),
    movement = { velocity: new Vector3(0, 0, -20) };
  for (let i = 0; i < 10; i++)
    a.plan(1 / 120, e, { phase: "landing" }, movement);
  movement.velocity.set(20, 0, 0);
  const velocity = movement.velocity.clone();
  for (let i = 0; i < 20; i++)
    a.plan(1 / 120, e, { phase: "grounded" }, movement);
  assert.ok(a.lateral > 0.8);
  assert.ok(Math.abs(a.forward) < 0.2);
  assert.deepEqual(movement.velocity, velocity);
});
test("v096 directional landing dust follows the moving root briefly, stops in air and never repeats the impact", () => {
  const dust = new SpeedEffects(),
    fx = new LandingEffects(dust, new CameraImpact()),
    e = event(90, 100),
    movement = {
      root: new Group(),
      velocity: new Vector3(0, 0, -100),
      jump: { canActOnGround: true, floorHeight: 0 },
    };
  fx.configure();
  fx.update(1 / 60, e, movement);
  for (let i = 0; i < 6; i++) {
    movement.root.position.z -= 100 / 60;
    fx.update(1 / 60, e, movement);
  }
  assert.equal(fx.events, 1);
  assert.ok(fx.trailEmissions > 0);
  assert.ok(dust.dust.some((p) => p.active && p.z < -1));
  const count = fx.trailEmissions;
  for (let i = 0; i < 60; i++) fx.update(1 / 60, e, movement);
  assert.equal(fx.trailEmissions, count);
  e.record(new Vector3(), new Vector3(0, -100, -100), new Vector3(0, 1, 0));
  movement.jump.canActOnGround = false;
  fx.update(1 / 60, e, movement);
  const air = fx.trailEmissions;
  for (let i = 0; i < 10; i++) fx.update(1 / 60, e, movement);
  assert.equal(fx.trailEmissions, air);
  fx.dispose();
  dust.dispose();
});
test("v096 respawning or replacing the controller cannot hide its first landing when sequence restarts", () => {
  const c = new Stickman(),
    a = new LandingAnimator(c),
    dust = new SpeedEffects(),
    fx = new LandingEffects(dust, new CameraImpact());
  a.configure();
  fx.configure();
  const first = event(10),
    second = event(100);
  assert.equal(first.sequence, second.sequence);
  a.plan(1 / 60, first, { phase: "landing" });
  fx.update(1 / 60, first);
  const force = a.strength;
  a.reset();
  fx.reset();
  a.plan(1 / 60, second, { phase: "landing" });
  fx.update(1 / 60, second);
  assert.ok(a.strength > force);
  assert.equal(fx.events, 2);
  assert.equal(a.event, second);
  for (let i = 0; i < 30; i++) fx.update(1 / 60, second);
  assert.equal(fx.events, 2);
  fx.dispose();
  dust.dispose();
});
test("v096 cosmetic landing configuration cannot split compatible Agility Trials records", () => {
  const course = { version: 1, id: "wide", settings: { spacing: 14 } },
    build = {
      domain: "progression",
      attributes: { jumpStrength: 1, agility: 1 },
      abilities: { selected: [] },
      rules: { version: 3 },
      physics: null,
      movementConfig: { groundSpeed: 5.2, jumpHeight: 1.2 },
    };
  const before = trialCompatibility(course, build);
  for (const p of LANDING_PARAMETERS) {
    const landing = sanitizeLandingSettings({ [p.id]: p.max });
    assert.equal(trialCompatibility(course, { ...build, landing }), before);
  }
  assert.equal(
    trialCompatibility(course, {
      ...build,
      landing: {
        ...LANDING_DEFAULTS,
        dustEnabled: false,
        cameraEnabled: false,
      },
    }),
    before,
  );
});

test("v096 deep absorption yields to both striking limbs without shortening visible contact or delaying input", () => {
  for (const hz of [30, 60, 144])
    for (const action of ["punch", "kick"])
      for (const side of ["left", "right"])
        for (const responsiveness of [4, 18, 40])
          for (const compression of [1, 2])
            for (const delay of [0, 0.1, 0.25]) {
              const f = actor({ height: 0 }),
                rotation = new BodyRotation(),
                presenter = new AcrobaticPresenter(f.rig, f.a),
                combat = new CombatController({
                  techniques: createAdaptiveTechniques(),
                  selectTechnique: (context, definitions) => ({
                    ...[...definitions.values()].find(
                      (t) =>
                        t.action === context.action &&
                        t.environments.includes("ground"),
                    ),
                    side,
                  }),
                }),
                local = new Vector3(),
                contact = new Vector3(),
                endpoint = new Vector3(),
                root = f.rig.root.position.clone();
              f.a.landingAnimation.configure({
                compression,
                sensitivity: 3,
                responsiveness,
              });
              f.c.jump.land(0, 120);
              f.c.landingImpact.record(
                root,
                new Vector3(0, -120, 0),
                new Vector3(0, 1, 0),
              );
              rotation.reset(0);
              let requested = false,
                contacts = 0;
              for (let i = 0; i < hz; i++) {
                if (!requested && i / hz >= delay) {
                  assert.ok(
                    combat.requestAttack({
                      action,
                      environment: "ground",
                      canAttack: true,
                      speed: 0,
                    }),
                  );
                  assert.ok(
                    combat.attack.active,
                    "Landing must not defer the manual attack",
                  );
                  requested = true;
                }
                f.c.jump.advance(1 / hz);
                rotation.update(1 / hz, f.c, input(), 0);
                combat.update(1 / hz);
                presenter.begin(combat, f.c);
                f.a.update(1 / hz, {
                  speed: 0,
                  jump: f.c.jump,
                  movement: f.c,
                  combat,
                });
                presenter.apply(1 / hz, rotation, combat, f.c);
                assert.deepEqual(f.rig.root.position, root);
                if (combat.attack.active && combat.attack.phase === "impact") {
                  const t = combat.currentTechnique;
                  sampleLocalStrike(
                    local,
                    t,
                    combat.attack.elapsed,
                    combat.attack.context,
                  );
                  worldStrike(
                    contact,
                    local,
                    root,
                    rotation.orientation,
                    rotation.lift,
                  );
                  f.rig.joints[
                    side + (action === "punch" ? "Hand" : "Ankle")
                  ].getWorldPosition(endpoint);
                  assert.ok(
                    endpoint.distanceTo(contact) < 0.015,
                    `${action}/${side} at ${hz}Hz compression ${compression} delay ${delay}: ${endpoint.distanceTo(contact)}m contact error`,
                  );
                  contacts++;
                }
              }
              assert.ok(
                contacts > 0,
                "The actual strike contact window must be exercised",
              );
            }
});
