import { writeFile } from "node:fs/promises";
import { driveTrial } from "./trial-driving.mjs";
const rows = [];
for (const layout of ["wide", "tight", "variable", "hairpin", "stop", "mixed"])
  for (const [build, physics] of [
    ["baseline", {}],
    [
      "higher agility",
      { movement: 5, groundAcceleration: 5, agility: 8, brakingStrength: 5 },
    ],
  ]) {
    const a = driveTrial(layout, physics);
    rows.push({
      layout,
      build,
      physics,
      valid: a.run.result?.valid,
      state: a.run.state,
      seconds: a.run.result?.elapsed,
      averageGroundSpeed: a.run.result?.averageGroundSpeed,
      peak: a.run.peak,
      missed: a.run.missed,
      contacts: a.run.contacts,
    });
  }
for (const layout of ["hairpin", "stop"])
  for (const strength of [1, 20]) {
    const a = driveTrial(layout, {
      movement: 5,
      groundAcceleration: 5,
      agility: 8,
      brakingStrength: strength,
    });
    rows.push({
      layout,
      build: "braking comparison",
      brakingStrength: strength,
      valid: a.run.result?.valid,
      seconds: a.run.result?.elapsed,
      averageGroundSpeed: a.run.result?.averageGroundSpeed,
    });
  }
await writeFile(
  "docs/v095-trial-measurements.json",
  JSON.stringify(
    {
      version: "0.9.5",
      units: "simulation seconds and world metres per second",
      policy:
        "Real 120Hz controller, actual collisions and original input mapping; cautious test-only waypoint driver limits desired speed to 5.2 m/s except held rooftop approach. Navigability/control probes, not a final build ranking. No runtime steering assistance is shipped.",
      rows,
    },
    null,
    2,
  ) + "\n",
);
console.log("Measured " + rows.length + " real-controller course attempts");
