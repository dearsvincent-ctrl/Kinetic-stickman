import test from "node:test";
import assert from "node:assert/strict";
import { Group, Vector3, Quaternion } from "three";
import {
  createTrialCourse,
  validateTrialCourse,
  crossing,
  inGate,
} from "../src/trials/TrialCourse.js";
import {
  TRIAL_LAYOUTS,
  TRIAL_DEFAULTS,
  sanitizeTrialSettings,
  loadTrialSettings,
  saveTrialSettings,
} from "../src/trials/TrialSettings.js";
import { TrialRun } from "../src/trials/TrialRun.js";
import {
  TrialRecords,
  trialCompatibility,
  sampleGhost,
  REPLAY_LIMIT,
  validReplay,
} from "../src/trials/TrialRecords.js";
import { CharacterController } from "../src/movement/CharacterController.js";
import { TraversalWorld } from "../src/world/TraversalWorld.js";
import { CharacterProgression } from "../src/progression/CharacterProgression.js";
import { progressionEffects } from "../src/progression/ProgressionEffects.js";
import { movementSubsteps } from "../src/sandbox/PhysicsSandbox.js";
import { normalizeConfiguration } from "../src/sandbox/SandboxConfigurations.js";
import { SETTING_CATALOG } from "../src/sandbox/SettingsRegistry.js";
const build = {
  domain: "progression",
  attributes: { runningSpeed: 1 },
  abilities: ["jump"],
  rules: { version: 1 },
  physics: null,
  movementConfig: { speed: 5.2 },
};
const storage = () => {
  const data = new Map();
  return {
    getItem: (k) => data.get(k),
    setItem: (k, v) => data.set(k, v),
    data,
  };
};
const point = (g, d = 0) => new Vector3(g.x + g.nx * d, g.minY, g.z + g.nz * d);
function running(layout = "wide") {
  const c = createTrialCourse({ layout }),
    r = new TrialRun(c, new TrialRecords(storage()));
  r.countdown(build);
  for (let i = 0; i < 180; i++) r.tickCountdown(1 / 60);
  assert.equal(r.state, "armed");
  return r;
}
function pass(r, g, dt = 1) {
  r.step(dt, point(g, -1), point(g, 1), { speed: 2 });
}
for (const layout of Object.keys(TRIAL_LAYOUTS))
  test(`v095 ${layout} data-driven long course is bounded, ordered and has actual collision geometry`, () => {
    for (const count of [12, 13, 20, 36])
      for (const spacing of [8, 22]) {
        const c = createTrialCourse({
          layout,
          poleCount: count,
          spacing,
          lengthScale: 1.3,
        });
        assert.equal(c.gates.length, count);
        assert.equal(
          c.structures.filter((s) => s.kind === "pole").length,
          count,
        );
        assert.ok(validateTrialCourse(c));
        assert.ok(c.gates.at(-1).z > 150);
        for (const g of c.gates)
          assert.ok(inGate({ ...point(g), lateral: 0 }, g));
        const world = new TraversalWorld(1000, [], c.structures);
        const s = c.structures[0];
        assert.equal(world.isSpaceFree(new Vector3(s.x, 0, s.z)), false);
      }
  });
