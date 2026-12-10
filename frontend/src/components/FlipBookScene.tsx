import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Color, AmbientLight, DirectionalLight, Clock, Raycaster, Vector2, Mesh } from "three";
import { FlipBook } from "quick_flipbook";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { PageTextureManager } from "../lib/pageTextures";

/** Imperative handle the page uses for its shared Next/Previous buttons. */
export interface FlipBookController {
  next: () => void;
  prev: () => void;
  /** Jump to a 1-based page, honouring the view's own stepping rules. */
  jumpTo: (page: number) => void;
  /** Raycast the page under a viewport point and return its 1-based page
   * number, or null when nothing (or only a blank padded sheet) is hit. */
  pickPage: (clientX: number, clientY: number) => number | null;
}

interface FlipBookSceneProps {
  pages: string[];
  /** Preloaded page textures. The book is mounted with materials from this
   * manager and asks it to keep a window of textures resident around the page
   * being turned to, so a page is never shown before its texture exists. */
  textureManager?: PageTextureManager | null;
  onPageChange?: (page: number) => void;
  /** Desktop layout: the book is always open, so a 2-page spread is visible
   * at every position instead of collapsing to a lone cover at page 0. */
  spread?: boolean;
  controllerRef?: React.MutableRefObject<FlipBookController | null>;
  /** Ref forwarded to the OrbitControls under the Canvas so that zoom/pan
   *  can be recentred on window resize (the original bug: zoom drifted to
   *  the left edge). */
  zoomRef?: React.MutableRefObject<any>;
  /** Ref forwarded to the 3D FlipBook instance. Owned by FlipBookPage, filled
   *  here, and used only for viewport-responsive book scaling. */
  scaleRef?: React.MutableRefObject<any>;
  /** Desktop-only drag-to-pan: translates the camera rig on X/Y, never Z. */
  panEnabled?: boolean;
}

/** Height for the current viewport breakpoint. */
function responsiveBookHeight() {
  const w = window.innerWidth;
  return w < 640 ? 4.2 : w < 1024 ? 5.4 : 6.4;
}

/** Viewport-responsive scale applied to the real FlipBook instance. */
function applyResponsiveBookScale(book: FlipBook) {
  book.scale.set(3.5, responsiveBookHeight(), 5);
}

