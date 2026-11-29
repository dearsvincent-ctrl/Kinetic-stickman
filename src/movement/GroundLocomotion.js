/** Player ground velocity: one owner, scalar speed + surface heading.
 * World collision remains in CharacterController.move. No animation/root writes. */
export const GROUND_DEFAULTS = Object.freeze({
  acceleration: 2,
  braking: 2.6,
  activeBraking: 12,
  activeBrakingGrowth: 1.3,
  accelerationGrowth: 1.5,
  brakingGrowth: 1.5,
  directionResponse: 2.5,
  agilityGrowth: 1.3,
  speedTurning: 0.35,
  precisionSpeed: 1.3,
  precisionBoost: 3,
  maxTurnRate: 120,
});
export function resolveGround(values) {
  if (!values) return null;
  const result = {};
  for (const [k, base] of Object.entries(GROUND_DEFAULTS)) {
    const v = values[k];
    result[k] =
      typeof v === "number" && Number.isFinite(v)
        ? Math.max(
            k === "speedTurning" ? 0 : 0.001,
            Math.min(k === "maxTurnRate" ? 120 : 10000, v),
          )
        : base;
  }
  return Object.freeze(result);
}
export function advanceGround(actor, dt) {
  const c = actor.config.ground,
    a = actor.config.abilities,
    desired = actor.desired,
    intentSpeed = Math.hypot(desired.x, desired.z),
    hasIntent = intentSpeed > 1e-8,
    braking = Boolean(actor.brakingRequested && actor.jump.canActOnGround),
    target = braking ? 0 : intentSpeed;
  const brake = actor.braking;
  if (brake) {
    brake.engaged = braking;
    brake.active = braking && actor.velocity.length() > 0.01;
    if (braking && !brake.wasEngaged) {
      brake.sequence++;
      brake.elapsed = 0;
      brake.distance = 0;
      brake.stoppingTime = null;
      brake.stoppingDistance = null;
      brake.initialSpeed = actor.velocity.length();
    }
    if (braking) {
      brake.elapsed += dt;
      if (actor.velocity.lengthSq() > 1e-8)
        brake.direction.copy(actor.velocity).normalize();
    }
    brake.deceleration = braking
      ? c.activeBraking *
        Math.min(
          100000,
          (actor.config.brakingStrength ?? 1) ** c.activeBrakingGrowth,
        )
      : 0;
  }
  const tele = actor.groundTelemetry;
  const targetAngle = hasIntent
    ? Math.atan2(desired.z, desired.x)
    : tele.requestedHeading;
  if (Math.abs((tele.requestedSpeed ?? 0) - target) > 0.01) {
    tele.speedElapsed = 0;
    tele.timeToSpeed = null;
    tele.timeToStop = null;
  }
  if (
    hasIntent &&
    Math.abs(
      Math.atan2(
        Math.sin(targetAngle - (tele.requestedHeading ?? targetAngle)),
        Math.cos(targetAngle - (tele.requestedHeading ?? targetAngle)),
      ),
    ) > 0.02
  ) {
    tele.turnElapsed = 0;
    tele.timeToDirection = null;
  }
  tele.speedElapsed = (tele.speedElapsed ?? 0) + dt;
  tele.turnElapsed = (tele.turnElapsed ?? 0) + dt;
  let s = Math.hypot(actor.velocity.x, actor.velocity.z),
    angle =
      s > 1e-8
        ? Math.atan2(actor.velocity.z, actor.velocity.x)
        : hasIntent
          ? Math.atan2(desired.z, desired.x)
          : 0;
  const requested = hasIntent ? Math.atan2(desired.z, desired.x) : angle;
  let x = 0,
    z = 0,
    left = dt;
  const accelFactor = Math.min(
      100000,
      (a.groundAcceleration ?? 1) ** c.accelerationGrowth,
    ),
    brakeFactor = Math.min(
      100000,
      (a.groundAcceleration ?? 1) ** c.brakingGrowth,
    ),
    turnFactor = Math.min(100000, (a.agility ?? 1) ** c.agilityGrowth);
  while (left > 1e-10) {
    const h = Math.min(left, 1 / 120),
      oldS = s,
      oldAngle = angle,
      q = Math.max(s, target),
      precision = 1 + c.precisionBoost / (1 + (q / c.precisionSpeed) ** 4),
      rate =
        (target > s ? c.acceleration * accelFactor : c.braking * brakeFactor) *
          precision +
        (braking
          ? c.activeBraking *
            Math.min(
              100000,
              (actor.config.brakingStrength ?? 1) ** c.activeBrakingGrowth,
            )
          : 0);
    s =
      target > s
        ? Math.min(target, s + rate * h)
        : Math.max(target, s - rate * h);
    if (hasIntent) {
      let delta = Math.atan2(
        Math.sin(requested - angle),
        Math.cos(requested - angle),
      );
      if (Math.abs(Math.abs(delta) - Math.PI) < 1e-8)
        delta = Math.PI * (actor.groundTurnSign || 1);
      else if (Math.abs(delta) > 1e-6) actor.groundTurnSign = Math.sign(delta);
      const lowSpeed = 1 + 5 / (1 + (oldS / c.precisionSpeed) ** 2),
        speedFactor =
          1 /
          Math.sqrt(
            1 + (c.speedTurning * Math.max(0, oldS - c.precisionSpeed)) / 5.2,
          ),
        turnRate = Math.min(
          c.maxTurnRate,
          c.directionResponse *
            turnFactor *
            lowSpeed *
            speedFactor *
            (actor.jump.phase === "landing"
              ? Math.min(3, Math.sqrt(a.landingStability ?? 1))
              : 1),
        );
      angle += Math.sign(delta) * Math.min(Math.abs(delta), turnRate * h);
    }
    // Midpoint heading avoids turn-induced magnitude loss from vector lerping.
    const middleAngle = (angle + oldAngle) * 0.5,
      middleSpeed = (oldS + s) * 0.5;
    x += Math.cos(middleAngle) * middleSpeed * h;
    z += Math.sin(middleAngle) * middleSpeed * h;
    left -= h;
  }
  actor.velocity.set(Math.cos(angle) * s, 0, Math.sin(angle) * s);
  actor.displacement.set(x, 0, z);
  if (target > 0 && s >= target * 0.99 && tele.timeToSpeed == null)
    tele.timeToSpeed = Number(tele.speedElapsed.toFixed(3));
  if (!hasIntent && s < 0.01 && tele.timeToStop == null)
    tele.timeToStop = Number(tele.speedElapsed.toFixed(3));
  if (
    hasIntent &&
    Math.abs(
      Math.atan2(Math.sin(angle - requested), Math.cos(angle - requested)),
    ) <
      Math.PI / 36 &&
    tele.timeToDirection == null
  )
    tele.timeToDirection = Number(tele.turnElapsed.toFixed(3));
  actor.groundTelemetry.requestedSpeed = target;
  actor.groundTelemetry.currentSpeed = s;
  actor.groundTelemetry.requestedHeading = requested;
  actor.groundTelemetry.currentHeading = angle;
}
