import { crossing, inGate } from "./TrialCourse.js";
import { REPLAY_LIMIT, trialCompatibility } from "./TrialRecords.js";
const copy = (v) => JSON.parse(JSON.stringify(v));
/** Fixed-step, collision-resolved path observer. Never writes physical state. */
export class TrialRun {
  constructor(course, records) {
    this.course = course;
    this.records = records;
    this.state = "ready";
    this.sequence = 0;
    this.resetMetrics();
  }
  resetMetrics() {
    this.elapsed = 0;
    this.index = 0;
    this.contacts = 0;
    this.missed = 0;
    this.valid = true;
    this.feedback = "";
    this.groundDistance = 0;
    this.totalDistance = 0;
    this.groundTime = 0;
    this.peak = 0;
    this.segments = [];
    this.checkpointTimes = [];
    this.segmentDistance = 0;
    this.segmentTime = 0;
    this.contacting = new Set();
    this.poleTouches = new Set();
    this.stopProgress = 0;
    this.stopPending = false;
    this.samples = [];
    this.sampleInterval = 0.1;
    this.nextSample = 0;
    this.result = null;
    this.newBest = false;
    this.startClock = 0;
  }
  ready() {
    this.recorder = null;
    this.state = "ready";
    this.resetMetrics();
    this.key = null;
    this.build = null;
  }
  countdown(build) {
    this.resetMetrics();
    this.build = copy(build);
    this.key = trialCompatibility(this.course, build);
    this.countdownRemaining = 3;
    this.state = "countdown";
    this.sequence++;
  }
  tickCountdown(dt) {
    if (this.state !== "countdown") return false;
    this.countdownRemaining = Math.max(0, this.countdownRemaining - dt);
    if (this.countdownRemaining < 1e-8) {
      this.countdownRemaining = 0;
      this.state = "armed";
      this.feedback = "GO · cross START";
      return true;
    }
    return false;
  }
  interrupt(reason = "Menu or focus interruption") {
    if (["countdown", "armed", "running"].includes(this.state)) {
      this.valid = false;
      this.feedback = reason + " · restart required";
      this.state = "interrupted";
      this.result = this.summary();
      this.result.reason = reason;
      this.records?.add(this.key ?? "", this.result, []);
    }
  }
  summary() {
    return {
      valid:
        this.valid &&
        this.state === "finished" &&
        this.index === this.course.gates.length,
      elapsed: this.elapsed,
      penalty:
        this.contacts * this.course.settings.contactPenalty +
        this.missed * this.course.settings.missPenalty,
      score:
        this.elapsed +
        this.contacts * this.course.settings.contactPenalty +
        this.missed * this.course.settings.missPenalty,
      contacts: this.contacts,
      missed: this.missed,
      checkpoints: this.index,
      total: this.course.gates.length,
      averageVelocity: this.elapsed ? this.totalDistance / this.elapsed : 0,
      averageGroundSpeed: this.groundTime
        ? this.groundDistance / this.groundTime
        : 0,
      peakSpeed: this.peak,
      segments: copy(this.segments),
      checkpointTimes: copy(this.checkpointTimes),
      build: copy(this.build ?? {}),
      course: {
        id: this.course.id,
        version: this.course.version,
        settings: this.course.settings,
      },
      date: new Date().toISOString(),
    };
  }
  record(time, p, q, speed, force = false) {
    this.recorder?.point(time, p, q, speed, force);
    if (this.legacySamples === false) return;
    if (!force && time + 1e-8 < this.nextSample) return;
    if (force && this.samples.at(-1)?.[0] === time) this.samples.pop();
    while (this.samples.length >= REPLAY_LIMIT) {
      this.samples = this.samples.filter((_, i) => i % 2 === 0);
      this.sampleInterval *= 2;
    }
    this.samples.push([time, p.x, p.y, p.z, q.x, q.y, q.z, q.w, speed]);
    this.nextSample = time + this.sampleInterval;
  }
  step(
    dt,
    a,
    b,
    {
      grounded = true,
      speed = 0,
      rotation = { x: 0, y: 0, z: 0, w: 1 },
      contactId = null,
    } = {},
  ) {
    if (
      !["armed", "running"].includes(this.state) ||
      !Number.isFinite(dt) ||
      dt <= 0
    )
      return;
    let startFraction = 0;
    if (this.state === "armed") {
      const h = crossing(a, b, this.course.start);
      if (!h) return;
      if (!inGate(h, this.course.start)) {
        this.interrupt("Start outside marked line");
        return;
      }
      this.state = "running";
      startFraction = h.t;
      this.feedback = "RUN";
      this.nextSample = 0;
      this.record(0, { x: h.x, y: h.y, z: h.z }, rotation, speed);
    }
    const finish = crossing(a, b, this.course.finish);
    const endFraction = finish ? finish.t : 1,
      span = Math.max(0, endFraction - startFraction),
      duration = dt * span;
    this.elapsed += duration;
    this.totalDistance += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * span;
    this.peak = Math.max(this.peak, speed);
    if (grounded) {
      const distance = Math.hypot(b.x - a.x, b.z - a.z) * span;
      this.groundDistance += distance;
      this.groundTime += duration;
    }
    if (contactId && !this.contacting.has(contactId)) {
      this.contacts++;
      this.feedback = "CONTACT +" + this.course.settings.contactPenalty + "s";
    }
    this.contacting.clear();
    if (contactId) this.contacting.add(contactId);
    // Poles are also checked against the resolved segment, including tangency.
    for (const s of this.course.structures) {
      if (s.kind !== "pole") continue;
      const vx = b.x - a.x,
        vz = b.z - a.z,
        t = Math.max(
          0,
          Math.min(
            1,
            ((s.x - a.x) * vx + (s.z - a.z) * vz) / (vx * vx + vz * vz || 1),
          ),
        ),
        near =
          Math.hypot(a.x + vx * t - s.x, a.z + vz * t - s.z) <=
            s.radius + 0.375 && Math.min(a.y, b.y) < s.top;
      const id = s.id + "-touch";
      if (near && !this.poleTouches?.has(id)) {
        this.contacts++;
        this.feedback =
          "POLE CONTACT +" + this.course.settings.contactPenalty + "s";
      }
      this.poleTouches ??= new Set();
      if (near) this.poleTouches.add(id);
      else this.poleTouches.delete(id);
    }
    let previousFraction = startFraction,
      metricFraction = startFraction;
    const accumulate = (fraction) => {
      if (grounded) {
        this.segmentDistance +=
          Math.hypot(b.x - a.x, b.z - a.z) *
          Math.max(0, fraction - metricFraction);
        this.segmentTime += dt * Math.max(0, fraction - metricFraction);
      }
      metricFraction = fraction;
    };
    while (this.index < this.course.gates.length) {
      const g = this.course.gates[this.index];
      if (g.type === "stop") {
        const inside = (p) =>
          Math.hypot(p.x - g.x, p.z - g.z) <= g.radius &&
          Math.abs(p.y - g.y) < 0.08 &&
          (!g.side || p.x * g.side >= 0.65);
        if (grounded && speed <= g.stopSpeed && inside(a) && inside(b))
          this.stopProgress += duration;
        else this.stopProgress = 0;
        if (this.stopProgress + 1e-8 >= g.stopHold) {
          accumulate(endFraction);
          this.passGate(g, this.elapsed);
          this.feedback = "STOP VERIFIED";
          this.stopPending = false;
          continue;
        }
        const hit = crossing(a, b, g);
        if (hit && hit.t >= previousFraction) {
          if (!inGate(hit, g)) {
            this.missGate("MISSED STOP ZONE");
            continue;
          }
          this.stopPending = true;
          this.feedback =
            "STOP · hold below " + g.stopSpeed.toFixed(2) + " m/s";
        }
        if (
          this.stopPending &&
          !inside(b) &&
          Math.hypot(b.x - g.x, b.z - g.z) > g.radius + 0.5
        ) {
          this.missGate("STOP NOT COMPLETED");
          this.stopPending = false;
          continue;
        }
        break;
      }
      const h = crossing(a, b, g);
      if (!h || h.t < previousFraction - 1e-8 || h.t > endFraction) break;
      previousFraction = h.t;
      accumulate(h.t);
      if (inGate(h, g)) {
        const checkpointTime =
          this.elapsed - duration + dt * (h.t - startFraction);
        this.record(checkpointTime, h, rotation, speed, true);
        this.passGate(g, checkpointTime);
        this.feedback = "GATE " + this.index + " / " + this.course.gates.length;
      } else
        this.missGate(
          g.side && h.x * g.side < 0.65 ? "WRONG SIDE" : "MISSED GATE",
        );
    }
    accumulate(endFraction);
    this.record(
      this.elapsed,
      finish ? { x: finish.x, y: finish.y, z: finish.z } : b,
      rotation,
      speed,
      !!finish,
    );
    if (finish && finish.t >= startFraction) {
      if (this.index !== this.course.gates.length) {
        this.missed += this.course.gates.length - this.index;
        this.valid = false;
        this.feedback = "FINISH · required gates incomplete";
      }
      if (!inGate(finish, this.course.finish)) {
        this.valid = false;
        this.feedback = "FINISH outside marked line";
      }
      this.state = "finished";
      this.result = this.summary();
      this.newBest =
        this.records?.add(this.key, this.result, this.samples) ?? false;
    }
  }
  passGate(g, time = this.elapsed) {
    this.checkpointTimes.push(time);
    this.segments.push({
      gate: g.number,
      seconds: this.segmentTime,
      groundDistance: this.segmentDistance,
      maintainedSpeed: this.segmentTime
        ? this.segmentDistance / this.segmentTime
        : 0,
    });
    this.segmentDistance = this.segmentTime = 0;
    this.index++;
    this.stopProgress = 0;
  }
  missGate(reason) {
    this.valid = false;
    this.missed++;
    this.index++;
    this.stopProgress = 0;
    this.feedback = reason + " · attempt invalid";
  }
}
