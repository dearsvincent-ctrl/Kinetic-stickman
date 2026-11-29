import { STATISTICS, ABILITIES } from "./ProgressionCatalog.js";
import { curveCost, REFERENCE_RULES } from "./ProgressionCurves.js";
export const CURRENCY_LIMIT = 1e12;
const valid = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;
export function recordedCost(raw, id, rank, rules, ability = false) {
  const map = ability ? raw.spending?.abilities : raw.spending?.attributes;
  if (valid(map?.[id]))
    return {
      cost: Math.min(CURRENCY_LIMIT, map[id]),
      estimated:
        Array.isArray(raw.spending?.estimated) &&
        raw.spending.estimated.includes(id),
    };
  if (raw.version >= 3) return { cost: 0, estimated: rank > 0 };
  const history = raw.purchaseCosts?.[id];
  if (Array.isArray(history) && history.length === rank && history.every(valid))
    return {
      cost: Math.min(
        CURRENCY_LIMIT,
        history.reduce((a, b) => a + b, 0),
      ),
      estimated: false,
    };
  if (!rank) return { cost: 0, estimated: false };
  if (ability)
    return {
      cost: Math.max(
        0,
        rules.abilities?.[id]?.cost ??
          ABILITIES.find((a) => a.id === id)?.cost ??
          0,
      ),
      estimated: true,
    };
  const rule =
    id === "runningSpeed"
      ? (rules.stats?.runningSpeed ??
        rules.legacyRefunds?.runningSpeed ?? {
          costBase: 1,
          costGrowth: 0.5,
          costPower: 1,
        })
      : (rules.stats?.[id] ?? REFERENCE_RULES.stats[id]);
  let total = 0;
  for (let n = 0; n < Math.min(99, rank); n++)
    total += curveCost(
      {
        costBase: Number.isFinite(rule?.costBase)
          ? Math.max(1, rule.costBase)
          : 1,
        costGrowth: Number.isFinite(rule?.costGrowth)
          ? Math.max(0, rule.costGrowth)
          : 0.5,
        costPower: Number.isFinite(rule?.costPower)
          ? Math.max(1, Math.min(3, rule.costPower))
          : 1,
      },
      n,
    );
  return { cost: Math.min(CURRENCY_LIMIT, total), estimated: true };
}
export function migrateAccounting(raw, state, rules) {
  const spending = { attributes: {}, abilities: {}, estimated: [] };
  for (const d of STATISTICS) {
    const info = recordedCost(raw, d.id, state.upgrades[d.id] ?? 0, rules);
    spending.attributes[d.id] = info.cost;
    if (info.estimated) spending.estimated.push(d.id);
  }
  for (const id of state.unlocked) {
    if (ABILITIES.find((a) => a.id === id)?.baseline) continue;
    const info = recordedCost(raw, id, 1, rules, true);
    spending.abilities[id] = info.cost;
    if (info.estimated) spending.estimated.push(id);
  }
  const migrations = Array.isArray(raw.migrations)
    ? raw.migrations
        .filter((x) => x && typeof x.id === "string")
        .slice(-8)
        .map((x) => ({ ...x }))
    : [];
  const rank = Math.max(
    0,
    Math.min(
      raw.version >= 2 ? 99 : 10,
      Math.floor(
        Number(raw.upgrades?.runningSpeed ?? raw.statistics?.runningSpeed) || 0,
      ),
    ),
  );
  if (rank > 0 && !migrations.some((m) => m.id === "v0931-running-speed")) {
    const info = recordedCost(raw, "runningSpeed", rank, rules);
    state.points = Math.min(CURRENCY_LIMIT, state.points + info.cost);
    migrations.push({
      id: "v0931-running-speed",
      refund: info.cost,
      estimated: info.estimated,
      basis: info.estimated
        ? "Reconstructed from saved progression cost curve; older saves did not record purchase prices"
        : "Recorded purchase-cost ledger",
    });
  }
  state.spending = spending;
  state.migrations = migrations;
}
