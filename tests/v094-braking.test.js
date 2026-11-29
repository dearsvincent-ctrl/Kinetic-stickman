import test from "node:test";
import assert from "node:assert/strict";
import { Group, Vector3 } from "three";
import { CharacterController } from "../src/movement/CharacterController.js";
import { CharacterProgression } from "../src/progression/CharacterProgression.js";
import { STATISTICS } from "../src/progression/ProgressionCatalog.js";
import { sanitizeRules } from "../src/progression/ProgressionCurves.js";
import { progressionEffects } from "../src/progression/ProgressionEffects.js";
import { TraversalWorld } from "../src/world/TraversalWorld.js";
import { box } from "../src/world/TraversalGeometry.js";
import { movementSubsteps } from "../src/sandbox/PhysicsSandbox.js";
import { BrakingAnimator } from "../src/character/BrakingAnimator.js";
import { Stickman } from "../src/character/Stickman.js";
import { validateLayout, CONTROL_IDS } from "../src/ui/controlLayoutModel.js";
const input = (x = 0, y = 0, braking = false) => ({
  move: { x, y },
  movementMagnitude: Math.min(1, Math.hypot(x, y)),
  braking,
});
function actor(p = {}, world = new TraversalWorld(1e8, [], [])) {
  const c = new CharacterController(new Group(), world, { parkour: false });
  c.applyMovementConfig(
    progressionEffects(new CharacterProgression(), {
      sandbox: true,
      physics: p,
    }).movement,
  );
  return c;
}
function step(c, i, dt = 1 / 60) {
  const n = movementSubsteps(c, dt, undefined, i.movementMagnitude);
  for (let k = 0; k < n; k++) c.update(dt / n, i, 0);
}
function stop(p, brake, hz = 120) {
  const c = actor(p);
  c.velocity.set(c.sprintSpeed, 0, 0);
  let t = 0;
  for (; t < 400; t += 1 / hz) {
    step(c, input(0, 0, brake), 1 / hz);
    if (c.velocity.length() < 0.01) break;
  }
  return { time: t + 1 / hz, distance: c.root.position.x, c };
}
const near = (a, b, e = 1e-7) => assert.ok(Math.abs(a - b) < e, `${a} ~ ${b}`);

test("v094 approved unheld buildup/coasting is unchanged by independent brake tuning", () => {
  const a = actor(),
    b = actor({ brakingStrength: 100 });
  for (let k = 0; k < 360; k++) {
    const i = k < 170 ? input(1, 0) : k < 240 ? input(0, 1) : input();
    step(a, i);
    step(b, i);
    assert.deepEqual(a.velocity, b.velocity);
    assert.deepEqual(a.root.position, b.root.position);
  }
  const p = stop({}, false);
  near(p.time, 1.425, 0.025);
  near(p.distance, 4.5, 1.5);
});
for (const speed of [1, 3, 5, 20, 50, 100])
  test(`v094 ${speed}x baseline brake stops sooner/shorter than passive without reversing`, () => {
    const p = stop({ movement: speed }, false),
      a = stop({ movement: speed }, true);
    assert.ok(a.time < p.time * 0.4);
    assert.ok(a.distance < p.distance * 0.4);
    assert.ok(a.c.velocity.x >= 0);
    assert.ok(a.c.braking.stoppingDistance > 0);
    assert.ok(a.c.braking.stoppingTime > 0);
    near(a.c.braking.stoppingDistance, a.distance);
  });
for (const hz of [30, 60, 144])
  test(`v094 ${hz}Hz steering/braking steps stay bounded and frame-consistent`, () => {
    for (const scale of [1, 20, 100]) {
      const a = stop({ movement: scale }, true, hz),
        ref = stop({ movement: scale }, true, 120);
      near(a.time, ref.time, 0.04);
      near(a.distance, ref.distance, 0.3);
      assert.ok(a.c.root.position.toArray().every(Number.isFinite));
    }
  });
