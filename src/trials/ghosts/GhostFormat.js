import {
  createTrialCourse,
  validateTrialCourse,
  COURSE_VERSION,
  inGate,
} from "../TrialCourse.js";
import {
  courseDescriptor,
  descriptorSignature,
  stableKey,
  COMPATIBILITY_VERSION,
} from "../TrialCompatibility.js";
export const GHOST_FORMAT = "kinetic-stickman-ghost";
export const GHOST_VERSION = 1;
export const GHOST_LIMITS = Object.freeze({
  saved: 50,
  budget: 64 * 1024 * 1024,
  recording: 16 * 1024 * 1024,
  file: 24 * 1024 * 1024,
  metadata: 256 * 1024,
  samples: 200000,
  poses: 60000,
  duration: 3600,
});
export const GHOST_JOINTS = Object.freeze([
  "hips",
  "spine",
  "neck",
  "head",
  "leftShoulder",
  "leftElbow",
  "leftHand",
  "leftHip",
  "leftKnee",
  "leftAnkle",
  "rightShoulder",
  "rightElbow",
  "rightHand",
  "rightHip",
  "rightKnee",
  "rightAnkle",
]);
// Root quaternion + root-relative hip position + each joint's local quaternion.
export const POSE_STRIDE = 4 + 3 + GHOST_JOINTS.length * 4;
export const TRACK_STRIDE = 9;
export const clone = (value) => JSON.parse(JSON.stringify(value));
let serial = 0;
export const ghostId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `ghost-${Date.now().toString(36)}-${(++serial).toString(36)}-${Math.random().toString(36).slice(2)}`;
export const ghostName = (v) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 80) || "Untitled ghost";
export const bytesOf = (v) =>
  new TextEncoder().encode(JSON.stringify(v)).byteLength;
export const dataBytes = (d) =>
  d.track.byteLength +
  d.poseTimes.byteLength +
  d.poses.byteLength +
  d.states.byteLength;
