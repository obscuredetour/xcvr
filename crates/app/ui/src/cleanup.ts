// Clean Up: which torrents are worth removing, by rules the user adjusts. Pure
// functions over polled torrents, so they're cheap to re-run as torrents change.
//
// The model is a list of conditions combined with "any" or "all". Saved filters
// can reuse it by adding kinds of condition (status, label, folder, search)
// to `Condition` and cases to `test`.

import type { Torrent } from './api';

const DAY = 86_400;

/** One test on a torrent. Times are in days. */
export type Condition =
  /** Seeding longer than `days` in all (Transmission's seeding time). */
  | { kind: 'seeding'; days: number }
  /** Upload ratio above `ratio` (an infinite ratio counts as above). */
  | { kind: 'ratio'; ratio: number }
  /** No upload or download for `days`. */
  | { kind: 'idle'; days: number }
  /** Stopped at its seeding limit (Transmission's `is_finished`). */
  | { kind: 'finished' };

/** Whether a torrent passes every condition, or at least one. */
export type Combine = 'any' | 'all';

/**
 * When a torrent was last active (Unix seconds): its last upload or download,
 * or, for one that never transferred anything, when it finished or was added.
 * Transmission keeps one date for both directions, so for a complete torrent
 * it's the last upload.
 */
export function lastActive(t: Torrent): number {
  return t.activity_date || t.done_date || t.added_date || 0;
}

/** Whether `t` meets `c` at `now` (Unix seconds). */
export function holds(c: Condition, t: Torrent, now: number): boolean {
  switch (c.kind) {
    case 'seeding':
      return (t.seconds_seeding ?? 0) > c.days * DAY;
    case 'ratio':
      // -2 is infinite (uploaded with nothing downloaded); -1 is none yet.
      return t.upload_ratio === -2 || (t.upload_ratio ?? -1) > c.ratio;
    case 'idle': {
      const at = lastActive(t);
      return at > 0 && now - at > c.days * DAY;
    }
    case 'finished':
      return !!t.is_finished;
  }
}

/** Whether `t` meets the conditions, combined; no conditions match nothing (not everything). */
export function meets(conditions: readonly Condition[], combine: Combine, t: Torrent, now: number): boolean {
  if (!conditions.length) return false;
  return combine === 'all' ? conditions.every((c) => holds(c, t, now)) : conditions.some((c) => holds(c, t, now));
}

// ---------- The dialog's rules, as remembered ----------

/** Clean Up's rules: each condition with whether it's on, and how they combine. */
export type CleanUpRules = {
  combine: Combine;
  seeding: { on: boolean; days: number };
  ratio: { on: boolean; ratio: number };
  idle: { on: boolean; days: number };
  finished: { on: boolean };
};

export const DEFAULT_RULES: CleanUpRules = {
  combine: 'any',
  seeding: { on: true, days: 30 },
  ratio: { on: true, ratio: 2 },
  idle: { on: true, days: 14 },
  finished: { on: true },
};

/** The conditions that are on. */
export function conditionsOf(rules: CleanUpRules): Condition[] {
  const out: Condition[] = [];
  if (rules.seeding.on) out.push({ kind: 'seeding', days: rules.seeding.days });
  if (rules.ratio.on) out.push({ kind: 'ratio', ratio: rules.ratio.ratio });
  if (rules.idle.on) out.push({ kind: 'idle', days: rules.idle.days });
  if (rules.finished.on) out.push({ kind: 'finished' });
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const nonNegative = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
const flag = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

/** Stored rules, made whole: anything missing or wrong takes its default. */
export function parseRules(v: unknown): CleanUpRules {
  const d = DEFAULT_RULES;
  const r = isObject(v) ? v : {};
  const part = (k: string) => (isObject(r[k]) ? r[k] : {});
  return {
    combine: r.combine === 'all' ? 'all' : 'any',
    seeding: { on: flag(part('seeding').on, d.seeding.on), days: nonNegative(part('seeding').days, d.seeding.days) },
    ratio: { on: flag(part('ratio').on, d.ratio.on), ratio: nonNegative(part('ratio').ratio, d.ratio.ratio) },
    idle: { on: flag(part('idle').on, d.idle.on), days: nonNegative(part('idle').days, d.idle.days) },
    finished: { on: flag(part('finished').on, d.finished.on) },
  };
}

// ---------- Candidates and totals ----------

/** What removing a torrent's files frees on the host: what it has downloaded so far. */
export function spaceOf(t: Torrent): number {
  const wanted = t.size_when_done ?? t.total_size ?? 0;
  return Math.max(0, wanted - (t.left_until_done ?? 0));
}

/** The torrents that meet the rules, biggest first (then by name). */
export function candidates(list: readonly Torrent[], rules: CleanUpRules, now: number): Torrent[] {
  const conditions = conditionsOf(rules);
  return list
    .filter((t) => meets(conditions, rules.combine, t, now))
    .sort((a, b) => spaceOf(b) - spaceOf(a) || (a.name ?? '').localeCompare(b.name ?? ''));
}

/** How many of `list` are checked, and the space their files take. */
export function totals(list: readonly Torrent[], checked: ReadonlySet<string>): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  for (const t of list) {
    if (!checked.has(t.hash_string ?? '')) continue;
    count++;
    bytes += spaceOf(t);
  }
  return { count, bytes };
}