test("v095 corrupt settings sanitize safely, save independently and named configs gain compatible defaults", () => {
  const v = sanitizeTrialSettings({
    poleCount: 1000,
    spacing: NaN,
    layout: "bad",
  });
  assert.equal(v.poleCount, 36);
  assert.equal(v.spacing, 14);
  const s = storage();
  s.setItem("other", "keep");
  saveTrialSettings(s, { layout: "mixed" });
  assert.equal(loadTrialSettings(s).layout, "mixed");
  assert.equal(s.getItem("other"), "keep");
  assert.deepEqual(
    normalizeConfiguration({ version: 1, values: {} }).values.trials,
    TRIAL_DEFAULTS,
  );
  for (const [id, value] of Object.entries(TRIAL_DEFAULTS)) {
    const def = SETTING_CATALOG.get(
      id === "layout"
        ? "trials-layout"
        : ["ghost", "diagnostics"].includes(id)
          ? "trials-" + id
          : "agility-trials-" + id,
    );
    assert.equal(def.default, value);
  }
});
test("v095 countdown and fractionally swept start/finish are frame-rate consistent", () => {
  for (const hz of [30, 60, 144]) {
    const r = running();
    let p = new Vector3(0, 0, 109);
    for (let i = 0; i < hz; i++) {
      const b = p.clone().add(new Vector3(0, 0, 2 / hz));
      r.step(1 / hz, p, b, { speed: 2 });
      p = b;
    }
    assert.ok(Math.abs(r.elapsed - 0.5) < 1e-8);
    assert.equal(r.state, "running");
  }
});
test("v095 first start must cross the marked window; starting beyond it never starts time", () => {
  const r = running();
  r.step(2, new Vector3(0, 0, 111), new Vector3(0, 0, 120));
  assert.equal(r.state, "armed");
  r.step(2, new Vector3(80, 0, 109), new Vector3(80, 0, 111));
  assert.equal(r.state, "interrupted");
  assert.equal(r.result.valid, false);
});
for (const layout of Object.keys(TRIAL_LAYOUTS))
  test(`v095 ${layout} correct path satisfies passing sides, stop holds and required heights`, () => {
    const r = running(layout);
    pass(r, r.course.start);
    for (const g of r.course.gates) {
      if (g.type === "stop") {
        const p = point(g);
        r.step(1, point(g, -1), p, { speed: 1 });
        for (let k = 0; k < 40; k++) r.step(1 / 60, p, p, { speed: 0 });
      } else pass(r, g);
    }
    pass(r, r.course.finish);
    assert.equal(r.state, "finished");
    assert.equal(r.result.valid, true);
    assert.equal(r.index, r.course.gates.length);
    assert.ok(r.records.best(r.key));
  });