function Book({
  pages,
  textureManager,
  onPageChange,
  spread = false,
  controllerRef,
  zoomRef,
  scaleRef,
  panEnabled = false,
}: {
  pages: string[];
  textureManager?: PageTextureManager | null;
  onPageChange?: (page: number) => void;
  spread?: boolean;
  controllerRef?: React.MutableRefObject<FlipBookController | null>;
  zoomRef?: React.MutableRefObject<any>;
  scaleRef?: React.MutableRefObject<any>;
  panEnabled?: boolean;
}) {
  const clock = useMemo(() => new Clock(), []);
  const bookRef = useRef<FlipBook | null>(null);
  const lastPageRef = useRef(-1);
  // Guards the initial "open the book" jump so it runs once instead of on
  // every effect re-run, which would snap the book back to page 2.
  const openedRef = useRef(false);
  // Camera and renderer from the Canvas (used for raycasting on page clicks).
  const { camera, gl } = useThree();
  // Desktop pan offset in world units, applied to camera + target together so
  // dolly zoom keeps working and Z never moves.
  const panRef = useRef({ x: 0, y: 0 });

  const book = useMemo(() => {
    const instance = new FlipBook({
      flipDuration: 0.7,
      yBetweenPages: 0.001,
      pageSubdivisions: 20,
    });
    bookRef.current = instance;
    return instance;
  }, []);

  // Size the real instance once mounted, then keep it in sync with the
  // viewport. The caller-owned scaleRef is write-only for this component: the
  // parent receives the instance but never drives book.scale, so there is only
  // one sizing authority and navigation keeps working off the same instance.
  useLayoutEffect(() => {
    applyResponsiveBookScale(book);
    if (scaleRef) scaleRef.current = book;
  }, [book, scaleRef]);

  useEffect(() => {
    const onResize = () => {
      if (bookRef.current) applyResponsiveBookScale(bookRef.current);
      // A viewport change re-centres the book: a stale pan would leave it
      // hanging off the edge.
      panRef.current = { x: 0, y: 0 };
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!textureManager || pages.length === 0) return;

    // Pass materials rather than URLs: quick_flipbook's own loader fetches two
    // pages at a time and leaves the rest as blank sheets, which is what showed
    // up as gray pages. The manager already holds every page's bytes.
    //
    // The spread matters: quick_flipbook pads odd-length arrays by pushing ""
    // onto the array it is handed (flipbook.mjs:121). Handing it the manager's
    // own array let that padding leak back into `materials`, and the next
    // dispose/setPageList then assigned `.map` on a string and threw during
    // unmount — which destroyed the React tree and left a blank page.
    book.setPages([...textureManager.setPageList(pages)]);

    if (spread && !openedRef.current) {
      // Start on the cover (library page 0). nextPage() opens the book to the
      // 2-page spread on the first flip; do not skip the cover here.
      openedRef.current = true;
      book.currentPage = 0;
    }

    // Decode the opening spread before the loading screen goes away.
    textureManager.ensureWindow(book.currentPage);
  }, [book, textureManager, pages, spread]);

  // Sync page changes to parent
  useFrame(() => {
    const delta = clock.getDelta();
    book.animate(delta);

    // Enforce the breakpoint scale every frame: some consumers hold the
    // FlipBook instance through scaleRef and may write book.scale. Re-asserting
    // here keeps the rendered size identical whether that ref is passed or not.
    const targetHeight = responsiveBookHeight();
    if (Math.abs(book.scale.y - targetHeight) > 1e-4) {
      book.scale.set(3.5, targetHeight, 5);
    }

    // Keep the resident texture window centred on the page being turned to.
    // No-ops while the window is already warm, so calling it per frame is free.
    if (textureManager && bookRef.current) {
      textureManager.ensureWindow(bookRef.current.currentPage);
    }

    if (bookRef.current && onPageChange) {
      const currentPage = bookRef.current.currentPage;
      if (currentPage !== lastPageRef.current) {
        lastPageRef.current = currentPage;
        onPageChange(currentPage);
      }
    }
  });

  // Resolve the page under a viewport point. quick_flipbook renders each sheet
  // as a single mesh with two material groups: index 1 is the sheet's first
  // (odd) page, index 0 is its second (even) page. That lets a click on the
  // right half of a desktop spread zoom the page that was actually clicked
  // instead of always zooming the left page.
  const pickPage = (clientX: number, clientY: number): number | null => {
    const instance = bookRef.current;
    if (!instance) return null;

    const rect = gl.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    const mouse = new Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new Raycaster();
    raycaster.setFromCamera(mouse, camera);

    // Collect all page meshes from the book.
    const pageMeshes: Mesh[] = [];
    for (const page of instance) {
      if (page.page && page.page.isMesh) {
        pageMeshes.push(page.page);
      }
    }
    if (pageMeshes.length === 0) return null;

    const intersects = raycaster.intersectObjects(pageMeshes);
    if (intersects.length === 0) return null;

    const hit = intersects[0];
    const pageRef = hit.object.parent as any;
    const sheetIndex = Array.from(instance).indexOf(pageRef);
    if (sheetIndex < 0) return null;

    // Front material (1) is the sheet's odd page, back material (0) the even one.
    const isFirstSide = hit.face?.materialIndex === 1;
    const picked = sheetIndex * 2 + (isFirstSide ? 1 : 2);

    // Beyond the last real page is quick_flipbook's padded blank sheet: no-op.
    if (picked < 1 || picked > pages.length) return null;
    return picked;
  };

  // Keep the latest picker reachable from the controller without re-running the
  // mount effect (its cleanup disposes the book).
  const pickPageRef = useRef(pickPage);
  pickPageRef.current = pickPage;

  // Keep OrbitControls.target where the pan put it, and translate camera +
  // target together so the book stays the zoom centre while panning. Z is
  // never touched, so the book can move only along X and Y.
  useFrame(() => {
    const controls = zoomRef?.current;
    if (!controls) return;
    const { x, y } = panRef.current;
    const target = controls.target;
    const dx = x - target.x;
    const dy = y - target.y;
    if (dx !== 0 || dy !== 0) {
      // Move the whole rig: dolly distance (zoom) is preserved, rotation is
      // disabled, and camera.position.z is left exactly as OrbitControls set it.
      camera.position.x += dx;
      camera.position.y += dy;
      target.x = x;
      target.y = y;
    }
    controls.update();
  });

  // Desktop drag-to-pan. Pointerdown on the canvas, tracking on window so the
  // gesture survives leaving the canvas mid-drag.
  useEffect(() => {
    if (!panEnabled) {
      panRef.current = { x: 0, y: 0 };
      return;
    }
    const el = gl.domElement;
    const LIMIT = { x: 4.5, y: 3 };
    const DRAG_THRESHOLD = 6; // px — matches the click-to-zoom threshold in FlipBookPage

    let dragging = false;
    let moved = false;
    let pointerId: number | null = null;
    let start = { x: 0, y: 0 };
    let base = { x: 0, y: 0 };

    const clampPan = (v: number, limit: number) => Math.min(limit, Math.max(-limit, v));

    const worldPerPixel = () => {
      const controls = zoomRef?.current;
      const distance = controls
        ? camera.position.distanceTo(controls.target)
        : camera.position.length();
      const fov = ((camera as unknown as { fov?: number }).fov ?? 50) * (Math.PI / 180);
      const visibleHeight = 2 * distance * Math.tan(fov / 2);
      return visibleHeight / Math.max(el.clientHeight, 1);
    };

    const onPointerDown = (e: PointerEvent) => {
      // Mouse/pen only: touch drags belong to page flipping.
      if (e.pointerType === "touch" || e.button !== 0) return;
      dragging = true;
      moved = false;
      pointerId = e.pointerId;
      start = { x: e.clientX, y: e.clientY };
      base = { ...panRef.current };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging || e.pointerId !== pointerId) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      moved = true;
      const upp = worldPerPixel();
      // Negative sign: the camera moves opposite the drag so the book follows
      // the cursor (grab-and-move), not away from it.
      panRef.current = {
        x: clampPan(base.x - dx * upp, LIMIT.x),
        y: clampPan(base.y + dy * upp, LIMIT.y),
      };
    };

    const onPointerUp = (e: PointerEvent) => {
      if (pointerId !== null && e.pointerId !== pointerId) return;
      dragging = false;
      pointerId = null;
    };

    // Double-click re-centres the book.
    const onDoubleClick = () => {
      panRef.current = { x: 0, y: 0 };
    };

    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("dblclick", onDoubleClick);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("dblclick", onDoubleClick);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [panEnabled, gl, camera, zoomRef]);

  // Expose next/prev to the shared controls and release the book on unmount.
  useEffect(() => {
    if (controllerRef) {
      controllerRef.current = {
        next: () => bookRef.current?.nextPage(),
        prev: () => bookRef.current?.previousPage(),
        jumpTo: (page: number) => {
          const instance = bookRef.current;
          if (!instance) return;
          // Display page 1 is the cover (library page 0). Every other sheet
          // holds two pages, so jump to the even-numbered sheet containing it.
          const target = page <= 1 ? 0 : page % 2 === 0 ? page : page - 1;
          if (target === instance.currentPage) return;
          instance.currentPage = target;
        },
        pickPage: (clientX: number, clientY: number) =>
          pickPageRef.current(clientX, clientY),
      };
    }
    return () => {
      if (controllerRef) controllerRef.current = null;
      book.dispose();
    };
  }, [book, spread, controllerRef]);

  return <primitive object={book} />;
}

