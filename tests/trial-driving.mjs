import { Group, Vector3 } from "three";
import { CharacterController } from "../src/movement/CharacterController.js";
import { TraversalWorld } from "../src/world/TraversalWorld.js";
import { CharacterProgression } from "../src/progression/CharacterProgression.js";
import { progressionEffects } from "../src/progression/ProgressionEffects.js";
import { movementSubsteps } from "../src/sandbox/PhysicsSandbox.js";
import { magnitudeForSpeed } from "../src/movement/AnalogueLocomotion.js";
import { TrialRun } from "../src/trials/TrialRun.js";
import { createTrialCourse } from "../src/trials/TrialCourse.js";
export function driveTrial(layout, physics = {}, settings = {}, hooks = {}) {
  const course = createTrialCourse({ layout, ...settings }),
    c = new CharacterController(
      hooks.root ?? new Group(),
      new TraversalWorld(1000, [], course.structures),
      { faceInputWhenBlocked: true },
    );
  c.applyMovementConfig(
    progressionEffects(new CharacterProgression(), { sandbox: true, physics })
      .movement,
  );
  c.root.position.copy(course.spawn);
  const run = new TrialRun(course);
  run.countdown({});
  run.tickCountdown(3);
  hooks.ready?.(run, c);
  let duration = 0,
    jumped = -1,
    stopCycles = 0;
  const prev = new Vector3(),
    events = [];
  for (; duration < 500 && run.state !== "finished"; duration += 1 / 120) {
    const gate =
      run.state === "armed"
        ? course.start
        : (course.gates[run.index] ?? course.finish);
    const pos = c.root.position;
    let target = { x: gate.x + gate.nx * 1, z: gate.z + gate.nz * 1 };
    if (gate.type === "stop") target = gate;
    const dx = target.x - pos.x,
      dz = target.z - pos.z,
      d = Math.hypot(dx, dz),
      velocity = c.velocity;
    const cosine =
      (velocity.x * dx + velocity.z * dz) /
      (velocity.length() * Math.max(d, 0.001) || 1);
    const angle =
      velocity.length() > 0.1
        ? Math.acos(Math.max(-1, Math.min(1, cosine)))
        : 0;
    const stop = gate.type === "stop" && d < 1.25,
      braking = stop || angle > 1;
    const desired = stop ? 0 : Math.min(5.2, d * 1.8, angle > 0.4 ? 1.8 : 5.2),
      mag =
        gate.type === "roof" && (pos.y < 1.5 || c.parkour?.attached) && d < 10
          ? 1
          : magnitudeForSpeed(desired, c.config.analogue);
    const input = {
      move: {
        x: d > 0.01 ? (dx / d) * mag : 0,
        y: d > 0.01 ? (-dz / d) * mag : 0,
      },
      movementMagnitude: mag,
      braking,
    };
    const along = (pos.x - gate.x) * gate.nx + (pos.z - gate.z) * gate.nz;
    if (
      gate.type === "jump" &&
      along > -1.5 &&
      jumped !== run.index &&
      c.jump.grounded
    ) {
      c.requestJump(input, 0);
      jumped = run.index;
    }
    // Rooftop approach holds input into its solid wall; existing parkour climbs it.
    const n = movementSubsteps(c, 1 / 120, undefined, mag);
    for (let i = 0; i < n; i++) {
      prev.copy(pos);
      c.update(1 / 120 / n, input, 0);
      const oldIndex = run.index;
      run.step(1 / 120 / n, prev, pos, {
        grounded: c.jump.canActOnGround && !c.parkour?.attached,
        speed: prev.distanceTo(pos) / (1 / 120 / n),
        rotation: c.root.quaternion,
        contactId:
          !c.world.floorHit && c.world.hitStructure?.kind === "box"
            ? c.world.hitStructure.id
            : null,
      });
      hooks.step?.(run, c, 1 / 120 / n, input);
      if (run.index !== oldIndex)
        events.push({
          gate: oldIndex + 1,
          position: pos.toArray(),
          parkour: c.parkour?.mode,
          missed: run.missed,
        });
    }
  }
  return { course, run, c, duration, events };
}
