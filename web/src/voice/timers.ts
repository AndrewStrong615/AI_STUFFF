/** Injectable timers so the voice logic runs under Vitest without a browser or fake clocks. */
export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(t: unknown): void;
}

export const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
};
