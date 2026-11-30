import { z } from 'zod';

/** Section 10.5: Claude Code would bill pay-as-you-go if this is set. */
export const API_KEY_ERROR =
  'ANTHROPIC_API_KEY is set. Claude Code would then use pay-as-you-go API billing instead of your plan. ' +
  'Remove ANTHROPIC_API_KEY everywhere (shell profiles, /etc/jarvis.env or ~/.jarvis/jarvis.env, systemd or launchd) and start JARVIS again.';

export class ZeroCostError extends Error {
  constructor() {
    super(API_KEY_ERROR);
    this.name = 'ZeroCostError';
  }
}

const bool = z.enum(['true', 'false', '1', '0', '']).default('false').transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  PORT: z.coerce.number().int().default(8080),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_PATH: z.string().default('./data/jarvis.db'),
  JARVIS_PASSPHRASE_HASH: z.string().default(''),
  SESSION_SECRET: z.string().default(''),
  JARVIS_HUB_TOKEN: z.string().default(''),
  GITHUB_TOKEN: z.string().default(''),
  NTFY_TOPIC: z.string().default(''),
  NTFY_URL: z.string().default('https://ntfy.sh'),
  JARVIS_PUBLIC_URL: z.string().default('http://127.0.0.1:8080'),
  JARVIS_PLAN: z.enum(['pro', 'max5x', 'max20x']).default('pro'),
  AUTO_CONFIRM_DEV_CHANNEL: bool,
  TASK_MAX_MINUTES: z.coerce.number().default(40),
  USER_NAME: z.string().default('andrew'),
  PROJECTS_DIR: z.string().default(`${process.env.HOME ?? '.'}/projects`),
  BRAIN_DIR: z.string().default(`${process.env.HOME ?? '.'}/jarvis/brain`),
  WEB_DIST: z.string().default(''),
  BRAIN_TEMPLATE_DIR: z.string().default(''),
  BACKUP_DIR: z.string().default(''),
  LOG_LEVEL: z.string().default('info'),
  /** Mac install: JARVIS's own git credential file, set per clone. Empty on the Linux box. */
  GIT_CREDENTIAL_FILE: z.string().default(''),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (source.ANTHROPIC_API_KEY !== undefined && source.ANTHROPIC_API_KEY !== '') throw new ZeroCostError();
  return EnvSchema.parse(source);
}
