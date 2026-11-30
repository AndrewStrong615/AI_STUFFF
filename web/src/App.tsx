import { useCallback, useEffect, useMemo, useState } from 'react';
import { createApi, UnauthorizedError } from './api';
import { ChatScreen } from './chat/ChatScreen';
import { LoginPage } from './login/LoginPage';

type Auth = 'checking' | 'out' | 'in';

export default function App() {
  const api = useMemo(() => createApi(), []);
  const [auth, setAuth] = useState<Auth>('checking');

  useEffect(() => {
    // The cookie is httpOnly, so ask the API whether we're logged in.
    api.messages(1)
      .then(() => setAuth('in'))
      .catch((err) => setAuth(err instanceof UnauthorizedError ? 'out' : 'in'));
  }, [api]);

  const toLogin = useCallback(() => setAuth('out'), []);
  const logout = useCallback(() => { void api.logout().finally(() => setAuth('out')); }, [api]);

  if (auth === 'checking') return <main className="min-h-dvh" />;
  if (auth === 'out') return <LoginPage api={api} onLoggedIn={() => setAuth('in')} />;
  return <ChatScreen api={api} onUnauthorized={toLogin} onLogout={logout} />;
}
