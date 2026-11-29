import { sanitizeAnimationSettings } from "../sandbox/AnimationSettings.js";
import {
  superhumanCadence,
  displayCadence,
  RUNNING_LIMITS,
} from "./RunningClock.js";
import { MathUtils } from "three";
import { ANIME_STYLE } from "./AnimationStyle.js";
import { RunningGait } from "./RunningGait.js";
import { WalkingGait } from "./WalkingGait.js";

/** Authored contact excursion stays bounded while actual velocity drives
 * superhuman turnover. Walking, running and sprinting blend continuously. */
export class LocomotionAnimator {
  constructor(style = ANIME_STYLE.locomotion) {
    this.style = style;
    this.running = new RunningGait(style);
    this.walking = new WalkingGait(style);
    this.freeRunBlend = 0;
    this.phase = 0;
    this.time = 0;
    this.dt = 0;
    this.movementBlend = 0;
    this.runBlend = 0;
    this.sprintBlend = 0;
    this.highSpeedBlend = 0;
    this.aggression = 1;
    this.stride = style.walkStride;
    this.duty = style.walkDuty;
    this.lift = style.walkLift;
    this.cadence = 0;
    this.settings = sanitizeAnimationSettings();
    this.adaptiveRunning = true;
    this.posePhase = 0;
    this.armPhase = 0;
    this.sampleCadence = 0;
    this.armCadence = 0;
    this.fastWeight = 0;
    this.frameInterval = 1 / 60;
    this.previousPhase = 0;
    this.diagnostics = {
      actualSpeed: 0,
      cadence: 0,
      sampleCadence: 0,
      phase: 0,
      samplePhase: 0,
      armCadence: 0,
      aliasLimited: false,
      fastWeight: 0,
    };
  }

