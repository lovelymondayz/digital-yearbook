import { lazy, Suspense, useEffect } from "react";
import type { ReactNode } from "react";
import { Routes, Route, useLocation, Navigate } from "react-router-dom";
import { useAuthStore } from "./store/auth";
import { ensureFreshSession } from "./lib/api";
import Layout from "./components/Layout";
import HomePage from "./pages/HomePage";
import FlipBookRouter from "./components/FlipBookRouter";

const SITE_NAME = "Thamrin University Digital Yearbook";
const SITE_ORIGIN = "https://buku-wisuda.thamrin.ac.id";

const ROUTE_META: { match: (path: string) => boolean; title: string; description: string }[] = [
  {
    match: (p) => p === "/",
    title: "Home",
    description: "Thamrin University digital yearbook — browse class albums and student profiles in an immersive flipbook.",
  },
  {
    match: (p) => p.startsWith("/yearbook/"),
    title: "Yearbook Flipbook",
    description: "Read the Thamrin University yearbook flipbook, page by page.",
  },
  {
    match: (p) => p.startsWith("/student/"),
    title: "Student Profile",
    description: "Student profile from the Thamrin University digital yearbook.",
  },
  {
    match: (p) => p === "/search",
    title: "Search",
    description: "Search students and yearbooks at Thamrin University.",
  },
  {
    match: (p) => p === "/bookmarks",
    title: "Bookmarks",
    description: "Saved yearbook pages from Thamrin University.",
  },
  {
    match: (p) => p === "/dashboard",
    title: "Dashboard",
    description: "Your Thamrin University digital yearbook dashboard.",
  },
  {
    match: (p) => p.startsWith("/admin/"),
    title: "Admin",
    description: "Administration for the Thamrin University digital yearbook.",
  },
];

function setMeta(attr: "name" | "property", key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = content;
}

function getCanonicalUrl(): string {
  // Use the actual host the browser is visiting, so og:url matches the access domain.
  // If the host is not a known public domain, fall back to the primary domain.
  const host = typeof window !== "undefined" ? window.location.hostname : "buku-wisuda.thamrin.ac.id";
  const primary = "buku-wisuda.thamrin.ac.id";
  const publicHosts = [
    "buku-wisuda.thamrin.ac.id",
    "buku-digital.thamrin.ac.id",
    "thamrin-yearbook.arjism.com",
    "yearbook-maulmalib.com",
    "xx.thamrin.ac.id",
    "localhost",
    "127.0.0.1",
  ];
  return `https://${publicHosts.includes(host) ? host : primary}`;
}

function RouteMeta() {
  const { pathname } = useLocation();
  useEffect(() => {
    const entry = ROUTE_META.find((m) => m.match(pathname)) ?? {
      title: "Digital Yearbook",
      description: "Thamrin University digital yearbook.",
    };
    const title = `${entry.title} | ${SITE_NAME}`;
    document.title = title;
    setMeta("name", "description", entry.description);
    setMeta("property", "og:title", title);
    setMeta("property", "og:description", entry.description);
    setMeta("property", "og:site_name", SITE_NAME);
    setMeta("property", "og:url", getCanonicalUrl());
    setMeta("property", "og:image", `${SITE_ORIGIN}/header-mainpage.jpeg`);
    setMeta("name", "twitter:card", "summary_large_image");
    setMeta("name", "twitter:image", `${SITE_ORIGIN}/header-mainpage.jpeg`);
    setMeta("name", "twitter:image:alt", "Thamrin University Digital Yearbook");
  }, [pathname]);
  return null;
}

// Lazy-loaded pages — code-split for faster initial load
const YearbookPage = lazy(() => import("./pages/YearbookPage"));
const StudentPage = lazy(() => import("./pages/StudentPage"));
const SearchPage = lazy(() => import("./pages/SearchPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const AdminYearbooksPage = lazy(() => import("./pages/admin/AdminYearbooksPage"));
const AdminStudentsPage = lazy(() => import("./pages/admin/AdminStudentsPage"));
const AdminAnalyticsPage = lazy(() => import("./pages/admin/AdminAnalyticsPage"));
const LoginActivityPage = lazy(() => import("./pages/LoginActivityPage"));
const BookmarksPage = lazy(() => import("./pages/BookmarksPage"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));

function AuthGate({ children }: { children: ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const { pathname } = useLocation();

  // Session keep-alive: refresh an expired access token on mount and then once
  // a minute, so a long read in the flipbook never ends in a silent 401.
  // ensureFreshSession logs out when the refresh token is gone or refused, which
  // makes the guard below redirect to /login.
  useEffect(() => {
    if (!isAuthenticated) return;
    void ensureFreshSession();
    const id = window.setInterval(() => void ensureFreshSession(), 60_000);
    return () => window.clearInterval(id);
  }, [isAuthenticated]);

  const publicPaths = ["/login", "/admin/login", "/admin/register"];
  if (!isAuthenticated && !publicPaths.includes(pathname)) {
    return <Navigate to="/login" state={{ from: pathname }} replace />;
  }
  return <>{children}</>;
}

function App() {
  // v1.3 — page-turn sound fix: resume AudioContext on user gesture
  return (
 <>
 <RouteMeta />
 <AuthGate>
 <Routes>
 {/* Full-canvas flipbook route — no Navbar/Footer */}
 <Route path="/yearbook/:year" element={
 <Suspense fallback={<LoadingFallback />}><FlipBookRouter /></Suspense>
 } />

 <Route element={<Layout />}>
 <Route path="/" element={<HomePage />} />

 <Route path="/student/:id" element={
 <Suspense fallback={<LoadingFallback />}><StudentPage /></Suspense>
 } />
 <Route path="/search" element={
 <Suspense fallback={<LoadingFallback />}><SearchPage /></Suspense>
 } />
 <Route path="/bookmarks" element={
 <Suspense fallback={<LoadingFallback />}><BookmarksPage /></Suspense>
 } />
 <Route path="/dashboard" element={
 <Suspense fallback={<LoadingFallback />}><DashboardPage /></Suspense>
 } />
 <Route path="/login" element={
 <Suspense fallback={<LoadingFallback />}><LoginPage /></Suspense>
 } />
 <Route path="/admin/login" element={
 <Suspense fallback={<LoadingFallback />}><LoginPage /></Suspense>
 } />
 <Route path="/admin/register" element={
 <Suspense fallback={<LoadingFallback />}><RegisterPage /></Suspense>
 } />
 <Route path="/admin/yearbooks" element={
 <Suspense fallback={<LoadingFallback />}><AdminYearbooksPage /></Suspense>
 } />
 <Route path="/admin/students" element={
 <Suspense fallback={<LoadingFallback />}><AdminStudentsPage /></Suspense>
 } />
 <Route path="/admin/analytics" element={
 <Suspense fallback={<LoadingFallback />}><AdminAnalyticsPage /></Suspense>
 } />
 <Route path="/admin/login-activity" element={
 <Suspense fallback={<LoadingFallback />}><LoginActivityPage /></Suspense>
 } />
 <Route path="*" element={
 <Suspense fallback={<LoadingFallback />}><NotFoundPage /></Suspense>
 } />
 </Route>
 </Routes>
 </AuthGate>
 </>
 );
}

function LoadingFallback() {
 return (
 <div className="flex h-64 items-center justify-center">
 <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
 </div>
 );
}

export default App;
