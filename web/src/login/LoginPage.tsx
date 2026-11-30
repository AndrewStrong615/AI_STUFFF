import { useState, type FormEvent } from 'react';
import { HttpError, loginErrorMessage, type Api } from '../api';
import { Orb } from '../voice/Orb';

export function LoginPage({ api, onLoggedIn }: { api: Api; onLoggedIn: () => void }) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!passphrase || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.login(passphrase);
      setPassphrase('');
      onLoggedIn();
    } catch (err) {
      setError(err instanceof HttpError ? loginErrorMessage(err.status) : 'Could not reach JARVIS');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5" aria-label="Log in">
        <div className="flex flex-col items-center gap-4">
          <Orb size="lg" />
          <h1 className="text-xl font-semibold tracking-[0.3em] text-zinc-100">JARVIS</h1>
        </div>
        <label className="block">
          <span className="sr-only">Passphrase</span>
          <input
            type="password"
            name="passphrase"
            autoComplete="current-password"
            autoFocus
            placeholder="Passphrase"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-base text-zinc-100 placeholder-zinc-500 outline-none focus:border-sky-500"
          />
        </label>
        {error && <p role="alert" className="text-center text-sm text-red-400">{error}</p>}
        <button
          type="submit"
          disabled={!passphrase || busy}
          className="w-full rounded-xl bg-sky-600 px-4 py-3 text-base font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </main>
  );
}
