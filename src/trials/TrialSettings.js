export const TRIAL_SETTINGS_KEY = "kinetic.agility-trials.settings.v1";
export const TRIAL_LAYOUTS = Object.freeze({
  wide: "Wide slalom",
  tight: "Tight slalom",
  variable: "Variable spacing",
  hairpin: "Hairpin course",
  stop: "Stop-and-go",
  mixed: "Mixed obstacle course",
});
export const TRIAL_DEFAULTS = Object.freeze({
  layout: "wide",
  poleCount: 20,
  spacing: 14,
  lateralOffset: 4,
  checkpointWidth: 5,
  lengthScale: 1,
  stopSpeed: 0.35,
  stopHold: 0.6,
  contactPenalty: 1,
  missPenalty: 3,
  ghost: true,
  diagnostics: false,
});
export const TRIAL_PARAMETERS = Object.freeze(
  [
    ["poleCount", "Pole count", 12, 36, 1],
    ["spacing", "Pole spacing", 8, 22, 1],
    ["lateralOffset", "Lateral offset", 2, 8, 0.5],
    ["checkpointWidth", "Checkpoint width", 2, 9, 0.5],
    ["lengthScale", "Course length scale", 0.7, 1.3, 0.05],
    ["stopSpeed", "Stopping speed threshold", 0.05, 1, 0.05],
    ["stopHold", "Stopping hold duration", 0.2, 3, 0.1],
    ["contactPenalty", "Contact penalty seconds", 0, 10, 0.5],
    ["missPenalty", "Missed gate penalty seconds", 0, 20, 1],
  ].map(([id, label, min, max, step]) =>
    Object.freeze({
      id,
      label,
      min,
      max,
      step,
      unit:
        id === "poleCount"
          ? ""
          : id === "stopHold" || id.includes("Penalty")
            ? "s"
            : id === "stopSpeed"
              ? "m/s"
              : id === "lengthScale"
                ? "×"
                : "m",
    }),
  ),
);
export function sanitizeTrialSettings(v = {}) {
  const out = { ...TRIAL_DEFAULTS };
  for (const p of TRIAL_PARAMETERS)
    if (Number.isFinite(v?.[p.id]))
      out[p.id] = Math.max(
        p.min,
        Math.min(p.max, p.id === "poleCount" ? Math.round(v[p.id]) : v[p.id]),
      );
  if (Object.hasOwn(TRIAL_LAYOUTS, v?.layout)) out.layout = v.layout;
  for (const k of ["ghost", "diagnostics"])
    if (typeof v?.[k] === "boolean") out[k] = v[k];
  return Object.freeze(out);
}
export function loadTrialSettings(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(TRIAL_SETTINGS_KEY) ?? "null");
    return raw?.version === 1
      ? sanitizeTrialSettings(raw.values)
      : sanitizeTrialSettings();
  } catch {
    return sanitizeTrialSettings();
  }
}
export function saveTrialSettings(storage, values) {
  try {
    storage?.setItem(
      TRIAL_SETTINGS_KEY,
      JSON.stringify({ version: 1, values: sanitizeTrialSettings(values) }),
    );
    return !!storage;
  } catch {
    return false;
  }
}
