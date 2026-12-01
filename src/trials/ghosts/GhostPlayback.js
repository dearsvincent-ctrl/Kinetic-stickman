import { Quaternion } from "three";
import { GHOST_JOINTS, TRACK_STRIDE, POSE_STRIDE } from "./GhostFormat.js";
function bracket(array, count, stride, time, out) {
  let lo = 0,
    hi = count - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (array[m * stride] <= time) lo = m;
    else hi = m;
  }
  out.lo = lo;
  out.hi = hi;
  out.t = Math.max(
    0,
    Math.min(
      1,
      (time - array[lo * stride]) /
        (array[hi * stride] - array[lo * stride] || 1),
    ),
  );
  return out;
}
/** A trajectory player, never a second simulated character. No live settings,
 * controller, combat target, collider or effects emitter is attached to it. */
export class GhostPlayback {
  constructor(character) {
    this.character = character;
    this.neutralHips = character.joints.hips.position.clone();
    this.neutralJoints = GHOST_JOINTS.map((k) =>
      character.joints[k].quaternion.clone(),
    );
    this.end = new Quaternion();
    this.trackBracket = {};
    this.poseBracket = {};
    this.recording = null;
    this.time = 0;
    this.finished = false;
  }
  set(recording) {
    this.recording = recording;
    this.time = 0;
    this.finished = false;
    this.character.joints.hips.position.copy(this.neutralHips);
    GHOST_JOINTS.forEach((k, i) =>
      this.character.joints[k].quaternion.copy(this.neutralJoints[i]),
    );
    if (recording) this.sample(0);
    this.character.root.visible = false;
  }
  sample(time) {
    const r = this.recording,
      c = this.character;
    if (!r || !Number.isFinite(time) || time < 0) {
      c.root.visible = false;
      return false;
    }
    time = Math.min(time, r.meta.duration);
    this.time = time;
    this.finished = time >= r.meta.duration;
    const d = r.data,
      track = d.track;
    const { lo, hi, t } = bracket(
        track,
        track.length / TRACK_STRIDE,
        TRACK_STRIDE,
        time,
        this.trackBracket,
      ),
      a = lo * TRACK_STRIDE,
      b = hi * TRACK_STRIDE;
    c.root.position.set(
      track[a + 1] + (track[b + 1] - track[a + 1]) * t,
      track[a + 2] + (track[b + 2] - track[a + 2]) * t,
      track[a + 3] + (track[b + 3] - track[a + 3]) * t,
    );
    c.root.quaternion
      .fromArray(track, a + 4)
      .slerp(this.end.fromArray(track, b + 4), t)
      .normalize();
    if (d.poseTimes.length) {
      const p = bracket(
          d.poseTimes,
          d.poseTimes.length,
          1,
          time,
          this.poseBracket,
        ),
        x = p.lo * POSE_STRIDE,
        y = p.hi * POSE_STRIDE,
        v = d.poses;
      c.root.quaternion
        .fromArray(v, x)
        .slerp(this.end.fromArray(v, y), p.t)
        .normalize();
      c.joints.hips.position.set(
        v[x + 4] + (v[y + 4] - v[x + 4]) * p.t,
        v[x + 5] + (v[y + 5] - v[x + 5]) * p.t,
        v[x + 6] + (v[y + 6] - v[x + 6]) * p.t,
      );
      for (let i = 0; i < GHOST_JOINTS.length; i++)
        c.joints[GHOST_JOINTS[i]].quaternion
          .fromArray(v, x + 7 + i * 4)
          .slerp(this.end.fromArray(v, y + 7 + i * 4), p.t)
          .normalize();
    }
    c.root.visible = true;
    return true;
  }
}
