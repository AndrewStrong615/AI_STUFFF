import { hostname } from 'node:os';
import { basename } from 'node:path';
import { ROLES, type Role } from './protocol.js';

export interface EnvConfig { role: Role; session: string; hubUrl: string; hubToken: string; device?: string }

/**
 * Reads JARVIS_ROLE, JARVIS_SESSION, JARVIS_HUB_URL, JARVIS_HUB_TOKEN and optional JARVIS_DEVICE.
 * JARVIS_SESSION defaults to "brain" for the brain and "<device>:<folder>" for attached sessions; workers must set it.
 */
export function readEnv(env: NodeJS.ProcessEnv, cwd = process.cwd()): { ok: true; config: EnvConfig } | { ok: false; error: string } {
  const missing: string[] = [];
  const role = env.JARVIS_ROLE?.trim();
  const hubUrl = env.JARVIS_HUB_URL?.trim();
  const hubToken = env.JARVIS_HUB_TOKEN?.trim();
  if (!role) missing.push('JARVIS_ROLE');
  if (!hubUrl) missing.push('JARVIS_HUB_URL');
  if (!hubToken) missing.push('JARVIS_HUB_TOKEN');
  if (missing.length) return { ok: false, error: `missing ${missing.join(', ')}` };
  if (!ROLES.includes(role as Role)) return { ok: false, error: `JARVIS_ROLE must be brain, worker or attached (got "${role}")` };
  if (!/^wss?:\/\//.test(hubUrl!)) return { ok: false, error: 'JARVIS_HUB_URL must start with ws:// or wss://' };
  // Attached laptops register the channel once at user scope (Section 7.3), so they name themselves.
  const device = env.JARVIS_DEVICE?.trim() || (role === 'attached' ? hostname() : undefined);
  const session = env.JARVIS_SESSION?.trim()
    || (role === 'brain' ? 'brain' : role === 'attached' ? `${device}:${basename(cwd)}` : '');
  if (!session) return { ok: false, error: 'missing JARVIS_SESSION' };
  return { ok: true, config: { role: role as Role, session, hubUrl: hubUrl!, hubToken: hubToken!, ...(device ? { device } : {}) } };
}
