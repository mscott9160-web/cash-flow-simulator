// When to say that a save is slow. Nothing here waits or reads the clock, so it can be checked on its own.
export const SLOW_AFTER_MS = 10_000;

/**
 * Whether the slow-save notice should show. `startedAt` holds when each waiting save started.
 * Once shown, it stays until no save is waiting, so it does not flicker when the oldest one finishes first.
 */
export function isSlow(startedAt: readonly number[], now: number, shown: boolean) {
  if (!startedAt.length) return false;
  return shown || now - Math.min(...startedAt) >= SLOW_AFTER_MS;
}

/** How long until the notice is due, or null when no save is waiting. */
export function msUntilSlow(startedAt: readonly number[], now: number) {
  if (!startedAt.length) return null;
  return Math.max(0, SLOW_AFTER_MS - (now - Math.min(...startedAt)));
}