  update(
    dt,
    {
      speed = 0,
      actualSpeed = speed,
      combatWeight = 0,
      cadenceLimit = Infinity,
      allowSuperhuman = true,
      renderDt = dt,
    } = {},
  ) {
    const s = this.style,
      tune = this.settings;
    this.dt = dt;
    const permitted = this.adaptiveRunning && allowSuperhuman;
    const responsiveness = permitted ? tune.animationResponsiveness : 1;
    const response = s.response * responsiveness;
    this.fastWeight = MathUtils.damp(
      this.fastWeight,
      permitted
        ? MathUtils.smoothstep(
            actualSpeed,
            RUNNING_LIMITS.growthStart,
            RUNNING_LIMITS.fullCycleSpeed,
          ) * this.freeRunBlend
        : 0,
      response,
      dt,
    );
    const observedFrame = Math.max(dt, Math.min(0.1, renderDt));
    // Lower the sampling budget immediately on an FPS drop; recover smoothly.
    this.frameInterval = Math.max(
      observedFrame,
      MathUtils.damp(this.frameInterval, observedFrame, 8, dt),
    );
    speed = Math.max(0, speed);
    this.time += dt;
    this.movementBlend = MathUtils.damp(
      this.movementBlend,
      Math.min(speed / 0.25, 1),
      response,
      dt,
    );
    this.runBlend = MathUtils.damp(
      this.runBlend,
      MathUtils.smoothstep(speed, s.runStart, s.runFull),
      response,
      dt,
    );
    this.sprintBlend = MathUtils.damp(
      this.sprintBlend,
      MathUtils.smoothstep(speed, s.sprintStart, s.sprintFull),
      response,
      dt,
    );
    // Keep the existing bounded aggression accent independent of the new
    // actual-speed cadence clock below. Neither owns physical travel.
    const speedRatio = Number.isFinite(actualSpeed)
      ? Math.max(1, actualSpeed / s.highSpeedStart)
      : 1;
    this.highSpeedBlend = MathUtils.damp(
      this.highSpeedBlend,
      MathUtils.smoothstep(Math.log2(speedRatio), 0, Math.log2(100)),
      response,
      dt,
    );
    this.freeRunBlend = this.runBlend * (1 - combatWeight);
    const aggression = Number.isFinite(this.aggression)
      ? MathUtils.clamp(this.aggression, 0, 1.5)
      : 1;
    this.running.highSpeedDrive =
      this.highSpeedBlend * this.freeRunBlend * this.movementBlend * aggression;
    const walkStride = MathUtils.lerp(
      s.creepStride,
      s.walkStride,
      MathUtils.smoothstep(speed, 0.05, 1.3),
    );
    const fast = MathUtils.smoothstep(speed, 0.2, 5.2);
    const freeStride = MathUtils.lerp(
      MathUtils.lerp(walkStride, s.runStride, this.runBlend),
      s.sprintStride,
      this.sprintBlend,
    );
    const freeDuty = MathUtils.lerp(
      MathUtils.lerp(s.walkDuty, s.runDuty, this.runBlend),
      s.sprintDuty,
      this.sprintBlend,
    );
    const freeLift = MathUtils.lerp(
      MathUtils.lerp(s.walkLift, s.runLift, this.runBlend),
      s.sprintLift,
      this.sprintBlend,
    );
    const guardStride = MathUtils.lerp(0.25, s.guardStride, fast);
    const guardDuty = MathUtils.lerp(0.55, s.guardDuty, fast);
    this.stride = MathUtils.damp(
      this.stride,
      MathUtils.clamp(
        MathUtils.lerp(freeStride, guardStride, combatWeight) *
          MathUtils.lerp(
            1,
            permitted ? tune.strideLength : 1,
            this.freeRunBlend,
          ),
        0.15,
        RUNNING_LIMITS.maxStride,
      ),
      response,
      dt,
    );
    this.duty = MathUtils.damp(
      this.duty,
      MathUtils.lerp(freeDuty, guardDuty, combatWeight),
      response,
      dt,
    );
    this.lift = MathUtils.damp(
      this.lift,
      MathUtils.lerp(
        freeLift,
        MathUtils.lerp(0.045, s.guardLift, fast),
        combatWeight,
      ),
      response,
      dt,
    );
    this.cadence =
      speed < 0.015
        ? 0
        : Math.min(
            MathUtils.lerp(s.maxCadence, s.guardCadence, combatWeight),
            cadenceLimit,
            (speed * this.duty) / this.stride,
          );
    // Actual speed drives turnover; contact excursion stays human-sized.
    const normalCadence = this.cadence;
    const base = (6 * s.sprintDuty) / s.sprintStride;
    const runRate = superhumanCadence(
      actualSpeed,
      base,
      tune.runningCadence,
      tune.cadenceGrowth,
      tune.strideLength,
    );
    if (permitted && speed >= 0.015 && this.freeRunBlend > 0.001) {
      const tunedOrdinary =
        normalCadence *
        MathUtils.lerp(1, tune.runningCadence, this.freeRunBlend);
      this.cadence = Math.min(
        cadenceLimit,
        MathUtils.lerp(tunedOrdinary, runRate, this.fastWeight),
      );
    }
    this.previousPhase = this.phase;
    this.phase += this.cadence * Math.min(dt, 0.1);
    this.sampleCadence = displayCadence(this.cadence, this.frameInterval);
    this.posePhase += this.sampleCadence * Math.min(dt, 0.1);
    const armRate =
      this.cadence *
      MathUtils.lerp(1, permitted ? tune.armSwingSpeed : 1, this.freeRunBlend);
    this.armCadence = displayCadence(armRate, this.frameInterval);
    const armAdvance = this.armCadence * Math.min(dt, 0.1);
    this.armPhase += armAdvance;
    if (!permitted || tune.armSwingSpeed === 1) {
      // Rejoin the opposite-leg rhythm after live experimentation. Preserve
      // phase continuity and the display budget instead of snapping the arms.
      const error =
        Math.atan2(
          Math.sin((this.posePhase - this.armPhase) * Math.PI * 2),
          Math.cos((this.posePhase - this.armPhase) * Math.PI * 2),
        ) /
        (Math.PI * 2);
      const room = Math.max(0, (0.42 * dt) / this.frameInterval - armAdvance);
      this.armPhase += MathUtils.clamp(
        error * (1 - Math.exp(-8 * responsiveness * dt)),
        -room,
        room,
      );
    }
    const d = this.diagnostics;
    d.actualSpeed = actualSpeed;
    d.cadence = this.cadence;
    d.sampleCadence = this.sampleCadence;
    d.phase = this.phase;
    d.samplePhase = this.posePhase;
    d.armCadence = this.armCadence;
    d.armPhase = this.armPhase;
    d.aliasLimited = this.sampleCadence < this.cadence - 0.01;
    d.fastWeight = this.fastWeight;
    return this;
  }

