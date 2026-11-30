import type { UsageMsg } from '../protocol';

const pct = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? `${Math.round(n)}%` : 'unknown');

/** "5h 34% · week 52% · Normal"; missing numbers read "unknown". */
export function formatUsage(u: Pick<UsageMsg, 'five_hour_pct' | 'seven_day_pct' | 'mode'> | null): string {
  if (!u) return '5h unknown · week unknown · unknown';
  return `5h ${pct(u.five_hour_pct)} · week ${pct(u.seven_day_pct)} · ${u.mode ? u.mode.charAt(0).toUpperCase() + u.mode.slice(1) : 'unknown'}`;
}
