import type { MessageRow, UpdateView } from './protocol';

/** Thrown for any 401 from the API, so the app can return to the login page. */
export class UnauthorizedError extends Error {
  constructor() { super('unauthorized'); this.name = 'UnauthorizedError'; }
}

export class HttpError extends Error {
  constructor(readonly status: number) { super(`HTTP ${status}`); this.name = 'HttpError'; }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface Api {
  login(passphrase: string): Promise<void>;
  logout(): Promise<void>;
  messages(limit?: number): Promise<MessageRow[]>;
  updates(since: number): Promise<UpdateView[]>;
  state(): Promise<unknown>;
}

/** The text shown on the login page for a failed POST /api/login. */
export function loginErrorMessage(status: number): string {
  if (status === 401) return 'Wrong passphrase';
  if (status === 429) return 'Too many tries, wait 15 minutes';
  return 'Could not log in, try again';
}

export function createApi(fetchFn: FetchLike = (i, init) => fetch(i, init)): Api {
  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetchFn(path, { credentials: 'same-origin', ...init });
    if (res.status === 401) throw new UnauthorizedError();
    if (!res.ok) throw new HttpError(res.status);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
  const json = (body: unknown): RequestInit => ({
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

  return {
    async login(passphrase) {
      // Login is special: a 401 here means "wrong passphrase", not "session expired".
      const res = await fetchFn('/api/login', { credentials: 'same-origin', ...json({ passphrase }) });
      if (!res.ok) throw new HttpError(res.status);
    },
    async logout() {
      await fetchFn('/api/logout', { credentials: 'same-origin', method: 'POST' }).catch(() => undefined);
    },
    async messages(limit = 50) {
      const r = await call<{ messages?: MessageRow[] }>(`/api/messages?limit=${limit}`);
      return r.messages ?? [];
    },
    async updates(since) {
      const r = await call<{ updates?: UpdateView[] }>(`/api/updates?since=${since}`);
      return r.updates ?? [];
    },
    state() { return call<unknown>('/api/state'); },
  };
}