const fail = (message) => {
  throw Error(message);
};
function finite(v, lo, hi, label) {
  if (!Number.isFinite(v) || v < lo || v > hi) fail("Invalid " + label);
}
function safeMetadata(value, depth = 0, count = { n: 0 }) {
  if (++count.n > 25000 || depth > 18) fail("Metadata is too complex");
  if (typeof value === "number" && !Number.isFinite(value))
    fail("Non-finite metadata");
  if (value && typeof value === "object") {
    if (Array.isArray(value) && value.length > 2048)
      fail("Oversized metadata array");
    for (const [k, v] of Object.entries(value)) {
      if (["__proto__", "constructor", "prototype"].includes(k))
        fail("Unsafe metadata key");
      safeMetadata(v, depth + 1, count);
    }
  }
}
export function validateHeader(meta) {
  if (
    !meta ||
    typeof meta !== "object" ||
    bytesOf(meta) > GHOST_LIMITS.metadata
  )
    fail("Missing or oversized recording metadata");
  safeMetadata(meta);
  if (
    meta.formatVersion !== GHOST_VERSION ||
    meta.compatibilityVersion !== COMPATIBILITY_VERSION ||
    meta.skeleton !== "stickman-v1"
  )
    fail("Unsupported ghost version or skeleton");
  if (typeof meta.id !== "string" || meta.id.length < 1 || meta.id.length > 160)
    fail("Invalid recording ID");
  if (
    typeof meta.name !== "string" ||
    meta.name.length > 80 ||
    typeof meta.courseName !== "string" ||
    meta.courseName.length > 120
  )
    fail("Invalid ghost name");
  if (!["local", "imported", "legacy"].includes(meta.origin))
    fail("Invalid recording origin");
  if (typeof meta.date !== "string" || !Number.isFinite(Date.parse(meta.date)))
    fail("Invalid recording date");
  finite(meta.duration, 0.000001, GHOST_LIMITS.duration, "duration");
  finite(
    meta.time,
    meta.duration - 1e-7,
    GHOST_LIMITS.duration + 1000000,
    "completion time",
  );
  if (
    meta.stats?.valid !== true ||
    meta.stats.missed !== 0 ||
    meta.stats.checkpoints !== meta.stats.total
  )
    fail("Only valid complete runs can be shared");
  for (const k of [
    "elapsed",
    "score",
    "penalty",
    "contacts",
    "missed",
    "averageGroundSpeed",
    "peakSpeed",
  ])
    finite(meta.stats[k], 0, 1e9, "statistics");
  for (const k of ["contacts", "missed", "checkpoints", "total"])
    if (!Number.isInteger(meta.stats[k])) fail("Invalid count statistic");
  if (
    Math.abs(meta.stats.score - meta.stats.elapsed - meta.stats.penalty) > 1e-6
  )
    fail("Inconsistent penalty timing");
  if (
    Math.abs(meta.stats.elapsed - meta.duration) > 1e-7 ||
    Math.abs(meta.stats.score - meta.time) > 1e-7
  )
    fail("Inconsistent completion timing");
  if (
    !meta.course ||
    typeof meta.course.id !== "string" ||
    meta.course.id.length > 80 ||
    !Number.isInteger(meta.course.version)
  )
    fail("Invalid course metadata");
  validateTrialCourse(meta.course);
  if (
    meta.course.structures.length > 80 ||
    meta.course.gates.length !== meta.stats.total
  )
    fail("Inconsistent course geometry");
  for (const s of meta.course.structures) {
    if (!["box", "pole"].includes(s.kind)) fail("Unsupported structure");
    for (const [k, v] of Object.entries(s))
      if (typeof v === "number") finite(v, -10000, 10000, "structure " + k);
    for (const k of s.kind === "box"
      ? ["minX", "maxX", "minZ", "maxZ"]
      : ["x", "z", "radius"])
      if (!Number.isFinite(s[k])) fail("Missing structure geometry");
    if (s.kind === "pole" && s.radius <= 0) fail("Invalid pole radius");
    if (s.kind === "box" && (s.maxX <= s.minX || s.maxZ <= s.minZ))
      fail("Invalid box bounds");
    if (
      !Number.isFinite(s.bottom) ||
      !Number.isFinite(s.top) ||
      s.top < s.bottom
    )
      fail("Invalid structure bounds");
  }
  if (meta.signature !== descriptorSignature(meta.course))
    fail("Course signature mismatch");
  if (
    !Array.isArray(meta.checkpointTimes) ||
    (meta.checkpointTimes.length !== meta.stats.total && !meta.legacyTiming)
  )
    fail("Missing checkpoint times");
  let last = -1;
  for (const t of meta.checkpointTimes) {
    finite(t, 0, meta.duration + 1e-7, "checkpoint time");
    if (t < last) fail("Unordered checkpoints");
    last = t;
  }
  finite(
    meta.byteLength,
    0,
    GHOST_LIMITS.recording + GHOST_LIMITS.metadata,
    "storage size",
  );
  return meta;
}
function quaternion(array, offset, tolerance = 0.012) {
  let n = 0;
  for (let i = 0; i < 4; i++) {
    const v = array[offset + i];
    if (!Number.isFinite(v)) fail("Invalid quaternion");
    n += v * v;
  }
  if (Math.abs(Math.sqrt(n) - 1) > tolerance) fail("Unnormalised quaternion");
}
export function validateRecording(recording) {
  const { meta, data } = recording ?? {};
  validateHeader(meta);
  if (
    !(data?.track instanceof Float64Array) ||
    !(data.poseTimes instanceof Float64Array) ||
    !(data.poses instanceof Float32Array) ||
    !(data.states instanceof Uint16Array)
  )
    fail("Invalid recording buffers");
  const count = data.track.length / TRACK_STRIDE,
    poses = data.poseTimes.length;
  if (
    !Number.isInteger(count) ||
    count < 2 ||
    count > GHOST_LIMITS.samples ||
    poses > GHOST_LIMITS.poses ||
    (poses !== 0 && poses < 2) ||
    data.poses.length !== poses * POSE_STRIDE ||
    data.states.length !== poses
  )
    fail("Invalid sample counts");
  if (
    dataBytes(data) > GHOST_LIMITS.recording ||
    dataBytes(data) !== meta.byteLength
  )
    fail("Recording storage size mismatch");
  let last = -1;
  for (let i = 0; i < count; i++) {
    const o = i * TRACK_STRIDE,
      t = data.track[o];
    finite(t, 0, meta.duration + 1e-7, "sample time");
    if (t <= last) fail("Unordered trajectory");
    last = t;
    finite(data.track[o + 1], -1001, 1001, "trajectory X");
    finite(data.track[o + 2], -0.2, 1e6, "trajectory Y");
    finite(data.track[o + 3], -1001, 1001, "trajectory Z");
    quaternion(data.track, o + 4);
    finite(data.track[o + 8], 0, 1e7, "sample speed");
  }
  if (data.track[0] !== 0 || Math.abs(last - meta.duration) > 1e-7)
    fail("Missing recorded start or finish");
  last = -1;
  for (let i = 0; i < poses; i++) {
    const t = data.poseTimes[i],
      o = i * POSE_STRIDE;
    finite(t, 0, meta.duration + 1e-7, "pose time");
    if (t <= last) fail("Unordered poses");
    last = t;
    quaternion(data.poses, o);
    for (let j = 4; j < 7; j++)
      finite(data.poses[o + j], -10, 10, "hip position");
    for (let j = 0; j < GHOST_JOINTS.length; j++)
      quaternion(data.poses, o + 7 + j * 4);
    if (data.states[i] > 255) fail("Unsupported movement flags");
  }
  if (
    poses &&
    (data.poseTimes[0] !== 0 || Math.abs(last - meta.duration) > 1e-7)
  )
    fail("Missing pose start or finish");
  return recording;
}
export function canRestoreCourse(meta) {
  try {
    return (
      meta.course.version === COURSE_VERSION &&
      stableKey(courseDescriptor(createTrialCourse(meta.course.settings))) ===
        stableKey(meta.course)
    );
  } catch {
    return false;
  }
}
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
function toBase64(array) {
  let bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  if (!littleEndian) {
    bytes = bytes.slice();
    const n = array.BYTES_PER_ELEMENT;
    for (let i = 0; i < bytes.length; i += n)
      bytes.subarray(i, i + n).reverse();
  }
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192)
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
function fromBase64(text, Type) {
  if (
    typeof text !== "string" ||
    text.length > GHOST_LIMITS.file ||
    text.length % 4 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(text)
  )
    fail("Invalid binary encoding");
  const s = atob(text),
    n = Type.BYTES_PER_ELEMENT;
  if (s.length % n) fail("Invalid binary length");
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  if (!littleEndian)
    for (let i = 0; i < bytes.length; i += n)
      bytes.subarray(i, i + n).reverse();
  return new Type(bytes.buffer);
}
export function exportGhost(
  recording,
  name = recording?.meta?.name,
  entryId = null,
) {
  validateRecording(recording);
  const m = { ...recording.meta, name: ghostName(name) },
    d = recording.data;
  if (entryId) m.libraryEntryId = entryId;
  return JSON.stringify({
    format: GHOST_FORMAT,
    version: GHOST_VERSION,
    encoding: "base64-little-endian",
    meta: m,
    data: {
      track: toBase64(d.track),
      poseTimes: toBase64(d.poseTimes),
      poses: toBase64(d.poses),
      states: toBase64(d.states),
    },
  });
}
function safeJsonDepth(text) {
  let depth = 0,
    quoted = false,
    escape = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (escape) escape = false;
      else if (c === "\\") escape = true;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === "{" || c === "[") {
      if (++depth > 24) fail("Ghost JSON nesting is too deep");
    } else if (c === "}" || c === "]") {
      if (--depth < 0) fail("Malformed ghost JSON");
    }
  }
  if (depth !== 0 || quoted) fail("Malformed ghost JSON");
}
export function importGhost(text, fileBytes) {
  if (
    typeof text !== "string" ||
    text.length > GHOST_LIMITS.file ||
    (fileBytes ?? bytesOf(text)) > GHOST_LIMITS.file
  )
    fail("Ghost file exceeds 24 MiB");
  if (fileBytes !== undefined && (!Number.isFinite(fileBytes) || fileBytes < 0))
    fail("Invalid file size");
  safeJsonDepth(text);
  const raw = JSON.parse(text);
  if (
    raw?.format !== GHOST_FORMAT ||
    raw.version !== GHOST_VERSION ||
    raw.encoding !== "base64-little-endian"
  )
    fail("Unsupported ghost file format/version");
  validateHeader(raw.meta);
  if (!raw.data || Object.values(raw.data).some((v) => typeof v !== "string"))
    fail("Missing ghost data");
  const d = {
    track: fromBase64(raw.data.track, Float64Array),
    poseTimes: fromBase64(raw.data.poseTimes, Float64Array),
    poses: fromBase64(raw.data.poses, Float32Array),
    states: fromBase64(raw.data.states, Uint16Array),
  };
  const original = validateRecording({ meta: raw.meta, data: d });
  validateImportedPath(original);
  return {
    meta: {
      ...clone(original.meta),
      sourceId: original.meta.id,
      sourceOrigin: original.meta.origin,
      id: ghostId(),
      origin: "imported",
    },
    data: d,
  };
}
export function ghostFilename(meta, name = meta.name) {
  const safe = (v) =>
    String(v)
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "ghost";
  return `${safe(meta.courseName)}-${safe(name)}-${meta.time.toFixed(3)}s.kinetic-ghost.json`;
}

