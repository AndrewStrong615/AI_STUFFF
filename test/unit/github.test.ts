import { describe, it, expect } from 'vitest';
import { GitHub, GitHubError } from '../../server/src/sessions/github.js';

const TOKEN = 'github_pat_SECRET123abc';
const API = 'https://api.example.test';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
}
type Route = (c: Call) => { status?: number; json?: unknown; text?: string } | undefined;

/** A fetch that never leaves the process: answers from the routes, records every call. */
function fakeFetch(...routes: Route[]) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const c: Call = {
      method: init?.method ?? 'GET',
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(c);
    for (const r of routes) {
      const res = r(c);
      if (res) {
        const text = res.text ?? JSON.stringify(res.json ?? {});
        return new Response(text, { status: res.status ?? 200, headers: { 'content-type': 'application/json' } });
      }
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

const on = (method: string, path: string | RegExp, res: { status?: number; json?: unknown; text?: string }): Route => (c) => {
  const p = c.url.slice(API.length);
  const match = typeof path === 'string' ? p === path : path.test(p);
  return c.method === method && match ? res : undefined;
};

const gh = (...routes: Route[]) => {
  const f = fakeFetch(...routes);
  return { client: new GitHub({ token: TOKEN, fetch: f.fn, apiBase: API }), calls: f.calls };
};

const repo = { owner: 'me', repo: 'sat-dive' };

describe('GitHub.parseRepo', () => {
  it.each([
    'github.com/me/sat-dive',
    'https://github.com/me/sat-dive',
    'https://github.com/me/sat-dive.git',
    'https://github.com/me/sat-dive/',
    'http://www.github.com/me/sat-dive',
    'git@github.com:me/sat-dive.git',
    'git@github.com:me/sat-dive',
    'ssh://git@github.com/me/sat-dive.git',
    '  https://GitHub.com/me/sat-dive  ',
  ])('accepts %s', (url) => {
    expect(GitHub.parseRepo(url)).toEqual(repo);
  });

  it('keeps dots, dashes and underscores in names', () => {
    expect(GitHub.parseRepo('https://github.com/My-Org_1/my.repo-v2.git')).toEqual({ owner: 'My-Org_1', repo: 'my.repo-v2' });
  });

  it.each([
    'https://gitlab.com/me/sat-dive',
    'https://github.com.evil.test/me/sat-dive',
    'https://evilgithub.com/me/sat-dive',
    'https://github.com/me',
    'https://github.com/me/sat-dive/tree/main',
    'me/sat-dive',
    '',
  ])('rejects %s', (url) => {
    expect(() => GitHub.parseRepo(url)).toThrow(/Not a GitHub repository URL/);
  });
});

describe('GitHub.cloneUrl and redact', () => {
  const { client } = gh();
  it('builds an x-access-token https clone URL', () => {
    expect(client.cloneUrl('git@github.com:me/sat-dive.git')).toBe(`https://x-access-token:${TOKEN}@github.com/me/sat-dive.git`);
  });
  it('throws on non-GitHub URLs', () => {
    expect(() => client.cloneUrl('https://gitlab.com/me/x')).toThrow();
  });
  it('replaces every occurrence of the token', () => {
    const t = `fatal: https://x-access-token:${TOKEN}@github.com/me/x.git and again ${TOKEN}`;
    expect(client.redact(t)).toBe('fatal: https://x-access-token:***@github.com/me/x.git and again ***');
  });
  it('also redacts the URL-encoded form', () => {
    const odd = new GitHub({ token: 'a/b+c', fetch: fakeFetch().fn });
    expect(odd.redact('x a%2Fb%2Bc y a/b+c')).toBe('x *** y ***');
  });
  it('leaves text alone with an empty token', () => {
    expect(new GitHub({ token: '', fetch: fakeFetch().fn }).redact('hello')).toBe('hello');
  });
});

describe('GitHub requests', () => {
  it('sends the REST headers and reads the default branch', async () => {
    const { client, calls } = gh(on('GET', '/repos/me/sat-dive', { json: { default_branch: 'trunk' } }));
    expect(await client.defaultBranch(repo)).toBe('trunk');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'jarvis',
    });
  });

  it('defaults apiBase to https://api.github.com', async () => {
    const f = fakeFetch(() => ({ json: { default_branch: 'main' } }));
    await new GitHub({ token: TOKEN, fetch: f.fn }).defaultBranch(repo);
    expect(f.calls[0]!.url).toBe('https://api.github.com/repos/me/sat-dive');
  });

  it('401 throws GitHubError with status and no token in the message', async () => {
    const { client } = gh(on('GET', '/repos/me/sat-dive', { status: 401, json: { message: `Bad credentials for ${TOKEN}` } }));
    const err = await client.defaultBranch(repo).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubError);
    expect((err as GitHubError).status).toBe(401);
    expect((err as GitHubError).message).toContain('Bad credentials');
    expect((err as GitHubError).message).not.toContain(TOKEN);
    expect((err as GitHubError).message).toContain('***');
  });

  it('404 throws GitHubError with status 404', async () => {
    const { client } = gh();
    const err = (await client.defaultBranch(repo).catch((e: unknown) => e)) as GitHubError;
    expect(err).toBeInstanceOf(GitHubError);
    expect(err.status).toBe(404);
    expect(err.message).toMatch(/GET \/repos\/me\/sat-dive failed: 404 Not Found/);
  });

  it('a network failure is a GitHubError with status 0 and redacted text', async () => {
    const failing = (async () => {
      throw new Error(`connect ECONNREFUSED (token ${TOKEN})`);
    }) as typeof fetch;
    const err = (await new GitHub({ token: TOKEN, fetch: failing }).defaultBranch(repo).catch((e: unknown) => e)) as GitHubError;
    expect(err).toBeInstanceOf(GitHubError);
    expect(err.status).toBe(0);
    expect(err.message).not.toContain(TOKEN);
  });

  it('a non-JSON error body is still reported without the token', async () => {
    const { client } = gh(on('GET', '/repos/me/sat-dive', { status: 502, text: `<html>bad gateway ${TOKEN}</html>` }));
    const err = (await client.defaultBranch(repo).catch((e: unknown) => e)) as GitHubError;
    expect(err.status).toBe(502);
    expect(err.message).not.toContain(TOKEN);
  });
});

