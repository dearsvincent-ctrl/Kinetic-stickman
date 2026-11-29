import { migrateAccounting, CURRENCY_LIMIT } from "./ProgressionAccounting.js";
import {
  PROGRESSION_KEY,
  ECONOMY,
  STATISTICS,
  STAT_BY_ID,
  ABILITIES,
  experienceRequired,
} from "./ProgressionCatalog.js";
import {
  REFERENCE_RULES,
  sanitizeRules,
  evaluateCurve,
  curveCost,
  investmentCost,
} from "./ProgressionCurves.js";
const integer = (v, min, max, fallback = min) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.max(min, Math.min(max, Math.floor(v)))
    : fallback;
const fresh = (economy = ECONOMY) => ({
  version: 3,
  level: 1,
  experience: 0,
  points: economy.startingPoints,
  upgrades: {},
  unlocked: ABILITIES.filter((a) => a.baseline).map((a) => a.id),
  selected: [],
  spending: { attributes: {}, abilities: {}, estimated: [] },
  migrations: [],
});
export function freshCharacterState(economy = ECONOMY) {
  const state = fresh({ ...ECONOMY, ...economy });
  for (const d of STATISTICS) {
    state.upgrades[d.id] = 0;
    state.spending.attributes[d.id] = 0;
  }
  return state;
}
export function normalizeProgression(
  raw,
  economy = ECONOMY,
  rules = REFERENCE_RULES,
) {
  if (raw == null) return fresh(economy);
  rules = sanitizeRules(rules);
  // Version 0 uses the same stable IDs with legacy field names.
  if (![0, 1, 2, 3].includes(raw.version))
    throw new Error("Unsupported character save version");
  const s = fresh(economy);
  s.level = integer(raw.level, 1, raw.version >= 2 ? 100 : ECONOMY.maxLevel, 1);
  s.points = integer(raw.points ?? raw.upgradePoints, 0, CURRENCY_LIMIT, 0);
  s.experience = integer(raw.experience ?? raw.xp, 0, 1000000000);
  const levels = raw.upgrades ?? raw.statistics ?? {};
  for (const d of STATISTICS)
    s.upgrades[d.id] = integer(
      levels[d.id],
      0,
      raw.version >= 2 ? 99 : d.maxLevel,
    );
  s.unlocked = [
    ...new Set([
      ...s.unlocked,
      ...(Array.isArray(raw.unlocked) ? raw.unlocked : []).filter((id) =>
        ABILITIES.some((a) => a.id === id),
      ),
    ]),
  ];
  s.selected = (Array.isArray(raw.selected) ? raw.selected : s.unlocked).filter(
    (id) =>
      s.unlocked.includes(id) &&
      ABILITIES.some((a) => a.id === id && !a.baseline),
  );
  migrateAccounting(raw, s, rules);
  return s;
}
export class CharacterProgression {
  constructor({
    storage = null,
    state,
    economy = ECONOMY,
    temporary = false,
    rules = REFERENCE_RULES,
  } = {}) {
    this.rules = sanitizeRules(rules);
    this.storage = storage;
    this.economy = {
      ...this.rules.economy,
      ...(economy === ECONOMY ? {} : economy),
    };
    this.temporary = temporary;
    this.listeners = new Set();
    this.revision = 0;
    this.persistence = storage && !temporary ? "local" : "session";
    this.loadError = null;
    let saved = state;
    if (saved === undefined)
      try {
        saved = JSON.parse(storage?.getItem(PROGRESSION_KEY) ?? "null");
      } catch {
        this.loadError =
          "Character save could not be read; session defaults active.";
        this.persistence = "session";
      }
    try {
      this.state = normalizeProgression(saved, this.economy, rules);
      if (saved == null)
        for (const d of STATISTICS)
          this.state.upgrades[d.id] =
            (this.rules.startingAttributes?.[d.id] ?? 1) - 1;
    } catch (error) {
      this.state = fresh(this.economy);
      this.loadError = error.message + "; original save preserved.";
      this.persistence = "session";
    }
    if (saved == null)
      this.state.spending.attributes = Object.fromEntries(
        STATISTICS.map((d) => [d.id, 0]),
      );
    this.values = this.resolve();
    if (saved && saved.version < 3 && !this.temporary && !this.loadError) {
      try {
        if (
          this.storage &&
          !this.storage.getItem("kinetic.character-progression.pre-v0931")
        )
          this.storage.setItem(
            "kinetic.character-progression.pre-v0931",
            JSON.stringify(saved),
          );
      } catch {}
      this.save();
    }
  }
  resolve() {
    return Object.freeze(
      Object.fromEntries(
        STATISTICS.map((d) => [
          d.id,
          evaluateCurve(this.rules.stats[d.id], this.attribute(d.id)) / d.base,
        ]),
      ),
    );
  }
  attribute(id) {
    return 1 + (this.state.upgrades[id] ?? 0);
  }
  configureRules(rules) {
    this.rules = sanitizeRules(rules);
    this.economy = { ...this.rules.economy };
    this.changed(true, { persist: false });
  }
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  snapshot() {
    return JSON.parse(JSON.stringify(this.state));
  }
  save() {
    if (this.temporary || this.loadError) return false;
    try {
      if (!this.storage) throw Error();
      this.storage.setItem(PROGRESSION_KEY, JSON.stringify(this.state));
      this.persistence = "local";
      return true;
    } catch {
      this.persistence = "session";
      return false;
    }
  }
  changed(mechanics = true, { persist = true } = {}) {
    if (mechanics) this.values = this.resolve();
    this.revision++;
    if (persist) this.save();
    for (const f of this.listeners) f(this, { mechanics });
  }
  requirements({
    level = 1,
    stats = {},
    attributes = {},
    abilities = [],
  } = {}) {
    if (this.state.level < level) return `Requires character level ${level}`;
    for (const [id, n] of Object.entries(stats))
      if ((this.state.upgrades[id] ?? 0) < n)
        return `Requires ${STAT_BY_ID.get(id)?.name ?? id} attribute ${n + 1}`;
    for (const [id, n] of Object.entries(attributes))
      if (this.attribute(id) < n)
        return `Requires ${STAT_BY_ID.get(id)?.name ?? id} attribute ${n}`;
    for (const id of abilities)
      if (!this.state.unlocked.includes(id)) return `Requires ${id}`;
    return null;
  }
  preview(id) {
    const d = STAT_BY_ID.get(id);
    if (!d) return null;
    const rank = this.state.upgrades[id] ?? 0,
      rule = this.rules.stats[id],
      cost = curveCost(rule, rank),
      reason =
        rank >= rule.maxAttribute - 1
          ? "Maximum attribute reached"
          : (this.requirements({ stats: d.prerequisites }) ??
            (this.state.points < cost ? "Insufficient upgrade points" : null));
    return {
      ...d,
      rank,
      cost,
      maxLevel: rule.maxAttribute - 1,
      attribute: rank + 1,
      nextAttribute: Math.min(rule.maxAttribute, rank + 2),
      current: d.base * this.values[id],
      next: evaluateCurve(rule, rank + 2),
      available: !reason,
      reason,
    };
  }
  purchase(id) {
    const p = this.preview(id);
    if (!p?.available)
      return { ok: false, reason: p?.reason ?? "Unknown statistic" };
    this.state.points -= p.cost;
    this.state.upgrades[id] = p.rank + 1;
    this.state.spending.attributes[id] =
      (this.state.spending.attributes[id] ?? 0) + p.cost;
    this.changed();
    return { ok: true };
  }
  ability(id) {
    const definition = ABILITIES.find((a) => a.id === id);
    const a = definition
      ? { ...definition, ...this.rules.abilities[id], stats: {} }
      : null;
    if (!a) return null;
    const purchased = this.state.unlocked.includes(id),
      reason = purchased
        ? null
        : !a.enabled
          ? "Disabled in this testing configuration"
          : (this.requirements(a) ??
            (this.state.points < a.cost
              ? "Insufficient upgrade points"
              : null));
    return {
      ...a,
      purchased,
      selected: this.state.selected.includes(id),
      available: !purchased && !reason,
      reason,
    };
  }
  unlock(id) {
    const a = this.ability(id);
    if (!a?.available)
      return { ok: false, reason: a?.reason ?? "Already available" };
    this.state.points -= a.cost;
    this.state.unlocked.push(id);
    this.state.spending.abilities[id] = a.cost;
    this.state.selected.push(id);
    this.changed();
    return { ok: true };
  }
  select(id, selected) {
    const a = this.ability(id);
    if (!a?.purchased || a.baseline) return false;
    this.state.selected = this.state.selected.filter((x) => x !== id);
    if (selected) this.state.selected.push(id);
    this.changed();
    return true;
  }
  awardExperience(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    if (this.state.level >= this.economy.maxLevel) return 0;
    this.state.experience += Math.min(1000000, Math.floor(amount));
    let levels = 0;
    while (
      this.state.level < this.economy.maxLevel &&
      this.state.experience >=
        experienceRequired(this.state.level, this.economy)
    ) {
      this.state.experience -= experienceRequired(
        this.state.level,
        this.economy,
      );
      this.state.level++;
      this.state.points += this.economy.pointsPerLevel;
      levels++;
    }
    if (this.state.level === this.economy.maxLevel) this.state.experience = 0;
    this.changed(false);
    return levels;
  }
  awardPoints(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return false;
    this.state.points = Math.min(
      CURRENCY_LIMIT,
      this.state.points + Math.floor(amount),
    );
    this.changed(false);
    return true;
  }
  investment() {
    return (
      investmentCost(this.rules, this.state.upgrades) +
      this.state.unlocked.reduce(
        (sum, id) =>
          sum +
          (ABILITIES.find((a) => a.id === id)?.baseline
            ? 0
            : (this.rules.abilities[id]?.cost ?? 0)),
        0,
      )
    );
  }
  redistribute(attributes, budget) {
    if (!this.temporary)
      return {
        ok: false,
        reason: "Assignments are restricted to temporary developer characters",
      };
    if (!Number.isFinite(budget) || budget < 0 || budget > 1000000)
      return { ok: false, reason: "Invalid point budget" };
    const upgrades = {};
    for (const d of STATISTICS) {
      const n = attributes[d.id] ?? this.attribute(d.id);
      if (
        !Number.isInteger(n) ||
        n < 1 ||
        n > this.rules.stats[d.id].maxAttribute
      )
        return { ok: false, reason: `${d.name} exceeds its configured range` };
      upgrades[d.id] = n - 1;
    }
    const extra =
        this.investment() - investmentCost(this.rules, this.state.upgrades),
      spent = investmentCost(this.rules, upgrades) + extra;
    if (spent > budget)
      return {
        ok: false,
        reason: `Build costs ${spent} points; budget is ${budget}`,
      };
    this.state.upgrades = upgrades;
    this.state.spending.attributes = Object.fromEntries(
      STATISTICS.map((d) => [
        d.id,
        investmentCost(this.rules, { [d.id]: upgrades[d.id] }),
      ]),
    );
    this.state.spending.abilities = Object.fromEntries(
      this.state.unlocked
        .filter((id) => !ABILITIES.find((a) => a.id === id)?.baseline)
        .map((id) => [id, this.rules.abilities[id]?.cost ?? 0]),
    );
    this.state.spending.estimated = [];
    this.state.points = Math.floor(budget) - spent;
    this.changed();
    return { ok: true };
  }
  resetCharacter() {
    if (!this.temporary)
      try {
        const raw = this.storage?.getItem(PROGRESSION_KEY);
        if (raw)
          this.storage.setItem("kinetic.character-progression.pre-reset", raw);
      } catch {}
    this.state = freshCharacterState(this.economy);
    this.loadError = null;
    this.changed();
    return { ok: true };
  }
  redistributeAll() {
    const estimated = this.state.spending.estimated.length > 0;
    const refund = Object.values(this.state.spending.attributes).reduce(
      (a, b) => a + b,
      0,
    );
    this.state.points = Math.min(CURRENCY_LIMIT, this.state.points + refund);
    this.state.upgrades = Object.fromEntries(STATISTICS.map((d) => [d.id, 0]));
    this.state.spending.attributes = {};
    let abilityRefund = 0,
      changed = true;
    while (changed) {
      changed = false;
      for (const id of [...this.state.unlocked]) {
        const a = ABILITIES.find((a) => a.id === id);
        if (a?.baseline) continue;
        const rule = this.rules.abilities[id];
        if (!rule?.enabled || this.requirements(rule)) {
          abilityRefund += this.state.spending.abilities[id] ?? 0;
          delete this.state.spending.abilities[id];
          this.state.unlocked = this.state.unlocked.filter((x) => x !== id);
          this.state.selected = this.state.selected.filter((x) => x !== id);
          changed = true;
        }
      }
    }
    this.state.points = Math.min(
      CURRENCY_LIMIT,
      this.state.points + abilityRefund,
    );
    this.state.spending.estimated = this.state.spending.estimated.filter((id) =>
      Object.hasOwn(this.state.spending.abilities, id),
    );
    this.changed();
    return { ok: true, refund: refund + abilityRefund, estimated };
  }
  setTestLevel(level, experience = 0) {
    if (
      !this.temporary ||
      !Number.isInteger(level) ||
      level < 1 ||
      level > 100 ||
      !Number.isFinite(experience) ||
      experience < 0
    )
      return {
        ok: false,
        reason: "Only valid temporary levels may be assigned",
      };
    this.state.level = level;
    this.state.experience = Math.floor(Math.min(1e9, experience));
    this.changed(false);
    return { ok: true };
  }
  assignTestAttribute(id, value) {
    if (
      !this.temporary ||
      !STAT_BY_ID.has(id) ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > this.rules.stats[id].maxAttribute
    )
      return {
        ok: false,
        reason: "Temporary attribute exceeds its configured range",
      };
    const cost = investmentCost(this.rules, { [id]: value - 1 }),
      old = this.state.spending.attributes[id] ?? 0;
    this.state.points = Math.max(0, this.state.points + old - cost);
    this.state.spending.attributes[id] = cost;
    this.state.upgrades[id] = value - 1;
    this.changed();
    return { ok: true };
  }
  fork() {
    return new CharacterProgression({
      state: this.snapshot(),
      economy: this.economy,
      temporary: true,
      rules: this.rules,
    });
  }
}