test("v095 shortcuts, wrong-side gates, repeated crossings and airborne bypasses cannot replace valid bests", () => {
  const r = running();
  pass(r, r.course.start);
  const g = r.course.gates[0];
  r.step(1, new Vector3(-g.x, 0, g.z - 1), new Vector3(-g.x, 0, g.z + 1));
  assert.equal(r.missed, 1);
  assert.equal(r.valid, false);
  const n = r.index;
  pass(r, g);
  assert.equal(r.index, n);
  pass(r, r.course.finish);
  assert.equal(r.result.valid, false);
  assert.equal(r.records.best(r.key), null);
  const air = running();
  pass(air, air.course.start);
  const ga = air.course.gates[0];
  air.step(1, new Vector3(ga.x, 30, ga.z - 1), new Vector3(ga.x, 30, ga.z + 1));
  assert.equal(air.valid, false);
});
test("v095 several gates crossed at 100x are each evaluated with actual fractional segment metrics", () => {
  const c = createTrialCourse();
  c.gates = c.gates
    .slice(0, 4)
    .map((g, i) => ({ ...g, x: 3, side: 1, z: 120 + i * 2 }));
  c.finish = { ...c.finish, z: 130 };
  const r = new TrialRun(c, new TrialRecords(storage()));
  r.countdown(build);
  r.tickCountdown(3);
  r.step(0.1, new Vector3(3, 0, 109), new Vector3(3, 0, 139), { speed: 300 });
  assert.equal(r.result.valid, true);
  assert.equal(r.index, 4);
  for (const s of r.segments)
    assert.ok(Math.abs(s.maintainedSpeed - 300) < 1e-6);
  assert.ok(Math.abs(r.elapsed - 20 / 300) < 1e-7);
});
test("v095 pole contacts count entry events, not held frames, and rearm after separation", () => {
  const r = running();
  pass(r, r.course.start);
  const s = r.course.structures[0],
    p = new Vector3(s.x + 0.65, 0, s.z);
  for (let i = 0; i < 30; i++) r.step(1 / 60, p, p);
  assert.equal(r.contacts, 1);
  r.step(1 / 60, new Vector3(20, 0, s.z), new Vector3(20, 0, s.z));
  r.step(1 / 60, p, p);
  assert.equal(r.contacts, 2);
});
test("v095 stop zones require low grounded speed for the entire configurable hold; drive-through invalidates", () => {
  const r = running("stop");
  pass(r, r.course.start);
  for (const g of r.course.gates.slice(0, 3)) pass(r, g);
  const g = r.course.gates[3],
    p = point(g);
  r.step(0.5, p, p, { speed: 2 });
  assert.equal(r.stopProgress, 0);
  r.step(0.5, p, p, { speed: 0, grounded: false });
  assert.equal(r.stopProgress, 0);
  r.step(0.3, p, p, { speed: 0 });
  assert.ok(r.stopProgress > 0.2);
  r.step(0.1, p, p, { speed: 1 });
  assert.equal(r.stopProgress, 0);
  r.step(1, point(g, -1), point(g, 1), { speed: 2 });
  r.step(1, point(g, 1), point(g, 8), { speed: 7 });
  assert.equal(r.valid, false);
  assert.equal(r.missed, 1);
});
test("v095 interruptions retain invalid history and require a fresh countdown; no progression rewards", () => {
  const r = running();
  pass(r, r.course.start);
  r.interrupt("Menu opened");
  const elapsed = r.elapsed;
  pass(r, r.course.gates[0]);
  assert.equal(r.elapsed, elapsed);
  assert.equal(r.records.history.length, 1);
  assert.equal(r.records.history[0].valid, false);
  r.countdown(build);
  assert.equal(r.index, 0);
  assert.equal(r.contacts, 0);
  assert.equal(r.elapsed, 0);
});
test("v095 personal best domains/configs/builds are isolated and ghost is interpolated without physics writes", () => {
  const s = storage(),
    records = new TrialRecords(s),
    c = createTrialCourse(),
    key = trialCompatibility(c, build),
    replay = [
      [0, 0, 0, 0, 0, 0, 0, 1, 3],
      [1, 10, 2, 4, 0, 1, 0, 0, 3],
    ],
    result = { valid: true, elapsed: 1, score: 1 };
  assert.ok(records.add(key, result, replay));
  assert.equal(records.add(key, { ...result, score: 2 }, replay), false);
  records.add(key, { ...result, valid: false, score: 0.1 }, replay);
  const loaded = new TrialRecords(s);
  assert.equal(loaded.best(key).result.score, 1);
  assert.equal(
    loaded.best(
      trialCompatibility(c, { ...build, domain: "sandbox-assisted" }),
    ),
    null,
  );
  assert.equal(
    trialCompatibility(c, build),
    trialCompatibility(
      createTrialCourse({ ghost: false, diagnostics: true }),
      build,
    ),
  );
  assert.notEqual(
    trialCompatibility(c, { ...build, attributes: { runningSpeed: 2 } }),
    key,
  );
  const out = {
    position: new Vector3(),
    quaternion: new Quaternion(),
    end: new Quaternion(),
  };
  assert.ok(sampleGhost(replay, 0.5, out));
  assert.equal(out.position.x, 5);
  assert.equal(out.position.y, 1);
  assert.ok(Math.abs(out.quaternion.length() - 1) < 1e-8);
  assert.equal(sampleGhost(replay, 2, out), false);
  loaded.reset(key);
  assert.equal(loaded.best(key), null);
});
test("v095 replay and histories stay bounded and corrupt/unsupported stores fail safely", () => {
  const r = running();
  for (let i = 0; i < 20000; i++)
    r.record(i * 0.1, new Vector3(i * 0.01, 0, 0), new Quaternion(), 1);
  assert.ok(r.samples.length <= REPLAY_LIMIT);
  assert.ok(validReplay(r.samples));
  assert.equal(validReplay([[NaN, 0, 0, 0, 0, 0, 0, 1, 1]]), false);
  const s = storage();
  s.setItem("kinetic.agility-trials.records.v1", "{broken");
  assert.equal(new TrialRecords(s).records.length, 0);
  const records = new TrialRecords(s);
  for (let i = 0; i < 100; i++)
    records.add("key" + i, { valid: false, elapsed: i, score: i }, []);
  assert.equal(records.history.length, 30);
});

// Real collision-resolved controller checks; no animation or trial movement assists.
import { driveTrial } from "./trial-driving.mjs";
for (const layout of Object.keys(TRIAL_LAYOUTS))
  for (const [name, physics] of [
    ["baseline", {}],
    [
      "agile higher build",
      { movement: 5, groundAcceleration: 5, agility: 8, brakingStrength: 5 },
    ],
  ])
    test(`v095 real ${name} movement can complete ${layout} without hidden course steering`, () => {
      const { run, c } = driveTrial(layout, physics);
      assert.equal(run.state, "finished");
      assert.equal(
        run.result.valid,
        true,
        JSON.stringify({
          layout,
          missed: run.missed,
          pos: c.root.position.toArray(),
        }),
      );
      assert.ok(run.result.averageGroundSpeed > 0);
      assert.equal(
        c.config.locomotion.sprintSpeed,
        5.2 * (physics.movement ?? 1),
      );
    });
