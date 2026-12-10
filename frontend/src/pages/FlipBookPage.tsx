import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useParams, Link } from "react-router-dom";
import { lazy, Suspense } from "react";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, ZoomIn, LayoutGrid, Download } from "lucide-react";
import { playPageFlip } from "../lib/sound";
import type { FlipBookController } from "../components/FlipBookScene";
import { withSize } from "../lib/assetUrl";
import { preloadBlobs } from "../lib/preload";
import { PageTextureManager } from "../lib/pageTextures";
import YearbookLoader from "../components/YearbookLoader";
import { flipbookAPI } from "../lib/api";

const FlipBookScene = lazy(() => import("../components/FlipBookScene"));
const FlipBookMobile = lazy(() => import("../components/FlipBookMobile"));
const PageZoomOverlay = lazy(() => import("../components/PageZoomOverlay"));
const PageGridView = lazy(() => import("../components/PageGridView"));

interface FlipbookData {
  yearbook_id: string;
  year: number;
  title: string;
  pages: {
    page_number: number;
    image_url: string;
    original_file_name?: string;
    width?: number;
    height?: number;
  }[];
}

export default function FlipBookPage() {
  const { year } = useParams<{ year: string }>();
  const [data, setData] = useState<FlipbookData | null>(null);
  const [loading, setLoading] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoomPage, setZoomPage] = useState<number | null>(null);
  const [gridOpen, setGridOpen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [textureManager, setTextureManager] = useState<PageTextureManager | null>(null);
  const [preload, setPreload] = useState({ loaded: 0, total: 0 });
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const swipeRef = useRef(false);
  const scaleRefRef = useRef<any>(null);
  // OrbitControls handle — FlipBookScene drives pan/zoom target through it.
  const zoomRefRef = useRef<any>(null);

  // Desktop (>= 768px) shows a 2-page spread; mobile shows a single page.
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== "undefined" && window.innerWidth >= 768
  );

  // Populated by whichever view is active so the shared buttons and keyboard
  // handler can drive it.
  const controllerRef = useRef<FlipBookController | null>(null);

  const goNext = useCallback(() => controllerRef.current?.next(), []);
  const goPrev = useCallback(() => controllerRef.current?.prev(), []);

  const downloadPdf = useCallback(async () => {
    if (!year) return;
    setExportingPdf(true);
    try {
      // Goes through the shared axios instance so an expired session triggers
      // the refresh / re-login flow instead of a silent failure.
      const res = await flipbookAPI.exportPdf(year);
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `yearbook-${year}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // 401 is handled by the interceptor; anything else is non-fatal here.
    } finally {
      setExportingPdf(false);
    }
  }, [year]);
  // Jump to a 1-based page chosen from the grid overview.
  const jumpToPage = useCallback(
    (page: number) => {
      controllerRef.current?.jumpTo(page);
      setGridOpen(false);
    },
    []
  );

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      // While the zoom overlay is open it owns the keyboard.
      if (zoomPage !== null) return;
      if (e.key === "ArrowRight" || e.key === " ") goNext();
      if (e.key === "ArrowLeft") goPrev();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [goNext, goPrev, zoomPage]);

  // Base proxy URLs — the grid overview appends its own thumbnail size.
  const basePages = useMemo(
    () => data?.pages.map((p) => p.image_url) ?? [],
    [data]
  );

  // The 3D book, mobile view and zoom overlay render at screen size, so they
  // request the 1440px preview variant instead of the 35 MB original PNG —
  // which also exceeds gl.MAX_TEXTURE_SIZE on many GPUs and rendered blank.
  // Memoized so the array identity is stable: FlipBookScene's effect depends on
  // it, and a fresh array every render would rebuild the book's sheets.
  const bookPages = useMemo(() => basePages.map((url) => withSize(url, "preview")), [
    basePages,
  ]);

  // Page through the zoom overlay without closing it. Clamped, so the arrows
  // simply stop at the first and last page.
  const stepZoomOverlay = useCallback(
    (dir: 1 | -1) => {
      setZoomPage((prev) => {
        if (prev === null) return prev;
        const next = prev + dir;
        if (next < 1 || next > bookPages.length) return prev;
        return next;
      });
    },
    [bookPages.length]
  );

  // Keep the 3D book (and the mobile view) on the page being read in the
  // overlay, so closing it lands where the reader stopped.
  useEffect(() => {
    if (zoomPage === null) return;
    controllerRef.current?.jumpTo(zoomPage);
  }, [zoomPage]);

  // Bounds for the desktop side arrows. quick_flipbook's currentPage counts
  // *pages turned to*, not sheets: a 4-page book reaches "page 4" and a
  // 228-page book reaches "page 228", even though each flip turns two pages.
  // Halving here disabled Next at the halfway spread of a long book — the
  // button then silently ignored clicks while Previous still worked.
  const lastDisplayPage = bookPages.length;
  const atFirstPage = currentPage <= 1;
  const atLastPage = currentPage >= lastDisplayPage;

  // Fetch flipbook data
  useEffect(() => {
    // Drop the previous year's book so the loading gate re-arms.
    setLoading(true);
    setTextureManager(null);
  }, [year]);

  useEffect(() => {
    const load = async () => {
      try {
        // Shared axios instance: a 401 here either refreshes the token silently
        // or forces a redirect to /login, instead of leaving a blank page.
        if (!year) {
          const yearsRes = await flipbookAPI.years();
          const years = yearsRes.data;
          if (Array.isArray(years) && years.length > 0) {
            years.sort(
              (a: { year: number }, b: { year: number }) => b.year - a.year
            );
            const latestYear = years[0].year;
            const res = await flipbookAPI.byYear(latestYear);
            setData(res.data);
          }
        } else {
          const res = await flipbookAPI.byYear(year);
          setData(res.data);
        }
      } catch {
        // Network errors are silent; auth failures are handled by the interceptor.
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [year]);

  // Download every page before mounting the book. quick_flipbook fetches pages
  // two at a time, so without this a page turned to early showed a blank sheet.
  useEffect(() => {
    const pages = data?.pages ?? [];
    if (pages.length === 0) return;

    let cancelled = false;
    const controller = new AbortController();
    const urls = pages.map((p) => withSize(p.image_url, "preview"));

    setPreload({ loaded: 0, total: urls.length });

    preloadBlobs(urls, {
      onProgress: (loaded, total) => {
        if (!cancelled) setPreload({ loaded, total });
      },
      signal: controller.signal,
    })
      .then(async ({ blobs }) => {
        if (cancelled) return;

        const manager = new PageTextureManager(blobs);
        manager.setPageList(urls);

        // Decode the cover and the opening spread before revealing the book,
        // so the first paint shows real pages instead of blank material.
        await manager.ensureWindow(1);
        await manager.ensureWindow(2);

        if (cancelled) {
          manager.dispose();
          return;
        }
        setTextureManager(manager);
      })
      .catch(() => {
        if (!cancelled) setTextureManager(null);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [data]);

  useEffect(() => {
    return () => textureManager?.dispose();
  }, [textureManager]);

  // Handle page change from 3D book
  const handlePageChange = useCallback((page: number) => {
    // The 3D book reports a 0-based sheet index; page 0 is the cover, which
    // the UI labels as page 1. Mobile already reports a 1-based page number.
    const displayPage = isDesktop && page === 0 ? 1 : page;
    setCurrentPage(displayPage);
    playPageFlip(0.3);
  }, [isDesktop]);

  const hasPages = (data?.pages.length ?? 0) > 0;

  // Lock page scroll when the book viewer is active (desktop context). The
  // book viewer is fixed inset-0 so it overlays the page; without this the
  // user can keep scrolling the page beneath the viewer.
  useEffect(() => {
    if (hasPages && textureManager) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [hasPages, textureManager]);

  if (loading || (hasPages && !textureManager)) {
    return (
      <YearbookLoader
        title={data?.title || `Class of ${year || "..."}`}
        loaded={preload.loaded}
        total={preload.total || data?.pages.length || 0}
      />
    );
  }

  const yearNum = year ? parseInt(year, 10) : data?.year || 0;

  return (
    <div className="fixed inset-0 z-50 bg-surface text-text font-sans">
      {/* Minimal top header */}
      <div className="absolute top-0 left-0 right-0 z-20 bg-white/80 backdrop-blur border-b border-slate-200">
        <div className="relative max-w-6xl mx-auto px-4 md:px-8 h-12 flex items-center">
          <Link
            to="/"
            className="absolute left-1/2 -translate-x-1/2 flex items-center gap-2 group pointer-events-auto"
          >
            <img
              src="/thamrin-logo.png"
              alt="Thamrin University"
              className="h-6 w-auto object-contain pointer-events-none"
            />
            <span className="hidden sm:inline text-xs font-semibold text-slate-700 group-hover:text-primary transition-colors">
              Thamrin Digital Yearbook
            </span>
          </Link>
          <div className="ml-auto flex items-center gap-3">
            <button
              onClick={downloadPdf}
              disabled={exportingPdf}
              title="Download full yearbook PDF"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {exportingPdf ? "Preparing…" : "PDF"}
            </button>
            <Link
              to="/"
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </Link>
          </div>
        </div>
      </div>

      {/* Yearbook view — 3D spread on desktop, single page on mobile.
          Tapping the page opens the zoom overlay. A drag is ignored so
          touch/scroll gestures don't trigger it. */}
      <div
        className="absolute inset-0"
        style={{ touchAction: "none", cursor: "zoom-in" }}
        onPointerDown={(e) => {
          pointerDownRef.current = { x: e.clientX, y: e.clientY };
          swipeRef.current = false;
        }}
        onPointerUp={(e) => {
          const down = pointerDownRef.current;
          if (!down) return;
          const dx = e.clientX - down.x;
          const dy = e.clientY - down.y;
          const dist = Math.hypot(dx, dy);
          // Horizontal swipe on mobile → flip page. Keep pointerDownRef intact
          // until click so a drag cannot also open the zoom overlay.
          if (
            !isDesktop &&
            dist > 30 &&
            Math.abs(dx) > Math.abs(dy) * 1.2
          ) {
            swipeRef.current = true;
            if (dx < 0) goNext();
            else goPrev();
          }
        }}
        onClick={(e) => {
          const down = pointerDownRef.current;
          pointerDownRef.current = null;
          if (swipeRef.current) {
            swipeRef.current = false;
            return;
          }
          if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6)
            return;
          // Zoom the page under the cursor. Desktop spreads resolve left/right
          // independently; a hit on the blank padded sheet is ignored.
          const picked = controllerRef.current?.pickPage(e.clientX, e.clientY);
          if (picked == null) return;
          setZoomPage(picked);
        }}
      >
        <Suspense
          fallback={
            <div className="flex h-full w-full items-center justify-center text-text-muted">
              Loading yearbook...
            </div>
          }
        >
          {isDesktop ? (
            <FlipBookScene
              pages={bookPages}
              textureManager={textureManager}
              onPageChange={handlePageChange}
              spread
              controllerRef={controllerRef}
              scaleRef={scaleRefRef}
              zoomRef={zoomRefRef}
              panEnabled
            />
          ) : (
            <FlipBookMobile
              pages={bookPages}
              currentPage={currentPage}
              onPageChange={handlePageChange}
              controllerRef={controllerRef}
            />
          )}
        </Suspense>
      </div>

      {/* Desktop side navigation — vertically centred on the book edges */}
      {isDesktop && bookPages.length > 0 && zoomPage === null && (
        <>
          <button
            onClick={goPrev}
            disabled={atFirstPage}
            title="Previous page (←)"
            aria-label="Previous page"
            className="fixed left-3 top-1/2 z-20 hidden h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-white shadow-lg transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:bg-white disabled:text-text-subtle disabled:opacity-40 disabled:shadow-none md:flex"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            onClick={goNext}
            disabled={atLastPage}
            title="Next page (→)"
            aria-label="Next page"
            className="fixed right-3 top-1/2 z-20 hidden h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-white shadow-lg transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:bg-white disabled:text-text-subtle disabled:opacity-40 disabled:shadow-none md:flex"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </>
      )}

      {/* Bottom toolbar — all controls in one row */}
      {bookPages.length > 0 && (
        <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 flex max-w-[calc(100vw-1rem)] flex-nowrap items-center justify-center gap-1.5 px-3 mb-[env(safe-area-inset-bottom)] md:bottom-4 md:gap-2 md:px-0">
          <div className="w-px h-6 bg-border mx-1" />

          <button
            onClick={goPrev}
            className="flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 min-h-[44px] text-white shadow-sm transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle md:hidden"
            aria-label="Previous page"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <span className="text-text-subtle text-xs md:text-sm tabular-nums min-w-[4.5rem] md:min-w-[5rem] text-center">
            Page {currentPage} of {bookPages.length}
          </span>

          <button
            onClick={goNext}
            className="flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 min-h-[44px] text-white shadow-sm transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle md:hidden"
            aria-label="Next page"
          >
            <ArrowRight className="w-4 h-4" />
          </button>

          <div className="w-px h-6 bg-border mx-1" />

          <button
            onClick={() => setZoomPage(currentPage)}
            title="Zoom into this page"
            aria-label="Zoom into this page"
            className="flex items-center justify-center p-3 min-h-[44px] min-w-[44px] rounded-lg border border-primary/30 bg-primary-subtle text-primary transition-colors duration-fast hover:bg-primary hover:text-white active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle md:p-2"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <button
            onClick={() => setGridOpen(true)}
            title="View all pages"
            aria-label="View all pages"
            className="flex items-center justify-center p-3 min-h-[44px] min-w-[44px] rounded-lg border border-primary/30 bg-primary-subtle text-primary transition-colors duration-fast hover:bg-primary hover:text-white active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle md:p-2"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tap-to-zoom overlay */}
      {zoomPage !== null && (
        <Suspense fallback={null}>
          <PageZoomOverlay
            src={bookPages[Math.min(Math.max(zoomPage - 1, 0), bookPages.length - 1)] ?? null}
            page={zoomPage}
            total={bookPages.length}
            onClose={() => setZoomPage(null)}
            onPrev={() => stepZoomOverlay(-1)}
            onNext={() => stepZoomOverlay(1)}
          />
        </Suspense>
      )}

      {/* All-pages grid overview */}
      {gridOpen && (
        <Suspense fallback={null}>
          <PageGridView
            pages={basePages}
            currentPage={currentPage}
            title={data?.title || `Class of ${year || "..."}`}
            onSelect={jumpToPage}
            onClose={() => setGridOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
