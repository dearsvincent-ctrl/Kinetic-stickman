import { createTrialCourse } from "../TrialCourse.js";
import { TRIAL_LAYOUTS, TRIAL_PARAMETERS } from "../TrialSettings.js";
import {
  courseDescriptor,
  descriptorSignature,
  COMPATIBILITY_VERSION,
} from "../TrialCompatibility.js";
import {
  clone,
  GHOST_VERSION,
  dataBytes,
  validateRecording,
} from "./GhostFormat.js";
function oldCourse(record) {
  if (record.result?.course) return record.result.course;
  try {
    return JSON.parse(record.key.replace(/:undefined(?=[,}])/g, ":null"))
      .course;
  } catch {
    return null;
  }
}
/** Preserve every usable legacy PB as an independent protected library entry.
 * Missing trajectories stay explicitly historical; no synthetic replay is made. */
export async function migrateLegacyGhosts(library, legacy) {
  if (library.state.migrations.includes("legacy-v1-complete")) return;
  const rows = legacy.legacyRecords ?? legacy.records;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i],
      old = oldCourse(row);
    const legacyId =
      "legacy-v1-" +
      descriptorSignature({
        index: i,
        key: row.key,
        time: row.result.score,
        date: row.result.date ?? null,
      }).split(":", 1)[0];
    if (library.state.migrations.includes(legacyId)) continue;
    const supported =
      old?.version === 1 &&
      Object.hasOwn(TRIAL_LAYOUTS, old.id) &&
      TRIAL_PARAMETERS.every((p) => Number.isFinite(old.settings?.[p.id]));
    if (!supported) {
      const state = clone(library.state);
      state.migrations.push(legacyId);
      state.historical ??= [];
      state.historical.push({
        id: legacyId,
        signature: null,
        courseName: String(old?.id ?? "Legacy course").slice(0, 120),
        time: row.result.score,
        date: row.result.date ?? "Unknown original date",
        reason:
          "Historical time only · unsupported/missing original course; legacy archive retained",
      });
      await library.write({ state });
      continue;
    }
    const course = createTrialCourse({ ...old.settings, layout: old.id }),
      descriptor = courseDescriptor(course),
      signature = descriptorSignature(descriptor);
    const id = legacyId;
    if (library.state.migrations.includes(id)) continue;
    const state = clone(library.state);
    state.migrations.push(id);
    const r = {
      valid: true,
      elapsed: row.result.elapsed,
      score: row.result.score,
      penalty: row.result.penalty ?? 0,
      contacts: row.result.contacts ?? 0,
      missed: row.result.missed ?? 0,
      checkpoints: course.gates.length,
      total: course.gates.length,
      averageGroundSpeed: row.result.averageGroundSpeed ?? 0,
      peakSpeed: row.result.peakSpeed ?? 0,
      segments: row.result.segments ?? [],
    };
    const data = {
      track: new Float64Array((row.replay ?? []).flat()),
      poseTimes: new Float64Array(),
      poses: new Float32Array(),
      states: new Uint16Array(),
    };
    const meta = {
      id,
      name: `Legacy ${course.name} · ${r.score.toFixed(3)}s`,
      formatVersion: GHOST_VERSION,
      compatibilityVersion: COMPATIBILITY_VERSION,
      skeleton: "stickman-v1",
      origin: "legacy",
      course: descriptor,
      courseName: course.name,
      signature,
      time: r.score,
      duration: r.elapsed,
      date: row.result.date ?? "1970-01-01T00:00:00.000Z",
      legacyDateUnknown: !row.result.date,
      legacyTiming: true,
      checkpointTimes: [],
      stats: r,
      build: clone(row.result.build ?? {}),
      settings: { legacy: true },
      byteLength: dataBytes(data),
    };
    let usable = true;
    try {
      validateRecording({ meta, data });
    } catch {
      usable = false;
    }
    if (usable) {
      const best = library.best(signature),
        latest = library.headers.get(state.latest);
      if (!best || meta.time < best.time) state.bests[signature] = id;
      if (!latest || Date.parse(meta.date) >= Date.parse(latest.date))
        state.latest = id;
      await library.write({
        state,
        recording: { meta, data },
        savedPuts: [
          {
            id: "saved-" + id,
            recordingId: id,
            name: meta.name,
            savedAt: meta.date,
            origin: "legacy",
          },
        ],
      });
    } else {
      state.historical ??= [];
      state.historical.push({
        id,
        signature,
        courseName: course.name,
        time: r.score,
        date: meta.date,
        reason: "Historical time only · no complete usable trajectory",
        build: clone(row.result.build ?? {}),
      });
      await library.write({ state });
    }
  }
  const state = clone(library.state);
  state.migrations.push("legacy-v1-complete");
  if (legacy.ghostPreference === false) state.mode = "disabled";
  await library.write({ state });
}
