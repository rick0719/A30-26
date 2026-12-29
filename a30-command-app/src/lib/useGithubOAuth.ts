import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { isTrustedOAuthOrigin } from './oauthOrigin';
import type { GithubOAuthStatus } from '../types/a30';

export function useGithubOAuth() {
  const [status, setStatus] = useState<GithubOAuthStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackAuthUrl, setFallbackAuthUrl] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getGithubStatus();
      setStatus(res);
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao verificar status do GitHub.');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(null);
        setFallbackAuthUrl(null);
        void refreshStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(
          typeof event.data.error === 'string' && event.data.error
            ? event.data.error
            : 'Falha na autenticação com o GitHub.'
        );
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [refreshStatus, stopPolling]);

  const connect = useCallback(async () => {
    setError(null);
    setFallbackAuthUrl(null);
    setConnecting(true);
    try {
      const { url } = await api.getGithubAuthUrl();
      const popup = window.open(url, 'oauth_popup', 'width=600,height=720');
      if (!popup) {
        setConnecting(false);
        setFallbackAuthUrl(url);
        setError('Pop-up bloqueado pelo navegador. Permita pop-ups ou abra a autorização pelo link abaixo.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        try {
          const st = await api.getGithubStatus();
          setStatus(st);
          if (st.connected) {
            setError(null);
            setFallbackAuthUrl(null);
          }
        } catch {
          // ignore transient polling failure
        }
      }, 500);
    } catch (err) {
      setConnecting(false);
      setError(err instanceof Error ? err.message : 'Erro ao iniciar login OAuth do GitHub.');
    }
  }, [stopPolling]);

  const disconnect = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      await api.logoutGithub();
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao desconectar GitHub.');
    } finally {
      setLoading(false);
    }
  }, [refreshStatus]);

  return {
    status,
    loading,
    connecting,
    error,
    fallbackAuthUrl,
    refreshStatus,
    connect,
    disconnect,
  };
}