  sampleUpperBody(pose, phaseOffset = 0, acceleration = 0) {
    const s = this.style;
    this.sampleOffset = phaseOffset;
    const angle = (this.posePhase + phaseOffset) * Math.PI * 2;
    const wave = Math.cos(angle),
      swing = Math.sin(angle);
    const weight = this.movementBlend;
    const amplitude =
      MathUtils.lerp(
        MathUtils.lerp(s.walkArm, s.runArm, this.runBlend),
        s.sprintArm,
        this.sprintBlend,
      ) * weight;
    const breath = Math.sin(this.time * 2.1);
    const bob =
      MathUtils.lerp(s.bob, s.sprintBob, this.sprintBlend) * this.runBlend;
    pose.hipX = swing * MathUtils.lerp(0.012, 0.02, this.sprintBlend) * weight;
    pose.hipZ = 0;
    pose.hipY =
      0.955 -
      weight * (0.015 + 0.035 * this.runBlend + 0.045 * this.sprintBlend) +
      Math.cos(angle * 2) * bob * weight +
      breath * 0.004 * (1 - weight);
    pose.hipYaw =
      swing *
      MathUtils.lerp(
        MathUtils.lerp(s.walkHipTwist, s.hipTwist, this.runBlend),
        s.sprintTwist,
        this.sprintBlend,
      ) *
      weight;
    pose.hipRoll = -swing * 0.02 * weight;
    pose.spinePitch =
      -MathUtils.lerp(
        MathUtils.lerp(s.walkLean, s.runLean, this.runBlend),
        s.sprintLean,
        this.sprintBlend,
      ) * weight;
    pose.spineYaw = -pose.hipYaw * s.shoulderCounter;
    pose.spineRoll = swing * 0.025 * weight;
    pose.headPitch = MathUtils.lerp(-0.015, 0.1, this.sprintBlend) * weight;
    for (let i = 0; i < 2; i++) {
      const arm = pose.arms[i],
        sign = i === 0 ? -1 : 1;
      const drive = i === 0 ? wave : -wave;
      arm.x = -drive * amplitude;
      arm.y =
        drive * (0.035 * this.runBlend + 0.065 * this.sprintBlend) * weight;
      arm.z = sign * (0.055 + 0.03 * this.sprintBlend);
      arm.elbow =
        0.12 +
        MathUtils.lerp(s.runElbow, s.sprintElbow, this.sprintBlend) *
          this.runBlend *
          weight +
        Math.max(0, drive) * 0.12 * weight;
    }
    this.running.applyBody(
      pose,
      this,
      this.posePhase + phaseOffset,
      acceleration,
    );
    const driveWeight = this.running.highSpeedDrive;

    pose.spinePitch -= s.highSpeedLean * driveWeight;
    pose.spineYaw -= pose.hipYaw * s.highSpeedShoulderCounter * driveWeight;
    // Add force along the existing opposing pump, yielding to its brief
    // launch/flight trail rather than widening the arms into a flail.
    for (let i = 0; i < 2; i++) {
      const drive = Math.cos(
        (this.armPhase + phaseOffset + i * 0.5 - 0.22) * Math.PI * 2,
      );
      pose.arms[i].x +=
        drive * s.highSpeedArm * driveWeight * (1 - this.running.trail);
    }
  }
}
