export const TRIAL_SUMMARIES_KEY = "kinetic.agility-trials.summaries.v2";
export const TRIAL_RECORDS_KEY = "kinetic.agility-trials.records.v1";
export const REPLAY_LIMIT = 2400,
  RECORD_LIMIT = 18,
  HISTORY_LIMIT = 30;
export { stableKey, trialCompatibility } from "./TrialCompatibility.js";
const clone = (v) => JSON.parse(JSON.stringify(v));
export function validReplay(replay) {
  return (
    Array.isArray(replay) &&
    replay.length <= REPLAY_LIMIT &&
    replay.every(
      (r, i) =>
        Array.isArray(r) &&
        r.length === 9 &&
        r.every(Number.isFinite) &&
        r[0] >= 0 &&
        (!i || r[0] > replay[i - 1][0]) &&
        Math.max(...r.slice(1, 4).map(Math.abs)) < 10000 &&
        Math.abs(Math.hypot(...r.slice(4, 8)) - 1) < 0.01,
    )
  );
}
const resultDefaults = {
  valid: false,
  elapsed: 0,
  score: 0,
  penalty: 0,
  contacts: 0,
  missed: 0,
  checkpoints: 0,
  total: 0,
  averageGroundSpeed: 0,
  peakSpeed: 0,
  segments: [],
};
const validResult = (r) =>
  r &&
  typeof r.valid === "boolean" &&
  Object.keys(resultDefaults)
    .filter((k) => typeof resultDefaults[k] === "number")
    .every((k) => Number.isFinite(r[k]) && r[k] >= 0) &&
  Array.isArray(r.segments) &&
  r.segments.every(
    (s) =>
      s &&
      ["gate", "seconds", "groundDistance", "maintainedSpeed"].every(
        (k) => Number.isFinite(s[k]) && s[k] >= 0,
      ),
  );
export class TrialRecords {
  constructor(storage, { storeReplays = true } = {}) {
    this.storeReplays = storeReplays;
    this.storage = storage;
    this.records = [];
    this.history = [];
    this.saved = true;
    try {
      const raw = JSON.parse(storage?.getItem(TRIAL_RECORDS_KEY) ?? "null");
      if (raw?.version === 1) {
        this.records = (raw.records ?? [])
          .filter(
            (r) =>
              typeof r.key === "string" &&
              r.key.length < 50000 &&
              r.result?.valid &&
              validResult(r.result) &&
              Number.isFinite(r.result.score) &&
              r.result.score >= 0 &&
              validReplay(r.replay),
          )
          .slice(-RECORD_LIMIT);
        this.history = (raw.history ?? [])
          .filter(validResult)
          .slice(-HISTORY_LIMIT);
      }
    } catch {}
    this.legacyRecords = this.records;
    this.legacyHistory = this.history;
    try {
      this.legacyBytes = (storage?.getItem(TRIAL_RECORDS_KEY)?.length ?? 0) * 2;
    } catch {
      this.legacyBytes = 0;
    }
    if (!storeReplays) {
      this.records = [];
      this.history = [];
      try {
        const raw = JSON.parse(storage?.getItem(TRIAL_SUMMARIES_KEY) ?? "null");
        if (raw?.version === 2) {
          this.records = (raw.records ?? [])
            .filter(
              (r) =>
                typeof r.key === "string" &&
                r.key.length < 50000 &&
                r.result?.valid &&
                validResult(r.result),
            )
            .slice(-RECORD_LIMIT)
            .map((r) => ({ ...r, replay: [] }));
          this.history = (raw.history ?? [])
            .filter(validResult)
            .slice(-HISTORY_LIMIT);
        }
      } catch {}
    }
  }
  best(key) {
    return this.records.find((r) => r.key === key) ?? null;
  }
  add(key, result, replay) {
    const summary = { ...resultDefaults, ...clone(result), replay: undefined };
    this.history.push(summary);
    this.history = this.history.slice(-HISTORY_LIMIT);
    let best = false;
    if (
      result.valid &&
      validReplay(replay) &&
      (!this.best(key) || result.score < this.best(key).result.score)
    ) {
      this.records = this.records.filter((r) => r.key !== key);
      this.records.push({
        key,
        result: summary,
        replay: this.storeReplays ? clone(replay) : [],
      });
      this.records = this.records.slice(-RECORD_LIMIT);
      best = true;
    }
    this.save();
    return best;
  }
  reset(key) {
    this.records = this.records.filter((r) => r.key !== key);
    this.save();
  }
  save() {
    try {
      while (
        JSON.stringify({ records: this.records, history: this.history })
          .length > 1500000
      ) {
        if (this.history.length > 8) this.history.shift();
        else if (this.records.length > 1) this.records.shift();
        else if (this.history.length > 1) this.history.shift();
        else break;
      }
      this.storage?.setItem(
        this.storeReplays ? TRIAL_RECORDS_KEY : TRIAL_SUMMARIES_KEY,
        JSON.stringify({
          version: this.storeReplays ? 1 : 2,
          records: this.records,
          history: this.history,
        }),
      );
      this.saved = !!this.storage;
    } catch {
      this.saved = false;
    }
  }
}
/** Non-colliding visual timeline. Interpolates independent of live physics. */
export function sampleGhost(replay, time, out) {
  if (!replay?.length || time < 0 || time > replay.at(-1)[0]) return false;
  let lo = 0,
    hi = replay.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (replay[m][0] <= time) lo = m;
    else hi = m;
  }
  const a = replay[lo],
    b = replay[hi],
    t =
      a === b
        ? 0
        : Math.max(0, Math.min(1, (time - a[0]) / (b[0] - a[0] || 1)));
  out.position.set(
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
    a[3] + (b[3] - a[3]) * t,
  );
  out.quaternion.set(a[4], a[5], a[6], a[7]);
  out.end.set(b[4], b[5], b[6], b[7]);
  out.quaternion.slerp(out.end, t);
  return true;
}
