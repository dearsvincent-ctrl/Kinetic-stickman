import test from "node:test";
import assert from "node:assert/strict";
import { Group, Scene, Vector3, Quaternion } from "three";
import { createTrialCourse } from "../src/trials/TrialCourse.js";
import {
  trialCompatibility,
  courseDescriptor,
  descriptorSignature,
} from "../src/trials/TrialCompatibility.js";
import { GhostLibrary } from "../src/trials/ghosts/GhostLibrary.js";
import {
  MemoryGhostDatabase,
  IndexedGhostDatabase,
} from "../src/trials/ghosts/GhostDatabase.js";
import { GhostRecorder } from "../src/trials/ghosts/GhostRecorder.js";
import { GhostPlayback } from "../src/trials/ghosts/GhostPlayback.js";
import {
  GHOST_VERSION,
  GHOST_JOINTS,
  POSE_STRIDE,
  GHOST_LIMITS,
  clone,
  ghostId,
  dataBytes,
  validateRecording,
  importGhost,
  exportGhost,
  ghostFilename,
  canRestoreCourse,
} from "../src/trials/ghosts/GhostFormat.js";
import { TrialRecords, TRIAL_RECORDS_KEY } from "../src/trials/TrialRecords.js";
import { TrialRun } from "../src/trials/TrialRun.js";
import { Stickman } from "../src/character/Stickman.js";
import { CharacterAnimator } from "../src/character/CharacterAnimator.js";
import { AcrobaticPresenter } from "../src/character/AcrobaticPresenter.js";
import { Game } from "../src/core/Game.js";
export function ghostFixture(time = 25, values = {}) {
  const c = createTrialCourse(values.course ?? {}),
    course = courseDescriptor(c),
    path = [c.start, ...c.gates, c.finish],
    track = new Float64Array(path.length * 9),
    times = path.map((_, i) => (time * i) / (path.length - 1));
  for (let i = 0; i < path.length; i++)
    track.set(
      [times[i], path[i].x, path[i].minY, path[i].z, 0, 0, 0, 1, 10],
      i * 9,
    );
  for (let i = 0; i < path.length; i++) {
    const a = Math.max(0, i - 1),
      b = i === 0 ? 1 : i;
    track[i * 9 + 8] =
      Math.hypot(
        path[b].x - path[a].x,
        path[b].minY - path[a].minY,
        path[b].z - path[a].z,
      ) /
      (times[b] - times[a]);
  }
  const data = {
    track,
    poseTimes: new Float64Array([0, time]),
    poses: new Float32Array(2 * POSE_STRIDE),
    states: new Uint16Array([1, 1]),
  };
  for (let i = 0; i < 2; i++) {
    const o = i * POSE_STRIDE;
    data.poses[o + 3] = 1;
    data.poses[o + 5] = 0.97;
    for (let j = 0; j < GHOST_JOINTS.length; j++)
      data.poses[o + 7 + j * 4 + 3] = 1;
  }
  const stats = {
    valid: true,
    elapsed: time,
    score: time,
    penalty: 0,
    contacts: 0,
    missed: 0,
    checkpoints: c.gates.length,
    total: c.gates.length,
    averageGroundSpeed: 8,
    peakSpeed: Math.max(...path.map((_, i) => track[i * 9 + 8])),
    segments: [],
  };
  const meta = {
    id: ghostId(),
    name: "Test run",
    formatVersion: GHOST_VERSION,
    compatibilityVersion: 2,
    skeleton: "stickman-v1",
    origin: "local",
    course,
    courseName: c.name,
    signature: descriptorSignature(course),
    duration: time,
    time,
    date: "2026-12-01T10:00:00.000Z",
    stats,
    checkpointTimes: times.slice(1, -1),
    build: { attributes: { maximumMovementVelocity: 10 }, level: 2 },
    settings: { running: { runningCadence: 1 }, movement: { sprintSpeed: 52 } },
    byteLength: dataBytes(data),
    sampleCount: path.length,
    poseCount: 2,
  };
  if (values.meta) Object.assign(meta, values.meta);
  return validateRecording({ meta, data });
}
async function library(options = {}) {
  const l = new GhostLibrary({
    database: new MemoryGhostDatabase({ persistent: true }),
    ...options,
  });
  await l.ready;
  return l;
}
const key = () => ghostFixture().meta.signature;
const memory = () => {
  const values = new Map();
  return {
    getItem: (k) => values.get(k),
    setItem: (k, v) => values.set(k, v),
    values,
  };
};

