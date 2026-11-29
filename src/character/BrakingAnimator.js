import { MathUtils, Quaternion, Vector3 } from "three";
const SIDES = ["left", "right"];
const UP = new Vector3(0, 1, 0);
/** Support planning only: the collision-resolved movement solver owns braking.
 * Low-speed stops retain a short planted step; high-speed stops deliberately
 * carry the contacts in a skid. No root transform or movement state is written. */
export class BrakingAnimator {
  constructor(character) {
    this.character = character;
    this.weight = this.intensity = 0;
    this.local = new Vector3();
    this.side = new Vector3();
    this.goal = new Vector3();
    this.normal = new Vector3(0, 1, 0);
    this.direction = new Vector3(0, 0, -1);
    this.inverse = new Quaternion();
    this.groundOrientation = new Quaternion();
    this.sequence = -1;
    this.support = "left";
    this.anchor = new Vector3();
  }
  reset() {
    this.weight = this.intensity = 0;
    this.sequence = -1;
    this.anchor.set(0, 0, 0);
  }
  plan(dt, state, feet, jump, dash, combat, parkour) {
    const ground =
      (!jump || jump.canActOnGround) && !dash?.active && !parkour?.attached;
    const allowed = ground && Boolean(state) && !combat?.attack.active;
    const target =
      allowed && state?.active
        ? MathUtils.smoothstep(state.initialSpeed, 0.05, 2) *
          Math.min(1, state.deceleration / 12)
        : 0;
    this.weight = MathUtils.damp(this.weight, target, allowed ? 22 : 32, dt);
    this.intensity = MathUtils.damp(
      this.intensity,
      Math.min(1, Math.log2(1 + (state?.initialSpeed ?? 0) / 5.2) / 4),
      18,
      dt,
    );
    if (!allowed || this.weight < 0.001) return;
    const root = this.character.root;
    this.normal.copy(state.normal ?? UP).normalize();
    this.groundOrientation
      .setFromUnitVectors(UP, this.normal)
      .multiply(root.quaternion);
    this.direction
      .copy(state.direction)
      .projectOnPlane(this.normal)
      .normalize();
    this.side.crossVectors(this.direction, this.normal).normalize();
    const entering = this.sequence !== state.sequence;
    if (entering) {
      this.sequence = state.sequence;
      this.support = feet.left.planted ? "left" : "right";
    }
    const stoppingStep = state.initialSpeed < 2.2;
    for (const name of SIDES) {
      const foot = feet[name],
        front = name === this.support;
      this.goal
        .copy(root.position)
        .addScaledVector(
          this.direction,
          front ? (stoppingStep ? 0.19 : 0.3) : -0.23,
        )
        .addScaledVector(this.side, foot.sign * 0.19)
        .addScaledVector(this.normal, this.character.dimensions.ankleHeight);
      if (front && entering) this.anchor.copy(this.goal);
      if (front && stoppingStep && this.anchor.distanceTo(root.position) < 0.45)
        this.goal.copy(this.anchor);
      foot.target.lerp(this.goal, this.weight);
      foot.yaw.slerp(this.groundOrientation, this.weight);
      foot.anchor.copy(foot.target);
      foot.pitch = 0;
      foot.planted = this.weight > 0.65;
    }
  }
  apply(pose) {
    if (this.weight < 0.001) return;
    this.inverse.copy(this.character.root.quaternion).invert();
    this.local.copy(this.direction).applyQuaternion(this.inverse);
    const w = this.weight,
      force = 0.3 + this.intensity * 0.7;
    pose.hipY -= w * (0.05 + force * 0.1);
    pose.hipYaw += (this.support === "left" ? 1 : -1) * 0.08 * w;
    pose.spinePitch += -this.local.z * (0.12 + force * 0.22) * w;
    pose.spineRoll += this.local.x * force * 0.2 * w;
    pose.headPitch -= force * 0.06 * w;
    for (let i = 0; i < 2; i++) {
      const arm = pose.arms[i],
        sign = i === 0 ? -1 : 1;
      arm.x = MathUtils.lerp(arm.x, -0.12 + force * 0.4, w);
      arm.z += sign * (0.12 + force * 0.2) * w;
      arm.elbow = MathUtils.lerp(arm.elbow, 0.7 + force * 0.3, w);
    }
  }
}
