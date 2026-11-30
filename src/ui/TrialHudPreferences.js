/** Presentation preferences deliberately excluded from trial rules, PB keys and builds. */
export const TRIAL_HUD_KEY = "kinetic.agility-trials.hud.v1";
export const TRIAL_HUD_DEFAULTS = Object.freeze({
  version: 1,
  collapsed: false,
  autoRetract: true,
  compact: true,
  autoResults: true,
  position: null,
});
export function sanitizeTrialHud(value) {
  const result = { ...TRIAL_HUD_DEFAULTS };
  if (!value || value.version !== 1) return result;
  for (const key of ["collapsed", "autoRetract", "compact", "autoResults"])
    if (typeof value[key] === "boolean") result[key] = value[key];
  const p = value.position;
  if (p && Number.isFinite(p.x) && Number.isFinite(p.y))
    result.position = {
      x: Math.max(0, Math.min(1, p.x)),
      y: Math.max(0, Math.min(1, p.y)),
    };
  return result;
}
export function loadTrialHud(storage) {
  try {
    return sanitizeTrialHud(JSON.parse(storage?.getItem(TRIAL_HUD_KEY)));
  } catch {
    return { ...TRIAL_HUD_DEFAULTS };
  }
}
export function saveTrialHud(storage, value) {
  try {
    if (!storage) return false;
    storage.setItem(TRIAL_HUD_KEY, JSON.stringify(sanitizeTrialHud(value)));
    return true;
  } catch {
    return false;
  }
}
/** One panel-owned pointer. Vertical gestures and other fingers never claim a swipe. */
export class TrialHudSwipe {
  start(id, x, y) {
    if (!this.pointer) this.pointer = { id, x, y, axis: null };
  }
  move(id, x, y) {
    const p = this.pointer;
    if (!p || p.id !== id) return null;
    const dx = x - p.x,
      dy = y - p.y;
    if (!p.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 10)
      p.axis = Math.abs(dx) > Math.abs(dy) * 1.35 ? "horizontal" : "vertical";
    return { claimed: p.axis === "horizontal", dx: Math.min(0, dx) };
  }
  end(id, cancelled = false) {
    if (this.pointer?.id !== id) return null;
    const p = this.pointer;
    this.pointer = null;
    return !cancelled && p.axis === "horizontal";
  }
}
