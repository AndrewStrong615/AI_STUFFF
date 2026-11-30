/**
 * GitHub REST client (Sections 3 step 8, 7.2, 7.4, 10.6).
 *
 * - Clones use the token in an https URL (Section 7.2).
 * - When a project session reports done, the server opens the PR here (Section 3, step 8).
 * - While a cloud session is open, the server polls recentActivity every 5 minutes (Section 7.4).
 *
 * REST only, global fetch, no dependencies. The token never appears in an error message.
 */

export interface RepoRef {
  owner: string;
  repo: string;
}

export interface GitHubOptions {
  token: string;
  fetch?: typeof fetch;
  /** Default https://api.github.com */
  apiBase?: string;
}

export interface PullSummary {
  number: number;
  url: string;
  title: string;
  head: string;
  created_at: string;
}

export interface BranchActivity {
  name: string;
  sha: string;
  date: string;
}

export class GitHubError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

const NAME = /^[A-Za-z0-9_.-]+$/;

interface RawPull {
  number: number;
  html_url: string;
  title: string;
  head: { ref: string };
  created_at: string;
}

export class GitHub {
  private readonly token: string;
  private readonly fetchFn: typeof fetch;
  private readonly apiBase: string;
  /** Commit dates by sha; a sha's date never changes, so each is fetched once. */
  private readonly commitDates = new Map<string, string>();

  constructor(o: GitHubOptions) {
    this.token = o.token;
    this.fetchFn = o.fetch ?? globalThis.fetch.bind(globalThis);
    this.apiBase = (o.apiBase ?? 'https://api.github.com').replace(/\/+$/, '');
  }

  /**
   * Accepts github.com/me/x, https://github.com/me/x(.git), http(s)://www.github.com/me/x/,
   * git@github.com:me/x.git and ssh://git@github.com/me/x.git. Throws on anything else.
   */
  static parseRepo(url: string): RepoRef {
    const s = url.trim();
    const m =
      /^(?:(?:https?|ssh|git):\/\/)?(?:[^@/]+@)?(?:www\.)?github\.com[/:]([^/\s]+)\/([^/\s?#]+?)(?:\.git)?\/?(?:[?#].*)?$/i.exec(s);
    const owner = m?.[1];
    const repo = m?.[2];
    if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo) || repo === '.' || repo === '..') {
      throw new Error(`Not a GitHub repository URL: ${url}`);
    }
    return { owner, repo };
  }

  /** https://x-access-token:<token>@github.com/<owner>/<repo>.git */
  cloneUrl(repoUrl: string): string {
    const { owner, repo } = GitHub.parseRepo(repoUrl);
    return `https://x-access-token:${encodeURIComponent(this.token)}@github.com/${owner}/${repo}.git`;
  }

  /** Replaces the token (raw or URL-encoded) anywhere in text with ***. */
  redact(text: string): string {
    if (!this.token) return text;
    let out = text.split(this.token).join('***');
    const enc = encodeURIComponent(this.token);
    if (enc !== this.token) out = out.split(enc).join('***');
    return out;
  }

  async defaultBranch(r: RepoRef): Promise<string> {
    const body = await this.request<{ default_branch: string }>('GET', this.repoPath(r));
    return body.default_branch;
  }

  /** Opens a PR from head into the default branch; if one is already open for head, returns it with existed:true. */
  async openPullRequest(
    p: RepoRef & { head: string; title: string; body: string; base?: string },
  ): Promise<{ url: string; number: number; existed: boolean }> {
    const base = p.base ?? (await this.defaultBranch(p));
    try {
      const pr = await this.request<RawPull>('POST', `${this.repoPath(p)}/pulls`, {
        title: p.title,
        head: p.head,
        base,
        body: p.body,
      });
      return { url: pr.html_url, number: pr.number, existed: false };
    } catch (err) {
      if (!(err instanceof GitHubError) || err.status !== 422 || !/pull request already exists/i.test(err.message)) {
        throw err;
      }
      const q = new URLSearchParams({ head: `${p.owner}:${p.head}`, state: 'open' });
      const open = await this.request<RawPull[]>('GET', `${this.repoPath(p)}/pulls?${q}`);
      const pr = open[0];
      if (!pr) throw err;
      return { url: pr.html_url, number: pr.number, existed: true };
    }
  }

  /** For cloud-session polling: branches and PRs created/updated since `since`. */
  async recentActivity(
    p: RepoRef & { since: Date },
  ): Promise<{ branches: BranchActivity[]; pulls: PullSummary[] }> {
    const since = p.since.getTime();
    const path = this.repoPath(p);

    const rawBranches = await this.request<{ name: string; commit: { sha: string } }[]>(
      'GET',
      `${path}/branches?per_page=100`,
    );
    const branches: BranchActivity[] = [];
    for (const b of rawBranches) {
      const sha = b.commit.sha;
      let date = this.commitDates.get(sha);
      if (date === undefined) {
        const c = await this.request<{ commit: { committer?: { date?: string }; author?: { date?: string } } }>(
          'GET',
          `${path}/commits/${encodeURIComponent(sha)}`,
        );
        date = c.commit.committer?.date ?? c.commit.author?.date ?? '';
        this.commitDates.set(sha, date);
      }
      if (date && Date.parse(date) > since) branches.push({ name: b.name, sha, date });
    }

    const rawPulls = await this.request<RawPull[]>(
      'GET',
      `${path}/pulls?state=all&sort=created&direction=desc&per_page=30`,
    );
    const pulls = rawPulls
      .filter((pr) => Date.parse(pr.created_at) > since)
      .map((pr) => ({ number: pr.number, url: pr.html_url, title: pr.title, head: pr.head.ref, created_at: pr.created_at }));

    return { branches, pulls };
  }

  private repoPath(r: RepoRef): string {
    return `/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}`;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'jarvis',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const where = `${method} ${path.split('?')[0]}`;

    let res: Response;
    try {
      res = await this.fetchFn(`${this.apiBase}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new GitHubError(0, this.redact(`GitHub ${where} failed: ${msg}`));
    }

    const text = await res.text();
    if (!res.ok) {
      throw new GitHubError(res.status, this.redact(`GitHub ${where} failed: ${res.status} ${describeError(text)}`));
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new GitHubError(res.status, this.redact(`GitHub ${where} returned invalid JSON`));
    }
  }
}

/** Builds a short message from GitHub's {message, errors:[{message|code}]} error body. */
function describeError(text: string): string {
  try {
    const j = JSON.parse(text) as { message?: string; errors?: { message?: string; code?: string; field?: string }[] };
    const details = (j.errors ?? [])
      .map((e) => e.message ?? [e.field, e.code].filter(Boolean).join(' '))
      .filter(Boolean);
    return [j.message, ...details].filter(Boolean).join(': ') || 'no message';
  } catch {
    return text.slice(0, 200) || 'no message';
  }
}
