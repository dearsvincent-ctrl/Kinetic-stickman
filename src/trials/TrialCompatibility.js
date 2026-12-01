/** Course and official timing rules only. Builds are provenance, never compatibility. */
export const COMPATIBILITY_VERSION = 2;
export function stableKey(value) {
  if (Array.isArray(value)) return "[" + value.map(stableKey).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .sort()
        .filter((k) => value[k] !== undefined)
        .map((k) => JSON.stringify(k) + ":" + stableKey(value[k]))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export function courseDescriptor(course) {
  const { ghost, diagnostics, ...settings } = course.settings ?? {};
  return JSON.parse(
    JSON.stringify({
      version: course.version,
      id: course.id,
      settings,
      spawn: course.spawn ?? null,
      start: course.start ?? null,
      gates: course.gates ?? [],
      finish: course.finish ?? null,
      structures: course.structures ?? [],
      timingRules:
        "swept-gates-v2-menu-pause-contact-penalty-ordered-stop-grounded",
    }),
  );
}
export function descriptorSignature(descriptor) {
  const text = stableKey(descriptor);
  let a = 0x811c9dc5,
    b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b);
  }
  return (
    "trial-v" +
    COMPATIBILITY_VERSION +
    "-" +
    (a >>> 0).toString(16).padStart(8, "0") +
    (b >>> 0).toString(16).padStart(8, "0") +
    ":" +
    text
  );
}
export function trialCompatibility(course) {
  return descriptorSignature(courseDescriptor(course));
}
