import { LandingImpact } from "./LandingImpact.js";
import { advanceGround } from "./GroundLocomotion.js";
import { agilityResponse } from "./MovementAbilities.js";
import { MOVEMENT_DEFAULTS } from "./MovementConfig.js";
import { createAnalogueProfile } from "./AnalogueLocomotion.js";
const AIR_PROFILE = createAnalogueProfile(MOVEMENT_DEFAULTS.locomotion);
import { Vector3 } from "three";
import {
  intendedJumpFacing,
  selectDoubleJumpFlip,
} from "./JoystickGestures.js";
import { dampAngle, dampFactor } from "../core/math.js";
import { DashState } from "./DashState.js";
import { ParkourState } from "../traversal/ParkourState.js";
import { JumpState } from "./JumpState.js";
import { resolveMovementConfig } from "./MovementConfig.js";
import { speedForMagnitude } from "./AnalogueLocomotion.js";

export const TARGET_FACING_CONFIG = Object.freeze({
  turnRate: 6,
  response: 13,
});

/** Input -> desired velocity -> world adapter -> actor transform.
 * This layer never writes to individual rig joints.
 */
export class CharacterController {
  constructor(root, world, options = {}) {
    const {
      radius = 0.36,
      facingTurnRate = TARGET_FACING_CONFIG.turnRate,
      facingResponse = TARGET_FACING_CONFIG.response,
    } = options;
    this.config = resolveMovementConfig(options);
    this.root = root;
    this.world = world;
    this.walkingSpeed = this.config.locomotion.walkSpeed;
    this.runSpeed = this.config.locomotion.runSpeed;
    this.walkSpeed = this.runSpeed; // Legacy public name for the normal-run anchor.
    this.sprintSpeed = this.config.locomotion.sprintSpeed;
    this.radius = radius;
    this.faceInputWhenBlocked = options.faceInputWhenBlocked ?? false;
    this.blockedInputHeading = null;
    this.velocity = new Vector3();
    this.speed = 0;
    this.heading = 0;
    this.facingTarget = null;
    this.facingTurnRate = facingTurnRate;
    this.facingResponse = facingResponse;
    this.motionDriver = null;
    this.brakingRequested = false;
    this.braking = {
      requested: false,
      engaged: false,
      wasEngaged: false,
      active: false,
      sequence: 0,
      elapsed: 0,
      distance: 0,
      initialSpeed: 0,
      deceleration: 0,
      stoppingTime: null,
      stoppingDistance: null,
      direction: new Vector3(0, 0, -1),
      normal: new Vector3(0, 1, 0),
    };
    this.groundTurnSign = 1;
    this.groundTelemetry = {
      currentSpeed: 0,
      requestedSpeed: 0,
      currentHeading: 0,
      requestedHeading: 0,
    };
    this.desired = new Vector3();
    this.displacement = new Vector3();
    this.previous = new Vector3();
    this.next = new Vector3();
    this.dashDirection = new Vector3();
    this.airDelta = new Vector3();
    this.groundDash = new DashState(this.config.groundDash);
    this.groundDash.mode = "ground";
    this.airDash = new DashState(this.config.aerialDash);
    this.airDash.mode = "air";
    this.dash = this.groundDash;
    this.dashSequence = 0;
    this.jump = new JumpState(this.config.jump);
    this.landingImpact = new LandingImpact();
    this.contactVelocity = new Vector3();
    this.contactPosition = new Vector3();
    this.contactEnd = new Vector3();
    this.contactNormal = new Vector3(0, 1, 0);
    this.parkour =
      world.querySurface &&
      world.parkourEnabled !== false &&
      options.parkour !== false
        ? new ParkourState(world, options.parkourConfig)
        : null;
    this.verticalStart = new Vector3();
    this.elevationResult = new Vector3();
    this.airDashesUsed = 0;
    this.movementState = "locomotion";
    this.dashRequested = false;
    this.requestedDashMode = null;
    this.jumpRequested = false;
    this.jumpReferenceYaw = 0;
    this.jumpEvent = { sequence: 0, kind: null, referenceYaw: 0 };
    this.jumpIntent = {
      move: { x: 0, y: 0 },
      cameraYaw: 0,
      referenceYaw: 0,
      captured: false,
    };
  }

  applyMovementConfig(config) {
    // Retain velocity, ability counts, cooldowns and the current jump/dash.
    this.config = config;
    this.walkingSpeed = config.locomotion.walkSpeed;
    this.runSpeed = this.walkSpeed = config.locomotion.runSpeed;
    this.sprintSpeed = config.locomotion.sprintSpeed;
    this.jump.configure(config.jump);
    this.groundDash.configure(config.groundDash);
    this.airDash.configure(config.aerialDash);
  }

