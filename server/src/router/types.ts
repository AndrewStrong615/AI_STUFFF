/**
 * Contract between the intent matcher (intents.ts) and the router handlers (router.ts).
 * intents.ts is pure: text in, IntentMatch out. It never touches the DB, hub or brain.
 * Section 6: 12 intents, ordered, first match wins.
 */
export type IntentName =
  | 'list' | 'status' | 'send' | 'redirect' | 'stop' | 'approve' | 'deny'
  | 'result' | 'usage' | 'mute' | 'cloud' | 'repeat';

export interface IntentMatch {
  intent: IntentName;
  /** Raw project-name slot as spoken ("the eye project", "Retina"). Resolved later by resolve.ts. */
  project?: string;
  /** send / redirect / cloud: the instruction text with the project, "override" and "tonight" removed. */
  task?: string;
  /** send / redirect: the user said "override" (bypasses Essentials once). */
  override?: boolean;
  /** send / redirect: the user said "tonight" or "overnight" (Section 10.3). */
  overnight?: boolean;
  /** send / redirect / cloud: the user said "use Opus" (Section 10.2). */
  useOpus?: boolean;
  /** mute: minutes to mute for; 0 means unmute. Default when unspecified: 60. */
  minutes?: number;
  /** approve / deny: an explicit choice like "yes 2" / "deny number 1" (1-based), when several are pending. */
  choice?: number;
}

export interface ProjectRef {
  slug: string;
  name: string;
  aliases: string[];
}

export type ResolveResult =
  | { status: 'found'; project: ProjectRef }
  | { status: 'ambiguous'; candidates: ProjectRef[] } // top 3, best first
  | { status: 'not_found' };
