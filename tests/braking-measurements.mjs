import { writeFile } from "node:fs/promises";
import { Group } from "three";
import { CharacterController } from "../src/movement/CharacterController.js";
import { TraversalWorld } from "../src/world/TraversalWorld.js";
import { CharacterProgression } from "../src/progression/CharacterProgression.js";
import { progressionEffects } from "../src/progression/ProgressionEffects.js";
import { movementSubsteps } from "../src/sandbox/PhysicsSandbox.js";
// Equal seeded initial velocities isolate stopping power from acceleration time.
// An oversized empty test arena deliberately avoids boundary-assisted stopping.
const results = [];
for (const scale of [1, 3, 5, 20, 50, 100]) {
  const row = { speedMultiplier: scale, initialSpeed: 5.2 * scale };
  for (const braking of [false, true]) {
    const c = new CharacterController(
      new Group(),
      new TraversalWorld(1e8, [], []),
      { parkour: false },
    );
    c.applyMovementConfig(
      progressionEffects(new CharacterProgression(), {
        sandbox: true,
        physics: { movement: scale },
      }).movement,
    );
    c.velocity.set(c.sprintSpeed, 0, 0);
    let time = 0;
    while (c.velocity.length() > 0.01 && time < 400) {
      const dt = 1 / 120,
        n = movementSubsteps(c, dt);
      for (let k = 0; k < n; k++)
        c.update(dt / n, { move: { x: 0, y: 0 }, braking }, 0);
      time += dt;
    }
    row[braking ? "active" : "passive"] = {
      seconds: Number(time.toFixed(3)),
      metres: Number(c.root.position.x.toFixed(3)),
    };
  }
  results.push(row);
}
const report = {
  version: "0.9.4",
  hz: 120,
  groundAcceleration: 1,
  agility: 1,
  brakingStrength: 1,
  stopTolerance: 0.01,
  results,
};
await writeFile(
  new URL("../docs/v094-braking-measurements.json", import.meta.url),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report, null, 2));
