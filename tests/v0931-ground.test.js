import test from "node:test";
import assert from "node:assert/strict";
import { Group, Vector3 } from "three";
import {
  CharacterProgression,
  freshCharacterState,
} from "../src/progression/CharacterProgression.js";
import {
  STATISTICS,
  PROGRESSION_KEY,
  ABILITIES,
} from "../src/progression/ProgressionCatalog.js";
import {
  ProgressionLab,
  PROGRESSION_LAB_KEY,
  buildForBudget,
} from "../src/progression/ProgressionLab.js";
import {
  sanitizeRules,
  REFERENCE_RULES,
} from "../src/progression/ProgressionCurves.js";
import { progressionEffects } from "../src/progression/ProgressionEffects.js";
import { CharacterController } from "../src/movement/CharacterController.js";
import {
  advanceGround,
  resolveGround,
} from "../src/movement/GroundLocomotion.js";
import { TraversalWorld } from "../src/world/TraversalWorld.js";
import { box } from "../src/world/TraversalGeometry.js";
import { movementSubsteps } from "../src/sandbox/PhysicsSandbox.js";
import { Game } from "../src/core/Game.js";
const mem = () => ({
  data: new Map(),
  getItem(k) {
    return this.data.get(k) ?? null;
  },
  setItem(k, v) {
    this.data.set(k, v);
  },
});
const close = (a, b, e = 1e-6) =>
  assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
function actor(physics = {}, world = new TraversalWorld(100000, [], [])) {
  const c = new CharacterController(new Group(), world, { parkour: false });
  c.applyMovementConfig(
    progressionEffects(new CharacterProgression(), { sandbox: true, physics })
      .movement,
  );
  return c;
}
const input = (x = 0, y = 0) => ({
  move: { x, y },
  movementMagnitude: Math.min(1, Math.hypot(x, y)),
});
function step(c, i, dt = 1 / 60) {
  const n = movementSubsteps(c, dt, undefined, i.movementMagnitude);
  assert.ok(n <= 32);
  for (let j = 0; j < n; j++) c.update(dt / n, i, 0);
}
function run(c, i, t = 1, hz = 60) {
  for (let j = 0; j < Math.round(t * hz); j++) step(c, i, 1 / hz);
}
const headingError = (c, x, z) =>
  Math.abs(
    Math.atan2(
      Math.sin(Math.atan2(c.velocity.z, c.velocity.x) - Math.atan2(z, x)),
      Math.cos(Math.atan2(c.velocity.z, c.velocity.x) - Math.atan2(z, x)),
    ),
  );
function response(c, i, what = "speed", hz = 120, limit = 10) {
  let t = 0;
  for (; t < limit; t += 1 / hz) {
    step(c, i, 1 / hz);
    if (what === "speed" && c.velocity.length() >= c.sprintSpeed * 0.99) break;
    if (what === "stop" && c.velocity.length() < 0.01) break;
    if (what === "turn" && headingError(c, i.move.x, -i.move.y) < Math.PI / 36)
      break;
  }
  return t + 1 / hz;
}

