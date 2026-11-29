import { writeFile } from "node:fs/promises";
import { Vector3 } from "three";
import { Stickman } from "../src/character/Stickman.js";
import { CharacterAnimator } from "../src/character/CharacterAnimator.js";
const rows = [],
  point = new Vector3();
for (const hz of [30, 60, 144])
  for (const sandbox of [false, true])
    for (const speed of [5.2, 30, 60, 80, 90, 100, 150, 200, 520]) {
      const character = new Stickman(),
        animator = new CharacterAnimator(character),
        dt = 1 / hz;
      let lo = Infinity,
        hi = -Infinity;
      for (let k = 0; k < hz * 3; k++) {
        character.root.position.z -= speed * dt;
        animator.update(dt, { speed, sandbox });
        if (k >= hz) {
          character.joints.rightAnkle.getWorldPosition(point);
          const y = point.y - character.root.position.y;
          lo = Math.min(lo, y);
          hi = Math.max(hi, y);
        }
      }
      const g = animator.locomotion;
      rows.push({
        hz,
        sandbox,
        speed,
        cadence: g.cadence,
        visibleCadence: g.sampleCadence,
        ankleRange: hi - lo,
        contactResets: animator.contactResets,
      });
      character.dispose();
    }
await writeFile(
  new URL("../docs/v0941-running-measurements.json", import.meta.url),
  JSON.stringify(
    {
      version: "0.9.4.1",
      units:
        "speed in world units/s; cadence in full cycles per leg/s; ankle range in metres",
      rows,
    },
    null,
    2,
  ) + "\n",
);
console.log(rows.filter((r) => r.hz === 60 && !r.sandbox));
