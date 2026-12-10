import axios from "axios";
import { isAccessTokenExpired, useAuthStore } from "../store/auth";

const API_URL = import.meta.env.VITE_API_URL || "";

const api = axios.create({
 baseURL: `${API_URL}/api/v1`,
 headers: { "Content-Type": "application/json" },
});

/**
 * Endpoints where a 401 is a normal answer (wrong OTP, expired code) rather
 * than an expired session — bouncing the visitor to /login for those would
 * reload the very form they are typing into.
 */
function isAuthEndpoint(url?: string): boolean {
  if (!url) return false;
  return /\/auth\/(login|register|refresh|logout|otp\/)/.test(url);
}

let redirecting = false;

/** Drop the session and send the visitor to /login, remembering where they were. */
function redirectToLogin(): void {
  useAuthStore.getState().logout();
  if (redirecting) return;
  if (typeof window === "undefined") return;
  if (window.location.pathname === "/login") return;
  redirecting = true;
  const next = `${window.location.pathname}${window.location.search}`;
  const target = next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login";
  // replace() so Back does not return to the stranded authenticated view.
  window.location.replace(target);
}

// Single-flight refresh: a burst of parallel 401s must mint ONE token, not five.
let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const { refreshToken } = useAuthStore.getState();
  if (!refreshToken) return null;
  try {
    const res = await axios.post(`${API_URL}/api/v1/auth/refresh`, {
      refresh_token: refreshToken,
    });
    const accessToken = res.data?.access_token;
    if (!accessToken) return null;
    // Write through the store (it persists) so AuthGate, the request
    // interceptor and localStorage all agree on the new token.
    useAuthStore.setState({
      accessToken,
      refreshToken: res.data?.refresh_token ?? refreshToken,
      isAuthenticated: true,
    });
    return accessToken;
  } catch {
    return null;
  }
}

function getRefreshedToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = refreshAccessToken().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

/**
 * Called on mount and on a timer: if the stored access token has already
 * expired, silently refresh it. No refresh token (or a rejected one) means the
 * session is over — clear it so AuthGate redirects.
 */
export async function ensureFreshSession(): Promise<void> {
  const { accessToken, refreshToken, isAuthenticated } = useAuthStore.getState();
  if (!isAuthenticated) return;
  if (accessToken && !isAccessTokenExpired(accessToken)) return;
  if (!refreshToken) {
    redirectToLogin();
    return;
  }
  const token = await getRefreshedToken();
  if (!token) redirectToLogin();
}

// Request interceptor — attach JWT
api.interceptors.request.use((config) => {
 const token = useAuthStore.getState().accessToken;
 if (token) {
 config.headers.Authorization = `Bearer ${token}`;
 }
 return config;
});

// Response interceptor — refresh once on 401, otherwise force a re-login.
api.interceptors.response.use(
 (response) => response,
 async (error) => {
 const original = error.config as (typeof error.config & { _retried?: boolean }) | undefined;
 const status = error.response?.status;

 if (status !== 401 || !original || original._retried || isAuthEndpoint(original.url)) {
 return Promise.reject(error);
 }

 original._retried = true;
 const token = await getRefreshedToken();
 if (token) {
 original.headers = { ...(original.headers ?? {}), Authorization: `Bearer ${token}` };
 return api(original);
 }

 // Refresh impossible or refused: the session is genuinely over.
 redirectToLogin();
 return Promise.reject(error);
 }
);

export default api;

// API functions
export const authAPI = {
	login: (email: string, password: string) =>
		api.post("/auth/login", { email, password }),
	register: (email: string, password: string, full_name: string) =>
		api.post("/auth/register", { email, password, full_name }),
	refresh: (refresh_token: string) =>
		api.post("/auth/refresh", { refresh_token }),
	logout: (refresh_token: string) =>
		api.post("/auth/logout", { refresh_token }),
	requestOtp: (nim: string, email: string, role: string) =>
		api.post("/auth/otp/request", { nim, email, role }),
	verifyOtp: (nim: string, email: string, code: string, role: string) =>
		api.post("/auth/otp/verify", { nim, email, code, role }),
 };

export const yearbookAPI = {
 list: (universityId?: string) =>
 api.get("/yearbooks", { params: { university_id: universityId } }),
 getBySlug: (slug: string) =>
 api.get(`/yearbooks/${slug}`),
 getPages: (id: string) =>
 api.get(`/yearbooks/${id}/pages`),
 getStudents: (id: string, limit = 20, offset = 0) =>
 api.get(`/yearbooks/${id}/students`, { params: { limit, offset } }),
 getStudent: (yearbookId: string, studentId: string) =>
 api.get(`/yearbooks/${yearbookId}/students/${studentId}`),
 create: (data: { university_id: string; year: number; title: string; description?: string }) =>
 api.post("/admin/yearbooks", data),
 update: (id: string, data: { title?: string; description?: string }) =>
 api.put(`/admin/yearbooks/${id}`, data),
 publish: (id: string) =>
 api.post(`/admin/yearbooks/${id}/publish`),
 archive: (id: string) =>
 api.post(`/admin/yearbooks/${id}/archive`),
 delete: (id: string) =>
 api.delete(`/admin/yearbooks/${id}`),
};

export const studentAPI = {
 create: (data: {
 yearbook_id: string;
 full_name: string;
 student_id?: string;
 email?: string;
 phone?: string;
 quote?: string;
 major?: string;
 minor?: string;
 graduation_year?: number;
 department_id?: string;
 }) => api.post("/admin/students", data),
 delete: (id: string) =>
 api.delete(`/admin/students/${id}`),
};

export const searchAPI = {
 search: (params: {
 q?: string;
 year?: number;
 department?: string;
 faculty?: string;
 yearbook_id?: string;
 }) => api.get("/search", { params }),
};

export const bookmarkAPI = {
 list: () => api.get("/bookmarks"),
 create: (data: { yearbook_id: string; yearbook_page_id?: string; student_id?: string }) =>
 api.post("/bookmarks", data),
 delete: (id: string) => api.delete(`/bookmarks/${id}`),
};

export const analyticsAPI = {
  dashboard: () => api.get("/admin/analytics"),
};

export const activityAPI = {
  list: (limit = 100, offset = 0) =>
    api.get("/admin/activity/login", { params: { limit, offset } }),
  exportXlsx: () =>
    api.get("/admin/activity/login/export", { responseType: "blob" }),
};

export const flipbookAPI = {
  years: () => api.get("/flipbook/years"),
  byYear: (year: string | number) => api.get(`/flipbook/${year}`),
  exportPdf: (year: string | number) =>
    api.get(`/export/yearbook/${year}`, { responseType: "blob" }),
};
