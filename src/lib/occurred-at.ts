/**
 * W-19 (owner 2026-12-09: «التاريخ اللي راح ينحفظ على السحابة هو تاريخ كتابة الحركة، شو ما كانت»).
 * An operation uploaded late (offline queue) keeps the time it was MADE: the queue sends the time the operation was
 * queued as `_occurred_at`, and the server (migration 20261209010000) clamps it — never later than now, never before the
 * drawer shift opened, a closed accounting period takes the posting time. Online calls send nothing (= now).
 */

/** The time a queued operation was made (its queue time), as ISO; null when unknown (the server then uses now). */
export function queuedOccurredAt(op?: { occurredAt?: string | null; createdAt?: string | null; timestamp?: string | null } | null): string | null {
  // D-57: the corrected device time when the queue recorded it (older operations: their queue time)
  const raw = op?.occurredAt || op?.createdAt || op?.timestamp;
  if (!raw) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** The RPC arguments with `_occurred_at` added only when a valid time is known (an unknown time sends nothing). */
export function withOccurredAt<T extends Record<string, unknown>>(args: T, occurredAt?: string | null): T & { _occurred_at?: string } {
  if (!occurredAt || !Number.isFinite(Date.parse(occurredAt))) return args;
  return { ...args, _occurred_at: new Date(Date.parse(occurredAt)).toISOString() };
}