/** Untrusted imports must actually meet their recorded start, finish and
 * checkpoint windows. They remain unverified performances, never local PBs. */
export function validateImportedPath({ meta, data }) {
  const v = data.track,
    point = { x: 0, y: 0, z: 0 };
  const sample = (time) => {
    let lo = 0,
      hi = v.length / TRACK_STRIDE - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (v[m * TRACK_STRIDE] <= time) lo = m;
      else hi = m;
    }
    const a = lo * TRACK_STRIDE,
      b = hi * TRACK_STRIDE,
      t = Math.max(0, Math.min(1, (time - v[a]) / (v[b] - v[a] || 1)));
    point.x = v[a + 1] + (v[b + 1] - v[a + 1]) * t;
    point.y = v[a + 2] + (v[b + 2] - v[a + 2]) * t;
    point.z = v[a + 3] + (v[b + 3] - v[a + 3]) * t;
    return point;
  };
  for (let i = 1; i < v.length / TRACK_STRIDE; i++) {
    const a = (i - 1) * TRACK_STRIDE,
      b = i * TRACK_STRIDE,
      dt = v[b] - v[a],
      speed =
        Math.hypot(
          v[b + 1] - v[a + 1],
          v[b + 2] - v[a + 2],
          v[b + 3] - v[a + 3],
        ) / dt;
    if (speed > Math.max(v[a + 8], v[b + 8]) * 1.25 + 2)
      fail("Trajectory velocity is inconsistent with its samples");
  }
  const window = (g, t) => {
    const p = sample(t),
      normal = (p.x - g.x) * g.nx + (p.z - g.z) * g.nz,
      lateral = (p.x - g.x) * g.nz - (p.z - g.z) * g.nx;
    return Math.abs(normal) <= 0.025 && inGate({ ...p, lateral }, g);
  };
  if (
    !window(meta.course.start, 0) ||
    !window(meta.course.finish, meta.duration)
  )
    fail("Trajectory does not meet recorded start/finish");
  if (!meta.legacyTiming)
    for (let i = 0; i < meta.course.gates.length; i++) {
      const g = meta.course.gates[i],
        time = meta.checkpointTimes[i],
        p = sample(time);
      const valid =
        g.type === "stop"
          ? Math.hypot(p.x - g.x, p.z - g.z) <= g.radius + 0.025 &&
            Math.abs(p.y - (g.y ?? 0)) < 0.1
          : window(g, time);
      if (!valid) fail("Trajectory does not meet checkpoint " + (i + 1));
    }
}
