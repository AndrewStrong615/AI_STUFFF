import type { UsageMsg } from '../protocol';
import { formatUsage } from './format';

export function UsageChip({ usage }: { usage: UsageMsg | null }) {
  const text = formatUsage(usage);
  return (
    <span
      className="inline-flex items-center rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1 text-xs text-zinc-300 tabular-nums whitespace-nowrap"
      title="Plan usage: 5-hour window, weekly window, Guard mode"
      data-testid="usage-chip"
    >
      {text}
    </span>
  );
}
