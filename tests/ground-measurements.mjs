// Deterministic player-controller measurements; no rendering or test-only motion writes.
import { Group } from "three";
import { CharacterController } from "../src/movement/CharacterController.js";
import { CharacterProgression } from "../src/progression/CharacterProgression.js";
import { progressionEffects } from "../src/progression/ProgressionEffects.js";
import { TraversalWorld } from "../src/world/TraversalWorld.js";
import { movementSubsteps } from "../src/sandbox/PhysicsSandbox.js";
const input = (x = 0, y = 0) => ({
  move: { x, y },
  movementMagnitude: Math.min(1, Math.hypot(x, y)),
});
function actor(p) {
  const c = new CharacterController(
    new Group(),
    new TraversalWorld(1e8, [], []),
    { parkour: false },
  );
  c.applyMovementConfig(
    progressionEffects(new CharacterProgression(), {
      sandbox: true,
      physics: p,
    }).movement,
  );
  return c;
}
function measure(c, i, condition, limit = 400, hz = 120) {
  let t = 0;
  for (; t < limit; t += 1 / hz) {
    const n = movementSubsteps(c, 1 / hz, undefined, i.movementMagnitude);
    for (let k = 0; k < n; k++) c.update(1 / hz / n, i, 0);
    if (condition(c)) break;
  }
  return Number((t + 1 / hz).toFixed(3));
}
const rows = [];
for (const speed of [1, 3, 5, 20, 50, 100])
  for (const [label, acceleration, agility] of [
    ["base abilities", 1, 1],
    ["high agility / base acceleration", 1, 100],
    ["high acceleration & agility", 100, 100],
  ]) {
    const c = actor({
      movement: speed,
      groundAcceleration: acceleration,
      agility,
    });
    const accel = measure(
      c,
      input(1, 0),
      (c) => c.velocity.length() >= 0.99 * c.sprintSpeed,
    );
    const stop = measure(c, input(), (c) => c.velocity.length() < 0.01);
    const turn = (degrees) => {
      c.velocity.set(c.sprintSpeed, 0, 0);
      return measure(
        c,
        degrees === 90 ? input(0, 1) : input(-1, 0),
        (c) => {
          const h = Math.atan2(c.velocity.z, c.velocity.x),
            goal = degrees === 90 ? -Math.PI / 2 : Math.PI;
          return (
            Math.abs(Math.atan2(Math.sin(h - goal), Math.cos(h - goal))) <
            Math.PI / 36
          );
        },
        40,
      );
    };
    rows.push({
      speedMultiplier: speed,
      abilities: label,
      timeTo99: accel,
      stopSeconds: stop,
      turn90: turn(90),
      turn180: turn(180),
    });
  }
console.log(
  JSON.stringify(
    {
      version: "0.9.3.1",
      units: "seconds",
      hz: 120,
      target: "99% speed, <0.01 m/s stop, within 5° heading",
      rows,
    },
    null,
    2,
  ),
);