const rawPull = (number: number, head: string, created_at = '2026-11-30T03:00:00Z') => ({
  number,
  html_url: `https://github.com/me/sat-dive/pull/${number}`,
  title: `PR ${number}`,
  head: { ref: head },
  created_at,
});

describe('GitHub.openPullRequest', () => {
  it('opens a PR into the default branch', async () => {
    const { client, calls } = gh(
      on('GET', '/repos/me/sat-dive', { json: { default_branch: 'main' } }),
      on('POST', '/repos/me/sat-dive/pulls', { status: 201, json: rawPull(7, 'jarvis/retina') }),
    );
    const r = await client.openPullRequest({ ...repo, head: 'jarvis/retina', title: 'Retina', body: 'Done.' });
    expect(r).toEqual({ url: 'https://github.com/me/sat-dive/pull/7', number: 7, existed: false });
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toEqual({ title: 'Retina', head: 'jarvis/retina', base: 'main', body: 'Done.' });
    expect(post.headers['Content-Type']).toBe('application/json');
  });

  it('uses an explicit base without looking up the default branch', async () => {
    const { client, calls } = gh(on('POST', '/repos/me/sat-dive/pulls', { status: 201, json: rawPull(8, 'feat') }));
    await client.openPullRequest({ ...repo, head: 'feat', title: 't', body: 'b', base: 'develop' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({ base: 'develop' });
  });

  it('returns the already-open PR with existed:true on 422', async () => {
    const { client, calls } = gh(
      on('GET', '/repos/me/sat-dive', { json: { default_branch: 'main' } }),
      on('POST', '/repos/me/sat-dive/pulls', {
        status: 422,
        json: {
          message: 'Validation Failed',
          errors: [{ resource: 'PullRequest', code: 'custom', message: 'A pull request already exists for me:jarvis/retina.' }],
        },
      }),
      on('GET', /^\/repos\/me\/sat-dive\/pulls\?/, { json: [rawPull(5, 'jarvis/retina')] }),
    );
    const r = await client.openPullRequest({ ...repo, head: 'jarvis/retina', title: 'Retina', body: 'Done.' });
    expect(r).toEqual({ url: 'https://github.com/me/sat-dive/pull/5', number: 5, existed: true });
    const list = new URL(calls.at(-1)!.url);
    expect(list.searchParams.get('head')).toBe('me:jarvis/retina');
    expect(list.searchParams.get('state')).toBe('open');
  });

  it('rethrows other 422s (e.g. no commits between branches)', async () => {
    const { client } = gh(
      on('POST', '/repos/me/sat-dive/pulls', {
        status: 422,
        json: { message: 'Validation Failed', errors: [{ resource: 'PullRequest', code: 'custom', message: 'No commits between main and feat' }] },
      }),
    );
    const err = (await client.openPullRequest({ ...repo, head: 'feat', title: 't', body: 'b', base: 'main' }).catch((e: unknown) => e)) as GitHubError;
    expect(err).toBeInstanceOf(GitHubError);
    expect(err.status).toBe(422);
    expect(err.message).toContain('No commits between');
  });

  it('rethrows the 422 when the existing PR cannot be found', async () => {
    const { client } = gh(
      on('POST', '/repos/me/sat-dive/pulls', {
        status: 422,
        json: { message: 'Validation Failed', errors: [{ message: 'A pull request already exists for me:feat.' }] },
      }),
      on('GET', /^\/repos\/me\/sat-dive\/pulls\?/, { json: [] }),
    );
    await expect(client.openPullRequest({ ...repo, head: 'feat', title: 't', body: 'b', base: 'main' })).rejects.toMatchObject({ status: 422 });
  });
});

describe('GitHub.recentActivity', () => {
  const since = new Date('2026-11-30T02:00:00Z');
  const dates: Record<string, string> = {
    aaa: '2026-11-29T10:00:00Z', // main, old
    bbb: '2026-11-30T02:30:00Z', // new branch
    ccc: '2026-11-30T02:00:00Z', // exactly at since: not after
  };
  const routes = () => [
    on('GET', '/repos/me/sat-dive/branches?per_page=100', {
      json: [
        { name: 'main', commit: { sha: 'aaa' } },
        { name: 'claude/new-thing', commit: { sha: 'bbb' } },
        { name: 'edge', commit: { sha: 'ccc' } },
      ],
    }),
    ...Object.entries(dates).map(([sha, date]) =>
      on('GET', `/repos/me/sat-dive/commits/${sha}`, { json: { sha, commit: { author: { date: '2000-01-01T00:00:00Z' }, committer: { date } } } }),
    ),
    on('GET', '/repos/me/sat-dive/pulls?state=all&sort=created&direction=desc&per_page=30', {
      json: [rawPull(12, 'claude/new-thing', '2026-11-30T02:45:00Z'), rawPull(11, 'old', '2026-11-29T09:00:00Z')],
    }),
  ];

  it('returns branches and PRs newer than since', async () => {
    const { client } = gh(...routes());
    expect(await client.recentActivity({ ...repo, since })).toEqual({
      branches: [{ name: 'claude/new-thing', sha: 'bbb', date: '2026-11-30T02:30:00Z' }],
      pulls: [{ number: 12, url: 'https://github.com/me/sat-dive/pull/12', title: 'PR 12', head: 'claude/new-thing', created_at: '2026-11-30T02:45:00Z' }],
    });
  });

  it('fetches each head commit only once across polls', async () => {
    const { client, calls } = gh(...routes());
    await client.recentActivity({ ...repo, since });
    await client.recentActivity({ ...repo, since });
    const commitCalls = calls.filter((c) => c.url.includes('/commits/'));
    expect(commitCalls).toHaveLength(3);
  });

  it('falls back to the author date when there is no committer date', async () => {
    const { client } = gh(
      on('GET', '/repos/me/sat-dive/branches?per_page=100', { json: [{ name: 'x', commit: { sha: 'ddd' } }] }),
      on('GET', '/repos/me/sat-dive/commits/ddd', { json: { commit: { author: { date: '2026-11-30T05:00:00Z' } } } }),
      on('GET', /^\/repos\/me\/sat-dive\/pulls\?/, { json: [] }),
    );
    const r = await client.recentActivity({ ...repo, since });
    expect(r.branches).toEqual([{ name: 'x', sha: 'ddd', date: '2026-11-30T05:00:00Z' }]);
  });

  it('propagates a 404 for a missing repo without the token', async () => {
    const { client } = gh();
    const err = (await client.recentActivity({ ...repo, since }).catch((e: unknown) => e)) as GitHubError;
    expect(err).toBeInstanceOf(GitHubError);
    expect(err.status).toBe(404);
    expect(err.message).not.toContain(TOKEN);
  });
});