for (const hz of [30, 60, 144])
  for (const scale of [3, 5, 20, 50, 100])
    test(`v095 swept course collisions and timing remain bounded at ${scale}x/${hz}Hz`, () => {
      const course = createTrialCourse(),
        world = new TraversalWorld(1000, [], course.structures),
        c = new CharacterController(new Group(), world);
      c.applyMovementConfig(
        progressionEffects(new CharacterProgression(), {
          sandbox: true,
          physics: { movement: scale, groundAcceleration: 100 },
        }).movement,
      );
      c.root.position.set(0, 0, 120);
      c.velocity.set(0, 0, 5.2 * scale);
      const i = { move: { x: 0, y: -1 }, movementMagnitude: 1 },
        r = new TrialRun(course);
      r.countdown(build);
      r.tickCountdown(3);
      r.state = "running";
      const prev = new Vector3();
      for (let k = 0; k < hz; k++) {
        const n = movementSubsteps(c, 1 / hz);
        for (let j = 0; j < n; j++) {
          prev.copy(c.root.position);
          c.update(1 / hz / n, i, 0);
          r.step(1 / hz / n, prev, c.root.position, {
            speed: c.velocity.length(),
          });
        }
      }
      assert.ok(c.root.position.toArray().every(Number.isFinite));
      assert.ok(
        c.root.position.z < course.structures[0].z + 0.5,
        "pole collision blocks tunnelling",
      );
      assert.ok(r.contacts <= 2, "held contact never repeats per frame");
    });
