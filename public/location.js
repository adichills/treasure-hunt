const REASONS = { 1: 'denied', 2: 'unavailable', 3: 'timeout' };

/**
 * Watches the position briefly and keeps the most accurate reading, because a
 * phone's first fix is often far coarser than the one a few seconds later.
 */
export function getBestFix({
  geolocation = globalThis.navigator?.geolocation,
  secure = globalThis.isSecureContext ?? false,
  timeoutMs = 12_000,
  goodEnoughM = 25,
} = {}) {
  if (!secure) return Promise.resolve({ ok: false, reason: 'insecure' });
  if (!geolocation) return Promise.resolve({ ok: false, reason: 'unsupported' });
  return new Promise((done) => {
    let best = null;
    let lastError = 'timeout';
    let watch = null;
    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (watch !== null) geolocation.clearWatch(watch);
      done(result);
    };
    const settle = () => finish(best
      ? { ok: true, fix: { ...best.fix, ageMs: Math.max(0, Date.now() - best.at) } }
      : { ok: false, reason: lastError });
    const timer = setTimeout(settle, timeoutMs);
    watch = geolocation.watchPosition(
      ({ coords, timestamp }) => {
        const fix = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
        if (!best || fix.accuracy <= best.fix.accuracy) best = { fix, at: timestamp };
        if (fix.accuracy <= goodEnoughM) settle();
      },
      (error) => {
        lastError = REASONS[error.code] ?? 'unavailable';
        if (lastError === 'denied') finish({ ok: false, reason: 'denied' });
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs },
    );
    if (finished) geolocation.clearWatch(watch);
  });
}