test("v0931 Running Speed removed without removing internal running gait or old refund basis", () => {
  assert.ok(!STATISTICS.some((s) => s.id === "runningSpeed"));
  const r = sanitizeRules({
    stats: { runningSpeed: { costBase: 4, costGrowth: 2, costPower: 1 } },
    abilities: {
      aerialReserve: { attributes: { runningSpeed: 4, jumpStrength: 3 } },
    },
  });
  assert.ok(!r.stats.runningSpeed);
  assert.ok(!("runningSpeed" in r.abilities.aerialReserve.attributes));
  assert.equal(r.legacyRefunds.runningSpeed.costBase, 4);
  assert.ok(actor().runSpeed > 0);
});
test("v0931 exact Running Speed purchase history refunds once on main and experimental save migration", () => {
  const storage = mem(),
    legacy = {
      version: 2,
      level: 8,
      experience: 31,
      points: 7,
      upgrades: { runningSpeed: 3, agility: 2 },
      unlocked: ["doubleJump", "parkour", "freeflow"],
      selected: [],
      purchaseCosts: { runningSpeed: [2, 7, 19] },
    };
  storage.setItem(PROGRESSION_KEY, JSON.stringify(legacy));
  const c = new CharacterProgression({ storage });
  assert.equal(c.state.points, 35);
  assert.equal(c.state.level, 8);
  assert.equal(c.state.experience, 31);
  assert.equal(c.attribute("agility"), 3);
  assert.equal(c.state.migrations[0].estimated, false);
  assert.ok(!("runningSpeed" in c.state.upgrades));
  assert.equal(new CharacterProgression({ storage }).state.points, 35);
  assert.equal(
    storage.getItem("kinetic.character-progression.pre-v0931"),
    JSON.stringify(legacy),
  );
  storage.setItem(
    PROGRESSION_LAB_KEY,
    JSON.stringify({
      version: 1,
      builds: [
        {
          id: "x",
          name: "old",
          value: { character: legacy, rules: REFERENCE_RULES, budget: 100 },
        },
      ],
    }),
  );
  let lab = new ProgressionLab(storage);
  assert.equal(lab.builds[0].value.character.points, 35);
  lab = new ProgressionLab(storage);
  assert.equal(lab.builds[0].value.character.points, 35);
});
test("v0931 legacy variable-cost reconstruction is labelled and captures saved obsolete curves before filtering", () => {
  const rules = sanitizeRules();
  rules.stats.runningSpeed = { costBase: 3, costGrowth: 2, costPower: 1 };
  const c = new CharacterProgression({
    rules,
    state: { version: 2, points: 1, upgrades: { runningSpeed: 3 } },
  });
  assert.equal(c.state.points, 16);
  assert.equal(c.state.migrations[0].estimated, true);
  assert.match(c.state.migrations[0].basis, /Reconstructed/);
  assert.equal(
    new CharacterProgression({ state: c.snapshot() }).state.points,
    16,
  );
});
test("v0931 future/malformed independent slots are retained rather than silently deleting builds", () => {
  const s = mem();
  const value = { character: { version: 99 }, rules: { version: 99 } };
  s.setItem(
    PROGRESSION_LAB_KEY,
    JSON.stringify({
      version: 1,
      builds: [
        { id: "future", name: "future", value },
        { id: "broken", name: "preserve" },
      ],
    }),
  );
  const l = new ProgressionLab(s);
  assert.equal(l.builds.length, 2);
  assert.ok(l.builds.every((x) => x.unavailable));
  assert.deepEqual(l.builds[0].value, value);
  assert.equal(new ProgressionLab(s).builds.length, 2);
});
test("v0931 recorded variable purchase costs survive rule changes and redistribution without duplication", () => {
  const c = new CharacterProgression();
  c.awardPoints(100);
  const initial = c.state.points;
  c.purchase("maximumVelocity");
  const r = sanitizeRules();
  r.stats.maximumVelocity.costBase = 17;
  c.configureRules(r);
  c.purchase("maximumVelocity");
  assert.equal(c.state.spending.attributes.maximumVelocity, 19);
  r.stats.maximumVelocity.costBase = 1;
  c.configureRules(r);
  c.state.level = 8;
  c.state.experience = 41;
  assert.equal(c.redistributeAll().refund, 19);
  assert.equal(c.state.points, initial);
  assert.equal(c.state.level, 8);
  assert.equal(c.state.experience, 41);
  assert.equal(c.redistributeAll().refund, 0);
  assert.equal(c.state.points, initial);
  const reload = new CharacterProgression({ state: c.snapshot() });
  assert.equal(reload.redistributeAll().refund, 0);
});
test("v0931 invalid advanced ability purchases are refunded and unequipped; baseline abilities remain", () => {
  const rules = sanitizeRules();
  rules.abilities.aerialReserve.level = 1;
  rules.abilities.aerialReserve.attributes = { jumpStrength: 2 };
  rules.abilities.aerialReserve.cost = 13;
  const c = new CharacterProgression({ rules });
  c.awardPoints(100);
  const points = c.state.points;
  c.purchase("jumpStrength");
  assert.ok(c.unlock("aerialReserve").ok);
  assert.ok(c.state.selected.includes("aerialReserve"));
  const r = c.redistributeAll();
  assert.equal(r.refund, 14);
  assert.equal(c.state.points, points);
  assert.ok(!c.state.unlocked.includes("aerialReserve"));
  assert.deepEqual(c.state.selected, []);
  assert.ok(c.state.unlocked.includes("doubleJump"));
  assert.equal(c.redistributeAll().refund, 0);
});
test("v0931 gifted starting attributes are not falsely refunded as purchased upgrades", () => {
  const rules = sanitizeRules();
  rules.startingAttributes.agility = 5;
  const c = new CharacterProgression({ rules });
  assert.equal(c.attribute("agility"), 5);
  assert.equal(c.redistributeAll().refund, 0);
  assert.equal(c.state.points, 3);
});
test("v0931 full main reset restores effective gameplay and persists only owned character data", () => {
  const s = mem();
  for (const k of ["sandbox", "camera", "controls", PROGRESSION_LAB_KEY])
    s.setItem(k, "untouched");
  const c = new CharacterProgression({ storage: s });
  c.awardPoints(500);
  c.purchase("maximumVelocity");
  c.purchase("agility");
  c.awardExperience(3000);
  assert.ok(progressionEffects(c).movement.locomotion.sprintSpeed > 5.2);
  c.resetCharacter();
  assert.equal(c.state.level, 1);
  assert.equal(c.state.experience, 0);
  assert.equal(c.state.points, 3);
  assert.ok(STATISTICS.every((d) => c.attribute(d.id) === 1));
  assert.equal(progressionEffects(c).movement.locomotion.sprintSpeed, 5.2);
  assert.ok(
    c.state.unlocked.every((id) => ABILITIES.find((a) => a.id === id).baseline),
  );
  assert.deepEqual(
    new CharacterProgression({ storage: s }).snapshot(),
    c.snapshot(),
  );
  for (const k of ["sandbox", "camera", "controls", PROGRESSION_LAB_KEY])
    assert.equal(s.getItem(k), "untouched");
});
function gameFixture() {
  const s = mem(),
    main = new CharacterProgression({ storage: s });
  main.awardPoints(100);
  main.purchase("maximumVelocity");
  main.state.level = 8;
  main.state.experience = 31;
  main.save();
  const g = {
    progression: main,
    progressionLab: new ProgressionLab(s),
    progressionPanel: { render() {} },
    applyCharacterProgression() {
      this.effects = progressionEffects(
        this.progressionPreview ?? this.progression,
      );
    },
    confirmTemporaryReplacement: () => true,
  };
  for (const id of ["temporaryDirty", "characterIdentity"])
    Object.defineProperty(
      g,
      id,
      Object.getOwnPropertyDescriptor(Game.prototype, id),
    );
  for (const id of ["setProgressionPreview", "markPreviewSaved"])
    g[id] = Game.prototype[id];
  return { g, s };
}
test("v0931 level-eight main creates independently fresh level-one and explicit faithful cloned characters", () => {
  const { g, s } = gameFixture(),
    main = g.progression.snapshot(),
    disk = s.getItem(PROGRESSION_KEY);
  g.progressionLab.draft.startingAttributes.agility = 5;
  g.setProgressionPreview(true);
  const p = g.progressionPreview;
  assert.equal(p.state.level, 1);
  assert.equal(p.state.experience, 0);
  assert.equal(p.state.points, 3);
  assert.ok(STATISTICS.every((d) => p.attribute(d.id) === 1));
  assert.match(g.characterIdentity, /FRESH/);
  p.awardPoints(90);
  p.purchase("jumpStrength");
  p.setTestLevel(20, 50);
  assert.equal(s.getItem(PROGRESSION_KEY), disk);
  g.setProgressionPreview(true, { kind: "clone" });
  assert.deepEqual(g.progressionPreview.snapshot(), main);
  assert.notEqual(g.progressionPreview.state, g.progression.state);
  assert.match(g.characterIdentity, /CLONED/);
  g.progressionPreview.purchase("agility");
  assert.deepEqual(g.progression.snapshot(), main);
  g.setProgressionPreview(false);
  assert.match(g.characterIdentity, /MAIN/);
  assert.equal(
    g.effects.movement.locomotion.sprintSpeed,
    progressionEffects(g.progression).movement.locomotion.sprintSpeed,
  );
});
test("v0931 dirty changes can cancel switches; saved experimental builds restore independently", () => {
  const { g, s } = gameFixture();
  g.setProgressionPreview(true);
  g.progressionPreview.assignTestAttribute("agility", 8);
  g.progressionPreview.setTestLevel(12, 50);
  assert.ok(g.temporaryDirty);
  g.confirmTemporaryReplacement = () => false;
  const p = g.progressionPreview;
  assert.equal(g.setProgressionPreview(false), false);
  assert.equal(g.setProgressionPreview(true, { kind: "clone" }), false);
  assert.equal(g.progressionPreview, p);
  const item = g.progressionLab.save("builds", "Agile", {
    character: p.snapshot(),
    rules: p.rules,
    budget: 100,
  });
  g.markPreviewSaved(item.name);
  assert.ok(!g.temporaryDirty);
  assert.ok(g.setProgressionPreview(false));
  g.setProgressionPreview(true, {
    kind: "saved",
    state: item.value.character,
    rules: item.value.rules,
    name: item.name,
  });
  assert.match(g.characterIdentity, /SAVED.*Agile/);
  assert.equal(g.progressionPreview.attribute("agility"), 8);
  g.progressionPreview.resetCharacter();
  assert.equal(g.progressionPreview.state.level, 1);
  assert.equal(new ProgressionLab(s).builds[0].value.character.level, 12);
  assert.equal(g.progression.state.level, 8);
});
test("v0931 temporary assignment and reset APIs never enable main-only experimental grants", () => {
  const c = new CharacterProgression();
  assert.equal(c.setTestLevel(8, 3).ok, false);
  assert.equal(c.assignTestAttribute("agility", 5).ok, false);
  const p = c.fork();
  assert.equal(p.setTestLevel(8, 44).ok, true);
  p.awardPoints(17);
  assert.equal(p.assignTestAttribute("agility", 6).ok, true);
  assert.equal(p.attribute("agility"), 6);
  assert.equal(p.setTestLevel(-1, 3).ok, false);
  assert.equal(p.assignTestAttribute("agility", 500).ok, false);
  p.redistributeAll();
  assert.equal(p.attribute("agility"), 1);
  assert.equal(p.state.level, 8);
  p.resetCharacter();
  assert.equal(p.state.level, 1);
  assert.equal(p.state.points, 3);
  assert.equal(p.state.experience, 0);
});
test("v0931 base acceleration takes 2–3 seconds to 99%, precision movement stays responsive", () => {
  const c = actor();
  const t = response(c, input(1, 0));
  assert.ok(t >= 2 && t <= 3, `time ${t}`);
  const p = actor();
  run(p, input(0.1, 0), 0.15, 120);
  assert.ok(p.velocity.length() > 0.3);
  assert.ok(p.velocity.length() < 0.5);
});
test("v0931 speed cap changes every ground gait anchor without modifying acceleration, agility, jump or air", () => {
  const c = new CharacterProgression();
  const a = progressionEffects(c).movement;
  c.awardPoints(100);
  c.purchase("maximumVelocity");
  const b = progressionEffects(c).movement;
  assert.deepEqual(a.ground, b.ground);
  assert.deepEqual(a.abilities, b.abilities);
  assert.deepEqual(a.jump, b.jump);
  for (const k of ["walkSpeed", "runSpeed", "sprintSpeed"])
    assert.ok(b.locomotion[k] > a.locomotion[k]);
});
test("v0931 acceleration upgrades improve starts AND stops without changing direction or target speed", () => {
  const low = actor(),
    high = actor({ groundAcceleration: 10 });
  assert.ok(response(high, input(1, 0)) < response(low, input(1, 0)) * 0.2);
  low.velocity.set(5.2, 0, 0);
  high.velocity.set(5.2, 0, 0);
  assert.ok(
    response(high, input(), "stop") < response(low, input(), "stop") * 0.2,
  );
  assert.deepEqual(low.config.ground, high.config.ground);
  assert.equal(high.sprintSpeed, low.sprintSpeed);
});
for (const scale of [1, 3, 5, 20, 50, 100])
  for (const degrees of [90, 180])
    test(`v0931 ${scale}x ${degrees}° high-agility turn preserves speed even at base acceleration`, () => {
      const a = actor({ movement: scale, agility: 1 }),
        b = actor({ movement: scale, agility: 100 });
      a.velocity.set(a.sprintSpeed, 0, 0);
      b.velocity.copy(a.velocity);
      const i = degrees === 90 ? input(0, 1) : input(-1, 0),
        slow = response(a, i, "turn", 120, 20),
        fast = response(b, i, "turn", 120, 20);
      assert.ok(fast < slow * 0.3, `${slow} / ${fast}`);
      close(b.velocity.length(), b.sprintSpeed);
      assert.ok(fast < 0.08);
      assert.ok(b.root.position.length() > 0);
    });