  requestDash() {
    if (!this.canDash) return false;
    this.dashRequested = true;
    this.requestedDashMode = this.jump.airborne ? "air" : "ground";
    return true;
  }

  get airDashesRemaining() {
    return Math.max(0, this.config.maxAerialDashes - this.airDashesUsed);
  }

  get canDash() {
    if (
      this.parkour?.attached ||
      this.dashRequested ||
      this.dash.active ||
      this.jumpRequested
    )
      return false;
    return this.jump.airborne
      ? this.airDashesRemaining > 0 && this.airDash.ready
      : this.jump.canActOnGround && this.groundDash.ready;
  }

  tickDashCooldowns(dt) {
    this.groundDash.tickCooldown(dt);
    this.airDash.tickCooldown(dt);
  }

  get canJump() {
    if (this.parkour?.attached) return !this.jumpRequested;
    // Ground dash is interruptible. Vertical eligibility and the aerial dash
    // remain independent. Physical touchdown restores ground actions while
    // the visual landing compression may still be recovering.
    return (
      this.jump.canJump &&
      !this.jumpRequested &&
      !(
        this.jump.canActOnGround &&
        this.dash.active &&
        this.dash.mode !== "ground"
      ) &&
      !(
        this.jump.canActOnGround &&
        this.dashRequested &&
        this.requestedDashMode !== "ground"
      )
    );
  }

  requestJump(input = null, cameraYaw = 0) {
    if (!this.canJump) return false;
    this.jumpRequested = true;
    this.jumpIntent.captured = Boolean(input);
    if (input) {
      this.jumpIntent.move.x = input.move.x;
      this.jumpIntent.move.y = input.move.y;
      this.jumpIntent.cameraYaw = cameraYaw;
      this.jumpIntent.referenceYaw = this.heading;
    }
    return true;
  }

