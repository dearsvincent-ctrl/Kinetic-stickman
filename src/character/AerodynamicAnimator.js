import { MathUtils, Quaternion, Vector3 } from "three";
import { sanitizeAirborneSettings } from "../sandbox/AirborneAnimationSettings.js";

const clamp = MathUtils.clamp;
/** Body-local apparent airflow. Only child-joint poses and bounded ankle goals
 * are written. World motion, body-flip quaternion and strike geometry are owned
 * by their existing systems. Scratch state is reused, including diagnostics. */
export class AerodynamicAnimator {
  constructor(character, settings) {
    this.character = character;
    this.configure(settings);
    this.weight = this.landing = this.speedCue = 0;
    this.pitch = this.roll = this.twist = this.accelerationCue = 0;
    this.up = this.down = this.forward = this.lateral = 0;
    this.inverse = new Quaternion();
    this.local = new Vector3();
    this.previousVelocity = new Vector3();
    this.acceleration = new Vector3();
    this.intent = new Vector3();
    this.goal = new Vector3();
    this.initialized = false;
    this.armX = [0, 0];
    this.elbow = [0, 0];
    this.feet = [new Vector3(), new Vector3()];
    this.diagnostics = {
      phase: "grounded",
      weight: 0,
      speed: 0,
      vertical: 0,
      landing: 0,
      suppressed: false,
    };
  }
  reset() {
    this.weight = this.landing = this.speedCue = 0;
    this.pitch = this.roll = this.twist = this.accelerationCue = 0;
    this.up = this.down = this.forward = this.lateral = 0;
    this.initialized = false;
    this.previousVelocity.set(0, 0, 0);
    const d = this.diagnostics;
    d.phase = "grounded";
    d.weight = d.speed = d.vertical = d.landing = 0;
    d.suppressed = false;
  }

  configure(settings) {
    this.config = sanitizeAirborneSettings(settings);
  }

