import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, X, ZoomIn, ZoomOut, Maximize2 } from "lucide-react";

interface PageZoomOverlayProps {
  src: string | null;
  page: number;
  total: number;
  onClose: () => void;
  /** Page through the book without closing the overlay. */
  onPrev?: () => void;
  onNext?: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.5;
/** Horizontal travel a one-finger swipe needs before it counts as a page turn. */
const SWIPE_DISTANCE = 60;

const clamp = (v: number, lo = MIN_ZOOM, hi = MAX_ZOOM) => Math.min(hi, Math.max(lo, v));

/**
 * Full-screen viewer for reading a single page at full resolution.
 * Supports wheel zoom, buttons, +/- keys, drag-to-pan, two-finger pinch on
 * touch, and ArrowLeft/ArrowRight (or a swipe at fit zoom) to page through
 * without closing the overlay.
 */
export default function PageZoomOverlay({
  src,
  page,
  total,
  onClose,
  onPrev,
  onNext,
}: PageZoomOverlayProps) {
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  // Live pointers keyed by id — two of them means a pinch is in progress.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{
    d0: number;
    z0: number;
    m0: { x: number; y: number };
    o0: { x: number; y: number };
  } | null>(null);
  const pinchedAt = useRef(0);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);

  const reset = useCallback(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    dragRef.current = null;
    pinchRef.current = null;
    pointers.current.clear();
    swipeStart.current = null;
  }, []);

  // Fit a newly opened page: every page change starts at 100% and centred.
  useEffect(() => {
    reset();
  }, [page, src, reset]);

  const stepTo = useCallback(
    (dir: 1 | -1) => {
      const handler = dir === 1 ? onNext : onPrev;
      if (handler) handler();
    },
    [onNext, onPrev]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        stepTo(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepTo(-1);
      } else if (e.key === "+" || e.key === "=") {
        setZoom((z) => Math.min(MAX_ZOOM, z + ZOOM_STEP));
      } else if (e.key === "-") {
        setZoom((z) => Math.max(MIN_ZOOM, z - ZOOM_STEP));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, stepTo]);

  // Stop the browser hijacking a two-finger gesture: iOS Safari zooms the whole
  // page once it recognises a gesture, even with touch-action:none.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onTouchMove = (ev: TouchEvent) => {
      if (ev.touches.length >= 2 && ev.cancelable) ev.preventDefault();
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, [src]);

  if (!src) return null;

  const clampOffset = (x: number, y: number, z: number) => {
    const el = containerRef.current;
    const w = el?.clientWidth ?? 0;
    const h = el?.clientHeight ?? 0;
    // Allow a little overscroll so an edge stays reachable, but never let the
    // page be dragged completely off screen.
    const limX = Math.max(0, (z - 1) * (w / 2) + w * 0.1);
    const limY = Math.max(0, (z - 1) * (h / 2) + h * 0.1);
    return {
      x: Math.min(limX, Math.max(-limX, x)),
      y: Math.min(limY, Math.max(-limY, y)),
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Buttons inside the viewer must keep their native click: capturing the
    // pointer on this container retargets pointerup, so the browser dispatches
    // click on the container and the button's onClick never runs.
    if ((e.target as HTMLElement).closest("button, a, [role='button']")) return;

    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      pinchRef.current = {
        d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        z0: zoom,
        m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        o0: offset,
      };
      dragRef.current = null;
      swipeStart.current = null;
    } else if (pointers.current.size === 1) {
      dragRef.current =
        zoom > 1
          ? { startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y }
          : null;
      swipeStart.current = { x: e.clientX, y: e.clientY };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pinch = pinchRef.current;
    if (pinch && pointers.current.size >= 2) {
      const [a, b] = Array.from(pointers.current.values());
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z = clamp((pinch.z0 * distance) / pinch.d0);

      // Keep the point between the fingers pinned: whatever sat under the
      // midpoint at gesture start must stay under the moving midpoint.
      const rect = containerRef.current?.getBoundingClientRect();
      const cx = rect ? rect.left + rect.width / 2 : 0;
      const cy = rect ? rect.top + rect.height / 2 : 0;
      const ratio = z / pinch.z0;
      const next = clampOffset(
        mid.x - cx - ratio * (pinch.m0.x - cx - pinch.o0.x),
        mid.y - cy - ratio * (pinch.m0.y - cy - pinch.o0.y),
        z
      );

      pinchedAt.current = Date.now();
      swipeStart.current = null;
      setZoom(z);
      setOffset(next);
      return;
    }

    const drag = dragRef.current;
    if (!drag) return;
    setOffset(
      clampOffset(
        drag.baseX + (e.clientX - drag.startX),
        drag.baseY + (e.clientY - drag.startY),
        zoom
      )
    );
  };

  const endPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);

    if (pointers.current.size === 1) {
      // Pinch ended with one finger down: hand over to panning without the
      // image jumping to that finger's absolute position.
      const [p] = Array.from(pointers.current.values());
      dragRef.current =
        zoom > 1 ? { startX: p.x, startY: p.y, baseX: offset.x, baseY: offset.y } : null;
    } else if (pointers.current.size === 0) {
      dragRef.current = null;
      // A flick at fit zoom pages the book (mirrors the book view).
      const start = swipeStart.current;
      swipeStart.current = null;
      const recentPinch = Date.now() - pinchedAt.current < 400;
      if (start && !recentPinch && zoom <= 1.01 && (onPrev || onNext)) {
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (Math.abs(dx) > SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (dx < 0 && onNext) onNext();
          else if (dx > 0 && onPrev) onPrev();
        }
      }
    }
    if (pointers.current.size < 2) pinchRef.current = null;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/85"
      role="dialog"
      aria-modal="true"
      aria-label={`Page ${page} zoomed view`}
    >
      {/* Toolbar */}
      <div className="z-10 flex items-center justify-between gap-2 px-4 py-3 text-white">
        <span className="text-sm text-white/80">
          Page {page} of {total} — {Math.round(zoom * 100)}%
        </span>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z - ZOOM_STEP))}
            className="rounded-lg bg-primary/85 p-2 text-white shadow-sm transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + ZOOM_STEP))}
            className="rounded-lg bg-primary/85 p-2 text-white shadow-sm transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            onClick={reset}
            className="rounded-lg bg-primary/85 p-2 text-white shadow-sm transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle"
            title="Fit to screen"
            aria-label="Fit to screen"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
          <button
            onClick={onClose}
            className="rounded-lg bg-primary/85 p-2 text-white shadow-sm transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle"
            title="Close (Esc)"
            aria-label="Close zoom view"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Pannable / zoomable image */}
      <div
        ref={containerRef}
        className="relative flex flex-1 items-center justify-center overflow-hidden"
        style={{ cursor: zoom > 1 ? "grab" : "default", touchAction: "none" }}
        onWheel={(e) => {
          e.preventDefault();
          setZoom((z) => {
            const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z - e.deltaY * 0.002));
            if (next === MIN_ZOOM) setOffset({ x: 0, y: 0 });
            return next;
          });
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
      >
        {/* Page navigation — usable at any zoom, never closes the overlay */}
        {onPrev && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onPrev?.();
            }}
            disabled={page <= 1}
            className="absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-primary p-3 text-white shadow-lg backdrop-blur transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle disabled:pointer-events-none disabled:bg-white/10 disabled:text-white/40 disabled:shadow-none sm:left-4"
            title="Previous page (←)"
            aria-label="Previous page"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        )}
        {onNext && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onNext?.();
            }}
            disabled={page >= total}
            className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-primary p-3 text-white shadow-lg backdrop-blur transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-subtle disabled:pointer-events-none disabled:bg-white/10 disabled:text-white/40 disabled:shadow-none sm:right-4"
            title="Next page (→)"
            aria-label="Next page"
          >
            <ArrowRight className="h-5 w-5" />
          </button>
        )}

        <img
          src={src}
          alt={`Page ${page} zoomed`}
          draggable={false}
          className="max-h-full max-w-full select-none"
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
            transition: dragRef.current || pinchRef.current ? "none" : "transform 120ms ease-out",
          }}
        />
      </div>

      <p className="px-4 py-3 text-center text-xs text-white/60">
        Scroll or pinch to zoom, drag to pan, ←/→ to change page, Esc to close
      </p>
    </div>
  );
}