test("v095 technical build probes measure independent agility, acceleration and deliberate braking", () => {
  const configs = {
    highSpeedLowAcceleration: {
      movement: 20,
      groundAcceleration: 1,
      agility: 20,
    },
    highSpeedHighAcceleration: {
      movement: 20,
      groundAcceleration: 20,
      agility: 1,
    },
    agile: { movement: 3, groundAcceleration: 3, agility: 20 },
    explosive: { movement: 5, groundAcceleration: 30, agility: 5 },
    speedster: { movement: 20, groundAcceleration: 20, agility: 20 },
  };
  const output = [];
  for (const [name, p] of Object.entries(configs)) {
    const { run } = driveTrial("hairpin", p);
    assert.equal(run.result.valid, true, name);
    output.push({
      name,
      time: run.result.elapsed,
      peak: run.peak,
      average: run.result.averageGroundSpeed,
    });
  }
  assert.ok(new Set(output.map((x) => x.time.toFixed(2))).size > 2);
  for (const strength of [1, 20]) {
    const { run } = driveTrial("stop", {
      movement: 5,
      groundAcceleration: 5,
      agility: 8,
      brakingStrength: strength,
    });
    assert.equal(run.result.valid, true);
  }
});
test("v095 build specialization changes real starts, passive stops, turning and intentional braking independently", () => {
  const make = (p) => {
    const c = new CharacterController(
      new Group(),
      new TraversalWorld(1000, [], []),
    );
    c.applyMovementConfig(
      progressionEffects(new CharacterProgression(), {
        sandbox: true,
        physics: p,
      }).movement,
    );
    return c;
  };
  const step = (c, x, y, braking = false) =>
    c.update(
      1 / 120,
      {
        move: { x, y },
        movementMagnitude: Math.min(1, Math.hypot(x, y)),
        braking,
      },
      0,
    );
  const slow = make({ movement: 20 }),
    fast = make({ movement: 20, groundAcceleration: 20 });
  for (let k = 0; k < 240; k++) {
    step(slow, 1, 0);
    step(fast, 1, 0);
  }
  assert.ok(fast.root.position.x > slow.root.position.x * 5);
  assert.equal(fast.sprintSpeed, slow.sprintSpeed);
  assert.deepEqual(fast.jump.config, slow.jump.config);
  for (const c of [slow, fast]) {
    c.velocity.set(30, 0, 0);
    c.root.position.set(0, 0, 0);
  }
  for (let k = 0; k < 120; k++) {
    step(slow, 0, 0);
    step(fast, 0, 0);
  }
  assert.ok(
    fast.speed < slow.speed * 0.2,
    "ground acceleration also preserves its approved passive stopping effect",
  );
  const a = make({ movement: 20, agility: 1 }),
    b = make({ movement: 20, agility: 20 });
  for (const c of [a, b]) c.velocity.set(30, 0, 0);
  for (let k = 0; k < 30; k++) {
    step(a, 0, -1);
    step(b, 0, -1);
  }
  assert.ok(b.velocity.z > a.velocity.z * 2);
  assert.equal(a.sprintSpeed, b.sprintSpeed);
  const weak = make({ movement: 20, brakingStrength: 1 }),
    strong = make({ movement: 20, brakingStrength: 20 });
  for (const c of [weak, strong]) c.velocity.set(30, 0, 0);
  for (let k = 0; k < 30; k++) {
    step(weak, 0, 0, true);
    step(strong, 0, 0, true);
  }
  assert.ok(strong.speed < weak.speed * 0.2);
  assert.equal(
    weak.config.abilities.groundAcceleration,
    strong.config.abilities.groundAcceleration,
  );
});
test("v095 corrupt stored result rows are discarded and final replay point reaches the actual finish", () => {
  const s = storage();
  s.setItem(
    "kinetic.agility-trials.records.v1",
    JSON.stringify({
      version: 1,
      history: [{ elapsed: 1, score: "broken" }],
      records: [],
    }),
  );
  assert.equal(new TrialRecords(s).history.length, 0);
  const r = running();
  pass(r, r.course.start);
  for (const g of r.course.gates) pass(r, g);
  pass(r, r.course.finish);
  assert.equal(r.samples.at(-1)[0], r.elapsed);
  assert.ok(Math.abs(r.samples.at(-1)[3] - r.course.finish.z) < 1e-8);
  const key = r.key;
  r.ready();
  assert.equal(r.key, null);
  assert.ok(r.records.best(key));
});
test("v095 trial preferences and results tolerate denied browser storage without touching progression", () => {
  const denied = {
    getItem() {
      throw Error("denied");
    },
    setItem() {
      throw Error("quota");
    },
  };
  assert.deepEqual(loadTrialSettings(denied), TRIAL_DEFAULTS);
  assert.equal(saveTrialSettings(denied, {}), false);
  const records = new TrialRecords(denied);
  records.add("example", { valid: false, elapsed: 2, score: 2 }, []);
  assert.equal(records.saved, false);
  assert.equal(records.history.length, 1);
});
test("v095 hairpin length and spacing controls alter actual route geometry independently of the character", () => {
  const a = createTrialCourse({ layout: "hairpin" }),
    b = createTrialCourse({ layout: "hairpin", lengthScale: 1.3 }),
    c = createTrialCourse({ layout: "hairpin", spacing: 20 });
  assert.ok(b.finish.z > a.finish.z);
  assert.ok(c.gates[1].x < a.gates[1].x);
  assert.equal(a.gates.length, b.gates.length);
  assert.equal(a.settings.stopSpeed, b.settings.stopSpeed);
});
import { AgilityTrials } from "../src/trials/AgilityTrials.js";
import { Game } from "../src/core/Game.js";
import { STATISTICS } from "../src/progression/ProgressionCatalog.js";
test("v095 snapshots every numerical attribute and isolates normal, experimental and sandbox domains without mutating characters", () => {
  const c = new CharacterProgression({ temporary: true }),
    g = {
      activeCharacter: c,
      characterIdentity: "MAIN",
      controller: { config: {} },
      sandboxEnabled: false,
    },
    adapter = { game: g };
  const baseline = AgilityTrials.prototype.buildSnapshot.call(adapter);
  for (const d of STATISTICS) assert.equal(baseline.attributes[d.id], 1);
  assert.equal(baseline.domain, "progression");
  g.sandboxEnabled = true;
  g.progressionPreview = c;
  g.physicsSandbox = { values: { movement: 20 } };
  const temp = AgilityTrials.prototype.buildSnapshot.call(adapter);
  assert.equal(temp.domain, "experimental-progression");
  assert.equal(temp.physics, null);
  g.progressionSandboxOverlay = true;
  assert.equal(
    AgilityTrials.prototype.buildSnapshot.call(adapter).domain,
    "sandbox-assisted",
  );
  const r = running();
  r.countdown(temp);
  c.assignTestAttribute("agility", 5);
  assert.equal(r.build.attributes.agility, 1);
  assert.equal(c.attribute("agility"), 5);
});
test("v095 trial events cannot grant experience or progression rewards", () => {
  let calls = 0;
  Game.prototype.awardProgressionEvent.call(
    {
      trials: { active: true },
      activeCharacter: {
        awardExperience() {
          calls++;
        },
      },
    },
    "defeatExperience",
  );
  assert.equal(calls, 0);
});
