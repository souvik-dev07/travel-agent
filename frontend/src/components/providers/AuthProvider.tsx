"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

export interface AuthUser {
  id: string;
  email?: string;
  name?: string;
  access_token?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  getToken: () => string | null;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  refresh: async () => {},
  logout: async () => {},
  getToken: () => null,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => {
    if (typeof window !== "undefined") {
      const savedDummy = localStorage.getItem("swena-dummy-user");
      if (savedDummy) {
        try {
          return JSON.parse(savedDummy) as AuthUser;
        } catch {
          return null;
        }
      }
    }
    return null;
  });
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { credentials: "include" });
      if (res.ok) {
        const data = (await res.json()) as AuthUser;
        setUser(data);
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { credentials: "include" })
      .then(async (res) => {
        if (!active) return;
        if (res.ok) {
          const data = (await res.json()) as AuthUser;
          setUser(data);
        } else {
          const fallback: AuthUser = {
            id: "demo-traveler",
            email: "traveler@swena.local",
            name: "Demo Traveler",
            access_token: "dummy-dev-token",
          };
          setUser(fallback);
        }
      })
      .catch(() => {
        if (active) {
          setUser({
            id: "demo-traveler",
            email: "traveler@swena.local",
            name: "Demo Traveler",
            access_token: "dummy-dev-token",
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    });
    setUser(null);
  }, []);

  const getToken = useCallback(() => {
    return user?.access_token ?? null;
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, loading, refresh, logout, getToken }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