test("v094 low/high braking and agility act independently while holding full joystick", () => {
  for (const agility of [1, 100]) {
    const weak = actor({ movement: 20, brakingStrength: 1, agility }),
      strong = actor({ movement: 20, brakingStrength: 20, agility });
    weak.velocity.set(104, 0, 0);
    strong.velocity.copy(weak.velocity);
    for (let j = 0; j < 30; j++) {
      step(weak, input(0, 1, true));
      step(strong, input(0, 1, true));
    }
    assert.ok(strong.velocity.length() < weak.velocity.length() * 0.2);
    assert.ok(weak.velocity.length() < 104);
    if (agility === 100) assert.ok(weak.velocity.z < -80);
  }
});
test("v094 maximum velocity attribute30 / acceleration1 does not gain braking automatically", () => {
  const rules = sanitizeRules();
  rules.stats.maximumVelocity.maxAttribute = 100;
  const c = new CharacterProgression({ rules, temporary: true });
  c.assignTestAttribute("maximumVelocity", 30);
  const f = progressionEffects(c);
  assert.equal(f.movement.abilities.groundAcceleration, 1);
  assert.equal(f.movement.brakingStrength, 1);
  const before = f.movement;
  c.assignTestAttribute("brakingStrength", 8);
  const after = progressionEffects(c).movement;
  assert.deepEqual(before.locomotion, after.locomotion);
  assert.deepEqual(before.abilities, after.abilities);
  assert.deepEqual(before.jump, after.jump);
  assert.ok(after.brakingStrength > before.brakingStrength);
});
test("v094 release resumes control immediately; taps, held rest and cancellation cannot reverse travel", () => {
  const c = actor();
  c.velocity.set(5.2, 0, 0);
  for (let k = 0; k < 120; k++) step(c, input(1, 0, true));
  near(c.velocity.length(), 0);
  for (let k = 0; k < 20; k++) step(c, input(1, 0, true));
  near(c.velocity.length(), 0);
  step(c, input(1, 0, false));
  assert.ok(c.velocity.x > 0);
  assert.equal(c.braking.engaged, false);
  c.stop();
  assert.equal(c.braking.active, false);
  assert.equal(c.brakingRequested, false);
});
test("v094 airborne brake is inert, does not block jump, and engages only after landing", () => {
  const a = actor(),
    b = actor();
  a.velocity.set(12, 0, 0);
  b.velocity.copy(a.velocity);
  a.requestJump();
  b.requestJump();
  for (let k = 0; k < 30; k++) {
    step(a, input(1, 0, true));
    step(b, input(1, 0, false));
    assert.deepEqual(a.velocity, b.velocity);
    near(a.jump.height, b.jump.height);
    assert.equal(a.braking.active, false);
  }
  for (let k = 0; k < 120 && !a.jump.canActOnGround; k++)
    step(a, input(1, 0, true));
  step(a, input(1, 0, true));
  assert.ok(a.braking.engaged);
});
test("v094 freeflow owns its velocity even when brake is held; collision sweeps remain authoritative", () => {
  const c = actor();
  c.update(1 / 60, input(-1, 0, true), 0, {
    velocity: new Vector3(80, 0, 0),
    heading: 1,
  });
  near(c.velocity.x, 80);
  assert.equal(c.braking.engaged, false);
  assert.ok(c.root.position.x > 1);
  const w = new TraversalWorld(1000, [], [box("wall", 10, 0, 2, 20, 20)]),
    f = actor({ movement: 100 }, w);
  f.velocity.set(520, 0, 0);
  for (let k = 0; k < 60; k++) step(f, input(1, 0, true));
  assert.ok(f.root.position.x < 10);
  assert.ok(f.velocity.toArray().every(Number.isFinite));
});
test("v094 old main and experimental characters gain brake1 free; exact spending/reset/respec remain valid", () => {
  const raw = {
    version: 3,
    level: 8,
    experience: 12,
    points: 30,
    upgrades: { agility: 3 },
    spending: { attributes: { agility: 7 }, abilities: {}, estimated: [] },
  };
  const c = new CharacterProgression({ state: raw });
  assert.equal(c.attribute("brakingStrength"), 1);
  assert.equal(c.state.points, 30);
  c.purchase("brakingStrength");
  const paid = c.state.spending.attributes.brakingStrength;
  const points = c.state.points;
  assert.equal(c.redistributeAll().refund, paid + 7);
  assert.equal(c.state.points, points + paid + 7);
  assert.equal(c.redistributeAll().refund, 0);
  const p = c.fork();
  p.assignTestAttribute("brakingStrength", 5);
  assert.equal(c.attribute("brakingStrength"), 1);
  p.resetCharacter();
  assert.equal(p.attribute("brakingStrength"), 1);
});
test("v094 legacy custom layout gets only a new brake anchor and preserves all other saved positions", () => {
  const positions = Object.fromEntries(
    CONTROL_IDS.filter((id) => id !== "brake").map((id, k) => [
      id,
      { x: 0.1 + k * 0.13, y: 0.7 },
    ]),
  );
  const result = validateLayout({ version: 1, positions });
  for (const [id, p] of Object.entries(positions))
    assert.deepEqual(result.positions[id], p);
  assert.ok(result.positions.brake);
});

