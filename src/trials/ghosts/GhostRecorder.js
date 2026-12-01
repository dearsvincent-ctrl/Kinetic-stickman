import { Matrix4, Quaternion, Vector3 } from "three";
import {
  courseDescriptor,
  descriptorSignature,
  COMPATIBILITY_VERSION,
} from "../TrialCompatibility.js";
import {
  GHOST_VERSION,
  GHOST_JOINTS,
  GHOST_LIMITS,
  TRACK_STRIDE,
  POSE_STRIDE,
  clone,
  ghostId,
  dataBytes,
  validateRecording,
} from "./GhostFormat.js";
/** Growable numeric buffers. Physics substeps own the trajectory; the final
 * fixed-step rig owns pose samples. Neither modifies controller or animation. */
export class GhostRecorder {
  constructor(course, build, settings = {}) {
    this.course = courseDescriptor(course);
    this.courseName = course.name;
    this.build = clone(build);
    this.settings = clone(settings);
    this.track = new Float64Array(1024 * TRACK_STRIDE);
    this.poseTimes = new Float64Array(1024);
    this.poses = new Float32Array(1024 * POSE_STRIDE);
    this.states = new Uint16Array(1024);
    this.count = 0;
    this.poseCount = 0;
    this.error = null;
    this.segmentPeak = 0;
    this.inverse = new Matrix4();
    this.matrix = new Matrix4();
    this.position = new Vector3();
    this.rotation = new Quaternion();
    this.scale = new Vector3();
  }
  check(extra) {
    if (this.error) return false;
    if (
      this.count * TRACK_STRIDE * 8 +
        this.poseCount * (8 + POSE_STRIDE * 4 + 2) +
        extra >
      GHOST_LIMITS.recording
    ) {
      this.error =
        "Recording exceeded the 16 MiB safety limit. Earlier ghosts are protected; this attempt remains a time-only result.";
      return false;
    }
    return true;
  }
  point(t, p, q, speed, force = false) {
    if (t > GHOST_LIMITS.duration || this.count >= GHOST_LIMITS.samples) {
      this.error =
        "Recording exceeds the supported duration/sample limit. Earlier ghosts are protected.";
      return;
    }
    if (!this.check(TRACK_STRIDE * 8)) return;
    this.segmentPeak = Math.max(this.segmentPeak, Math.max(0, speed));
    let o = (this.count - 1) * TRACK_STRIDE;
    if (this.count && t < this.track[o] - 1e-9) return;
    if (this.count && Math.abs(t - this.track[o]) < 1e-10) {
      if (!force) return;
      this.segmentPeak = Math.max(this.segmentPeak, this.track[o + 8]);
      this.count--;
    } else if (
      this.count &&
      !force &&
      t - this.track[o] < 1 / 120 - 1e-9 &&
      Math.hypot(
        p.x - this.track[o + 1],
        p.y - this.track[o + 2],
        p.z - this.track[o + 3],
      ) < 0.5
    )
      return;
    if ((this.count + 1) * TRACK_STRIDE > this.track.length) {
      const next = new Float64Array(
        Math.min(GHOST_LIMITS.samples, (this.track.length / TRACK_STRIDE) * 2) *
          TRACK_STRIDE,
      );
      next.set(this.track);
      this.track = next;
    }
    o = this.count++ * TRACK_STRIDE;
    this.track[o] = t;
    this.track[o + 1] = p.x;
    this.track[o + 2] = p.y;
    this.track[o + 3] = p.z;
    this.track[o + 4] = q.x;
    this.track[o + 5] = q.y;
    this.track[o + 6] = q.z;
    this.track[o + 7] = q.w;
    this.track[o + 8] = this.segmentPeak;
    this.segmentPeak = 0;
  }
  pose(t, character, flags = 0, force = false) {
    if (this.poseCount >= GHOST_LIMITS.poses) {
      this.error =
        "Pose recording safety limit reached. Earlier ghosts are protected.";
      return;
    }
    if (!this.check(8 + POSE_STRIDE * 4 + 2)) return;
    if (this.poseCount && t < this.poseTimes[this.poseCount - 1] - 1e-9) return;
    if (
      this.poseCount &&
      Math.abs(t - this.poseTimes[this.poseCount - 1]) < 1e-10
    ) {
      if (!force) return;
      this.poseCount--;
    }
    if (this.poseCount === this.poseTimes.length) {
      const n = Math.min(GHOST_LIMITS.poses, this.poseTimes.length * 2),
        times = new Float64Array(n),
        poses = new Float32Array(n * POSE_STRIDE),
        states = new Uint16Array(n);
      times.set(this.poseTimes);
      poses.set(this.poses);
      states.set(this.states);
      this.poseTimes = times;
      this.poses = poses;
      this.states = states;
    }
    const i = this.poseCount++,
      o = i * POSE_STRIDE;
    this.poseTimes[i] = t;
    this.states[i] = flags;
    character.root.updateWorldMatrix(true, true);
    character.root.quaternion.toArray(this.poses, o);
    this.inverse.copy(character.root.matrixWorld).invert();
    this.matrix
      .multiplyMatrices(this.inverse, character.joints.hips.matrixWorld)
      .decompose(this.position, this.rotation, this.scale);
    this.position.toArray(this.poses, o + 4);
    this.rotation.normalize().toArray(this.poses, o + 7);
    for (let j = 1; j < GHOST_JOINTS.length; j++)
      character.joints[GHOST_JOINTS[j]].quaternion.toArray(
        this.poses,
        o + 7 + j * 4,
      );
  }
  finish(result) {
    if (this.error) throw Error(this.error);
    if (!result.valid)
      throw Error("Only valid completed attempts become recordings");
    const data = {
      track: this.track.slice(0, this.count * TRACK_STRIDE),
      poseTimes: this.poseTimes.slice(0, this.poseCount),
      poses: this.poses.slice(0, this.poseCount * POSE_STRIDE),
      states: this.states.slice(0, this.poseCount),
    };
    const {
      build: ignoredBuild,
      course: ignoredCourse,
      date: ignoredDate,
      ...statistics
    } = result;
    const meta = {
      id: ghostId(),
      name: `${this.courseName} · ${result.score.toFixed(3)}s`,
      formatVersion: GHOST_VERSION,
      compatibilityVersion: COMPATIBILITY_VERSION,
      skeleton: "stickman-v1",
      origin: "local",
      course: this.course,
      courseName: this.courseName,
      signature: descriptorSignature(this.course),
      duration: result.elapsed,
      time: result.score,
      date: result.date,
      stats: clone(statistics),
      checkpointTimes: clone(result.checkpointTimes ?? []),
      build: this.build,
      settings: this.settings,
      byteLength: dataBytes(data),
      sampleCount: this.count,
      poseCount: this.poseCount,
    };
    return validateRecording({ meta, data });
  }
}
