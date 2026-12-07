"use client";

import React, { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { authClient } from "@/lib/auth-client";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  isDemo?: boolean;
  isLocalAuth?: boolean;
}

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  isLoading: boolean;
  login: () => void;
  logout: () => Promise<void>;
  simulateLogin: () => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  token: null,
  isLoading: true,
  login: () => {},
  logout: async () => {},
  simulateLogin: () => {},
});

const DEMO_USER: AuthUser = {
  id: "demo-user",
  name: "Karnataka Tourer",
  email: "",
  isDemo: true,
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (response) => {
        const data = (await response.json()) as {
          user?: (AuthUser & { auth_mode?: string }) | null;
          token?: string | null;
        };
        setUser(
          response.ok && data.user
            ? {
                ...data.user,
                isDemo: false,
                isLocalAuth: data.user.auth_mode === "local_bypass",
              }
            : null
        );
        setToken(response.ok && data.token ? data.token : null);
      })
      .catch(() => {
        setUser(null);
        setToken(null);
      })
      .finally(() => setIsLoading(false));
  }, []);

  const login = () => {
    window.location.href = "/login";
  };

  const simulateLogin = () => setUser(DEMO_USER);

  const logout = async () => {
    try {
      await authClient.signOut();
    } catch {
      return;
    }
    setUser(null);
    setToken(null);
  };

  return (
    <AuthContext.Provider value={{ user, token, isLoading, login, logout, simulateLogin }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
