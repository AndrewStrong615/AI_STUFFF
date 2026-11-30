import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GitHub } from './github.js';
import type { GitRunner, PrOpener } from './workers.js';

const run = promisify(execFile);

/**
 * Clones with the token for this one command only, then resets origin to the plain URL so the
 * token never lands in .git/config. Pushes from workers use a git credential store: on the Linux box
 * that's the jarvis user's global one (install.sh); on a Mac it's JARVIS's own file, set per clone so
 * the user's other repos and their global git config are left alone (mac/install-mac.sh).
 */
export class CliGit implements GitRunner {
  constructor(private readonly gh: GitHub, private readonly opts: { credentialFile?: string } = {}) {}
  async clone(repoUrl: string, dir: string): Promise<void> {
    const { owner, repo } = GitHub.parseRepo(repoUrl);
    const plain = `https://github.com/${owner}/${repo}.git`;
    try {
      await run('git', ['clone', '--quiet', this.gh.cloneUrl(repoUrl), dir], { timeout: 600_000 });
    } catch (err) {
      throw new Error(this.gh.redact(`git clone failed: ${(err as Error).message}`));
    }
    await run('git', ['-C', dir, 'remote', 'set-url', 'origin', plain]);
    if (this.opts.credentialFile) await useCredentialFile(dir, this.opts.credentialFile);
  }
}

/**
 * Points one clone at JARVIS's credential file. The empty helper first clears any helpers from the
 * user's global config (such as osxkeychain) for this repo only.
 */
export async function useCredentialFile(dir: string, file: string): Promise<void> {
  await run('git', ['-C', dir, 'config', '--local', '--unset-all', 'credential.helper']).catch(() => undefined);
  await run('git', ['-C', dir, 'config', '--local', '--add', 'credential.helper', '']);
  await run('git', ['-C', dir, 'config', '--local', '--add', 'credential.helper', `store --file=${file}`]);
}

export class GitHubPrs implements PrOpener {
  constructor(private readonly gh: GitHub) {}
  async open(p: { repoUrl: string; branch: string; title: string; body: string }): Promise<{ url: string } | null> {
    const ref = GitHub.parseRepo(p.repoUrl);
    const pr = await this.gh.openPullRequest({ ...ref, head: p.branch, title: p.title, body: p.body });
    return { url: pr.url };
  }
}