export default function FlipBookScene({
  pages,
  textureManager,
  onPageChange,
  spread = false,
  controllerRef,
  zoomRef,
  scaleRef,
  panEnabled = false,
}: FlipBookSceneProps) {
  const canvasRef = useRef<any>(null);
  // The caller owns this ref; FlipBookScene only forwards it to Book, which
  // stores the real FlipBook instance and applies the responsive scale there.
  // The parent never writes book.scale, so there is no second source of truth.
  if (!pages || pages.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-text/50">
        <p>No pages available for this yearbook.</p>
      </div>
    );
  }

  return (
    <Canvas
      camera={{
        position: [0, 10, 2],
        fov: 50,
        near: 0.1,
        far: 1000,
      }}
      gl={{
        antialias: true,
        alpha: true,
      }}
      onCreated={({ scene }) => {
        scene.background = new Color(0xf1f5f9);
      }}
      style={{ width: "100%", height: "100%" }}
    >
      <primitive object={new AmbientLight(0xffffff, 2)} />
      <primitive
        object={new DirectionalLight(0xffffff, 3)}
        position={[5, 5, 5]}
      />
      {/* Rotation is disabled so the book can only be flipped, never orbited.
          Zoom stays available on wheel/pinch. Panning is handled by Book
          itself (X/Y rig translate) so it cannot fight the target reset. */}
      <OrbitControls
        enableDamping
        enableRotate={false}
        enablePan={false}
        enableZoom
        minDistance={3}
        maxDistance={14}
        makeDefault
        ref={zoomRef}
      />
      <Book
        pages={pages}
        textureManager={textureManager}
        onPageChange={onPageChange}
        spread={spread}
        controllerRef={controllerRef}
        zoomRef={zoomRef}
        scaleRef={scaleRef}
        panEnabled={panEnabled}
      />
    </Canvas>
  );
}