test("v094 braking pose is bounded, travel-relative and yields to jump/attacks without motion writes", () => {
  const rig = new Stickman(),
    p = new BrakingAnimator(rig);
  const feet = Object.fromEntries(
    ["left", "right"].map((side, k) => [
      side,
      {
        side,
        sign: k ? 1 : -1,
        target: new Vector3(k ? 0.16 : -0.16, 0.1, 0),
        anchor: new Vector3(),
        yaw: rig.root.quaternion.clone(),
        planted: true,
      },
    ]),
  );
  const state = {
    active: true,
    sequence: 1,
    initialSpeed: 520,
    deceleration: 15,
    direction: new Vector3(0, 0, -1),
  };
  const before = rig.root.position.clone();
  for (let k = 0; k < 30; k++)
    p.plan(
      1 / 60,
      state,
      feet,
      { canActOnGround: true, floorHeight: 0 },
      null,
      null,
      null,
    );
  const pose = {
    hipY: 0.955,
    hipYaw: 0,
    spinePitch: 0,
    spineRoll: 0,
    headPitch: 0,
    arms: [
      { x: 0, z: 0, elbow: 0 },
      { x: 0, z: 0, elbow: 0 },
    ],
  };
  p.apply(pose);
  assert.ok(pose.spinePitch > 0);
  assert.ok(pose.hipY > 0.7 && pose.hipY < 0.955);
  assert.ok(Object.values(feet).every((f) => f.target.length() < 0.6));
  assert.deepEqual(rig.root.position, before);
  const old = p.weight;
  for (let k = 0; k < 10; k++)
    p.plan(
      1 / 60,
      state,
      feet,
      { canActOnGround: false },
      null,
      { attack: { active: true } },
      null,
    );
  assert.ok(p.weight < old * 0.1);
});
test("v094 brake dust follows actual speed/contact and stays in the existing pool", async () => {
  const { SpeedEffects, SPEED_EFFECT_LIMITS } = await import(
    "../src/world/SpeedEffects.js"
  );
  const fx = new SpeedEffects(),
    ctx = {
      position: new Vector3(),
      velocity: new Vector3(30, 0, 0),
      grounded: true,
      floorHeight: 0,
      braking: true,
      brakingDeceleration: 15,
    };
  for (let k = 0; k < 60; k++) fx.update(1 / 60, ctx);
  assert.ok(fx.dustEmissions > 0);
  assert.ok(fx.dust.length <= SPEED_EFFECT_LIMITS.dust);
  const airborne = new SpeedEffects();
  ctx.grounded = false;
  for (let k = 0; k < 60; k++) airborne.update(1 / 60, ctx);
  assert.equal(airborne.dustEmissions, 0);
  fx.dispose();
  airborne.dispose();
});