test("v097 first/faster personal best and latest remain independent across the 25,28,22,24,19 sequence and reload", async () => {
  const db = new MemoryGhostDatabase({ persistent: true }),
    l = await library({ database: db });
  let expected = [25, 25, 22, 22, 19];
  for (const [i, t] of [25, 28, 22, 24, 19].entries()) {
    await l.complete(ghostFixture(t));
    assert.equal(l.best(key()).time, expected[i]);
    assert.equal(l.latest().time, t);
    const opponent = await l.opponent(key());
    assert.equal(opponent.recording.meta.time, expected[i]);
  }
  const reload = await library({ database: db });
  assert.equal(reload.best(key()).time, 19);
  assert.equal(reload.latest().time, 19);
  assert.equal(reload.usage().count, 0);
  assert.equal(db.headers.size, 1);
});
test("v097 equal/slower/invalid/incomplete and abandoned runs never replace a valid best; comparison has full precision", async () => {
  const l = await library(),
    first = ghostFixture(25.0000000002);
  await l.complete(first);
  await l.complete(ghostFixture(25.0000000002));
  assert.equal(l.best(key()).id, first.meta.id);
  await l.complete(ghostFixture(25.0000000001));
  assert.equal(l.best(key()).time, 25.0000000001);
  const bad = ghostFixture(10);
  bad.meta.stats.valid = false;
  assert.throws(() => l.complete(bad));
  bad.meta.stats.valid = true;
  bad.meta.stats.checkpoints--;
  assert.throws(() => l.complete(bad));
  const run = new TrialRun(createTrialCourse());
  run.countdown({});
  run.tickCountdown(3);
  run.interrupt("abandoned");
  assert.equal(l.best(key()).time, 25.0000000001);
});
test("v097 exact course/rules compatibility excludes all build, domain, level, physics and animation attributes", () => {
  const c = createTrialCourse(),
    a = trialCompatibility(c, {
      attributes: { speed: 1 },
      physics: { movement: 1 },
    });
  assert.equal(
    a,
    trialCompatibility(c, {
      attributes: { speed: 30 },
      domain: "sandbox-assisted",
      physics: { movement: 100 },
      rules: { other: 9 },
    }),
  );
  assert.equal(
    a,
    trialCompatibility(createTrialCourse({ ghost: false, diagnostics: true })),
  );
  for (const values of [
    { spacing: 15 },
    { poleCount: 12 },
    { contactPenalty: 2 },
    { missPenalty: 5 },
    { layout: "mixed" },
  ])
    assert.notEqual(a, trialCompatibility(createTrialCourse(values)));
  const edited = structuredClone(c);
  edited.gates[3].x += 0.1;
  assert.notEqual(a, trialCompatibility(edited));
  edited.gates.reverse();
  assert.notEqual(a, trialCompatibility(edited));
});
test("v097 latest and best have separate save actions and later PBs never mutate named snapshots", async () => {
  const l = await library();
  await l.complete(ghostFixture(25));
  const initial = l.best(key()),
    saved = await l.save(initial.id, "Permanent 25");
  const original = await l.exportSaved(saved);
  await l.complete(ghostFixture(28));
  const slow = await l.save(l.latest().id, "Slower latest");
  assert.equal(l.entry(slow).meta.time, 28);
  assert.equal(l.best(key()).time, 25);
  await l.complete(ghostFixture(22));
  await l.complete(ghostFixture(19));
  assert.equal(l.entry(saved).meta.time, 25);
  assert.equal(await l.exportSaved(saved), original);
  assert.equal(l.entry(slow).meta.time, 28);
  assert.equal(l.latest().time, 19);
});
test("v097 equal-time duplicate manual saves get unique IDs, rename changes only display name and deletion is isolated", async () => {
  const l = await library(),
    r = ghostFixture();
  await l.complete(r);
  const a = await l.save(r.meta.id, "A"),
    b = await l.save(r.meta.id, "B");
  assert.notEqual(a, b);
  const before = await l.recording(r.meta.id),
    reads = l.database.reads;
  await l.rename(a, "Renamed");
  assert.equal(l.database.reads, reads);
  assert.equal(l.entry(a).name, "Renamed");
  assert.equal(l.entry(b).name, "B");
  assert.deepEqual(await l.recording(r.meta.id), before);
  await l.delete(a);
  assert.equal(l.entry(a), null);
  assert.equal(l.entry(b).meta.id, r.meta.id);
  assert.equal(l.best(key()).time, 25);
});
test("v097 manual save and selection persist, background PBs never switch the selected racing opponent", async () => {
  const db = new MemoryGhostDatabase({ persistent: true }),
    l = await library({ database: db });
  await l.complete(ghostFixture(25));
  const id = await l.save(l.latest().id, "Chosen");
  await l.setMode("saved", id);
  const opponent = await l.opponent(key());
  await l.complete(ghostFixture(19));
  assert.equal((await l.opponent(key())).entryId, id);
  assert.equal(opponent.recording.meta.time, 25);
  const reload = await library({ database: db });
  assert.equal(reload.state.mode, "saved");
  assert.equal((await reload.opponent(key())).recording.meta.time, 25);
  assert.equal(reload.best(key()).time, 19);
  await reload.setMode("automatic");
  assert.equal((await reload.opponent(key())).recording.meta.time, 19);
});
test("v097 disabled hides only playback while recording, saving and automatic best replacement continue", async () => {
  const l = await library();
  await l.setMode("disabled");
  await l.complete(ghostFixture(25));
  await l.complete(ghostFixture(22));
  assert.equal(await l.opponent(key()), null);
  assert.equal(l.latest().time, 22);
  const id = await l.save(l.latest().id, "Hidden but saved");
  assert.ok(l.entry(id));
  await l.setMode("automatic");
  assert.equal((await l.opponent(key())).recording.meta.time, 22);
});
test("v097 incompatible and deleted selections fall back safely without deleting other saves or course bests", async () => {
  const l = await library();
  await l.complete(ghostFixture(25));
  const id = await l.save(l.latest().id, "Wide");
  await l.setMode("saved", id);
  const other = ghostFixture(30, { course: { spacing: 18 } });
  await l.complete(other);
  assert.equal(
    (await l.opponent(other.meta.signature)).recording.meta.time,
    30,
  );
  assert.equal(l.state.mode, "automatic");
  assert.ok(l.entry(id));
  await l.setMode("saved", id);
  await l.delete(id);
  assert.equal(l.state.mode, "automatic");
  assert.equal((await l.opponent(key())).recording.meta.time, 25);
  assert.equal(l.best(other.meta.signature).time, 30);
});
test("v097 retries wait for pending atomic completion and race the new personal best without menu interaction", async () => {
  const db = new MemoryGhostDatabase({ persistent: true }),
    l = await library({ database: db });
  await l.complete(ghostFixture(25));
  let release;
  const gate = new Promise((r) => (release = r)),
    commit = db.commit.bind(db);
  db.commit = async (c) => {
    await gate;
    return commit(c);
  };
  const writing = l.complete(ghostFixture(19));
  let selected = false;
  const retry = l.opponent(key()).then((v) => {
    selected = v;
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(selected, false);
  release();
  await writing;
  await retry;
  assert.equal(selected.recording.meta.time, 19);
});
test("v097 all 50 saved slots retain data at capacity; extra save/import fails without eviction", async () => {
  const l = await library(),
    r = ghostFixture();
  await l.complete(r);
  const ids = [];
  for (let i = 0; i < 50; i++) ids.push(await l.save(r.meta.id, "Save " + i));
  assert.equal(l.usage().count, 50);
  assert.equal(
    l.database.headers.size,
    1,
    "Identical immutable data is shared",
  );
  await assert.rejects(l.save(r.meta.id, "51"), /full/);
  await assert.rejects(l.import(exportGhost(r)), /full/);
  for (const id of ids) assert.ok(l.entry(id));
  await l.delete(ids[12]);
  assert.ok(await l.save(r.meta.id, "Replacement"));
  assert.equal(l.usage().count, 50);
});
test("v097 storage budget includes automatic/latest data; full budget never silently deletes saved or automatic ghosts", async () => {
  const l = await library({ budget: 48000 });
  let full = false;
  const ids = [];
  for (let i = 0; i < 30; i++) {
    try {
      await l.complete(
        ghostFixture(25 - i / 100, {
          course: { spacing: 8 + (i % 15), lateralOffset: 2 + (i % 7) * 0.5 },
        }),
      );
      ids.push(await l.save(l.latest().id, "Keep " + i));
    } catch (e) {
      assert.match(e.message, /budget/);
      full = true;
      break;
    }
  }
  assert.ok(full);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.ok(l.entry(id));
  assert.ok(l.usage().bytes <= l.usage().budget);
});
test("v097 quota/interrupted writes preserve best/latest and saved data; a completed failed write can be exported/retried", async () => {
  const db = new MemoryGhostDatabase({ persistent: true }),
    l = await library({ database: db });
  await l.complete(ghostFixture(25));
  const id = await l.save(l.latest().id, "Protected");
  db.failNext = Error("quota write failed");
  const fast = ghostFixture(19);
  await assert.rejects(l.complete(fast), /quota/);
  const reload = await library({ database: db });
  assert.equal(reload.best(key()).time, 25);
  assert.equal(reload.latest().time, 25);
  assert.ok(reload.entry(id));
  assert.equal(l.latest().time, 19);
  assert.ok(await l.exportRecording(fast.meta.id));
  await l.save(fast.meta.id, "Recovered");
  assert.equal((await library({ database: db })).best(key()).time, 19);
});
test("v097 denied IndexedDB falls back explicitly to a session-only library without touching character/local settings", async () => {
  const l = new GhostLibrary({ database: new IndexedGhostDatabase(null) });
  await l.ready;
  assert.equal(l.database.persistent, false);
  await l.complete(ghostFixture());
  assert.ok(l.best(key()));
  assert.match(l.message, /Session/);
});
test("v097 stale-tab writes reload the catalog rather than overwriting another tab’s saves or better best", async () => {
  const db = new MemoryGhostDatabase({ persistent: true }),
    a = await library({ database: db }),
    b = await library({ database: db });
  await a.complete(ghostFixture(19));
  await b.complete(ghostFixture(25));
  assert.equal(b.best(key()).time, 19);
  assert.equal(b.latest().time, 25);
});
test("v097 metadata-only library operations never load all trajectories", async () => {
  const l = await library();
  await l.complete(ghostFixture());
  for (let i = 0; i < 30; i++) await l.save(l.latest().id, "Ghost " + i);
  assert.equal(l.database.reads, 0);
  l.list({ sort: "time" });
  l.list({ sort: "course" });
  l.usage();
  assert.equal(l.database.reads, 0);
  await l.opponent(key());
  assert.equal(l.database.reads, 1);
});
test("v097 portable export/import round trips full-precision trajectory, poses, build, timing and original settings across libraries", async () => {
  const a = await library(),
    r = ghostFixture(25.123456789);
  await a.complete(r);
  const saved = await a.save(r.meta.id, "Friend <b>name</b>");
  const text = await a.exportSaved(saved),
    b = await library();
  const id = await b.import(text),
    entry = b.entry(id),
    loaded = await b.recording(entry.recordingId);
  assert.equal(entry.origin, "imported");
  assert.equal(entry.name, "Friend <b>name</b>");
  assert.equal(loaded.meta.time, r.meta.time);
  assert.equal(b.best(key()), null);
  assert.equal(b.latest(), null);
  assert.deepEqual(loaded.data, r.data);
  assert.deepEqual(loaded.meta.build, r.meta.build);
  assert.deepEqual(loaded.meta.settings, r.meta.settings);
  assert.deepEqual(loaded.meta.checkpointTimes, r.meta.checkpointTimes);
  assert.equal(await a.exportSaved(saved), text);
  assert.match(ghostFilename(r.meta, "Name / .. ?"), /\.kinetic-ghost\.json$/);
});
test("v097 duplicate/conflicting import IDs never overwrite originals, personal bests, settings or other imports", async () => {
  const l = await library(),
    r = ghostFixture();
  await l.complete(r);
  const text = exportGhost(r),
    a = await l.import(text),
    b = await l.import(text);
  assert.notEqual(a, b);
  assert.notEqual(l.entry(a).recordingId, r.meta.id);
  assert.notEqual(l.entry(a).recordingId, l.entry(b).recordingId);
  assert.equal(l.best(key()).id, r.meta.id);
  assert.deepEqual((await l.recording(r.meta.id)).data, r.data);
  assert.equal(l.entry(a).origin, "imported");
  assert.equal(l.state.mode, "automatic");
});
test("v097 malformed, oversized, non-finite, out-of-order and unsupported imports are rejected before library mutation", async () => {
  const l = await library(),
    r = ghostFixture(),
    raw = JSON.parse(exportGhost(r));
  const bad = [
    () => "{",
    () => JSON.stringify({ ...raw, version: 999 }),
    () => JSON.stringify({ ...raw, meta: { ...raw.meta, signature: "fake" } }),
    () =>
      JSON.stringify({ ...raw, data: { ...raw.data, track: "not-base64" } }),
    () =>
      JSON.stringify({ ...raw, meta: { ...raw.meta, checkpointTimes: [999] } }),
  ];
  for (const edit of bad) assert.throws(() => l.import(edit()));
  assert.throws(
    () => l.import(exportGhost(r), GHOST_LIMITS.file + 1),
    /24 MiB/,
  );
  const corrupt = structuredClone(r);
  corrupt.data.track[9] = 0;
  assert.throws(() => exportGhost(corrupt), /Unordered/);
  corrupt.data.track[9] = r.data.track[9];
  corrupt.data.track[2] = Infinity;
  assert.throws(() => exportGhost(corrupt), /trajectory/);
  const unsafe = JSON.parse(exportGhost(r));
  unsafe.meta.build = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.throws(() => l.import(JSON.stringify(unsafe)), /Unsafe/);
  assert.equal({}.polluted, undefined);
  assert.equal(l.saved.size, 0);
});
test("v097 incompatible valid imports remain inspectable/exportable and course restoration never applies character settings", async () => {
  const l = await library(),
    r = ghostFixture(30, { course: { layout: "tight", spacing: 17 } }),
    id = await l.import(exportGhost(r));
  assert.equal(l.entry(id).meta.signature, r.meta.signature);
  assert.ok(canRestoreCourse(r.meta));
  assert.equal(l.list({ signature: key() }).length, 0);
  assert.equal(l.list().length, 1);
  assert.ok(await l.exportSaved(id));
});
test("v097 reset automatic best protects latest and all independent saved ghosts", async () => {
  const l = await library();
  await l.complete(ghostFixture());
  const id = await l.save(l.latest().id, "Permanent");
  await l.resetBest(key());
  assert.equal(l.best(key()), null);
  assert.equal(l.latest().time, 25);
  assert.equal(l.entry(id).meta.time, 25);
});
test("v097 recording captures the actual acrobatic hierarchy; playback is independent of physics and holds the finish", () => {
  const rig = new Stickman(),
    animator = new CharacterAnimator(rig),
    presenter = new AcrobaticPresenter(rig, animator),
    course = createTrialCourse(),
    rec = new GhostRecorder(
      course,
      { attributes: { speed: 10 } },
      { running: { cadence: 3 } },
    ),
    expected = [];
  for (let i = 0; i < 3; i++) {
    rig.root.position.set(i * 300, i * 50, 110 + i * 80);
    rig.root.rotation.y = i * 0.7;
    presenter.pivot.rotation.x = i * Math.PI;
    rig.joints.leftHip.rotation.x = i * 0.8;
    rig.joints.rightShoulder.rotation.z = i * 0.5;
    rec.point(i, rig.root.position, rig.root.quaternion, 100, true);
    rec.pose(i, rig, i ? 130 : 1);
    expected.push(
      GHOST_JOINTS.map((k) =>
        rig.joints[k].getWorldPosition(new Vector3()).clone(),
      ),
    );
  }
  const result = {
      valid: true,
      elapsed: 2,
      score: 2,
      penalty: 0,
      contacts: 0,
      missed: 0,
      checkpoints: course.gates.length,
      total: course.gates.length,
      averageGroundSpeed: 100,
      peakSpeed: 100,
      segments: [],
      checkpointTimes: course.gates.map(
        (_, i) => (2 * (i + 1)) / (course.gates.length + 1),
      ),
      date: new Date().toISOString(),
    },
    r = rec.finish(result),
    ghost = new Stickman(),
    playback = new GhostPlayback(ghost),
    unchanged = rig.root.position.clone();
  playback.set(r);
  for (let i = 0; i < 3; i++) {
    playback.sample(i);
    for (let j = 0; j < GHOST_JOINTS.length; j++)
      assert.ok(
        ghost.joints[GHOST_JOINTS[j]]
          .getWorldPosition(new Vector3())
          .distanceTo(expected[i][j]) < 1e-5,
      );
  }
  playback.sample(100);
  assert.equal(playback.finished, true);
  assert.deepEqual(ghost.root.position.toArray(), [600, 100, 270]);
  assert.deepEqual(rig.root.position, unchanged);
  playback.set(r);
  playback.sample(0);
  assert.equal(playback.finished, false);
  assert.deepEqual(ghost.root.position.toArray(), [0, 0, 110]);
});
test("v097 playback interpolation and finish hold are consistent at 30/60/144 Hz without accumulating drift", () => {
  const r = ghostFixture(2);
  for (const hz of [30, 60, 144]) {
    const ghost = new Stickman(),
      playback = new GhostPlayback(ghost);
    playback.set(r);
    for (let i = 0; i <= hz * 4; i++) {
      playback.sample(i / hz);
      assert.ok(ghost.root.position.toArray().every(Number.isFinite));
      assert.ok(Math.abs(ghost.root.quaternion.length() - 1) < 1e-6);
    }
    assert.equal(playback.time, 2);
    assert.equal(playback.finished, true);
    assert.equal(ghost.root.position.z, r.meta.course.finish.z);
  }
});
test("v097 high-speed substep turns are retained instead of being reduced to the old 10 Hz ghost path", () => {
  const rec = new GhostRecorder(createTrialCourse(), {}, {}),
    q = new Quaternion();
  for (let i = 0; i < 100; i++)
    rec.point(
      i / 1000,
      new Vector3(i < 50 ? i : 50, 0, i < 50 ? 0 : i - 50),
      q,
      1000,
    );
  assert.ok(rec.count > 95);
  assert.equal(rec.track[49 * 9 + 1], 49);
  assert.equal(rec.track[51 * 9 + 3], 1);
});
test("v097 original run metadata is snapshotted before later character/animation settings edits", () => {
  const c = createTrialCourse(),
    build = { attributes: { speed: 10 } },
    settings = { running: { cadence: 2 } },
    rec = new GhostRecorder(c, build, settings);
  build.attributes.speed = 20;
  settings.running.cadence = 8;
  assert.equal(rec.build.attributes.speed, 10);
  assert.equal(rec.settings.running.cadence, 2);
});
test("v097 legacy migration protects all usable build-specific ghosts and preserves historical times without fabricating trajectories", async () => {
  const s = memory(),
    c = createTrialCourse(),
    r = ghostFixture(),
    result = {
      ...r.meta.stats,
      build: { attributes: { speed: 1 } },
      course: { id: c.id, version: 1, settings: c.settings },
      date: r.meta.date,
    };
  const oldKey = JSON.stringify({
      version: 1,
      course: { version: 1, id: c.id, settings: c.settings },
      attributes: { speed: 1 },
    }),
    oldRows = [
      {
        key: oldKey,
        result,
        replay: Array.from({ length: r.data.track.length / 9 }, (_, i) => [
          ...r.data.track.slice(i * 9, i * 9 + 9),
        ]),
      },
      {
        key: oldKey + "-missing",
        result: { ...result, score: 27, elapsed: 27 },
        replay: [],
      },
    ];
  s.setItem(
    TRIAL_RECORDS_KEY,
    JSON.stringify({ version: 1, records: oldRows, history: [] }),
  );
  const legacy = new TrialRecords(s),
    db = new MemoryGhostDatabase({ persistent: true }),
    l = await library({ database: db, legacy });
  assert.equal(l.saved.size, 1);
  assert.equal(l.best(key()).time, 25);
  assert.equal(l.state.historical.length, 1);
  assert.equal(l.state.historical[0].time, 27);
  const before = s.getItem(TRIAL_RECORDS_KEY),
    reload = await library({ database: db, legacy });
  assert.equal(reload.saved.size, 1);
  assert.equal(reload.state.historical.length, 1);
  assert.equal(s.getItem(TRIAL_RECORDS_KEY), before);
});
test("v097 failed migration leaves old storage recoverable and retries without duplicate ghosts", async () => {
  const s = memory(),
    c = createTrialCourse(),
    r = ghostFixture(),
    result = {
      ...r.meta.stats,
      course: { id: c.id, version: 1, settings: c.settings },
      date: r.meta.date,
    },
    rows = [
      {
        key: "old",
        result,
        replay: Array.from({ length: r.data.track.length / 9 }, (_, i) => [
          ...r.data.track.slice(i * 9, i * 9 + 9),
        ]),
      },
    ];
  s.setItem(
    TRIAL_RECORDS_KEY,
    JSON.stringify({ version: 1, records: rows, history: [] }),
  );
  const before = s.getItem(TRIAL_RECORDS_KEY),
    db = new MemoryGhostDatabase({ persistent: true });
  db.failNext = Error("interrupted migration");
  const l = await library({ database: db, legacy: new TrialRecords(s) });
  assert.equal(l.saved.size, 0);
  assert.equal(s.getItem(TRIAL_RECORDS_KEY), before);
  assert.match(l.error, /retained/);
  const retry = await library({ database: db, legacy: new TrialRecords(s) });
  assert.equal(retry.saved.size, 1);
  assert.equal(retry.best(key()).time, 25);
});
test("v097 opening a menu preserves active trial velocity, attachments and animation state instead of clearing movement", () => {
  const velocity = new Vector3(300, -5, 0);
  let stopped = 0,
    resets = 0;
  const fake = {
    trials: { active: true, positioning: false, run: { state: "running" } },
    input: {
      reset() {
        resets++;
      },
    },
    controller: {
      stop() {
        stopped++;
      },
      velocity,
    },
    combat: { reset() {} },
    attackScheduler: { reset() {} },
    accumulator: 1,
    lastTime: 5,
  };
  Game.prototype.clearMotion.call(fake);
  assert.equal(stopped, 0);
  assert.equal(resets, 1);
  assert.deepEqual(velocity, new Vector3(300, -5, 0));
  assert.equal(fake.accumulator, 0);
  assert.equal(fake.lastTime, null);
});

test("v097 the initial asynchronous catalog is safe to render before IndexedDB has opened", async () => {
  const l = new GhostLibrary({ database: new MemoryGhostDatabase() });
  assert.equal(l.best(key()), null);
  assert.equal(l.latest(), null);
  assert.deepEqual(l.list(), []);
  assert.equal(l.usage().count, 0);
  await l.ready;
});

test("v097 imported trajectories must physically meet their course start, finish and declared checkpoint times", () => {
  const r = ghostFixture(),
    bad = structuredClone(r);
  bad.data.track[9 + 1] += 20;
  assert.throws(() => importGhost(exportGhost(bad)), /checkpoint|velocity/);
  const finish = structuredClone(r);
  finish.data.track[finish.data.track.length - 6] -= 4;
  assert.throws(() => importGhost(exportGhost(finish)), /start\/finish/);
});
test("v097 corrupted metadata or missing data never deletes saved ghosts or poisons subsequent best replacement", async () => {
  const db = new MemoryGhostDatabase({ persistent: true }),
    l = await library({ database: db });
  await l.complete(ghostFixture());
  const saved = await l.save(l.latest().id, "Keep even if corrupt"),
    id = l.latest().id;
  db.data.delete(id);
  const broken = await library({ database: db });
  await broken.setMode("saved", saved);
  assert.equal(await broken.opponent(key()), null);
  assert.ok(broken.entry(saved));
  assert.equal(db.saved.size, 1);
  const fresh = ghostFixture(19);
  await broken.complete(fresh);
  assert.equal(broken.best(key()).time, 19);
  assert.ok(broken.entry(saved));
});
test("v097 unsupported persistent catalog version is retained while session-only play remains available", async () => {
  const db = new MemoryGhostDatabase({ persistent: true });
  db.state.version = 99;
  const l = await library({ database: db });
  assert.equal(l.database.persistent, false);
  assert.equal(db.state.version, 99);
  await l.complete(ghostFixture());
  assert.ok(l.best(key()));
});

test("v097 new summary writes leave the entire legacy ghost archive byte-for-byte untouched", () => {
  const s = memory(),
    original = JSON.stringify({ version: 1, records: [], history: [] });
  s.setItem(TRIAL_RECORDS_KEY, original);
  const records = new TrialRecords(s, { storeReplays: false });
  records.add("new-course", { valid: true, elapsed: 1, score: 1 }, []);
  assert.equal(s.getItem(TRIAL_RECORDS_KEY), original);
  assert.ok(s.getItem("kinetic.agility-trials.summaries.v2"));
  assert.equal(new TrialRecords(s, { storeReplays: false }).history.length, 1);
});
test("v097 deleting an imported-only opponent disables playback when no local best exists; explicit deselection clears the saved ID", async () => {
  const l = await library(),
    id = await l.import(exportGhost(ghostFixture()));
  await l.setMode("saved", id);
  await l.delete(id);
  assert.equal(l.state.mode, "disabled");
  assert.equal(await l.opponent(key()), null);
  const another = await l.import(exportGhost(ghostFixture()));
  await l.setMode("saved", another);
  await l.setMode("automatic", null);
  assert.equal(l.state.selectedId, null);
  assert.equal(l.state.mode, "automatic");
  assert.ok(l.entry(another));
});

test("v097 same movement settings and cosmetic/combat-only edits do not invalidate an active attempt", async () => {
  const { AgilityTrials } = await import("../src/trials/AgilityTrials.js");
  const previous = {
    movement: { speed: 5 },
    rotation: { duration: 1 },
    climbSpeed: 3,
    descentSpeed: 2,
    strength: 1,
  };
  let interrupted = 0;
  const t = {
    active: true,
    positioning: false,
    interrupt() {
      interrupted++;
    },
  };
  AgilityTrials.prototype.configurationChanged.call(
    t,
    { ...previous, strength: 100 },
    previous,
  );
  assert.equal(interrupted, 0);
  AgilityTrials.prototype.configurationChanged.call(
    t,
    { ...previous, movement: { speed: 20 } },
    previous,
  );
  assert.equal(interrupted, 1);
});
test("v097 malicious deeply nested file metadata is rejected before JSON parsing can exhaust the renderer", () => {
  assert.throws(
    () => importGhost("[".repeat(20000) + "0" + "]".repeat(20000)),
    /nesting/,
  );
  assert.throws(
    () => importGhost(exportGhost(ghostFixture()), NaN),
    /file size/,
  );
});

test("v097 unknown legacy course versions retain historical times and leave their raw archive intact", async () => {
  const s = memory(),
    r = ghostFixture(),
    result = {
      ...r.meta.stats,
      course: { id: "future-course", version: 99, settings: {} },
    };
  const replay = Array.from({ length: r.data.track.length / 9 }, (_, i) => [
      ...r.data.track.slice(i * 9, i * 9 + 9),
    ]),
    original = JSON.stringify({
      version: 1,
      records: [{ key: "unknown", result, replay }],
      history: [],
    });
  s.setItem(TRIAL_RECORDS_KEY, original);
  const l = await library({
    legacy: new TrialRecords(s, { storeReplays: false }),
  });
  assert.equal(l.saved.size, 0);
  assert.equal(l.state.historical[0].time, 25);
  assert.match(l.state.historical[0].reason, /unsupported/);
  assert.equal(s.getItem(TRIAL_RECORDS_KEY), original);
});
test("v097 manual save exports distinguish entry identity while preserving shared immutable performance identity", async () => {
  const l = await library(),
    r = ghostFixture();
  await l.complete(r);
  const a = await l.save(r.meta.id, "A"),
    b = await l.save(r.meta.id, "B"),
    x = JSON.parse(await l.exportSaved(a)),
    y = JSON.parse(await l.exportSaved(b));
  assert.equal(x.meta.id, y.meta.id);
  assert.notEqual(x.meta.libraryEntryId, y.meta.libraryEntryId);
  assert.equal(x.meta.libraryEntryId, a);
  assert.equal(y.meta.libraryEntryId, b);
  assert.deepEqual(x.data, y.data);
});

test("v097 a real collision-resolved mixed course records jumps, rooftop parkour, braking and exact checkpoint trajectories", async () => {
  const { driveTrial } = await import("./trial-driving.mjs"),
    { BodyRotation } = await import("../src/movement/BodyRotation.js"),
    { CombatController } = await import("../src/combat/CombatController.js");
  const rig = new Stickman(),
    animator = new CharacterAnimator(rig),
    presenter = new AcrobaticPresenter(rig, animator),
    rotation = new BodyRotation(),
    combat = new CombatController();
  let rec,
    clock = 0,
    flags = 0;
  const result = driveTrial(
    "mixed",
    { movement: 5, groundAcceleration: 5, agility: 8, brakingStrength: 5 },
    {},
    {
      root: rig.root,
      ready(run, c) {
        rec = new GhostRecorder(
          run.course,
          { attributes: { agility: 8 }, physics: { movement: 5 } },
          { running: animator.locomotion.settings },
        );
        run.recorder = rec;
        run.legacySamples = false;
      },
      step(run, c, dt, input) {
        if (!["running", "finished"].includes(run.state)) return;
        const state =
          (c.jump.canActOnGround ? 1 : 2) |
          (c.parkour?.attached ? 4 : 0) |
          (input.braking ? 16 : 0);
        flags |= state;
        clock += dt;
        if (clock < 1 / 60 && run.state !== "finished") return;
        clock = 0;
        if (!rec.poseCount) rec.pose(0, rig, state);
        rotation.update(1 / 60, c, input, 0);
        presenter.begin(combat, c);
        animator.update(1 / 60, {
          speed: c.speed,
          jump: c.jump,
          movement: c,
          parkour: c.parkour,
          rotation,
          combat,
        });
        presenter.apply(1 / 60, rotation, combat, c);
        rec.pose(run.elapsed, rig, state, run.state === "finished");
      },
    },
  );
  assert.equal(
    result.run.state,
    "finished",
    JSON.stringify({
      state: result.run.state,
      pos: result.c.root.position.toArray(),
      index: result.run.index,
    }),
  );
  assert.equal(result.run.result.valid, true);
  assert.ok(flags & 2, "Actual jump");
  assert.ok(flags & 4, "Actual rooftop traversal");
  assert.ok(flags & 16, "Actual braking");
  const r = rec.finish(result.run.result),
    roundtrip = importGhost(exportGhost(r));
  assert.deepEqual(roundtrip.data, r.data);
  assert.equal(roundtrip.meta.checkpointTimes.length, 20);
  assert.ok(r.meta.stats.averageVelocity > 0);
});

test("v097 loading unrelated sandbox configuration preserves the saved racing mode and selected opponent", async () => {
  const { AgilityTrials } = await import("../src/trials/AgilityTrials.js"),
    course = createTrialCourse();
  let selections = 0;
  const t = {
    settings: course.settings,
    course,
    ghosts: { state: { mode: "saved", selectedId: "protected" } },
    setRacingMode() {
      selections++;
    },
    storage: memory(),
  };
  AgilityTrials.prototype.configure.call(
    t,
    { ...course.settings, ghost: false },
    { preserveGhostMode: true },
  );
  assert.equal(selections, 0);
  assert.equal(t.settings.ghost, true);
  assert.equal(t.ghosts.state.selectedId, "protected");
});

test("v097 retry rewinds the hidden ghost and a legacy trajectory never inherits another recording’s final pose", () => {
  const rig = new Stickman(),
    playback = new GhostPlayback(rig),
    r = ghostFixture();
  r.data.poses[POSE_STRIDE + 5] = 0.5;
  playback.set(r);
  playback.sample(100);
  assert.equal(rig.joints.hips.position.y, 0.5);
  playback.set(r);
  assert.equal(playback.time, 0);
  assert.equal(rig.root.position.z, r.meta.course.start.z);
  assert.equal(rig.root.visible, false);
  const legacy = structuredClone(r);
  legacy.meta.origin = "legacy";
  legacy.meta.legacyTiming = true;
  legacy.data.poseTimes = new Float64Array();
  legacy.data.poses = new Float32Array();
  legacy.data.states = new Uint16Array();
  legacy.meta.byteLength = dataBytes(legacy.data);
  playback.set(legacy);
  playback.sample(1);
  assert.ok(Math.abs(rig.joints.hips.position.y - 0.97) < 1e-6);
});

test("v097 Save Latest immediately after finishing waits for the new recording, never saves the previous latest", async () => {
  const db = new MemoryGhostDatabase({ persistent: true }),
    l = await library({ database: db });
  await l.complete(ghostFixture(25));
  let release;
  const gate = new Promise((r) => (release = r)),
    commit = db.commit.bind(db);
  db.commit = async (c) => {
    await gate;
    return commit(c);
  };
  const current = ghostFixture(28),
    writing = l.complete(current);
  assert.equal(l.latest().id, current.meta.id);
  const saved = l.save(l.latest().id, "Immediately saved slower latest");
  const direct = await l.exportRecording(current.meta.id);
  assert.equal(importGhost(direct).meta.time, 28);
  release();
  await writing;
  const id = await saved;
  assert.equal(l.entry(id).meta.time, 28);
  assert.equal(l.best(key()).time, 25);
  assert.equal(l.pendingLatest, null);
});

test("v097 retry sees a newer durable best written by another tab, even without a local settings write", async () => {
  const db = new MemoryGhostDatabase({ persistent: true }),
    a = await library({ database: db }),
    b = await library({ database: db });
  await a.complete(ghostFixture(25));
  assert.equal((await b.opponent(key())).recording.meta.time, 25);
  await a.complete(ghostFixture(19));
  assert.equal((await b.opponent(key())).recording.meta.time, 19);
});
test("v097 stale playback failure cannot override a newer explicit manual mode choice", async () => {
  const l = await library();
  await l.complete(ghostFixture());
  const id = await l.save(l.latest().id, "Chosen");
  await l.setMode("saved", id);
  let release, started;
  const gate = new Promise((r) => (release = r)),
    reading = new Promise((r) => (started = r));
  l.database.read = async () => {
    started();
    await gate;
    throw Error("stale read");
  };
  const selecting = l.opponent(key());
  await reading;
  await l.setMode("disabled");
  release();
  assert.equal(await selecting, null);
  assert.equal(l.state.mode, "disabled");
  assert.ok(l.entry(id));
});
test("v097 changing course while retry storage is loading cannot start a mismatched ghost/course attempt", async () => {
  const { AgilityTrials } = await import("../src/trials/AgilityTrials.js");
  let release,
    resets = 0;
  const gate = new Promise((r) => (release = r));
  const t = {
    active: true,
    starting: false,
    course: createTrialCourse(),
    ghosts: { settled: () => gate },
    refreshOpponent: async () => {},
    resetPosition() {
      resets++;
    },
  };
  const starting = AgilityTrials.prototype.start.call(t);
  t.course = createTrialCourse({ layout: "tight" });
  release();
  await starting;
  assert.equal(resets, 0);
  assert.equal(t.starting, false);
});

test("v097 the completion API itself prevents an imported performance from becoming a local best or latest", async () => {
  const l = await library(),
    imported = importGhost(exportGhost(ghostFixture()));
  assert.throws(() => l.complete(imported), /local completed/);
  assert.equal(l.best(key()), null);
  assert.equal(l.latest(), null);
});

test("v097 an adaptive trajectory retains measured speed peaks through a short burst and collision stop", () => {
  const rec = new GhostRecorder(createTrialCourse(), {}, {}),
    q = new Quaternion();
  rec.point(0, new Vector3(0, 0, 110), q, 0);
  rec.point(0.001, new Vector3(0.3, 0, 110), q, 300);
  rec.point(0.009, new Vector3(0.3, 0, 110), q, 0);
  assert.equal(rec.count, 2);
  assert.equal(rec.track[17], 300);
  assert.ok(Math.abs(rec.track[10] - 0.3) < 1e-12);
});