  plan(
    dt,
    jump,
    feet,
    velocity,
    { rotation, dash, combat, parkour, freeflow, desired } = {},
  ) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const c = this.config,
      root = this.character.root;
    const speed = Math.hypot(velocity.x, velocity.z);
    const vertical = jump?.verticalVelocity ?? 0;
    const suppressed = Boolean(
      (rotation && rotation.phase !== "idle") ||
        dash?.active ||
        combat?.attack.active ||
        parkour?.attached ||
        (parkour?.lastExit === "wall-jump" && parkour.jumpAge < 0.18) ||
        freeflow?.active,
    );
    const flight = jump?.phase === "airborne";
    const target =
      c.enabled && flight && !suppressed ? Math.min(1, c.strength) : 0;
    this.weight = MathUtils.damp(this.weight, target, c.blendResponse, dt);
    if (this.weight < 1e-5) this.weight = 0;
    // NPC presentation owners keep this disabled. Avoid airflow trigonometry
    // and ankle planning for every distant enemy when there is no influence.
    if (!c.enabled && this.weight === 0) {
      this.previousVelocity.copy(velocity);
      this.initialized = true;
      const d = this.diagnostics;
      d.phase = jump?.phase ?? "grounded";
      d.weight = d.landing = 0;
      d.speed = speed;
      d.vertical = vertical;
      d.suppressed = suppressed;
      return;
    }
    this.inverse.copy(root.quaternion).invert();
    this.local.copy(velocity).setY(vertical).applyQuaternion(this.inverse);
    if (this.initialized)
      this.acceleration
        .subVectors(velocity, this.previousVelocity)
        .multiplyScalar(1 / Math.max(dt, 1e-4));
    else this.acceleration.set(0, 0, 0);
    this.previousVelocity.copy(velocity);
    this.initialized = true;
    this.acceleration.applyQuaternion(this.inverse);
    const response = c.blendResponse;
    const cue = Math.tanh((speed * c.speedResponse) / 12);
    this.speedCue = MathUtils.damp(this.speedCue, cue, response, dt);
    // Normalize heading separately from speed: 100× travel never multiplies a
    // joint angle or changes cadence. Backward/sideways travel stays body-local.
    this.forward = MathUtils.damp(
      this.forward,
      speed > 0.05 ? -this.local.z / speed : 0,
      response,
      dt,
    );
    this.lateral = MathUtils.damp(
      this.lateral,
      speed > 0.05 ? this.local.x / speed : 0,
      response,
      dt,
    );
    this.up = MathUtils.damp(
      this.up,
      Math.tanh(Math.max(0, vertical) / 8),
      response,
      dt,
    );
    this.down = MathUtils.damp(
      this.down,
      Math.tanh(Math.max(0, -vertical) / 10),
      response,
      dt,
    );
    this.accelerationCue = MathUtils.damp(
      this.accelerationCue,
      Math.tanh(-this.acceleration.z / 18),
      response,
      dt,
    );
    let steering = 0;
    if (desired && desired.lengthSq() > 0.001) {
      this.intent
        .copy(desired)
        .setY(0)
        .normalize()
        .applyQuaternion(this.inverse);
      steering = clamp(this.intent.x - this.lateral, -1, 1);
    }
    const predicted = jump?.timeToLanding ?? Infinity;
    const preparation =
      flight && vertical < 0 && Number.isFinite(predicted)
        ? (1 - MathUtils.smoothstep(predicted, 0.035, 0.24)) *
          Math.min(1, c.landingPreparation)
        : 0;
    this.landing = MathUtils.damp(this.landing, preparation, response + 8, dt);
    const wind = this.speedCue,
      force = c.strength;
    this.pitch =
      clamp(
        (-this.forward * wind * 0.52 - this.accelerationCue * wind * 0.06) *
          c.torsoLean *
          force,
        -0.72,
        0.72,
      ) *
      (1 - this.landing * 0.75);
    this.roll = clamp(
      (-this.lateral * wind * 0.22 - steering * wind * 0.06) * force,
      -0.32,
      0.32,
    );
    this.twist = clamp(
      this.lateral * wind * 0.09 + steering * 0.035,
      -0.15,
      0.15,
    );
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? -1 : 1;
      this.armX[i] = clamp(
        (-this.forward * wind * 0.85 * c.armTrailing -
          this.up * 0.18 +
          this.down * 0.17 +
          sign * this.twist) *
          force,
        -1.15,
        0.65,
      );
      this.armX[i] = MathUtils.lerp(this.armX[i], 0.25, this.landing);
      this.elbow[i] = clamp(
        0.38 + this.down * 0.2 + this.landing * 0.3 + sign * this.twist,
        0.25,
        1.1,
      );
      // Asymmetric trailing feet retain fixed .44/.43 m bones. Modest knee
      // flexion replaces the legacy symmetric high tuck; contact prep alone
      // returns feet under the pelvis. No wall-proximity landing trigger.
      this.feet[i].set(
        sign * (0.16 + this.down * 0.025),
        0.14 +
          this.up * 0.035 +
          wind * c.legTrailing * (i === 0 ? 0.11 : 0.07) +
          this.down * 0.025,
        this.forward * wind * c.legTrailing * (i === 0 ? 0.31 : 0.23) +
          sign * 0.025 * this.up,
      );
      this.feet[i].x -= this.lateral * wind * c.legTrailing * 0.12;
      this.feet[i].lerp(
        this.goal.set(sign * 0.16, 0.19, i === 0 ? -0.06 : 0.05),
        this.landing,
      );
    }
    const d = this.diagnostics;
    d.phase = jump?.phase ?? "grounded";
    d.weight = this.weight;
    d.speed = speed;
    d.vertical = vertical;
    d.landing = this.landing;
    d.suppressed = suppressed;
    // Intentional actions own every ankle immediately. Residual torso influence
    // fades, but is never applied over an attack or a flip.
    if (!flight || suppressed || this.weight === 0) return;
    const release = MathUtils.smoothstep(jump.elapsed ?? 1, 0, 0.14);
    const w = this.weight * release;
    for (let i = 0; i < feet.length; i++) {
      const foot = feet[i];
      this.goal
        .copy(this.feet[i])
        .applyQuaternion(root.quaternion)
        .add(root.position);
      foot.target.lerp(this.goal, w);
      foot.anchor.copy(foot.target);
      foot.planted = false;
      foot.pitch = -this.forward * wind * 0.12 * (1 - this.landing);
    }
  }

  apply(pose, jumpAnimation) {
    if (this.diagnostics.suppressed || this.diagnostics.phase !== "airborne")
      return;
    const w = this.weight;
    if (w === 0) return;
    pose.hipY = MathUtils.lerp(pose.hipY, 0.955 - this.landing * 0.045, w);
    pose.hipYaw = MathUtils.lerp(pose.hipYaw, this.twist * 0.4, w);
    pose.spinePitch = MathUtils.lerp(pose.spinePitch, this.pitch, w);
    pose.spineYaw = MathUtils.lerp(pose.spineYaw, -this.twist, w);
    pose.headPitch = MathUtils.lerp(pose.headPitch, -this.pitch * 0.28, w);
    jumpAnimation.spineRoll = MathUtils.lerp(
      jumpAnimation.spineRoll,
      this.roll,
      w,
    );
    for (let i = 0; i < 2; i++) {
      const arm = pose.arms[i],
        sign = i === 0 ? -1 : 1;
      // Deliberate Block continues owning its existing protective guard.
      const free = w * (1 - jumpAnimation.guardWeight);
      arm.x = MathUtils.lerp(arm.x, this.armX[i], free);
      arm.y = MathUtils.lerp(arm.y, sign * this.twist * 0.4, free);
      arm.z = MathUtils.lerp(
        arm.z,
        sign * (0.1 + this.down * 0.14) - this.lateral * this.speedCue * 0.1,
        free,
      );
      arm.elbow = MathUtils.lerp(arm.elbow, this.elbow[i], free);
    }
  }
}