test("v094 a deliberate dash retains its launch while brake is held; roof contact stays grounded", () => {
  const c = actor();
  assert.ok(c.requestDash());
  step(c, input(1, 0, true));
  assert.ok(c.dash.active);
  assert.equal(c.braking.engaged, false);
  assert.ok(c.velocity.length() > 0);
  const world = new TraversalWorld(1000, [], [box("roof", 0, 0, 100, 20, 100)]),
    r = actor({}, world);
  r.root.position.y = 20;
  r.jump.floorHeight = r.jump.height = 20;
  r.velocity.set(5.2, 0, 0);
  for (let k = 0; k < 50; k++) step(r, input(1, 0, true));
  near(r.root.position.y, 20);
  assert.ok(r.jump.canActOnGround);
  assert.ok(r.velocity.length() < 0.01);
});
test("v094 a low-speed stopping step retains support, and ground-normal posing does not alter physics", () => {
  const rig = new Stickman(),
    p = new BrakingAnimator(rig);
  const feet = Object.fromEntries(
    ["left", "right"].map((side, k) => [
      side,
      {
        sign: k ? 1 : -1,
        target: new Vector3(k ? 0.16 : -0.16, 0.1, 0),
        anchor: new Vector3(),
        yaw: rig.root.quaternion.clone(),
        planted: true,
      },
    ]),
  );
  const normal = new Vector3(0, 1, 0.1).normalize(),
    state = {
      active: true,
      sequence: 1,
      initialSpeed: 1.5,
      deceleration: 12,
      direction: new Vector3(0, 0, -1),
      normal,
    };
  p.plan(0.2, state, feet, { canActOnGround: true }, null, null, null);
  const support = p.anchor.clone();
  rig.root.position.z -= 0.04;
  p.plan(0.2, state, feet, { canActOnGround: true }, null, null, null);
  assert.deepEqual(p.anchor, support);
  assert.ok(p.direction.dot(normal) < 1e-6);
  assert.equal(rig.root.position.z, -0.04);
});

test("v094 numerical velocity30 actually builds gradually at acceleration1 and retains independent stopping", () => {
  const rules = sanitizeRules();
  rules.stats.maximumVelocity.maxAttribute = 100;
  const character = new CharacterProgression({ rules, temporary: true });
  assert.ok(character.assignTestAttribute("maximumVelocity", 30).ok);
  assert.equal(character.attribute("maximumVelocity"), 30);
  const config = progressionEffects(character).movement;
  const a = actor(),
    b = actor({ brakingStrength: 100 });
  a.applyMovementConfig(config);
  b.applyMovementConfig({ ...config, brakingStrength: 100 });
  for (let k = 0; k < 660; k++) {
    step(a, input(1, 0));
    step(b, input(1, 0));
    if (k === 60) assert.ok(a.velocity.length() < a.sprintSpeed * 0.3);
    assert.deepEqual(a.velocity, b.velocity);
  }
  assert.ok(a.velocity.length() > a.sprintSpeed * 0.99);
  const initial = a.velocity.length();
  step(a, input(1, 0, true));
  step(b, input(1, 0, true));
  assert.ok(a.velocity.length() > 0 && a.velocity.length() < initial);
  assert.ok(b.velocity.length() < a.velocity.length());
  assert.equal(a.config.abilities.groundAcceleration, 1);
});
for (const strength of [0.1, 100])
  test(`v094 ${strength}x braking at 100x travel is stable and never reverses`, () => {
    for (const hz of [30, 60, 144]) {
      const c = actor({ movement: 100, brakingStrength: strength });
      c.velocity.set(520, 0, 0);
      let previous = 520;
      for (let k = 0; k < hz * 2; k++) {
        step(c, input(1, 0, true), 1 / hz);
        const speed = c.velocity.length();
        assert.ok(speed <= previous + 1e-7);
        assert.ok(c.velocity.x >= 0);
        assert.ok(c.root.position.toArray().every(Number.isFinite));
        previous = speed;
      }
    }
  });

test("v094 optional braking presentation context can disappear safely during handoff", () => {
  const p = new BrakingAnimator(new Stickman());
  p.weight = 1;
  p.plan(1 / 60, undefined, {}, null, null, null, null);
  assert.ok(p.weight < 1 && p.weight > 0);
});
