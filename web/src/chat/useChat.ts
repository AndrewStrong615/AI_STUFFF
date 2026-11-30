import { useCallback, useEffect, useReducer, useRef } from 'react';
import { UnauthorizedError, type Api } from '../api';
import { chatReducer, initialChatState } from './store';
import { JarvisSocket, wsUrl } from './socket';
import type { BrowserIn, BrowserOut } from '../protocol';

/**
 * Loads history, keeps /ws open (reconnecting with backoff) and catches up on
 * missed updates after each reconnect. Any 401 calls onUnauthorized.
 */
export function useChat(api: Api, onUnauthorized: () => void, onServer?: (msg: BrowserOut) => void) {
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const socketRef = useRef<JarvisSocket | null>(null);
  const lastIdRef = useRef<number | null>(null);
  lastIdRef.current = state.lastUpdateId;
  const unauthRef = useRef(onUnauthorized);
  unauthRef.current = onUnauthorized;
  const serverRef = useRef(onServer);
  serverRef.current = onServer;

  useEffect(() => {
    let alive = true;
    const guard = (p: Promise<unknown>) =>
      p.catch((err) => { if (alive && err instanceof UnauthorizedError) unauthRef.current(); });

    const loadHistory = () => guard(api.messages(50).then((m) => { if (alive) dispatch({ type: 'history', messages: m }); }));
    const loadSnapshot = () => guard(api.state().then((d) => { if (alive) dispatch({ type: 'snapshot', data: d }); }));

    loadHistory();
    loadSnapshot();

    const socket = new JarvisSocket({ url: wsUrl(window.location) }, {
      onMessage: (msg) => { dispatch({ type: 'server', msg }); serverRef.current?.(msg); },
      onOpen: (reconnected) => {
        dispatch({ type: 'conn', status: 'open' });
        if (!reconnected) return;
        // Catch up on what we missed while the socket was down.
        const since = lastIdRef.current;
        if (since !== null) guard(api.updates(since).then((u) => { if (alive) dispatch({ type: 'updates', updates: u }); }));
        loadHistory();
        loadSnapshot();
      },
      onDown: () => {
        dispatch({ type: 'conn', status: 'reconnecting' });
        // A closed socket may mean the cookie expired: a cheap authed call tells us.
        guard(api.messages(1));
      },
    });
    socketRef.current = socket;
    return () => { alive = false; socket.close(); socketRef.current = null; };
  }, [api]);

  const sendText = useCallback((text: string) => {
    const t = text.trim();
    if (!t) return false;
    const ok = socketRef.current?.send({ type: 'user_text', text: t.slice(0, 4000), channel: 'text' }) ?? false;
    if (ok) dispatch({ type: 'local_user', text: t });
    return ok;
  }, []);

  /** Raw /ws send for the voice layer; voice user_text also shows in the chat. */
  const send = useCallback((msg: BrowserIn) => {
    const ok = socketRef.current?.send(msg) ?? false;
    if (ok && msg.type === 'user_text') dispatch({ type: 'local_user', text: msg.text });
    return ok;
  }, []);

  const answerApproval = useCallback((request_id: string, decision: 'allow' | 'deny') => {
    const ok = socketRef.current?.send({ type: 'approve', request_id, decision }) ?? false;
    if (ok) dispatch({ type: 'approval_answered', request_id });
    return ok;
  }, []);

  return { state, sendText, answerApproval, send };
}
