import {
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  Vector3,
} from "three";
import { sanitizeLandingSettings } from "../sandbox/LandingSettings.js";
const UP = new Vector3(0, 1, 0);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const LANDING_EFFECT_LIMITS = Object.freeze({
  waves: 4,
  marks: 8,
  dust: 32,
});
/** Bounded cosmetic channels. No battle, damage, terrain or impulse ownership. */
export class LandingEffects {
  constructor(speedEffects, cameraImpact) {
    this.dust = speedEffects;
    this.camera = cameraImpact;
    this.settings = sanitizeLandingSettings();
    this.group = new Group();
    this.group.name = "landingImpactEffects";
    this.group.userData.cosmetic = true;
    this.geometry = new RingGeometry(0.73, 1, 32);
    this.sequence = -1;
    this.event = null;
    this.events = 0;
    this.cursor = 0;
    this.markCursor = 0;
    this.trailTime = 0;
    this.trailRemainder = 0;
    this.trailForce = 0;
    this.trailEmissions = 0;
    this.trailEvent = {
      position: new Vector3(),
      tangent: new Vector3(),
      normal: new Vector3(0, 1, 0),
      horizontalSpeed: 0,
    };
    this.waves = this.pool(LANDING_EFFECT_LIMITS.waves, 0xc1d8cb);
    this.marks = this.pool(LANDING_EFFECT_LIMITS.marks, 0x2b3630);
    this.diagnostics = {
      events: 0,
      sequence: 0,
      strength: 0,
      waves: 0,
      marks: 0,
      dust: 0,
    };
  }
  pool(count, color) {
    return Array.from({ length: count }, () => {
      const material = new MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const mesh = new Mesh(this.geometry, material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.group.add(mesh);
      return { mesh, age: 0, life: 1, radius: 1, opacity: 0, directional: 0 };
    });
  }
  configure(settings) {
    this.settings = sanitizeLandingSettings(settings);
    this.camera?.configure({
      enabled: this.settings.cameraEnabled,
      strength: this.settings.cameraShake,
    });
  }
  update(dt, event, movement = null) {
    const s = this.settings;
    if (
      event?.valid &&
      (event !== this.event || event.sequence !== this.sequence)
    ) {
      this.event = event;
      this.sequence = event.sequence;
      this.events++;
      const force = clamp(event.strength * s.sensitivity, 0, 5),
        strong = clamp((force - 0.85) / 2.2, 0, 1);
      const directional = clamp(event.horizontalSpeed / 20, 0, 1);
      this.trailTime = directional > 0.2 && force > 0.6 ? 0.12 : 0;
      this.trailRemainder = 0;
      this.trailForce = force;
      let emitted = 0;
      if (s.dustEnabled && s.dustIntensity > 0 && force > 0.18)
        emitted =
          this.dust?.emitLandingDust(
            event,
            force,
            s.dustIntensity,
            directional,
          ) ?? 0;
      if (
        s.shockwaveEnabled &&
        s.shockwaveIntensity > 0 &&
        s.shockwaveSize > 0 &&
        strong > 0.01
      ) {
        const w = this.waves[this.cursor++ % this.waves.length];
        this.activate(
          w,
          event,
          0.3 + strong * 0.4,
          Math.min(48, (1.5 + strong * 15) * s.shockwaveSize),
          Math.min(0.5, strong * 0.42 * s.shockwaveIntensity),
          directional * 0.3,
        );
      }
      if (s.marksEnabled && s.markIntensity > 0 && force > 1.3) {
        const m = this.marks[this.markCursor++ % this.marks.length];
        this.activate(
          m,
          event,
          1.2 + strong * 1.8,
          Math.min(3, 0.4 + strong * 1.8),
          Math.min(0.25, strong * 0.2 * s.markIntensity),
          directional,
        );
      }
      if (s.cameraEnabled && s.cameraShake > 0 && strong > 0.1)
        this.camera?.trigger(
          Math.min(2, strong * s.cameraShake * 1.6),
          0.12 + strong * 0.14,
        );
      Object.assign(this.diagnostics, {
        events: this.events,
        sequence: this.sequence,
        strength: force,
        dust: emitted,
      });
    }
    dt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
    if (this.trailTime > 0 && movement) {
      if (!movement.jump.canActOnGround || movement.parkour?.attached)
        this.trailTime = 0;
      else {
        const time = Math.min(dt, this.trailTime);
        this.trailTime -= time;
        if (
          s.dustEnabled &&
          s.dustIntensity > 0 &&
          movement.velocity.length() > 3
        ) {
          this.trailRemainder += time * 90 * s.dustIntensity;
          const count = Math.min(8, Math.floor(this.trailRemainder));
          this.trailRemainder -= count;
          const e = this.trailEvent;
          e.position
            .copy(movement.root.position)
            .setY(movement.jump.floorHeight);
          e.tangent.copy(movement.velocity).setY(0);
          e.horizontalSpeed = e.tangent.length();
          if (count > 0)
            this.trailEmissions += this.dust.emitLandingDust(
              e,
              this.trailForce * 0.65,
              s.dustIntensity,
              1,
              count,
            );
        }
      }
    }
    this.diagnostics.trailEmissions = this.trailEmissions;
    this.diagnostics.waves = this.advance(
      this.waves,
      dt,
      true,
      s.shockwaveEnabled && s.shockwaveIntensity > 0,
    );
    this.diagnostics.marks = this.advance(
      this.marks,
      dt,
      false,
      s.marksEnabled && s.markIntensity > 0,
    );
  }
  activate(p, event, life, radius, opacity, directional) {
    p.age = 0;
    p.life = life;
    p.radius = radius;
    p.opacity = opacity;
    p.directional = directional;
    const m = p.mesh;
    m.position.copy(event.position).addScaledVector(event.normal, 0.035);
    m.quaternion.setFromUnitVectors(UP, event.normal);
    // Geometry lies in XY; normal first, then flat ground orientation.
    m.rotateX(-Math.PI / 2);
    m.rotateZ(Math.atan2(-event.tangent.z, event.tangent.x));
    m.visible = true;
    m.material.opacity = opacity;
  }
  advance(pool, dt, expand, enabled) {
    let count = 0;
    for (const p of pool) {
      if (!p.mesh.visible) continue;
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1 || !enabled) {
        p.mesh.visible = false;
        continue;
      }
      count++;
      const r = p.radius * (expand ? 0.12 + 0.88 * (1 - (1 - t) ** 3) : 1);
      p.mesh.scale.set(r * (1 + p.directional * 0.8), r, 1);
      p.mesh.material.opacity = p.opacity * (1 - t) ** (expand ? 1.8 : 1.2);
    }
    return count;
  }
  reset() {
    this.trailTime = this.trailRemainder = 0;
    for (const p of [...this.waves, ...this.marks]) p.mesh.visible = false;
    this.camera?.reset();
  }
  dispose() {
    this.reset();
    for (const p of [...this.waves, ...this.marks]) p.mesh.material.dispose();
    this.geometry.dispose();
  }
}
