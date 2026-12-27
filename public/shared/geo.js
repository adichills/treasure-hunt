// Location rules, shared by the server (authoritative) and the browser (hints).
export const GPS_POLICY = {
  maxAccuracyM: 100, // vaguer fixes than this are rejected outright
  maxAllowanceM: 30, // most that reported accuracy may widen a checkpoint
  maxAgeMs: 60_000,  // older cached positions are rejected
};

export function validCoord(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export function haversineMeters(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Decides whether a browser position is good enough to unlock a checkpoint.
 * This trusts what the browser reports, so it is a game rule, not proof of presence.
 */
export function evaluateFix(fix, target, radiusM, policy = GPS_POLICY) {
  if (!fix || !validCoord(fix.lat, fix.lng) || !Number.isFinite(fix.accuracy) || fix.accuracy < 0) {
    return { status: 'invalid' };
  }
  if (fix.ageMs > policy.maxAgeMs) return { status: 'stale' };
  if (fix.accuracy > policy.maxAccuracyM) return { status: 'inaccurate', accuracy: fix.accuracy };
  const distance = haversineMeters(fix, target);
  const allowance = Math.min(fix.accuracy, policy.maxAllowanceM);
  return { status: distance <= radiusM + allowance ? 'inside' : 'outside', distance, accuracy: fix.accuracy };
}
