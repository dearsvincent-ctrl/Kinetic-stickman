// Existing v1 key and aggression value are retained; missing Phase C fields
// receive defaults. Presentation settings never enter physics/progression.
export const ANIMATION_SETTINGS_KEY = "kinetic.animation-presentation.v1";
export const ANIMATION_DEFAULTS = Object.freeze({
  runningCadence: 1,
  cadenceGrowth: 1,
  strideLength: 1,
  armSwingSpeed: 1,
  armSwingIntensity: 1,
  forwardTorsoLean: 1,
  sprintAggression: 1,
  limbTrailIntensity: 0.35,
  animationResponsiveness: 1,
});
export const ANIMATION_PARAMETERS = Object.freeze(
  [
    { id: "runningCadence", label: "Running Cadence", min: 0.25, max: 4 },
    { id: "cadenceGrowth", label: "Cadence Growth", min: 0, max: 3 },
    { id: "strideLength", label: "Stride Length", min: 0.6, max: 1.3 },
    { id: "armSwingSpeed", label: "Arm Swing Speed", min: 0.25, max: 2 },
    { id: "armSwingIntensity", label: "Arm Swing Intensity", min: 0, max: 1.8 },
    { id: "forwardTorsoLean", label: "Forward Torso Lean", min: 0, max: 1.5 },
    { id: "sprintAggression", label: "Running Aggression", min: 0, max: 1.5 },
    {
      id: "limbTrailIntensity",
      label: "Limb Trail Intensity",
      min: 0,
      max: 1.5,
    },
    {
      id: "animationResponsiveness",
      label: "Animation Responsiveness",
      min: 0.3,
      max: 3,
    },
  ].map((p) => Object.freeze({ ...p, step: 0.05, unit: "×" })),
);
export function sanitizeAnimationSettings(values = {}) {
  const out = {};
  for (const p of ANIMATION_PARAMETERS)
    out[p.id] = Number.isFinite(values?.[p.id])
      ? Math.max(p.min, Math.min(p.max, values[p.id]))
      : ANIMATION_DEFAULTS[p.id];
  return Object.freeze(out);
}
export function loadAnimationSettings(storage) {
  try {
    const saved = JSON.parse(
      storage?.getItem(ANIMATION_SETTINGS_KEY) ?? "null",
    );
    return saved?.version === 1 &&
      saved.values !== null &&
      typeof saved.values === "object" &&
      !Array.isArray(saved.values)
      ? sanitizeAnimationSettings(saved.values)
      : null;
  } catch {
    return null;
  }
}
export function saveAnimationSettings(storage, values) {
  try {
    if (!storage) return false;
    storage.setItem(
      ANIMATION_SETTINGS_KEY,
      JSON.stringify({ version: 1, values: sanitizeAnimationSettings(values) }),
    );
    return true;
  } catch {
    return false;
  }
}
