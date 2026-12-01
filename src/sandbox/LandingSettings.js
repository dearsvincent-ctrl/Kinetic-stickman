/** Visual-only settings. Never applied to movement configs or progression. */
export const LANDING_SETTINGS_KEY = "kinetic.landing-presentation.v1";
export const LANDING_DEFAULTS = Object.freeze({
  compression: 1,
  responsiveness: 18,
  poseIntensity: 1,
  armBalance: 1,
  sensitivity: 1,
  dustIntensity: 1,
  shockwaveSize: 1,
  shockwaveIntensity: 1,
  markIntensity: 1,
  cameraShake: 1,
  dustEnabled: true,
  shockwaveEnabled: true,
  marksEnabled: true,
  cameraEnabled: true,
});
export const LANDING_PARAMETERS = Object.freeze(
  [
    { id: "compression", label: "Landing Compression", min: 0, max: 2 },
    {
      id: "responsiveness",
      label: "Landing Animation Responsiveness",
      min: 4,
      max: 40,
      step: 1,
      unit: "/s",
    },
    { id: "poseIntensity", label: "Landing Pose Intensity", min: 0, max: 2 },
    { id: "armBalance", label: "Arm Balance Intensity", min: 0, max: 2 },
    { id: "sensitivity", label: "Impact Sensitivity", min: 0.1, max: 3 },
    { id: "dustIntensity", label: "Dust Intensity", min: 0, max: 3 },
    { id: "shockwaveSize", label: "Shockwave Size", min: 0, max: 4 },
    { id: "shockwaveIntensity", label: "Shockwave Intensity", min: 0, max: 3 },
    {
      id: "markIntensity",
      label: "Ground Impact Mark Intensity",
      min: 0,
      max: 3,
    },
    { id: "cameraShake", label: "Landing Camera Shake", min: 0, max: 2 },
  ].map(Object.freeze),
);
export const LANDING_TOGGLES = Object.freeze([
  ["dustEnabled", "Landing dust"],
  ["shockwaveEnabled", "Landing pressure waves"],
  ["marksEnabled", "Temporary impact / scrape marks"],
  ["cameraEnabled", "Landing camera shake"],
]);
export function sanitizeLandingSettings(v = {}) {
  const out = {};
  for (const p of LANDING_PARAMETERS)
    out[p.id] = Number.isFinite(v?.[p.id])
      ? Math.max(p.min, Math.min(p.max, v[p.id]))
      : LANDING_DEFAULTS[p.id];
  for (const [key] of LANDING_TOGGLES)
    out[key] = typeof v?.[key] === "boolean" ? v[key] : LANDING_DEFAULTS[key];
  return Object.freeze(out);
}
export function loadLandingSettings(storage) {
  try {
    const d = JSON.parse(storage?.getItem(LANDING_SETTINGS_KEY) ?? "null");
    return d?.version === 1 && d.values && !Array.isArray(d.values)
      ? sanitizeLandingSettings(d.values)
      : null;
  } catch {
    return null;
  }
}
export function saveLandingSettings(storage, values) {
  try {
    if (!storage) return false;
    storage.setItem(
      LANDING_SETTINGS_KEY,
      JSON.stringify({ version: 1, values: sanitizeLandingSettings(values) }),
    );
    return true;
  } catch {
    return false;
  }
}
