/** Presentation preferences never enter movement, progression or gravity. */
export const AIRBORNE_SETTINGS_KEY = "kinetic.airborne-presentation.v1";
export const AIRBORNE_DEFAULTS = Object.freeze({
  enabled: true,
  strength: 1,
  speedResponse: 1,
  torsoLean: 1,
  armTrailing: 1,
  legTrailing: 1,
  blendResponse: 14,
  landingPreparation: 1,
});
export const AIRBORNE_PARAMETERS = Object.freeze(
  [
    { id: "strength", label: "Aerodynamic pose strength", min: 0, max: 1.5 },
    { id: "speedResponse", label: "Airborne speed response", min: 0.1, max: 3 },
    { id: "torsoLean", label: "Airborne torso lean", min: 0, max: 1.5 },
    { id: "armTrailing", label: "Airborne arm trailing", min: 0, max: 1.5 },
    { id: "legTrailing", label: "Airborne leg trailing", min: 0, max: 1.5 },
    {
      id: "blendResponse",
      label: "Airborne blend responsiveness",
      min: 4,
      max: 30,
      step: 1,
      unit: "/s",
    },
    {
      id: "landingPreparation",
      label: "Airborne landing preparation",
      min: 0,
      max: 1.5,
    },
  ].map(Object.freeze),
);
export function sanitizeAirborneSettings(values = {}) {
  const out = {
    enabled: typeof values?.enabled === "boolean" ? values.enabled : true,
  };
  for (const p of AIRBORNE_PARAMETERS)
    out[p.id] = Number.isFinite(values?.[p.id])
      ? Math.max(p.min, Math.min(p.max, values[p.id]))
      : AIRBORNE_DEFAULTS[p.id];
  return Object.freeze(out);
}
export function loadAirborneSettings(storage) {
  try {
    const data = JSON.parse(storage?.getItem(AIRBORNE_SETTINGS_KEY) ?? "null");
    return data?.version === 1 && data.values && !Array.isArray(data.values)
      ? sanitizeAirborneSettings(data.values)
      : null;
  } catch {
    return null;
  }
}
export function saveAirborneSettings(storage, values) {
  try {
    if (!storage) return false;
    storage.setItem(
      AIRBORNE_SETTINGS_KEY,
      JSON.stringify({ version: 1, values: sanitizeAirborneSettings(values) }),
    );
    return true;
  } catch {
    return false;
  }
}
