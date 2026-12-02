/** How long this server reuses a HealthyFastFood response before asking again. */
export const SERVER_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * How long a phone may keep a menu after it was fetched.
 * Matches the HealthyFastFood free license (cache up to 30 days).
 */
export const DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function isFresh(fetchedAt, now = Date.now(), ttl = DEVICE_TTL_MS) {
  if (typeof fetchedAt !== "number" || !Number.isFinite(fetchedAt)) return false;
  const age = now - fetchedAt;
  if (age < 0) return age > -60 * 60 * 1000;
  return age < ttl;
}

export function daysLeft(fetchedAt, now = Date.now(), ttl = DEVICE_TTL_MS) {
  if (!isFresh(fetchedAt, now, ttl)) return 0;
  return Math.max(1, Math.ceil((ttl - (now - fetchedAt)) / (24 * 60 * 60 * 1000)));
}
