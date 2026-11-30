import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useCredentialFile } from '../../server/src/sessions/git.js';

// Mac install: each clone uses JARVIS's own credential file and ignores the user's global helpers.
describe('useCredentialFile', () => {
  it('sets an empty helper then the store helper, locally, and is safe to repeat', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gitcred-'));
    try {
      execFileSync('git', ['init', '--quiet', dir]);
      await useCredentialFile(dir, '/Users/a/.jarvis/git-credentials');
      await useCredentialFile(dir, '/Users/a/.jarvis/git-credentials');
      const out = execFileSync('git', ['-C', dir, 'config', '--local', '--get-all', 'credential.helper'], { encoding: 'utf8' });
      expect(out.split('\n').filter((l, i, a) => i < a.length - 1)).toEqual(['', 'store --file=/Users/a/.jarvis/git-credentials']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
