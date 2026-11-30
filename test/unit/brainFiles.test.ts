import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeBrainFiles, recentContext } from '../../server/src/sessions/brainFiles.js';
import { makeTestApp, seedProjects } from '../helpers.js';

const TPL = new URL('../../install/brain/', import.meta.url).pathname;

describe('brain files (Section 6)', () => {
  it('CLAUDE.md stays under 60 lines and fills the placeholders', async () => {
    const t = await makeTestApp();
    seedProjects(t.app);
    t.app.core.store.addMessage({ role: 'user', channel: 'voice', handled_by: 'brain', content: 'what should I build next for Retina?' });
    const dir = mkdtempSync(join(tmpdir(), 'brain-'));
    writeBrainFiles({ brainDir: dir, templateDir: TPL, userName: 'andrew', context: recentContext(t.app.core.store, t.app.core.projectsSvc) });
    const md = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    expect(md.split('\n').length).toBeLessThan(60);
    expect(md).toContain('personal assistant of andrew');
    expect(md).toContain('Retina.ai (also "eye")');
    expect(md).toContain('Recently asked: what should I build next for Retina?');
    expect(md).not.toContain('{{');
    const settings = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8'));
    expect(settings.permissions.allow).toEqual(['mcp__jarvis__*', 'WebSearch', 'WebFetch']);
    expect(settings.permissions.deny).toEqual(['Bash', 'Edit', 'Write', 'Read']);
  });
});
