import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from '../store.js';
import type { ProjectService } from '../projects/service.js';

/** Builds the brain's "Recent context" block from plain data (no Claude call). Keeps CLAUDE.md under 60 lines. */
export function recentContext(store: Store, projects: ProjectService, maxLines = 8): string {
  const lines: string[] = [];
  const ps = projects.list();
  if (ps.length) lines.push(`- Projects: ${ps.map((p) => (p.aliases.length ? `${p.name} (also "${p.aliases.join('", "')}")` : p.name)).join(', ')}.`);
  const asks = store.recentMessages(200).filter((m) => m.role === 'user' && m.handled_by === 'brain').slice(-(maxLines - lines.length));
  for (const m of asks) lines.push(`- Recently asked: ${m.content.replace(/\s+/g, ' ').slice(0, 140)}`);
  return lines.length ? lines.join('\n') : '- Nothing yet.';
}

export function renderBrainClaudeMd(template: string, userName: string, context: string): string {
  return template.replace('{{USER_NAME}}', userName).replace('{{RECENT_CONTEXT}}', context);
}

/** Writes ~/jarvis/brain/CLAUDE.md and .claude/settings.json from install/brain/. */
export function writeBrainFiles(o: { brainDir: string; templateDir: string; userName: string; context: string }): void {
  mkdirSync(join(o.brainDir, '.claude'), { recursive: true });
  const tpl = readFileSync(join(o.templateDir, 'CLAUDE.md'), 'utf8');
  writeFileSync(join(o.brainDir, 'CLAUDE.md'), renderBrainClaudeMd(tpl, o.userName, o.context));
  writeFileSync(join(o.brainDir, '.claude', 'settings.json'), readFileSync(join(o.templateDir, 'settings.json'), 'utf8'));
}
