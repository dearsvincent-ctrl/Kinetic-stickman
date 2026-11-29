import { box, pole } from "../world/TraversalGeometry.js";
import { sanitizeTrialSettings, TRIAL_LAYOUTS } from "./TrialSettings.js";
export const COURSE_VERSION = 1;
/** Fixed open southern arena reserved for trials. No changes to the playground. */
export function createTrialCourse(settings = {}) {
  const c = sanitizeTrialSettings(settings),
    gates = [],
    structures = [];
  const narrow = c.layout === "tight",
    wide = c.layout === "wide";
  const weights = Array.from({ length: c.poleCount }, (_, i) =>
    c.layout === "variable" ? [0.65, 1.5, 0.8, 1.2][i % 4] : 1,
  );
  const spacing = Math.min(
      c.spacing * c.lengthScale * (narrow ? 0.72 : wide ? 1.2 : 1),
      740 / (1 + weights.reduce((a, b) => a + b, 0)),
    ),
    offset = c.lateralOffset * (narrow ? 0.65 : wide ? 1.3 : 1),
    width = c.checkpointWidth * (narrow ? 0.75 : 1);
  const start = { x: 0, y: 0, z: 110 },
    spawn = { x: 0, y: 0, z: 106 };
  let z = 110,
    x = 0,
    dx = 0,
    dz = 1;
  for (let i = 0; i < c.poleCount; i++) {
    let side = i % 2 === 0 ? -1 : 1;
    if (c.layout === "hairpin") {
      // Alternating long traverses and tight 180-degree return lanes.
      const lane = Math.floor(i / 4),
        j = i % 4;
      const stride = (spacing * 12) / 14;
      x = lane % 2 === 0 ? -j * stride : -3 * stride + j * stride;
      z = 110 + (spacing * 20) / 14 + lane * spacing * 1.5;
      dx = j === 0 ? 0 : lane % 2 === 0 ? -1 : 1;
      dz = j === 0 ? 1 : 0;
    } else {
      z +=
        spacing * (c.layout === "variable" ? [0.65, 1.5, 0.8, 1.2][i % 4] : 1);
      x = side * offset;
      dx = 0;
      dz = 1;
    }
    const gate = {
      id: "gate-" + (i + 1),
      number: i + 1,
      x,
      y: 0,
      z,
      nx: dx,
      nz: dz,
      width,
      minY: 0,
      maxY: 2.8,
      side: c.layout === "hairpin" ? 0 : side,
      type: "pass",
      poleId: "trial-pole-" + i,
    };
    // Slalom poles lie on the spine; legal windows lie entirely on the required side.
    const px =
        c.layout === "hairpin" ? x + dz * side * offset : x - side * offset,
      pz = c.layout === "hairpin" ? z - dx * side * offset : z;
    structures.push(
      Object.freeze({
        ...pole(gate.poleId, px, pz, 0.28, 2.5),
        climbable: false,
      }),
    );
    if (c.layout === "stop" && i % 4 === 3) {
      gate.type = "stop";
      gate.radius = width * 0.7;
      gate.stopSpeed = c.stopSpeed;
      gate.stopHold = c.stopHold;
    }
    if (c.layout === "mixed" && i % 6 === 2) {
      gate.type = "jump";
      gate.minY = 0.35;
      structures.push(box("trial-vault-" + i, x, z, width, 0.7, 0.65, true));
    }
    if (c.layout === "mixed" && i % 6 === 4) {
      gate.type = "roof";
      gate.minY = 1.45;
      gate.width = width + 4;
      gate.side = 0;
      gate.maxY = 3.8;
      structures.push(box("trial-roof-" + i, x, z - 2, width + 6, 1.5, 7));
    }
    gates.push(gate);
  }
  const last = gates.at(-1),
    finish =
      c.layout === "hairpin"
        ? {
            x: last.x + last.nx * 14,
            z: last.z + (last.nx === 0 ? 14 : 0),
            nx: last.nx,
            nz: last.nx === 0 ? 1 : 0,
            width: 18,
            minY: 0,
            maxY: 4,
          }
        : {
            x: 0,
            z: last.z + spacing,
            nx: 0,
            nz: 1,
            width: Math.max(18, offset * 2 + width),
            minY: 0,
            maxY: 4,
          };
  const course = {
    version: COURSE_VERSION,
    id: c.layout,
    name: TRIAL_LAYOUTS[c.layout],
    settings: c,
    spawn,
    start: { ...start, nx: 0, nz: 1, width: 18, minY: 0, maxY: 3 },
    gates,
    finish,
    structures,
  };
  validateTrialCourse(course);
  return course;
}
export function validateTrialCourse(course) {
  if (
    !course ||
    !Array.isArray(course.gates) ||
    course.gates.length < 1 ||
    course.gates.length > 36
  )
    throw Error("Invalid course gate count");
  const ids = new Set();
  for (const g of [course.start, ...course.gates, course.finish]) {
    for (const k of ["x", "z", "nx", "nz", "width", "minY", "maxY"])
      if (!Number.isFinite(g[k])) throw Error("Non-finite gate");
    if (
      Math.abs(Math.hypot(g.nx, g.nz) - 1) > 1e-6 ||
      g.width <= 0 ||
      g.maxY < g.minY ||
      Math.abs(g.x) > 950 ||
      Math.abs(g.z) > 950
    )
      throw Error("Unsafe course bounds");
    if (g.id) {
      if (ids.has(g.id)) throw Error("Duplicate gate");
      ids.add(g.id);
    }
  }
  for (const s of course.structures) {
    if (
      s.kind === "box"
        ? Math.max(
            Math.abs(s.minX),
            Math.abs(s.maxX),
            Math.abs(s.minZ),
            Math.abs(s.maxZ),
          ) > 980
        : Math.max(Math.abs(s.x), Math.abs(s.z)) > 980
    )
      throw Error("Structure outside arena");
  }
  return true;
}
export function crossing(a, b, g) {
  const from = (a.x - g.x) * g.nx + (a.z - g.z) * g.nz,
    to = (b.x - g.x) * g.nx + (b.z - g.z) * g.nz;
  if (from >= 0 || to < -1e-9) return null;
  const t = Math.max(0, Math.min(1, -from / (to - from))),
    x = a.x + (b.x - a.x) * t,
    z = a.z + (b.z - a.z) * t,
    y = a.y + (b.y - a.y) * t;
  return { t, x, y, z, lateral: (x - g.x) * g.nz - (z - g.z) * g.nx };
}
export function inGate(hit, g) {
  return (
    Math.abs(hit.lateral) <= g.width / 2 &&
    hit.y >= g.minY - 1e-5 &&
    hit.y <= g.maxY + 1e-5 &&
    ((g.side ?? 0) === 0 || g.side * hit.x >= 0.65)
  );
}