  update(dt, input, cameraYaw, facingTarget = null, motionDriver = null) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.brakingRequested = Boolean(input.braking);
    this.braking.requested = this.brakingRequested;
    this.braking.wasEngaged = this.braking.engaged;
    this.braking.engaged = this.braking.active = false;
    this.braking.deceleration = 0;
    // A fourth-argument velocity intent is also accepted by small adapters;
    // existing callers retain the original fourth-argument facing target.
    if (!motionDriver && facingTarget?.velocity) {
      motionDriver = facingTarget;
      facingTarget = null;
    }
    this.motionDriver =
      Number.isFinite(motionDriver?.velocity?.x) &&
      Number.isFinite(motionDriver?.velocity?.z) &&
      Number.isFinite(motionDriver?.heading) &&
      !this.jumpRequested &&
      !this.dashRequested &&
      !this.dash.active &&
      !this.parkour?.attached
        ? motionDriver
        : null;
    const x = input.move.x;
    const y = input.move.y;
    const magnitude = Math.min(1, Math.hypot(x, y));
    const extension = input.movementMagnitude ?? magnitude;
    this.airMaximum = speedForMagnitude(extension, AIR_PROFILE);
    // Optional AI velocity intent; human analogue input follows its original path.
    const maximum = Number.isFinite(input.locomotionSpeed)
      ? Math.max(0, Math.min(this.sprintSpeed, input.locomotionSpeed))
      : speedForMagnitude(extension, this.config.analogue);
    if (Number.isFinite(input.locomotionSpeed))
      this.airMaximum = Math.min(
        maximum,
        this.jump.config.airSpeedLimit ?? maximum,
      );
    const sin = Math.sin(cameraYaw),
      cos = Math.cos(cameraYaw);
    // Forward points away from the camera; right is screen-right on the floor.
    this.desired.set(x * cos - y * sin, 0, -x * sin - y * cos);
    if (this.desired.lengthSq() > 0) this.desired.setLength(maximum);
    this.parkour?.begin(dt);
    if (this.jumpRequested && this.parkour?.attached) {
      this.jumpRequested = false;
      const intent = this.jumpIntent.captured ? this.jumpIntent : input;
      this.parkour.jumpOff(
        this,
        intent,
        this.jumpIntent.captured ? this.jumpIntent.cameraYaw : cameraYaw,
      );
      this.jumpIntent.captured = false;
    }
    if (this.parkour?.update(dt, this, extension)) {
      const unused = this.parkour.unusedTime;
      this.tickDashCooldowns(dt - unused);
      if (unused < 1e-10) return;
      dt = unused;
    }
    this.syncSupport();
    this.dashDirection.copy(this.desired);
    if (this.dashRequested) {
      this.dashRequested = false;
      const airborne = this.requestedDashMode === "air";
      this.requestedDashMode = null;
      this.dash = airborne ? this.airDash : this.groundDash;
      if (airborne && this.velocity.lengthSq() > 0.04)
        this.dashDirection.copy(this.velocity);
      if (this.dashDirection.lengthSq() < 0.0001)
        this.dashDirection.set(
          -Math.sin(this.heading),
          0,
          -Math.cos(this.heading),
        );
      this.dashDirection.normalize();
      if (
        this.dash.start(
          this.dashDirection,
          Math.max(0, this.velocity.dot(this.dashDirection)),
          airborne
            ? Math.max(
                this.airMaximum,
                this.velocity.length(),
                this.config.aerialDash.exitSpeed,
              )
            : maximum,
        )
      ) {
        this.dash.sequence = ++this.dashSequence;
        if (airborne) this.airDashesUsed++;
        this.movementState = airborne ? "aerial-dash" : "dash";
      }
      // Releasing the stick during a dash retains its current trajectory.
      this.dashDirection.copy(this.desired);
    }
    if (this.jumpRequested) {
      this.jumpRequested = false;
      // End the impulse, not the resolved velocity. This also handles rapid
      // Dash -> Jump entries before a simulation tick without stacking bursts.
      if (this.groundDash.active) this.groundDash.finish("jumped");
      const airborne = this.jump.airborne,
        intent = this.jumpIntent.captured ? this.jumpIntent : input,
        intentYaw = this.jumpIntent.captured
          ? this.jumpIntent.cameraYaw
          : cameraYaw;
      const flipReference = this.jumpIntent.captured
        ? this.jumpIntent.referenceYaw
        : this.heading;
      this.jumpIntent.captured = false;
      if (!airborne)
        this.jumpReferenceYaw = intendedJumpFacing(
          intent,
          intentYaw,
          this.velocity,
          this.heading,
        );
      if (this.jump.start()) {
        this.jumpEvent.sequence = this.jump.sequence;
        this.jumpEvent.kind = airborne
          ? selectDoubleJumpFlip(intent, intentYaw, flipReference)
          : null;
        this.jumpEvent.referenceYaw = airborne
          ? flipReference
          : this.jumpReferenceYaw;
        this.movementState = "jump";
      }
    }
    this.facingTarget =
      this.jump.canActOnGround &&
      !(this.dash.active && this.dash.mode === "air") &&
      Number.isFinite(facingTarget?.x) &&
      Number.isFinite(facingTarget?.z)
        ? facingTarget
        : null;
    if (!this.jump.ready) {
      this.updateJump(dt, maximum);
      this.tickDashCooldowns(dt);
      this.parkour?.tryAttach(this, extension);
      return;
    }
    let remaining = dt;
    while (this.dash.active && remaining > 1e-10) {
      const step = Math.min(
        remaining,
        this.dash.config.maxSubstep,
        this.dash.config.duration - this.dash.elapsed,
      );
      const distance = this.dash.advance(step, this.dashDirection);
      this.displacement.copy(this.dash.direction).multiplyScalar(distance);
      this.velocity.copy(this.dash.direction).multiplyScalar(this.dash.speed);
      const travelled = this.move(step);
      this.dash.distanceTravelled += travelled;
      remaining -= step;
      const blocked = distance > 1e-9 && travelled < 1e-9;
      if (blocked || this.dash.elapsed >= this.dash.config.duration - 1e-10) {
        this.dash.finish(blocked ? "blocked" : "completed");
        this.movementState = "locomotion";
        // Preserve the resolved endpoint momentum. Ordinary acceleration and
        // deceleration blend from it on the next locomotion step.
        this.speed = this.velocity.length();
      }
    }
    if (remaining > 1e-10) this.updateLocomotion(remaining, maximum);
    this.tickDashCooldowns(dt);
    this.syncSupport();
    this.parkour?.tryAttach(this, extension);
  }

  syncSupport() {
    if (!this.world.supportHeight || this.jump.airborne) return;
    const floor = this.world.supportHeight(this.root.position, this.radius);
    if (this.root.position.y > floor + 0.02) {
      this.jump.phase = "airborne";
      this.jump.floorHeight = 0;
      this.jump.height = this.root.position.y;
      this.jump.verticalVelocity = 0;
      this.jump.jumpCount = Math.max(1, this.jump.jumpCount);
      this.jump.elapsed = 0;
    } else this.jump.floorHeight = floor;
  }

  updateJump(dt, maximum) {
    let remaining = dt;
    while (remaining > 1e-10) {
      if (this.world.resolveElevation && this.jump.airborne)
        this.jump.floorHeight = 0;
      this.verticalStart.copy(this.root.position);
      const step = Math.min(
        remaining,
        Math.max(1e-8, this.jump.timeToBoundary),
        this.motionDriver ? 1 / 120 : Infinity,
        this.dash.active ? this.dash.config.maxSubstep : Infinity,
        this.dash.active
          ? Math.max(1e-8, this.dash.config.duration - this.dash.elapsed)
          : Infinity,
      );
      if (this.dash.active) {
        const distance = this.dash.advance(step, this.dashDirection);
        this.displacement.copy(this.dash.direction).multiplyScalar(distance);
        this.velocity.copy(this.dash.direction).multiplyScalar(this.dash.speed);
        const travelled = this.move(step);
        this.dash.distanceTravelled += travelled;
        if (
          (distance > 1e-9 && travelled < 1e-9) ||
          this.dash.elapsed >= this.dash.config.duration - 1e-10
        )
          this.dash.finish(
            distance > 1e-9 && travelled < 1e-9 ? "blocked" : "completed",
          );
      } else if (this.jump.airborne || this.jump.phase === "takeoff")
        this.updateAir(step, maximum);
      else this.updateLocomotion(step, maximum);
      const wasAirborne = this.jump.airborne;
      if (wasAirborne && this.motionDriver) {
        const assist = Number.isFinite(this.motionDriver.verticalAssist)
          ? Math.max(-128, Math.min(128, this.motionDriver.verticalAssist))
          : 0;
        // Add bounded acceleration without replacing gravity, jump phase,
        // launch state or ability counts. JumpState still resolves touchdown.
        this.jump.verticalVelocity += assist * step;
        this.jump.height -= 0.5 * assist * step * step;
      }
      const incomingY = this.jump.verticalVelocity;
      const incomingHeight = this.jump.height;
      this.contactVelocity.copy(this.velocity);
      this.jump.advance(step);
      let touchedDown = wasAirborne && !this.jump.airborne;
      if (wasAirborne && !this.jump.airborne) this.airDashesUsed = 0;
      this.root.position.y = this.jump.height;
      if (this.world.resolveElevation && wasAirborne) {
        const impact = this.jump.airborne
          ? Math.abs(this.jump.verticalVelocity)
          : this.jump.landingSpeed;
        this.contactEnd.copy(this.root.position);
        this.world.resolveElevation(
          this.verticalStart,
          this.root.position,
          this.radius,
          this.elevationResult,
        );
        this.root.position.copy(this.elevationResult);
        this.jump.height = this.root.position.y;
        this.world.resolveVelocity(this.velocity);
        if (this.world.ceilingHit)
          this.jump.verticalVelocity = Math.min(0, this.jump.verticalVelocity);
        if (this.world.floorHit) {
          touchedDown = true;
          const support = this.world.supportHeight(
            this.root.position,
            this.radius,
          );
          if (support >= this.root.position.y - 0.015)
            this.jump.land(support, impact);
          else {
            // A fast actor may touch a roof and leave its far edge in the same
            // step. Absorb downward impact, then fall; do not carry the old
            // falling velocity through a real contact or grant free air jumps.
            this.jump.phase = "airborne";
            this.jump.floorHeight = 0;
            this.jump.verticalVelocity = 0;
            this.jump.jumpCount = 1;
            this.jump.elapsed = 0;
          }
          this.airDashesUsed = 0;
        }
      }
      if (touchedDown) {
        const impactSpeed = Math.sqrt(
          Math.max(
            0,
            incomingY * incomingY +
              2 *
                this.jump.config.gravity *
                (incomingHeight - this.root.position.y),
          ),
        );
        if (this.jump.canActOnGround) this.jump.landingSpeed = impactSpeed;
        this.contactVelocity.y = -impactSpeed;
        if (this.world.floorNormal)
          this.contactNormal.copy(this.world.floorNormal);
        else this.contactNormal.set(0, 1, 0);
        this.contactPosition.copy(this.root.position);
        if (
          this.world.resolveElevation &&
          this.contactEnd.y < this.verticalStart.y - 1e-8
        ) {
          const fraction = Math.max(
            0,
            Math.min(
              1,
              (this.verticalStart.y - this.root.position.y) /
                (this.verticalStart.y - this.contactEnd.y),
            ),
          );
          this.contactPosition.lerpVectors(
            this.verticalStart,
            this.contactEnd,
            fraction,
          );
          this.contactPosition.y = this.root.position.y;
        }
        this.landingImpact.record(
          this.contactPosition,
          this.contactVelocity,
          this.contactNormal,
          this.config.abilities.landingStability,
        );
      }
      this.syncSupport();
      if (this.world.supportHeight && this.jump.airborne)
        this.jump.landingFloor = this.world.supportHeight(
          this.root.position,
          this.radius,
        );
      remaining -= step;
    }
    this.movementState = this.dash.active
      ? this.jump.airborne
        ? "aerial-dash"
        : "dash"
      : this.jump.ready
        ? "locomotion"
        : "jump";
  }

  updateAir(dt, maximum) {
    if (this.motionDriver) {
      this.updateDriven(dt);
      return;
    }
    const abilities = this.config.abilities;
    const speed = this.velocity.length();
    const hasIntent = maximum > 0.01;
    const target = this.dashDirection.copy(this.desired);
    const dot =
      speed > 1e-6 && target.lengthSq() > 1e-8
        ? this.velocity.dot(target) / (speed * target.length())
        : 1;
    // Ground speed never supplies airborne propulsion. Preserve inherited
    // momentum while steering; opposite input deliberately brakes it.
    const airLimit =
      (this.airMaximum ?? maximum) * Math.sqrt(abilities.airAcceleration);
    if (hasIntent && target.lengthSq() > 1e-8)
      target.setLength(speed > airLimit && dot >= 0 ? speed : airLimit);
    const response = hasIntent
      ? dot > 0.999
        ? 3.5
        : this.jump.config.airControl
      : this.jump.config.airDrag * abilities.airBraking;
    const acceleration =
      (!hasIntent || dot < 0
        ? 24 * abilities.airBraking
        : 24 *
          abilities.airAcceleration *
          (dot > 0.999 ? 1 : this.jump.config.airControl / 3.5)) *
      agilityResponse(abilities.agility);
    const delta = this.airDelta.subVectors(target, this.velocity);
    const distance = delta.length();
    // Exact bounded first-order integration: constant acceleration until the
    // error is small enough for an exponential tail. No frame-size clamp.
    const linear =
      response > 0 && acceleration > 0
        ? Math.min(
            dt,
            Math.max(0, (distance - acceleration / response) / acceleration),
          )
        : 0;
    this.displacement.copy(this.velocity).multiplyScalar(linear);
    if (distance > 1e-12 && linear > 0) {
      delta.multiplyScalar(acceleration / distance);
      this.displacement.addScaledVector(delta, 0.5 * linear * linear);
      this.velocity.addScaledVector(delta, linear);
    }
    const rest = dt - linear;
    const blend = dampFactor(response, rest);
    const contribution = response > 0 ? blend / response : rest;
    delta
      .copy(this.velocity)
      .sub(target)
      .multiplyScalar(contribution)
      .addScaledVector(target, rest);
    this.displacement.add(delta);
    this.velocity.lerp(target, blend);
    this.move(dt);
  }

  updateLocomotion(dt, maximum) {
    if (this.motionDriver) {
      this.updateDriven(dt);
      return;
    }
    if (this.config.ground) {
      advanceGround(this, dt);
      const travelled = this.move(dt);
      if (this.braking.engaged) {
        this.braking.distance += travelled;
        if (
          this.velocity.length() < 0.01 &&
          this.braking.stoppingTime == null
        ) {
          this.braking.stoppingTime = this.braking.elapsed;
          this.braking.stoppingDistance = this.braking.distance;
        }
      }
      return;
    }
    this.velocity.lerp(
      this.desired,
      dampFactor(
        maximum > 0.01
          ? this.config.analogue.accelerationResponse *
              this.config.abilities.groundAcceleration *
              agilityResponse(this.config.abilities.agility)
          : this.config.analogue.decelerationResponse *
              agilityResponse(this.config.abilities.agility) *
              (this.jump.phase === "landing"
                ? Math.sqrt(this.config.abilities.landingStability)
                : 1),
        dt,
      ),
    );
    if (this.velocity.lengthSq() < 0.0001 && maximum < 0.01)
      this.velocity.set(0, 0, 0);
    this.displacement.copy(this.velocity).multiplyScalar(dt);
    this.move(dt);
  }

  updateDriven(dt) {
    this.velocity.set(
      this.motionDriver.velocity.x,
      0,
      this.motionDriver.velocity.z,
    );
    this.displacement.copy(this.velocity).multiplyScalar(dt);
    this.move(dt);
  }

  move(dt) {
    this.previous.copy(this.root.position);
    this.parkour?.observe(this.velocity);
    this.world.move(this.previous, this.displacement, this.radius, this.next);
    // The flat world adapter resolves XZ collisions; JumpState owns elevation.
    this.next.y = this.previous.y;
    if (
      this.motionDriver &&
      Math.hypot(this.next.x - this.previous.x, this.next.z - this.previous.z) >
        Math.hypot(this.displacement.x, this.displacement.z) + 1e-5
    ) {
      // An adapter may recover an externally introduced overlap. A captured
      // approach must never turn that recovery into an unbudgeted teleport.
      this.next.copy(this.previous);
      this.velocity.set(0, 0, 0);
      this.motionDriver.collisionRecovery = true;
    }
    this.root.position.copy(this.next);
    const contactResolved =
      this.world.resolveVelocity?.(this.velocity) === true;
    const actualX = this.next.x - this.previous.x;
    const actualZ = this.next.z - this.previous.z;
    // Circular contacts resolve along their normal, retaining tangent momentum.
    // The original per-axis cancellation remains exact for the flat arena.
    if (!contactResolved) {
      if (Math.abs(actualX - this.displacement.x) > 0.000001) {
        this.velocity.x = 0;
      }
      if (Math.abs(actualZ - this.displacement.z) > 0.000001) {
        this.velocity.z = 0;
      }
    }
    const distance = this.next.distanceTo(this.previous);
    this.speed = distance / dt;
    const blocked =
      contactResolved ||
      Math.abs(actualX - this.displacement.x) > 0.000001 ||
      Math.abs(actualZ - this.displacement.z) > 0.000001;
    if (this.faceInputWhenBlocked && this.jump.ready && !this.dash.active) {
      if (this.desired.lengthSq() > 0.001)
        this.blockedInputHeading = blocked
          ? Math.atan2(-this.desired.x, -this.desired.z)
          : null;
      // Retain the last joystick facing through collision-induced residual
      // sliding after release. This is input intent, never opponent auto-aim.
    } else this.blockedInputHeading = null;
    if (this.motionDriver) {
      const difference = Math.atan2(
        Math.sin(this.motionDriver.heading - this.heading),
        Math.cos(this.motionDriver.heading - this.heading),
      );
      const maximum = Math.max(0, this.motionDriver.turnRate ?? 24) * dt;
      this.heading += Math.max(-maximum, Math.min(maximum, difference));
      this.root.rotation.y = this.heading;
    } else if (this.facingTarget) {
      // Facing is independent of travel: never steer or pull the root toward
      // a nearby target. Resolve yaw from the collision-corrected position.
      const dx = this.facingTarget.x - this.next.x;
      const dz = this.facingTarget.z - this.next.z;
      if (dx * dx + dz * dz > 1e-10) {
        const desired = Math.atan2(-dx, -dz);
        const damped = dampAngle(
          this.heading,
          desired,
          this.facingResponse,
          dt,
        );
        const maximum = Math.max(0, this.facingTurnRate) * dt;
        this.heading += Math.max(
          -maximum,
          Math.min(maximum, damped - this.heading),
        );
        this.root.rotation.y = this.heading;
      }
    } else if (this.speed > 0.03 || this.blockedInputHeading !== null) {
      this.heading = dampAngle(
        this.heading,
        this.blockedInputHeading ?? Math.atan2(-actualX, -actualZ),
        this.config.ground && this.jump.canActOnGround
          ? Math.min(100, 13 * (this.config.abilities.agility ?? 1) ** 0.7)
          : 13 * agilityResponse(this.config.abilities.agility),
        dt,
      );
      this.root.rotation.y = this.heading;
    }
    return distance;
  }

  stop() {
    this.landingImpact.reset();
    this.brakingRequested = false;
    this.braking.engaged = this.braking.active = this.braking.requested = false;
    this.motionDriver = null;
    this.parkour?.cancel(this);
    this.blockedInputHeading = null;
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.dashRequested = false;
    this.requestedDashMode = null;
    this.jumpRequested = false;
    if (this.dash.active) this.dash.finish("cancelled");
    this.movementState = this.jump.ready ? "locomotion" : "jump";
  }
}