test("v0931 alternating zigzags and magnitude changes have bounded stable momentum", () => {
  const c = actor({ movement: 100, groundAcceleration: 100, agility: 100 });
  c.velocity.set(c.sprintSpeed, 0, 0);
  for (let j = 0; j < 100; j++) {
    run(c, input(j % 2 ? 1 : -1, 0), 0.05, 120);
    close(c.velocity.length(), c.sprintSpeed);
    assert.ok(c.root.position.toArray().every(Number.isFinite));
  }
  run(c, input(0.2, 0), 0.5, 120);
  assert.ok(c.velocity.length() < c.sprintSpeed * 0.25);
  run(c, input(), 0.5, 120);
  close(c.velocity.length(), 0);
});
for (const hz of [30, 60, 120, 144])
  test(`v0931 ${hz} Hz response and 100x swept world boundaries remain stable`, () => {
    const c = actor();
    close(response(c, input(1, 0), "speed", hz), 2.55, 0.06);
    const world = new TraversalWorld(
      1000,
      [],
      [box("wall", 20, 0, 0, 2, 100, 100)],
    );
    const fast = actor(
      { movement: 100, groundAcceleration: 100, agility: 100 },
      world,
    );
    run(fast, input(1, 0), 1, hz);
    assert.ok(fast.root.position.x < 20);
    assert.ok(fast.root.position.x >= 0);
    assert.ok(fast.root.position.toArray().every(Number.isFinite));
  });
