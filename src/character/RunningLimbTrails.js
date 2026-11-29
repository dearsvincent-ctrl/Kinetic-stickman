import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Euler,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Quaternion,
  Vector3,
} from "three";
import { RUNNING_LIMITS } from "./RunningClock.js";
const SIDES = ["left", "right"];
/** One fixed vertex pool, one draw call. Body-local exposure samples follow the
 * authored running curves; even above Nyquist they depict a sweep, not a frozen
 * endpoint history. This is presentation only, never a strike/collision shape. */
export class RunningLimbTrails {
  constructor(character) {
    this.character = character;
    this.samples = RUNNING_LIMITS.trailSamples;
    this.positions = new Float32Array(this.samples * 4 * 2 * 2 * 3);
    this.colors = new Float32Array(this.positions.length);
    this.geometry = new BufferGeometry();
    this.geometry.setAttribute(
      "position",
      new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage),
    );
    this.geometry.setAttribute(
      "color",
      new BufferAttribute(this.colors, 3).setUsage(DynamicDrawUsage),
    );
    this.geometry.setDrawRange(0, 0);
    this.material = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.mesh = new LineSegments(this.geometry, this.material);
    this.mesh.name = "runningLimbExposure";
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.origin = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    this.parent = new Quaternion();
    this.rotation = new Quaternion();
    this.forearm = new Quaternion();
    this.euler = new Euler();
    this.goal = new Vector3();
    this.elbow = new Vector3();
    this.knee = new Vector3();
    this.local = new Vector3();
    this.axis = new Vector3();
    this.pole = new Vector3();
    this.forward = new Vector3();
    this.cursor = 0;
    this.segments = 0;
    this.intensity = 0;
    this.disposed = false;
  }
  segment(a, b, fade) {
    for (let endpoint = 0; endpoint < 2; endpoint++) {
      const v = endpoint === 0 ? a : b,
        n = this.cursor;
      this.positions[n] = v.x;
      this.positions[n + 1] = v.y;
      this.positions[n + 2] = v.z;
      this.colors[n] = 0.82 * fade;
      this.colors[n + 1] = 0.91 * fade;
      this.colors[n + 2] = 0.86 * fade;
      this.cursor += 3;
    }
  }
  update(dt, animator, allowed = true) {
    const g = animator.locomotion,
      c = g.settings,
      root = this.character.root;
    const intensity = allowed
      ? c.limbTrailIntensity *
        MathUtils.smoothstep(g.diagnostics.actualSpeed, 60, 110) *
        g.fastWeight
      : 0;
    this.intensity = intensity;
    this.mesh.visible = intensity > 0.001;
    this.segments = 0;
    if (!this.mesh.visible) {
      this.geometry.setDrawRange(0, 0);
      return;
    }
    this.mesh.position.copy(root.position);
    this.material.opacity = Math.min(0.45, intensity * 0.3);
    this.forward.set(0, 0, -1).applyQuaternion(root.quaternion);
    for (let i = 0; i < 2; i++) {
      this.character.joints[SIDES[i] + "Hip"]
        .getWorldPosition(this.origin[i])
        .sub(root.position);
      this.character.joints[SIDES[i] + "Shoulder"]
        .getWorldPosition(this.origin[2 + i])
        .sub(root.position);
    }
    this.character.joints.spine.getWorldQuaternion(this.parent);
    this.cursor = 0;
    const exposure = Math.max(dt, g.frameInterval) * 0.8;
    const legSpan = Math.min(0.85, Math.max(0.08, g.cadence * exposure));
    const armSpan = Math.min(
      0.85,
      Math.max(0.08, g.cadence * c.armSwingSpeed * exposure),
    );
    for (let k = 1; k <= this.samples; k++) {
      const t = k / this.samples,
        fade = (1 - t * 0.92) ** 1.5;
      for (let i = 0; i < 2; i++) {
        const sign = i === 0 ? -1 : 1;
        const phase = g.posePhase + animator.gaitOffset + i * 0.5 - t * legSpan;
        g.running.sampleCycle(
          phase,
          g.stride,
          g.duty,
          g.sprintBlend,
          this.local,
        );
        this.goal
          .set(sign * 0.15, 0, 0)
          .applyQuaternion(root.quaternion)
          .addScaledVector(animator.travelDirection, -this.local.z);
        this.goal.y =
          animator.groundHeight +
          this.character.dimensions.ankleHeight -
          root.position.y +
          this.local.y;
        const hip = this.origin[i],
          d = this.character.dimensions;
        this.axis.subVectors(this.goal, hip);
        let reach = this.axis.length();
        this.axis.multiplyScalar(1 / Math.max(1e-6, reach));
        reach = MathUtils.clamp(reach, 0.05, d.upperLeg + d.lowerLeg - 0.001);
        this.goal.copy(hip).addScaledVector(this.axis, reach);
        this.pole
          .copy(this.forward)
          .addScaledVector(this.axis, -this.forward.dot(this.axis));
        if (this.pole.lengthSq() < 1e-6) this.pole.set(1, 0, 0);
        this.pole.normalize();
        const along =
          (d.upperLeg * d.upperLeg - d.lowerLeg * d.lowerLeg + reach * reach) /
          (2 * reach);
        this.knee
          .copy(hip)
          .addScaledVector(this.axis, along)
          .addScaledVector(
            this.pole,
            Math.sqrt(Math.max(0, d.upperLeg * d.upperLeg - along * along)),
          );
        this.segment(hip, this.knee, fade);
        this.segment(this.knee, this.goal, fade);
        const armPhase =
          g.armPhase + (g.sampleOffset ?? 0) + i * 0.5 - t * armSpan;
        g.running.sampleCycle(
          armPhase,
          g.stride,
          g.duty,
          g.sprintBlend,
          this.local,
        );
        const drive = MathUtils.clamp(
            this.local.z / Math.max(0.1, g.stride * 0.5),
            -1,
            1,
          ),
          trail = Math.min(1, g.running.trail * 1.5) * g.sprintBlend;
        const x = MathUtils.clamp(
          MathUtils.lerp(
            drive *
              MathUtils.lerp(g.style.runArm, g.style.sprintArm, g.sprintBlend),
            -g.style.trailingArm,
            trail,
          ) * c.armSwingIntensity,
          -1.55,
          1.55,
        );
        this.rotation
          .setFromEuler(
            this.euler.set(x, -drive * 0.07, sign * (0.1 + trail * 0.12)),
          )
          .premultiply(this.parent);
        this.elbow
          .set(0, -0.32, 0)
          .applyQuaternion(this.rotation)
          .add(this.origin[i + 2]);
        this.forearm
          .setFromAxisAngle(
            this.axis.set(1, 0, 0),
            0.15 +
              g.freeRunBlend * (0.45 + Math.max(0, drive) * 0.65) +
              g.sprintBlend * 0.16,
          )
          .premultiply(this.rotation);
        this.goal
          .set(0, -0.32, 0)
          .applyQuaternion(this.forearm)
          .add(this.elbow);
        this.segment(this.origin[i + 2], this.elbow, fade);
        this.segment(this.elbow, this.goal, fade);
      }
    }
    this.geometry.setDrawRange(0, this.cursor / 3);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.segments = this.cursor / 6;
  }
  reset() {
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, 0);
    this.intensity = 0;
    this.segments = 0;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.geometry.dispose();
    this.material.dispose();
  }
}
