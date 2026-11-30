/**
 * Startup-screen rules (Section 7.2). Pure functions over `tmux capture-pane -p` text.
 * Fixtures live in test/fixtures/screens/. Screens change between Claude Code versions,
 * so every rule is matched on a short, distinctive phrase.
 */
export type ScreenKind =
  | 'dev_channel_warning' | 'trust_folder' | 'remote_control' | 'ready' | 'unknown_dialog' | 'loading';

const RULES: { kind: ScreenKind; test: (s: string) => boolean }[] = [
  { kind: 'dev_channel_warning', test: (s) => /Loading development channels/i.test(s) && /I am using this for local development/i.test(s) },
  { kind: 'trust_folder', test: (s) => /(?:project you created or one you trust|Do you trust the files in this folder)/i.test(s) && /Yes, (?:I trust|proceed)/i.test(s) },
  { kind: 'remote_control', test: (s) => /Enable Remote Control\?/i.test(s) },
  { kind: 'unknown_dialog', test: (s) => /Enter to confirm|Press Enter to continue|\(y\/n\)|Esc to cancel/i.test(s) || /^[ \t\u00a0]*❯[ \t\u00a0]+\S/m.test(s) },
  { kind: 'ready', test: (s) => /^❯[ \t\u00a0]*$/m.test(s) || /\? for shortcuts/.test(s) },
];

export function classifyScreen(screen: string): ScreenKind {
  for (const r of RULES) if (r.test(screen)) return r.kind;
  return 'loading';
}

/** Keys that move the ❯ cursor from its current option to the option whose text matches `label`, then confirm. */
export function selectOption(screen: string, label: RegExp): string[] | null {
  const lines = screen.split('\n');
  const cur = lines.findIndex((l) => /^[ \t\u00a0]*❯[ \t\u00a0]*\S/.test(l));
  const target = lines.findIndex((l) => label.test(l));
  if (cur < 0 || target < 0) return null;
  const diff = target - cur;
  const moves = Array.from({ length: Math.abs(diff) }, () => (diff > 0 ? 'Down' : 'Up'));
  return [...moves, 'Enter'];
}

export interface ScreenContext {
  autoConfirmDevChannel: boolean;
  /** Has the one-time Remote Control prompt been answered before? */
  remoteControlAnswered: boolean;
}

export type ScreenAction =
  | { action: 'keys'; keys: string[]; note: string; markRemoteControl?: boolean }
  | { action: 'ready' }
  | { action: 'wait' }
  | { action: 'alert'; reason: string };

export function decide(screen: string, ctx: ScreenContext): ScreenAction {
  const kind = classifyScreen(screen);
  switch (kind) {
    case 'dev_channel_warning': {
      if (!ctx.autoConfirmDevChannel) return { action: 'alert', reason: 'dev_channel_confirm_needed' };
      const keys = selectOption(screen, /I am using this for local development/i);
      return keys ? { action: 'keys', keys, note: 'confirmed the dev-channel warning' } : { action: 'alert', reason: 'unexpected_screen' };
    }
    case 'trust_folder': {
      const keys = selectOption(screen, /Yes, (?:I trust this folder|proceed)/i);
      return keys ? { action: 'keys', keys, note: 'trusted the project folder JARVIS created' } : { action: 'alert', reason: 'unexpected_screen' };
    }
    case 'remote_control':
      if (ctx.remoteControlAnswered) return { action: 'alert', reason: 'unexpected_screen' };
      return { action: 'keys', keys: ['y', 'Enter'], note: 'enabled Remote Control', markRemoteControl: true };
    case 'unknown_dialog':
      return { action: 'alert', reason: 'unexpected_screen' };
    case 'ready':
      return { action: 'ready' };
    case 'loading':
      return { action: 'wait' };
  }
}