test("v0931 ground-to-air transition preserves horizontal momentum and jump launch independent of ground speed", () => {
  const c = actor({ movement: 100, groundAcceleration: 100 });
  run(c, input(1, 0), 0.5, 120);
  const speed = c.velocity.length();
  c.requestJump();
  run(c, input(1, 0), 0.1, 120);
  assert.ok(c.jump.height > 0);
  assert.ok(c.velocity.length() >= speed - 0.5);
  const normal = actor();
  normal.requestJump();
  run(normal, input(), 0.1, 120);
  close(normal.jump.verticalVelocity, c.jump.verticalVelocity);
  assert.equal(c.jump.config.airControl, normal.jump.config.airControl);
});
test("v0931 freeflow driver remains the sole motion authority during attack approach", () => {
  const c = actor();
  c.update(1 / 60, input(-1, 0), 0, {
    velocity: new Vector3(30, 0, 0),
    heading: Math.PI / 2,
  });
  assert.ok(c.root.position.x > 0.45);
  close(c.velocity.x, 30);
  assert.equal(c.groundTelemetry.currentSpeed, 0);
});
test("v0931 equal-budget ground templates produce distinct effective movement identities", () => {
  const names = [
      "Straight-line specialist",
      "Manoeuvrable speedster",
      "Explosive runner",
      "Agile martial artist",
      "Superhuman speedster",
    ],
    e = {};
  for (const n of names) {
    const b = buildForBudget(sanitizeRules(), n, 25);
    const c = new CharacterProgression({
      temporary: true,
      state: freshCharacterState(),
    });
    assert.ok(c.redistribute(b.attributes, 25).ok);
    e[n] = progressionEffects(c).movement;
    assert.equal(b.spent + b.remaining, 25);
    close(e[n].jump.height, 1.2);
  }
  assert.ok(
    e[names[0]].locomotion.sprintSpeed > e[names[2]].locomotion.sprintSpeed,
  );
  assert.ok(e[names[1]].abilities.agility > e[names[0]].abilities.agility);
  assert.ok(
    e[names[2]].abilities.groundAcceleration >
      e[names[0]].abilities.groundAcceleration,
  );
  assert.ok(e[names[3]].abilities.agility > e[names[2]].abilities.agility);
});
test("v0931 malformed tunings are bounded and cannot corrupt the numerical ground solver", () => {
  const c = actor();
  c.config = {
    ...c.config,
    ground: resolveGround({
      maxTurnRate: Infinity,
      accelerationGrowth: 99,
      directionResponse: 1e99,
    }),
  };
  c.desired.set(520, 0, 0);
  advanceGround(c, 0.1);
  assert.ok(c.velocity.toArray().every(Number.isFinite));
  assert.ok(c.config.ground.maxTurnRate <= 120);
});
export { actor, input, run, response };

