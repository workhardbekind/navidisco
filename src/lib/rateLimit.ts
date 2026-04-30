// Per-user track-add rate limiter. Keyed on display name (lowercased + trimmed).
// In-memory; resets on server restart. That's acceptable for v1.

const PER_5_MIN = 5;
const PER_1_HOUR = 15;
const WINDOW_5_MIN_MS = 5 * 60 * 1000;
const WINDOW_1_HOUR_MS = 60 * 60 * 1000;

const events = new Map<string, number[]>();

function key(name: string): string {
  return name.trim().toLowerCase();
}

function recentEntries(k: string, now: number): number[] {
  const all = events.get(k) ?? [];
  const cutoff = now - WINDOW_1_HOUR_MS;
  const recent = all.filter((t) => t >= cutoff);
  if (recent.length !== all.length) events.set(k, recent);
  return recent;
}

function nextSlotMs(recent: number[], windowMs: number, cap: number, now: number): number {
  // The window has `cap` slots. If full, the next slot opens when the oldest
  // entry in the window leaves (entry_time + windowMs - now).
  const inWindow = recent.filter((t) => t >= now - windowMs).sort((a, b) => a - b);
  if (inWindow.length < cap) return 0;
  return Math.max(0, inWindow[0] + windowMs - now);
}

export type ConsumeResult = {
  allowed: number;
  denied: number;
  remaining5m: number;
  remaining1h: number;
  nextAvailableMs: number;
};

// Try to consume `requested` slots. Returns how many were allowed.
// Records timestamps for the allowed slots.
export function consume(name: string, requested: number): ConsumeResult {
  const now = Date.now();
  const k = key(name);
  const recent = recentEntries(k, now);
  const last5m = recent.filter((t) => t >= now - WINDOW_5_MIN_MS).length;
  const last1h = recent.length;
  const cap5 = Math.max(0, PER_5_MIN - last5m);
  const cap1h = Math.max(0, PER_1_HOUR - last1h);
  const allowed = Math.max(0, Math.min(requested, cap5, cap1h));
  if (allowed > 0) {
    const updated = recent.slice();
    for (let i = 0; i < allowed; i++) updated.push(now);
    events.set(k, updated);
  }
  const denied = requested - allowed;
  const newRecent = events.get(k) ?? [];
  const new5m = newRecent.filter((t) => t >= now - WINDOW_5_MIN_MS).length;
  const new1h = newRecent.length;
  const remaining5m = Math.max(0, PER_5_MIN - new5m);
  const remaining1h = Math.max(0, PER_1_HOUR - new1h);
  let nextAvailableMs = 0;
  if (remaining5m === 0 || remaining1h === 0) {
    const next5 = remaining5m === 0 ? nextSlotMs(newRecent, WINDOW_5_MIN_MS, PER_5_MIN, now) : Infinity;
    const next1 = remaining1h === 0 ? nextSlotMs(newRecent, WINDOW_1_HOUR_MS, PER_1_HOUR, now) : Infinity;
    nextAvailableMs = Math.min(next5, next1);
  }
  return { allowed, denied, remaining5m, remaining1h, nextAvailableMs };
}
