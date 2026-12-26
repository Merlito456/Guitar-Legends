import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthUser, SyncedProgressPayload } from '../types/auth';

export interface AuthController {
  user: AuthUser | null;
  authToken: string | null; // Held strictly in JS memory, never localStorage/sessionStorage
  loading: boolean;
  syncing: boolean;
  lastSyncedAt: number | null;
  error: string | null;
  clearError: () => void;
  register: (params: {
    username: string;
    password: string;
    displayName: string;
    accentColor: string;
    progress: SyncedProgressPayload;
  }) => Promise<SyncedProgressPayload | null>;
  login: (params: {
    username: string;
    password: string;
  }) => Promise<SyncedProgressPayload | null>;
  logout: () => Promise<void>;
  updateProfile: (patch: { displayName?: string; accentColor?: string }) => Promise<boolean>;
  saveProgress: (progress: SyncedProgressPayload) => Promise<boolean>;
}

export function useAuth(onSessionHydrated?: (progress: SyncedProgressPayload, user: AuthUser) => void): AuthController {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(null);
  tokenRef.current = authToken;
  const hydrateRef = useRef(onSessionHydrated);
  hydrateRef.current = onSessionHydrated;

  const buildHeaders = useCallback((extra?: Record<string, string>): Record<string, string> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'GuitarLegends',
      ...(extra ?? {}),
    };
    if (tokenRef.current) {
      headers.Authorization = `Bearer ${tokenRef.current}`;
    }
    return headers;
  }, []);

  // Restore existing HttpOnly cookie session on app mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/me', {
          credentials: 'include',
          headers: buildHeaders(),
        });
        if (!res.ok) {
          if (!cancelled) {
            setUser(null);
            setAuthToken(null);
          }
          return;
        }
        const data = (await res.json()) as {
          user?: AuthUser;
          progress?: SyncedProgressPayload;
          token?: string;
        };
        if (cancelled) return;
        if (data.user) {
          setUser(data.user);
          if (data.token) setAuthToken(data.token);
          if (data.progress?.updatedAt) setLastSyncedAt(data.progress.updatedAt);
          if (data.progress) {
            hydrateRef.current?.(data.progress, data.user);
          }
        }
      } catch {
        // ignore transient boot error
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [buildHeaders]);

  const clearError = useCallback(() => setError(null), []);

  const register = useCallback(
    async (params: {
      username: string;
      password: string;
      displayName: string;
      accentColor: string;
      progress: SyncedProgressPayload;
    }): Promise<SyncedProgressPayload | null> => {
      setError(null);
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'include',
          headers: buildHeaders(),
          body: JSON.stringify(params),
        });
        const data = (await res.json()) as {
          user?: AuthUser;
          progress?: SyncedProgressPayload;
          token?: string;
          error?: string;
        };
        if (!res.ok || !data.user) {
          setError(data.error || 'Could not create account.');
          return null;
        }
        setUser(data.user);
        setAuthToken(data.token ?? null);
        if (data.progress?.updatedAt) setLastSyncedAt(data.progress.updatedAt);
        return data.progress ?? params.progress;
      } catch {
        setError('Network error while creating account.');
        return null;
      }
    },
    [buildHeaders]
  );

  const login = useCallback(
    async (params: {
      username: string;
      password: string;
    }): Promise<SyncedProgressPayload | null> => {
      setError(null);
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: buildHeaders(),
          body: JSON.stringify(params),
        });
        const data = (await res.json()) as {
          user?: AuthUser;
          progress?: SyncedProgressPayload;
          token?: string;
          error?: string;
        };
        if (!res.ok || !data.user) {
          setError(data.error || 'Invalid username or password.');
          return null;
        }
        setUser(data.user);
        setAuthToken(data.token ?? null);
        if (data.progress?.updatedAt) setLastSyncedAt(data.progress.updatedAt);
        return data.progress ?? null;
      } catch {
        setError('Network error while logging in.');
        return null;
      }
    },
    [buildHeaders]
  );

  const logout = useCallback(async () => {
    setError(null);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders(),
      });
    } catch {
      // clear local state regardless
    }
    setUser(null);
    setAuthToken(null);
    setLastSyncedAt(null);
  }, [buildHeaders]);

  const updateProfile = useCallback(
    async (patch: { displayName?: string; accentColor?: string }): Promise<boolean> => {
      if (!user) return false;
      setError(null);
      try {
        const res = await fetch('/api/auth/profile', {
          method: 'PATCH',
          credentials: 'include',
          headers: buildHeaders(),
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as { user?: AuthUser; error?: string };
        if (!res.ok || !data.user) {
          setError(data.error || 'Could not update profile.');
          return false;
        }
        setUser(data.user);
        return true;
      } catch {
        setError('Network error while updating profile.');
        return false;
      }
    },
    [user, buildHeaders]
  );

  const saveProgress = useCallback(
    async (progress: SyncedProgressPayload): Promise<boolean> => {
      if (!user) return false;
      setSyncing(true);
      try {
        const res = await fetch('/api/progress', {
          method: 'PUT',
          credentials: 'include',
          headers: buildHeaders(),
          body: JSON.stringify(progress),
        });
        if (!res.ok) return false;
        const data = (await res.json()) as { updatedAt?: number };
        setLastSyncedAt(typeof data.updatedAt === 'number' ? data.updatedAt : Date.now());
        return true;
      } catch {
        return false;
      } finally {
        setSyncing(false);
      }
    },
    [user, buildHeaders]
  );

  return {
    user,
    authToken,
    loading,
    syncing,
    lastSyncedAt,
    error,
    clearError,
    register,
    login,
    logout,
    updateProfile,
    saveProgress,
  };
}