test("v0931 failed migration writes cannot compound a refund or alter the original save", () => {
  const raw = JSON.stringify({
      version: 2,
      points: 7,
      upgrades: { runningSpeed: 2 },
    }),
    storage = {
      getItem: (k) => (k === PROGRESSION_KEY ? raw : null),
      setItem() {
        throw Error("full");
      },
    };
  for (let i = 0; i < 3; i++) {
    const c = new CharacterProgression({ storage });
    assert.equal(c.state.points, 10);
    assert.equal(c.persistence, "session");
    assert.equal(storage.getItem(PROGRESSION_KEY), raw);
  }
});
test("v0931 reconstructed ledger qualification survives refresh and malformed optional flags are safe", () => {
  const old = new CharacterProgression({
    state: { version: 2, points: 4, upgrades: { agility: 2 } },
  });
  const reload = new CharacterProgression({ state: old.snapshot() });
  assert.equal(reload.redistributeAll().estimated, true);
  const raw = old.snapshot();
  raw.spending.estimated = { bad: true };
  const safe = new CharacterProgression({ state: raw });
  assert.equal(safe.loadError, null);
  assert.equal(safe.attribute("agility"), 3);
});

test("v0931 speed-preserving turns still express physical foot-plant recovery without changing movement", async () => {
  const { MomentumRecovery } =
    await import("../src/movement/MomentumRecovery.js");
  for (const [i, kind] of [
    [input(-1, 0), "back"],
    [input(-Math.SQRT1_2, Math.SQRT1_2), "diagonal"],
    [input(0, 1), "lateral"],
  ]) {
    const c = actor(),
      r = new MomentumRecovery();
    c.velocity.set(5.2, 0, 0);
    r.update(1 / 60, c.velocity.clone(), c, input(1, 0), 0);
    const previous = c.velocity.clone();
    step(c, i);
    const actual = c.velocity.clone();
    r.update(1 / 60, previous, c, i, 0);
    assert.equal(r.sequence, 1);
    assert.equal(r.kind, kind);
    assert.ok(r.intensity > 0.2);
    close(c.velocity.length(), 5.2);
    assert.deepEqual(c.velocity, actual);
    assert.equal(c.jump.sequence, 0);
  }
  const c = actor(),
    r = new MomentumRecovery();
  c.velocity.set(0.3, 0, 0);
  const previous = c.velocity.clone();
  step(c, input(-0.1, 0));
  r.update(1 / 60, previous, c, input(-0.1, 0), 0);
  assert.equal(r.sequence, 0);
});
