import { Vector3 } from "three";
const finite = (v) =>
  Number.isFinite(v) ? Math.max(-1e6, Math.min(1e6, v)) : 0;
/** Immutable-to-consumers contact sample, written once per resolved touchdown.
 * No impulses, eligibility changes or horizontal velocity writes. */
export class LandingImpact {
  constructor() {
    this.sequence = 0;
    this.valid = false;
    this.position = new Vector3();
    this.velocity = new Vector3();
    this.normal = new Vector3(0, 1, 0);
    this.tangent = new Vector3();
    this.normalSpeed = 0;
    this.horizontalSpeed = 0;
    this.angle = 0;
    this.strength = 0;
    this.stability = 1;
  }
  record(position, velocity, normal, stability = 1) {
    this.position.set(
      finite(position.x),
      finite(position.y),
      finite(position.z),
    );
    this.velocity.set(
      finite(velocity.x),
      finite(velocity.y),
      finite(velocity.z),
    );
    this.normal.set(
      finite(normal?.x),
      finite(normal?.y ?? 1),
      finite(normal?.z),
    );
    if (this.normal.lengthSq() < 1e-8) this.normal.set(0, 1, 0);
    else this.normal.normalize();
    this.normalSpeed = Math.max(0, -this.velocity.dot(this.normal));
    this.tangent
      .copy(this.velocity)
      .addScaledVector(this.normal, -this.velocity.dot(this.normal));
    this.horizontalSpeed = this.tangent.length();
    this.angle = Math.atan2(this.horizontalSpeed, this.normalSpeed);
    this.stability = Number.isFinite(stability)
      ? Math.max(0.1, Math.min(100, stability))
      : 1;
    // Glancing horizontal momentum contributes to balance, but cannot turn an
    // almost-flat high-speed touchdown into a huge vertical impact on its own.
    const coupling = Math.min(
      this.normalSpeed * 0.35,
      this.horizontalSpeed * 0.06,
    );
    this.strength = Math.min(
      4.5,
      Math.log1p(Math.hypot(this.normalSpeed, coupling) / 6.5) /
        this.stability ** 0.16,
    );
    this.sequence++;
    this.valid = true;
    return this;
  }
  reset() {
    this.valid = false;
    return this;
  }
}
