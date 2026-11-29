/** Full cycles per leg per second, not steps/s. The old short-stride contact
 * speed remains bounded independently of real travel. No physical limits live
 * here. Slow running keeps the authored clock; superhuman growth is logarithmic.
 */
export const RUNNING_LIMITS = Object.freeze({
  growthStart: 20,
  fullCycleSpeed: 45,
  maxCadence: 80,
  maxStride: 1.04,
  trailSamples: 8,
});
export function superhumanCadence(
  speed,
  base,
  cadence,
  growth,
  strideScale = 1,
) {
  return Math.min(
    RUNNING_LIMITS.maxCadence,
    (base *
      cadence *
      (1 +
        1.4 *
          growth *
          Math.log1p(
            Math.max(0, speed - RUNNING_LIMITS.growthStart) /
              RUNNING_LIMITS.growthStart,
          ))) /
      Math.sqrt(strideScale),
  );
}
/** A display cannot reconstruct arbitrarily many cycles. Keep the requested
 * clock truthful and use a continuously advancing, monotonic presentation clock
 * below Nyquist; analytic exposure trails communicate the unresolved motion.
 * No random phase jitter, integer-frame resonance or speed-dependent phase reset.
 */
export function displayCadence(rate, frameInterval) {
  const budget = 0.4 / Math.max(1 / 240, Math.min(0.1, frameInterval));
  const onset = budget * 0.6,
    room = budget - onset;
  return rate <= onset
    ? rate
    : onset + room * -Math.expm1(-(rate - onset) / room);
}
