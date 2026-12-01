import { MathUtils, Quaternion, Vector3 } from "three";
import { sanitizeLandingSettings } from "../sandbox/LandingSettings.js";
const smooth = (x) => {
  x = MathUtils.clamp(x, 0, 1);
  return x * x * (3 - 2 * x);
};
/** Impact absorption overlays the authored gait. Physical landing duration,
 * launch eligibility, velocity and strike endpoints remain authoritative. */
export class LandingAnimator {
  constructor(character) {
    this.character = character;
    this.enabled = false;
    this.settings = sanitizeLandingSettings();
    this.sequence = -1;
    this.event = null;
    this.elapsed = 10;
    this.strength = 0;
    this.compression = 0;
    this.weight = 0;
    this.armWeight = 0;
    this.forward = 0;
    this.lateral = 0;
    this.speed = 0;
    this.local = new Vector3();
    this.inverse = new Quaternion();
    this.diagnostics = {
      sequence: 0,
      strength: 0,
      compression: 0,
      weight: 0,
      forward: 0,
      speed: 0,
    };
  }
  configure(settings) {
    this.settings = sanitizeLandingSettings(settings);
    this.enabled = true;
  }
  reset() {
    this.elapsed = 10;
    this.weight = this.compression = this.armWeight = 0;
    this.diagnostics.weight = this.diagnostics.compression = 0;
  }
  plan(
    dt,
    event,
    jump,
    movement,
    combat,
    blocking,
    braking,
    parkour,
    freeflow,
  ) {
    if (!this.enabled) return;
    const fresh =
      event?.valid &&
      (event !== this.event || event.sequence !== this.sequence);
    if (fresh) {
      this.event = event;
      this.sequence = event.sequence;
      this.elapsed = 0;
      this.strength = event.strength;
      this.inverse.copy(this.character.root.quaternion).invert();
      this.local.copy(event.velocity).applyQuaternion(this.inverse);
      this.local.y = 0;
      this.speed = event.horizontalSpeed;
      this.forward = -this.local.z / Math.max(0.01, this.speed);
      this.lateral = this.local.x / Math.max(0.01, this.speed);
    }
    // Idle and steady running pay only an event/weight check, not a second
    // full-body velocity/quaternion update after recovery has finished.
    if (
      !fresh &&
      this.elapsed >= 1.2 &&
      this.weight === 0 &&
      this.armWeight === 0
    )
      return;
    // Follow collision-resolved steering through the recovery. The initial
    // impact supplies anticipation; Agility/Brake still own all redirection.
    if (movement?.velocity && this.elapsed > 0) {
      this.inverse.copy(this.character.root.quaternion).invert();
      this.local.copy(movement.velocity).applyQuaternion(this.inverse);
      const speed = Math.hypot(this.local.x, this.local.z);
      const response = this.settings.responsiveness;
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
      this.speed = MathUtils.damp(this.speed, speed, response, dt);
    }
    const s = this.settings,
      force = MathUtils.clamp(this.strength * s.sensitivity, 0, 5);
    const duration = 0.24 + Math.min(0.32, force * 0.09),
      p = this.elapsed / duration;
    const envelope =
      p < 0.22 ? smooth(p / 0.22) : 1 - smooth((p - 0.22) / 0.78);
    // A kick's authored pelvis height is part of its reachable strike path.
    // Fade absorption out during its wind-up rather than shortening the leg's
    // visible contact or stretching it beyond the two-bone IK limit.
    const interrupted =
      jump?.airborne ||
      jump?.phase === "takeoff" ||
      parkour?.attached ||
      freeflow?.active ||
      (combat?.attack?.active && combat?.currentTechnique?.action === "kick");
    const target = interrupted ? 0 : Math.max(0, envelope);
    this.weight = MathUtils.damp(
      this.weight,
      target,
      s.responsiveness * (interrupted ? 2 : 1),
      dt,
    );
    const depth = Math.min(
      0.43,
      (0.035 + 0.37 * (1 - Math.exp(-force * force * 0.45))) * s.compression,
    );
    this.compression = depth * this.weight;
    const attack = !!combat?.attack?.active;
    this.upperPriority = attack || blocking || interrupted;
    this.armWeight = MathUtils.damp(
      this.armWeight,
      attack || blocking || interrupted ? 0 : this.weight,
      attack ? 45 : s.responsiveness,
      dt,
    );
    this.elapsed += dt;
    if (this.elapsed > duration + 0.5 && this.weight < 0.001)
      this.weight = this.compression = this.armWeight = 0;
    this.poseScale = Math.min(2, s.poseIntensity);
    this.brakeBlend = braking?.engaged ? 0.5 : 1;
    const d = this.diagnostics;
    d.sequence = this.sequence;
    d.strength = force;
    d.compression = this.compression;
    d.weight = this.weight;
    d.forward = this.forward;
    d.speed = this.speed;
  }
  apply(pose) {
    if (!this.enabled || this.weight < 0.0001) return;
    const w = this.weight * this.poseScale,
      travel = MathUtils.smoothstep(this.speed, 1, 8);
    pose.hipY = Math.max(0.5, pose.hipY - this.compression);
    pose.hipX += this.lateral * 0.025 * w;
    pose.hipZ = (pose.hipZ ?? 0) - this.forward * 0.025 * w * travel;
    const upper = this.upperPriority ? 0 : this.armWeight * this.poseScale;
    pose.spinePitch -=
      (0.06 + Math.min(0.22, this.strength * 0.06)) *
      upper *
      (1 + travel * 0.25) *
      this.brakeBlend *
      MathUtils.lerp(1, this.forward, travel);
    pose.spineRoll += this.lateral * 0.07 * upper;
    pose.spineYaw += this.lateral * 0.08 * upper;
    pose.headPitch += 0.07 * upper;
    // Asymmetric counterbalance follows actual travel, rather than a forced
    // three-point pose. Guard and active strikes own their arms immediately.
    for (let i = 0; i < 2; i++) {
      const sign = i ? 1 : -1,
        a = pose.arms[i],
        aw = this.upperPriority
          ? 0
          : Math.min(1, this.armWeight * this.settings.armBalance);
      a.x = MathUtils.lerp(
        a.x,
        0.18 + travel * 0.35 - sign * this.lateral * 0.15,
        aw,
      );
      a.z = MathUtils.lerp(
        a.z,
        sign * (0.25 + Math.min(0.35, this.strength * 0.09)),
        aw,
      );
      a.elbow = MathUtils.lerp(a.elbow, 0.7 + travel * 0.3, aw);
    }
  }
}
