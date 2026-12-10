import { create } from "zustand";
import { persist } from "zustand/middleware";

interface User {
 id: string;
 email: string;
 full_name: string;
 role: string;
 avatar_url?: string;
}

interface AuthState {
 user: User | null;
 accessToken: string | null;
 refreshToken: string | null;
 isAuthenticated: boolean;
 setAuth: (user: User, accessToken: string, refreshToken: string) => void;
 logout: () => void;
}

export const useAuthStore = create<AuthState>()(
 persist(
 (set) => ({
 user: null,
 accessToken: null,
 refreshToken: null,
 isAuthenticated: false,
 setAuth: (user, accessToken, refreshToken) =>
 set({ user, accessToken, refreshToken, isAuthenticated: true }),
 logout: () =>
 set({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false }),
 }),
 { name: "yearbook-auth" }
 )
);

/**
 * True when the JWT is missing, malformed, or already expired. Reads the `exp`
 * claim only — no signature check, so it is a UI guard, not security. The
 * backend still validates every token it receives.
 */
export function isAccessTokenExpired(token: string | null | undefined): boolean {
  if (!token) return true;
  try {
    const part = token.split(".")[1];
    if (!part) return true;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    if (!payload?.exp) return false;
    return payload.exp * 1000 <= Date.now();
  } catch {
    // Unparseable token: let the server decide rather than logging the user out
    // on a decoding quirk.
    return false;
  }
}

interface UIState {
 theme: "light" | "dark";
 sidebarOpen: boolean;
 toggleSidebar: () => void;
 setTheme: (theme: "light" | "dark") => void;
}

export const useUIStore = create<UIState>((set) => ({
 theme: "dark",
 sidebarOpen: false,
 toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
 setTheme: (theme) => set({ theme }),
}));
