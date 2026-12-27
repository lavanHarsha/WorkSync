import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { IUser } from '../types';
import { api } from '../services/api';

interface AuthContextType {
  user: IUser | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  demoLogin: (signal?: AbortSignal) => Promise<void>;
  register: (name: string, email: string, password: string, confirmPassword?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<IUser | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem('worksync_token'));
  const [loading, setLoading] = useState<boolean>(true);
  const restoration = useRef<AbortController | null>(null);

  const fetchCurrentUser = async () => {
    restoration.current?.abort();
    const controller = new AbortController();
    restoration.current = controller;
    const { signal } = controller;
    try {
      let storedToken = localStorage.getItem('worksync_token');
      if (storedToken) {
        try {
          const current = await api.getMe(signal);
          signal.throwIfAborted();
          setUser(current.user);
          setToken(storedToken);
          return;
        } catch {
          signal.throwIfAborted();
        }
      }
      const refreshed = await api.refresh(signal);
      signal.throwIfAborted();
      storedToken = refreshed.token;
      localStorage.setItem('worksync_token', storedToken);
      const current = await api.getMe(signal);
      signal.throwIfAborted();
      setToken(storedToken);
      setUser(current.user);
    } catch {
      if (!signal.aborted) {
        localStorage.removeItem('worksync_token');
        setToken(null);
        setUser(null);
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    void fetchCurrentUser();
    return () => restoration.current?.abort();
  }, []);

  useEffect(() => {
    if (!user?.demoExpiresAt) return;
    const timer = window.setTimeout(() => {
      localStorage.removeItem('worksync_token');
      setToken(null);
      setUser(null);
    }, Math.max(0, Date.parse(user.demoExpiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [user?.demoExpiresAt]);

  const login = async (email: string, password: string) => {
    const data = await api.login({ email, password });
    if (data.success && data.token) {
      localStorage.setItem('worksync_token', data.token);
      setToken(data.token);
      setUser(data.user);
    }
  };

  const demoLogin = useCallback(async (signal?: AbortSignal) => {
    restoration.current?.abort();
    setLoading(false);
    const data = await api.demoLogin(signal);
    signal?.throwIfAborted();
    if (!data.success || !data.token || !data.user?.demoExpiresAt) throw new Error('The demo workspace could not be opened.');
    localStorage.setItem('worksync_token', data.token);
    setToken(data.token);
    setUser(data.user);
  }, []);

  const register = async (name: string, email: string, password: string, confirmPassword?: string) => {
    const data = await api.register({ name, email, password, confirmPassword });
    if (data.success && data.token) {
      localStorage.setItem('worksync_token', data.token);
      setToken(data.token);
      setUser(data.user);
    }
  };

  const logout = async () => {
    restoration.current?.abort();
    try {
      await api.logout();
    } catch {
      // Ignore network errors on logout so local state is always cleared
    } finally {
      localStorage.removeItem('worksync_token');
      setToken(null);
      setUser(null);
    }
  };

  const refreshUser = async () => {
    await fetchCurrentUser();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        login,
        demoLogin,
        register,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
