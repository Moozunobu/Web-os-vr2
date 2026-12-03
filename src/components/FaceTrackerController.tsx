import React, { useEffect, useRef, useState, useCallback } from 'react';
import { FilesetResolver, FaceLandmarker } from '@mediapipe/tasks-vision';
import {
  Camera,
  Crosshair,
  Minimize2,
  Maximize2,
  MousePointerClick,
  Smile,
  X,
  AlertCircle,
  MapPin,
  ChevronUp,
  ChevronDown,
  Pause,
  Play,
} from 'lucide-react';

interface FaceTrackerControllerProps {
  isActive: boolean;
  onClose: () => void;
  language?: 'ja' | 'en';
  isDarkTheme?: boolean;
  isUbuntuShell?: boolean;
}

type TrackerEngine = 'loading' | 'mediapipe' | 'fallback';

const MEDIAPIPE_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';
const FACE_LANDMARKER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const DWELL_RADIUS_PX = 26;
const DWELL_DURATION_MS = 1050;
const DWELL_COOLDOWN_MS = 1150;
const APP_ICON_DWELL_MS = 280;
const APP_ICON_COOLDOWN_MS = 550;
const MOUTH_OPEN_THRESHOLD = 0.38;
const MOUTH_CLICK_COOLDOWN_MS = 750;

const APP_ICON_SELECTOR = [
  '[id^="desktop-shortcut-"]',
  '[data-fm-item="true"]',
  '[data-folder-app-item="true"]',
  'aside#desktop-taskbar button',
  '#ubuntu-btn-show-apps',
  '[id^="taskbar-icon-"]',
  '[id^="ubuntu-app-"]',
  '[id^="mac-app-"]',
  '[id^="start-app-shortcut-"]',
  '[id^="tile-"]',
  '#xp-start-menu button',
  '#vista-start-menu button',
  '#win7-start-menu button',
  '#win10-start-menu button',
].join(', ');

function getAppIconElement(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null;
  if (el.closest('[disabled], [aria-disabled="true"], #face-tracking-hud, #face-tracking-position-picker')) {
    return null;
  }
  return el.closest(APP_ICON_SELECTOR) as HTMLElement | null;
}

interface ResolvedTarget {
  target: HTMLElement | null;
  doc: Document;
  win: Window;
  localX: number;
  localY: number;
  outerIframe: HTMLIFrameElement | null;
}

function findScrollableAncestor(el: HTMLElement | null, win: Window): HTMLElement | null {
  let curr: HTMLElement | null = el;
  while (curr && curr !== curr.ownerDocument.documentElement) {
    try {
      const style = win.getComputedStyle(curr);
      const overflowY = style.overflowY;
      if (
        (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
        curr.scrollHeight > curr.clientHeight + 4
      ) {
        return curr;
      }
    } catch {
      // Ignore cross-realm style errors
    }
    curr = curr.parentElement;
  }
  return null;
}

function isInteractiveElement(el: HTMLElement | null, win: Window): boolean {
  if (!el) return false;
  if (el.closest('[disabled], [aria-disabled="true"]')) return false;
  if (
    el.closest(
      'button, a, input, textarea, select, option, label, summary, [role="button"], [role="menuitem"], [role="tab"], [role="link"], [role="checkbox"], [role="switch"], [role="option"], [contenteditable="true"], [onclick], .room-item, [id^="desktop-shortcut-"], [data-fm-item], .msg-reply-btn, .msg-image, .msg-quote, .msg-sender, .msg-avatar, .read-status-badge'
    )
  ) {
    return true;
  }

  let curr: HTMLElement | null = el;
  for (let i = 0; i < 4 && curr; i++) {
    const id = curr.id || '';
    if (
      curr.tagName === 'BODY' ||
      curr.tagName === 'HTML' ||
      id === 'desktop-canvas-container' ||
      id === 'desktop-interactive-layer' ||
      id === 'desktop-icons-area'
    ) {
      break;
    }
    try {
      if (win.getComputedStyle(curr).cursor === 'pointer') {
        return true;
      }
    } catch {
      // Ignore cross-realm errors
    }
    curr = curr.parentElement;
  }
  return false;
}

export const FaceTrackerController: React.FC<FaceTrackerControllerProps> = ({
  isActive,
  onClose,
  language = 'ja',
  isDarkTheme = true,
  isUbuntuShell = true,
}) => {
  const isJa = language === 'ja';

  const [engine, setEngine] = useState<TrackerEngine>('loading');
  const [faceDetected, setFaceDetected] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isPickingPosition, setIsPickingPosition] = useState(false);
  const [isHoveringInteractive, setIsHoveringInteractive] = useState(false);
  const [hoverZoneLabel, setHoverZoneLabel] = useState<string | null>(null);

  // Settings
  const [sensitivity, setSensitivity] = useState(2.8);
  const [dwellEnabled, setDwellEnabled] = useState(true);
  const [mouthClickEnabled, setMouthClickEnabled] = useState(true);
  const [clickMode, setClickMode] = useState<'single' | 'double'>('single');

  // User-configurable pointer anchor position (normalized 0..1 across viewport)
  const [anchorPos, setAnchorPos] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.5 });

  // Cursor visual state
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? window.innerWidth / 2 : 500,
    y: typeof window !== 'undefined' ? window.innerHeight / 2 : 350,
  }));
  const [dwellProgress, setDwellProgress] = useState(0);
  const [clickPulse, setClickPulse] = useState<{ x: number; y: number; key: number } | null>(null);
  const [faceDot, setFaceDot] = useState<{ x: number; y: number } | null>(null);

  // Draggable HUD panel position
  const [hudPos, setHudPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(12, window.innerWidth - 276) : 760,
    y: isUbuntuShell ? 42 : 48,
  }));

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  // Live refs for animation loop
  const sensitivityRef = useRef(sensitivity);
  sensitivityRef.current = sensitivity;
  const dwellEnabledRef = useRef(dwellEnabled);
  dwellEnabledRef.current = dwellEnabled;
  const mouthClickEnabledRef = useRef(mouthClickEnabled);
  mouthClickEnabledRef.current = mouthClickEnabled;
  const clickModeRef = useRef(clickMode);
  clickModeRef.current = clickMode;
  const anchorPosRef = useRef(anchorPos);
  anchorPosRef.current = anchorPos;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;
  const isPickingRef = useRef(isPickingPosition);
  isPickingRef.current = isPickingPosition;

  const calibrationRef = useRef<{ x: number; y: number } | null>(null);
  const settleCountRef = useRef(0);
  const filteredFaceRef = useRef<{ x: number; y: number } | null>(null);
  const cursorLockedRef = useRef(true);
  const lastMotionAtRef = useRef(0);
  const smoothCursorRef = useRef<{ x: number; y: number }>({
    x: typeof window !== 'undefined' ? window.innerWidth / 2 : 500,
    y: typeof window !== 'undefined' ? window.innerHeight / 2 : 350,
  });
  const lastRawFaceRef = useRef<{ x: number; y: number } | null>(null);
  const lastFaceSeenAtRef = useRef(0);
  const lastJawOpenScoreRef = useRef(0);
  const lastScrollContainerRef = useRef<HTMLElement | null>(null);

  // Dwell & mouth click state refs
  const dwellAnchorRef = useRef<{ x: number; y: number; startedAt: number }>({
    x: 0,
    y: 0,
    startedAt: 0,
  });
  const lastDwellClickAtRef = useRef(0);
  const mouthWasOpenRef = useRef(false);
  const lastMouthClickAtRef = useRef(0);
  const lastMoveDispatchRef = useRef<{ x: number; y: number; at: number }>({ x: 0, y: 0, at: 0 });
  const lastHoverProbeAtRef = useRef(0);
  const hoveringActionRef = useRef(false);
  const hoveringAppIconRef = useRef<HTMLElement | null>(null);
  const lastLaunchedIconRef = useRef<HTMLElement | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);

  // Traverse same-origin iframes (such as WeTalks srcDoc iframe) to find exact target element
  const resolveDeepTarget = useCallback((x: number, y: number): ResolvedTarget => {
    let doc: Document = document;
    let win: Window = window;
    let lx = x;
    let ly = y;
    let outerIframe: HTMLIFrameElement | null = null;
    let el = doc.elementFromPoint(lx, ly) as HTMLElement | null;

    for (let depth = 0; depth < 4 && el instanceof HTMLIFrameElement; depth++) {
      if (!outerIframe) outerIframe = el;
      try {
        const childDoc = el.contentDocument;
        const childWin = el.contentWindow;
        if (!childDoc || !childWin) break;
        const rect = el.getBoundingClientRect();
        const nextX = lx - rect.left;
        const nextY = ly - rect.top;
        const inner = childDoc.elementFromPoint(nextX, nextY) as HTMLElement | null;
        if (!inner) break;
        doc = childDoc;
        win = childWin;
        lx = nextX;
        ly = nextY;
        el = inner;
      } catch {
        // Cross-origin iframe
        break;
      }
    }

    return { target: el, doc, win, localX: lx, localY: ly, outerIframe };
  }, []);

  const triggerVirtualClick = useCallback(
    (x: number, y: number, mode: 'single' | 'double') => {
      setClickPulse({ x, y, key: Date.now() });

      const resolved = resolveDeepTarget(x, y);
      const { target, win, localX, localY, outerIframe } = resolved;
      if (!target) return;

      // If target is inside an OS window / iframe (like WeTalks), bring that window & iframe into focus first
      if (outerIframe) {
        const osWindowEl = outerIframe.closest('[id^="window-"]') as HTMLElement | null;
        if (osWindowEl) {
          try {
            osWindowEl.dispatchEvent(
              new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                view: window,
                clientX: x,
                clientY: y,
                button: 0,
                buttons: 1,
                pointerId: 1,
                pointerType: 'mouse',
                isPrimary: true,
              })
            );
          } catch {
            // Ignore
          }
        }
        try {
          outerIframe.focus();
        } catch {
          // Ignore
        }
      }

      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
        try {
          target.focus();
        } catch {
          // Ignore
        }
      }

      const fireTap = (el: HTMLElement, tapWin: Window, cx: number, cy: number) => {
        const MouseEvt = (tapWin as unknown as { MouseEvent?: typeof MouseEvent }).MouseEvent || MouseEvent;
        const PointerEvt = (tapWin as unknown as { PointerEvent?: typeof PointerEvent }).PointerEvent || PointerEvent;

        const common: MouseEventInit = {
          bubbles: true,
          cancelable: true,
          view: tapWin,
          clientX: cx,
          clientY: cy,
          screenX: x,
          screenY: y,
          button: 0,
          buttons: 1,
        };

        try {
          el.dispatchEvent(
            new PointerEvt('pointerdown', {
              ...common,
              pointerId: 1,
              pointerType: 'mouse',
              isPrimary: true,
            })
          );
        } catch {
          // Ignore PointerEvent unsupported environments
        }
        el.dispatchEvent(new MouseEvt('mousedown', common));
        try {
          el.dispatchEvent(
            new PointerEvt('pointerup', {
              ...common,
              buttons: 0,
              pointerId: 1,
              pointerType: 'mouse',
              isPrimary: true,
            })
          );
        } catch {
          // Ignore
        }
        el.dispatchEvent(new MouseEvt('mouseup', { ...common, buttons: 0 }));
        el.dispatchEvent(new MouseEvt('click', { ...common, buttons: 0 }));
      };

      const rawTarget = target;
      const appOrBtnTarget =
        (rawTarget.closest(
          `${APP_ICON_SELECTOR}, button, a, [role="button"], [role="menuitem"], [role="tab"]`
        ) as HTMLElement | null) ||
        (rawTarget instanceof HTMLElement ? rawTarget : rawTarget.parentElement) ||
        rawTarget;

      const requiresDoubleClick = Boolean(
        appOrBtnTarget.closest('[id^="desktop-shortcut-"], [data-fm-item="true"]')
      );
      const effectiveMode: 'single' | 'double' = requiresDoubleClick ? 'double' : mode;

      fireTap(appOrBtnTarget, win, localX, localY);
      if (effectiveMode === 'double') {
        window.setTimeout(() => {
          const second = resolveDeepTarget(x, y);
          const secondRaw = second.target || appOrBtnTarget;
          const secondTarget =
            (secondRaw.closest(
              `${APP_ICON_SELECTOR}, button, a, [role="button"]`
            ) as HTMLElement | null) ||
            (secondRaw instanceof HTMLElement ? secondRaw : secondRaw.parentElement) ||
            secondRaw;
          const secondWin = second.target ? second.win : win;
          const sx = second.target ? second.localX : localX;
          const sy = second.target ? second.localY : localY;
          fireTap(secondTarget, secondWin, sx, sy);
          const MouseEvt =
            (secondWin as unknown as { MouseEvent?: typeof MouseEvent }).MouseEvent || MouseEvent;
          secondTarget.dispatchEvent(
            new MouseEvt('dblclick', {
              bubbles: true,
              cancelable: true,
              view: secondWin,
              clientX: sx,
              clientY: sy,
              button: 0,
            })
          );
        }, 75);
      }
    },
    [resolveDeepTarget]
  );

  // Set user-defined anchor position and move virtual pointer directly there
  const setPointerAnchor = useCallback((normX: number, normY: number, recalibrateFace: boolean) => {
    const clampedX = Math.max(0.03, Math.min(0.97, normX));
    const clampedY = Math.max(0.03, Math.min(0.97, normY));
    const nextAnchor = { x: clampedX, y: clampedY };
    anchorPosRef.current = nextAnchor;
    setAnchorPos(nextAnchor);

    if (recalibrateFace) {
      if (lastRawFaceRef.current) {
        calibrationRef.current = { ...lastRawFaceRef.current };
        filteredFaceRef.current = { ...lastRawFaceRef.current };
      } else {
        calibrationRef.current = null;
        filteredFaceRef.current = null;
        settleCountRef.current = 0;
      }
    }

    const px = Math.round(clampedX * window.innerWidth);
    const py = Math.round(clampedY * window.innerHeight);
    smoothCursorRef.current = { x: px, y: py };
    cursorLockedRef.current = true;
    lastMotionAtRef.current = performance.now();
    setCursorPos({ x: px, y: py });
    dwellAnchorRef.current = { x: px, y: py, startedAt: performance.now() };
    hoveringAppIconRef.current = null;
    lastLaunchedIconRef.current = null;
    setDwellProgress(0);
  }, []);

  const handleRecalibrate = useCallback(() => {
    setPointerAnchor(0.5, 0.5, true);
  }, [setPointerAnchor]);

  const handleScrollTarget = useCallback(
    (deltaY: number) => {
      let scroller = lastScrollContainerRef.current;
      if (!scroller || !scroller.isConnected) {
        const resolved = resolveDeepTarget(smoothCursorRef.current.x, smoothCursorRef.current.y);
        scroller = findScrollableAncestor(resolved.target, resolved.win);
      }
      if (!scroller) {
        // Fallback: try WeTalks chat messages or room list if open
        const wetalksFrame = document.querySelector('iframe[title="We talks Chat"]') as HTMLIFrameElement | null;
        if (wetalksFrame?.contentDocument) {
          const chatBox = wetalksFrame.contentDocument.getElementById('chat-messages');
          const roomBox = wetalksFrame.contentDocument.getElementById('room-list-container');
          scroller = (chatBox && chatBox.scrollHeight > chatBox.clientHeight ? chatBox : roomBox) || null;
        }
      }
      if (scroller) {
        scroller.scrollBy({ top: deltaY, behavior: 'smooth' });
      }
    },
    [resolveDeepTarget]
  );

  // Cancel picking mode on Escape
  useEffect(() => {
    if (!isPickingPosition) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsPickingPosition(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPickingPosition]);

  // Clamp HUD on window resize
  useEffect(() => {
    const onResize = () => {
      setHudPos((prev) => ({
        x: Math.max(8, Math.min(window.innerWidth - 268, prev.x)),
        y: Math.max(8, Math.min(window.innerHeight - 160, prev.y)),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Clear pulse animation automatically
  useEffect(() => {
    if (!clickPulse) return;
    const t = setTimeout(() => setClickPulse(null), 420);
    return () => clearTimeout(t);
  }, [clickPulse]);

  // Keep HUD draggable
  const handleHudPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, label')) return;
    e.stopPropagation();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = hudPos.x;
    const startY = hudPos.y;
    const pointerId = e.pointerId;
    const width = hudRef.current?.offsetWidth || 256;
    const height = hudRef.current?.offsetHeight || 220;

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      setHudPos({
        x: Math.max(8, Math.min(window.innerWidth - width - 8, startX + (ev.clientX - startClientX))),
        y: Math.max(8, Math.min(window.innerHeight - height - 8, startY + (ev.clientY - startClientY))),
      });
    };
    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  // Fallback pure-JS YCbCr skin-region face centroid detector
  const detectFaceFallback = useCallback((video: HTMLVideoElement): { x: number; y: number } | null => {
    let canvas = fallbackCanvasRef.current;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 72;
      fallbackCanvasRef.current = canvas;
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const w = canvas.width;
    const h = canvas.height;
    ctx.save();
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, w, h);
    ctx.restore();

    const data = ctx.getImageData(0, 0, w, h).data;
    let sumX = 0;
    let sumY = 0;
    let weightSum = 0;

    for (let y = 4; y < h - 6; y++) {
      const verticalBias = y < h * 0.78 ? 1.2 : 0.6;
      for (let x = 6; x < w - 6; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
        if (luminance < 45 || luminance > 245) continue;

        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

        if (cb >= 77 && cb <= 127 && cr >= 133 && cr <= 174) {
          sumX += x * verticalBias;
          sumY += y * verticalBias;
          weightSum += verticalBias;
        }
      }
    }

    if (weightSum < 35) return null;
    return {
      x: sumX / weightSum / w,
      y: sumY / weightSum / h,
    };
  }, []);

  // Main Camera + Face Tracking lifecycle
  useEffect(() => {
    if (!isActive) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (landmarkerRef.current) {
        try {
          landmarkerRef.current.close();
        } catch {
          // Ignore
        }
        landmarkerRef.current = null;
      }
      calibrationRef.current = null;
      filteredFaceRef.current = null;
      cursorLockedRef.current = true;
      lastMotionAtRef.current = 0;
      settleCountRef.current = 0;
      lastRawFaceRef.current = null;
      lastFaceSeenAtRef.current = 0;
      lastJawOpenScoreRef.current = 0;
      lastScrollContainerRef.current = null;
      hoveringActionRef.current = false;
      hoveringAppIconRef.current = null;
      lastLaunchedIconRef.current = null;
      setFaceDetected(false);
      setIsHoveringInteractive(false);
      setDwellProgress(0);
      setCameraError(null);
      setFaceDot(null);
      setIsPickingPosition(false);
      setIsPaused(false);
      setHoverZoneLabel(null);
      return;
    }

    let cancelled = false;
    let activeEngine: TrackerEngine = 'loading';
    setEngine('loading');
    setCameraError(null);

    const origConsoleError = console.error;
    const origConsoleWarn = console.warn;
    const isBenignMediaPipeLog = (args: unknown[]) => {
      const msg = args
        .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : ''))
        .join(' ');
      return (
        /Created TensorFlow Lite XNNPACK delegate/i.test(msg) ||
        /^INFO:\s/i.test(msg) ||
        /\bI\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+/.test(msg) ||
        /gl_context|Feedback manager requires a model/i.test(msg)
      );
    };
    console.error = (...args: unknown[]) => {
      if (isBenignMediaPipeLog(args)) return;
      origConsoleError.apply(console, args);
    };
    console.warn = (...args: unknown[]) => {
      if (isBenignMediaPipeLog(args)) return;
      origConsoleWarn.apply(console, args);
    };

    const init = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          isJa
            ? 'このブラウザではカメラ機能が利用できません。'
            : 'Camera access is not supported in this browser.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 320 },
            height: { ideal: 240 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          try {
            await video.play();
          } catch {
            // Autoplay fallback
          }
        }
      } catch (err: any) {
        if (cancelled) return;
        const msg =
          err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
            ? isJa
              ? 'カメラの許可が必要です。ブラウザ設定からカメラを許可してください。'
              : 'Camera permission denied. Please allow camera access.'
            : isJa
              ? 'カメラを起動できませんでした。接続を確認してください。'
              : 'Could not access the front camera.';
        setCameraError(msg);
        return;
      }

      const loadMediaPipe = async () => {
        try {
          const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
          try {
            return await FaceLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: FACE_LANDMARKER_MODEL_URL,
                delegate: 'GPU',
              },
              runningMode: 'VIDEO',
              numFaces: 1,
              outputFaceBlendshapes: true,
            });
          } catch {
            return await FaceLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: FACE_LANDMARKER_MODEL_URL,
                delegate: 'CPU',
              },
              runningMode: 'VIDEO',
              numFaces: 1,
              outputFaceBlendshapes: true,
            });
          }
        } catch {
          return null;
        }
      };

      activeEngine = 'fallback';
      setEngine('fallback');

      loadMediaPipe().then((lm) => {
        if (cancelled) {
          try {
            lm?.close();
          } catch {}
          return;
        }
        if (lm) {
          landmarkerRef.current = lm;
          activeEngine = 'mediapipe';
          setEngine('mediapipe');
        }
      });

      let lastVideoTime = -1;
      const loop = () => {
        if (cancelled) return;
        const video = videoRef.current;

        if (video && video.readyState >= 2 && video.videoWidth > 0) {
          const nowMs = performance.now();
          let rawPoint: { x: number; y: number } | null = null;
          let jawOpenScore = lastJawOpenScoreRef.current;
          let hasNewVideoFrame = false;

          if (video.currentTime !== lastVideoTime) {
            lastVideoTime = video.currentTime;
            hasNewVideoFrame = true;
            if (activeEngine === 'mediapipe' && landmarkerRef.current) {
              try {
                const result = landmarkerRef.current.detectForVideo(video, nowMs);
                const lm = result.faceLandmarks?.[0];
                if (lm && lm.length > 14) {
                  const noseTip = lm[1] || lm[4];
                  const noseMid = lm[4] || noseTip;
                  rawPoint = {
                    x: 1 - (noseTip.x * 0.7 + noseMid.x * 0.3),
                    y: noseTip.y * 0.7 + noseMid.y * 0.3,
                  };

                  const bs = result.faceBlendshapes?.[0]?.categories;
                  if (bs) {
                    const jawCat = bs.find((c) => c.categoryName === 'jawOpen');
                    if (jawCat) jawOpenScore = jawCat.score;
                  } else {
                    const upperLip = lm[13];
                    const lowerLip = lm[14];
                    const faceTop = lm[10];
                    const chin = lm[152];
                    const faceH = Math.max(0.05, Math.hypot(chin.x - faceTop.x, chin.y - faceTop.y));
                    jawOpenScore = (Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y) / faceH) * 2.5;
                  }
                  lastJawOpenScoreRef.current = jawOpenScore;
                }
              } catch {
                rawPoint = detectFaceFallback(video);
              }
            } else if (activeEngine !== 'mediapipe') {
              rawPoint = detectFaceFallback(video);
            }

            if (rawPoint) {
              lastRawFaceRef.current = rawPoint;
              lastFaceSeenAtRef.current = nowMs;
              setFaceDetected(true);
              setFaceDot({ x: rawPoint.x * 100, y: rawPoint.y * 100 });

              // Adaptive speed-responsive low-pass filter on face coordinates (crushes camera jitter)
              if (!filteredFaceRef.current) {
                filteredFaceRef.current = { ...rawPoint };
              }
              const prevFiltered = filteredFaceRef.current;
              const rawDelta = Math.hypot(rawPoint.x - prevFiltered.x, rawPoint.y - prevFiltered.y);
              const faceAlpha =
                rawDelta < 0.003
                  ? 0.05
                  : Math.min(0.45, 0.05 + (rawDelta - 0.003) * 14);
              const filtered = {
                x: prevFiltered.x + (rawPoint.x - prevFiltered.x) * faceAlpha,
                y: prevFiltered.y + (rawPoint.y - prevFiltered.y) * faceAlpha,
              };
              filteredFaceRef.current = filtered;

              if (!calibrationRef.current) {
                settleCountRef.current += 1;
                if (settleCountRef.current >= 3) {
                  calibrationRef.current = { ...filtered };
                  cursorLockedRef.current = true;
                  lastMotionAtRef.current = nowMs;
                }
              }
            } else if (nowMs - lastFaceSeenAtRef.current > 450) {
              setFaceDetected(false);
              setFaceDot(null);
            }
          }

          const hasRecentFace =
            Boolean(filteredFaceRef.current) && nowMs - lastFaceSeenAtRef.current <= 450;

          if (hasRecentFace && filteredFaceRef.current) {
            const filtered = filteredFaceRef.current;
            const rawDelta =
              hasNewVideoFrame && rawPoint
                ? Math.hypot(rawPoint.x - filtered.x, rawPoint.y - filtered.y)
                : 0;

            if (calibrationRef.current && !isPausedRef.current && !isPickingRef.current) {
              const sens = sensitivityRef.current;
              let dx = filtered.x - calibrationRef.current.x;
              let dy = filtered.y - calibrationRef.current.y;

              const centerDeadzone = 0.006;
              if (Math.abs(dx) < centerDeadzone) dx = 0;
              if (Math.abs(dy) < centerDeadzone) dy = 0;

              const vw = window.innerWidth;
              const vh = window.innerHeight;
              const anchor = anchorPosRef.current;
              const targetX = Math.max(6, Math.min(vw - 6, vw * (anchor.x + dx * sens * 1.45)));
              const targetY = Math.max(6, Math.min(vh - 6, vh * (anchor.y + dy * sens * 1.65)));

              const prev = smoothCursorRef.current;
              const dist = Math.hypot(targetX - prev.x, targetY - prev.y);
              const unlockThresholdPx = 7 + sens * 2.2;

              let nextX = prev.x;
              let nextY = prev.y;

              if (cursorLockedRef.current) {
                if (dist >= unlockThresholdPx) {
                  cursorLockedRef.current = false;
                  lastMotionAtRef.current = nowMs;
                  const moveAlpha = 0.28;
                  nextX = prev.x + (targetX - prev.x) * moveAlpha;
                  nextY = prev.y + (targetY - prev.y) * moveAlpha;
                }
              } else {
                const moveAlpha = dist < 14 ? 0.16 : 0.30;
                const candidateX = prev.x + (targetX - prev.x) * moveAlpha;
                const candidateY = prev.y + (targetY - prev.y) * moveAlpha;
                const stepDist = Math.hypot(candidateX - prev.x, candidateY - prev.y);

                if (stepDist < 1.35 && dist < 5 && rawDelta < 0.0055) {
                  if (nowMs - lastMotionAtRef.current > 130) {
                    cursorLockedRef.current = true;
                  } else {
                    nextX = candidateX;
                    nextY = candidateY;
                  }
                } else {
                  lastMotionAtRef.current = nowMs;
                  nextX = candidateX;
                  nextY = candidateY;
                }
              }

              if (nextX !== prev.x || nextY !== prev.y) {
                smoothCursorRef.current = { x: nextX, y: nextY };
                setCursorPos({ x: nextX, y: nextY });
              }

              // Dispatch hover move events (including inside WeTalks iframe) and inspect interactive targets
              const cursorMovedEnough =
                Math.hypot(nextX - lastMoveDispatchRef.current.x, nextY - lastMoveDispatchRef.current.y) > 2 &&
                nowMs - lastMoveDispatchRef.current.at > 40;
              const shouldProbeHover = cursorMovedEnough || nowMs - lastHoverProbeAtRef.current > 50;

              if (shouldProbeHover) {
                lastHoverProbeAtRef.current = nowMs;
                const resolved = resolveDeepTarget(nextX, nextY);
                if (resolved.target) {
                  if (cursorMovedEnough) {
                    lastMoveDispatchRef.current = { x: nextX, y: nextY, at: nowMs };
                    const MouseEvt =
                      (resolved.win as unknown as { MouseEvent?: typeof MouseEvent }).MouseEvent || MouseEvent;
                    resolved.target.dispatchEvent(
                      new MouseEvt('mousemove', {
                        bubbles: true,
                        view: resolved.win,
                        clientX: resolved.localX,
                        clientY: resolved.localY,
                      })
                    );
                  }
                  const appIconEl = getAppIconElement(resolved.target);
                  const prevAppIcon = hoveringAppIconRef.current;
                  if (appIconEl !== prevAppIcon) {
                    hoveringAppIconRef.current = appIconEl;
                    if (lastLaunchedIconRef.current && appIconEl !== lastLaunchedIconRef.current) {
                      lastLaunchedIconRef.current = null;
                    }
                    if (appIconEl) {
                      dwellAnchorRef.current = { x: nextX, y: nextY, startedAt: nowMs };
                      setDwellProgress(0);
                    }
                  }

                  const actionHit = Boolean(appIconEl) || isInteractiveElement(resolved.target, resolved.win);
                  hoveringActionRef.current = actionHit;
                  setIsHoveringInteractive(actionHit);
                  if (resolved.outerIframe?.title === 'We talks Chat') {
                    setHoverZoneLabel('WeTalks');
                  } else if (appIconEl && appIconEl !== lastLaunchedIconRef.current) {
                    setHoverZoneLabel(isJa ? '開く...' : 'Opening...');
                  } else {
                    setHoverZoneLabel(null);
                  }
                  const scroller = findScrollableAncestor(resolved.target, resolved.win);
                  if (scroller) {
                    lastScrollContainerRef.current = scroller;
                  }
                } else {
                  hoveringActionRef.current = false;
                  hoveringAppIconRef.current = null;
                  lastLaunchedIconRef.current = null;
                  setIsHoveringInteractive(false);
                  setHoverZoneLabel(null);
                }
              }

              // Mouth-open click trigger
              if (activeEngine === 'mediapipe' && mouthClickEnabledRef.current) {
                const isMouthOpen = jawOpenScore > MOUTH_OPEN_THRESHOLD;
                if (
                  isMouthOpen &&
                  !mouthWasOpenRef.current &&
                  nowMs - lastMouthClickAtRef.current > MOUTH_CLICK_COOLDOWN_MS
                ) {
                  lastMouthClickAtRef.current = nowMs;
                  lastDwellClickAtRef.current = nowMs;
                  setDwellProgress(0);
                  dwellAnchorRef.current = { x: nextX, y: nextY, startedAt: nowMs };
                  if (hoveringAppIconRef.current) {
                    lastLaunchedIconRef.current = hoveringAppIconRef.current;
                    setHoverZoneLabel(null);
                  }
                  triggerVirtualClick(nextX, nextY, clickModeRef.current);
                }
                mouthWasOpenRef.current = isMouthOpen;
              }

              // App-icon hover-open & actionable dwell click logic
              const activeAppIcon = hoveringAppIconRef.current;
              const alreadyLaunchedThisIcon = Boolean(
                activeAppIcon && activeAppIcon === lastLaunchedIconRef.current
              );
              const canAutoOpenAppIcon = Boolean(activeAppIcon && !alreadyLaunchedThisIcon);
              const shouldTrackDwell =
                !alreadyLaunchedThisIcon &&
                (canAutoOpenAppIcon || (dwellEnabledRef.current && hoveringActionRef.current));

              if (shouldTrackDwell) {
                const dwellDuration = canAutoOpenAppIcon ? APP_ICON_DWELL_MS : DWELL_DURATION_MS;
                const dwellCooldown = canAutoOpenAppIcon ? APP_ICON_COOLDOWN_MS : DWELL_COOLDOWN_MS;
                const dwellAnchor = dwellAnchorRef.current;
                const movedFromAnchor = Math.hypot(nextX - dwellAnchor.x, nextY - dwellAnchor.y);
                // Keep app-icon timer running steadily as long as pointer stays over the same app icon
                const shouldResetAnchor = canAutoOpenAppIcon
                  ? dwellAnchor.startedAt === 0
                  : movedFromAnchor > DWELL_RADIUS_PX || dwellAnchor.startedAt === 0;

                if (shouldResetAnchor) {
                  dwellAnchorRef.current = { x: nextX, y: nextY, startedAt: nowMs };
                  setDwellProgress(0);
                } else if (nowMs - lastDwellClickAtRef.current > dwellCooldown) {
                  const elapsed = nowMs - dwellAnchor.startedAt;
                  const ratio = Math.min(1, elapsed / dwellDuration);
                  setDwellProgress(ratio);
                  if (ratio >= 1) {
                    lastDwellClickAtRef.current = nowMs;
                    dwellAnchorRef.current = { x: nextX, y: nextY, startedAt: nowMs };
                    setDwellProgress(0);
                    if (canAutoOpenAppIcon && activeAppIcon) {
                      lastLaunchedIconRef.current = activeAppIcon;
                      setHoverZoneLabel(null);
                      const isDoubleLaunchIcon = Boolean(
                        activeAppIcon.closest('[id^="desktop-shortcut-"], [data-fm-item="true"]')
                      );
                      triggerVirtualClick(nextX, nextY, isDoubleLaunchIcon ? 'double' : 'single');
                    } else {
                      triggerVirtualClick(nextX, nextY, clickModeRef.current);
                    }
                  }
                } else {
                  setDwellProgress(0);
                }
              } else {
                dwellAnchorRef.current = { x: nextX, y: nextY, startedAt: nowMs };
                setDwellProgress(0);
              }
            } else {
              setDwellProgress(0);
            }
          } else {
            setDwellProgress(0);
          }
        }

        rafRef.current = requestAnimationFrame(loop);
      };

      rafRef.current = requestAnimationFrame(loop);
    };

    init();

    return () => {
      cancelled = true;
      console.error = origConsoleError;
      console.warn = origConsoleWarn;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (landmarkerRef.current) {
        try {
          landmarkerRef.current.close();
        } catch {}
        landmarkerRef.current = null;
      }
    };
  }, [isActive, detectFaceFallback, isJa, resolveDeepTarget, triggerVirtualClick]);

  if (!isActive) return null;

  const ringCircumference = 2 * Math.PI * 16;
  const ringOffset = ringCircumference * (1 - dwellProgress);

  return (
    <>
      {/* Full-screen Pointer Position Picker Overlay */}
      {isPickingPosition && (
        <div
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const normX = e.clientX / Math.max(1, window.innerWidth);
            const normY = e.clientY / Math.max(1, window.innerHeight);
            setPointerAnchor(normX, normY, true);
            setIsPickingPosition(false);
          }}
          className="fixed inset-0 z-[999995] bg-black/25 backdrop-blur-[1px] cursor-crosshair flex items-start justify-center pt-12 select-none"
          id="face-tracking-position-picker"
        >
          <div className="px-4 py-2.5 rounded-2xl bg-slate-950/92 border border-[#E95420]/70 text-white shadow-2xl flex items-center gap-3 text-xs font-semibold">
            <MapPin className="w-4 h-4 text-[#E95420] shrink-0" />
            <span>
              {isJa
                ? '画面の好きな場所をクリック / タップしてポインター位置を決定してください'
                : 'Click or tap anywhere on the screen to set the pointer position'}
            </span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setIsPickingPosition(false)}
              className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
            >
              {isJa ? 'キャンセル' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      {/* Virtual Face-Tracked Cursor Overlay */}
      {!cameraError && (
        <div
          style={{
            position: 'fixed',
            left: `${cursorPos.x}px`,
            top: `${cursorPos.y}px`,
            zIndex: 999999,
            transform: 'translate(-4px, -4px)',
          }}
          className="pointer-events-none select-none"
          aria-hidden="true"
        >
          {/* Dwell Click Circular Progress Ring */}
          <svg
            width="40"
            height="40"
            viewBox="0 0 40 40"
            className="absolute -left-[16px] -top-[16px]"
          >
            <circle
              cx="20"
              cy="20"
              r="16"
              fill="none"
              stroke={
                isHoveringInteractive
                  ? 'rgba(34,197,94,0.45)'
                  : faceDetected
                    ? 'rgba(233,84,32,0.22)'
                    : 'rgba(148,163,184,0.2)'
              }
              strokeWidth="2.5"
            />
            {dwellProgress > 0.04 && (
              <circle
                cx="20"
                cy="20"
                r="16"
                fill="none"
                stroke="#22c55e"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                transform="rotate(-90 20 20)"
              />
            )}
          </svg>

          {/* Crisp OS Mouse Pointer Arrow */}
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            className="drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]"
          >
            <path
              d="M4 2.5L4 20.5L9.2 15.6L12.6 22L15.4 20.6L12.1 14.3L19.2 14.3L4 2.5Z"
              fill={faceDetected ? '#ffffff' : '#94a3b8'}
              stroke={isHoveringInteractive ? '#22c55e' : faceDetected ? '#E95420' : '#334155'}
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
          </svg>

          {/* Subtle context pill when hovering WeTalks or paused */}
          {(hoverZoneLabel || isPaused) && (
            <span className="ml-5 -mt-1 inline-block px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-bold text-white whitespace-nowrap shadow">
              {isPaused ? (isJa ? '一時停止中' : 'Paused') : hoverZoneLabel}
            </span>
          )}
        </div>
      )}

      {/* Click Ripple Pulse */}
      {clickPulse && (
        <div
          key={clickPulse.key}
          style={{
            position: 'fixed',
            left: `${clickPulse.x}px`,
            top: `${clickPulse.y}px`,
            zIndex: 999998,
            transform: 'translate(-50%, -50%)',
          }}
          className="pointer-events-none w-9 h-9 rounded-full border-2 border-emerald-400 bg-emerald-400/20 animate-ping"
        />
      )}

      {/* Compact Draggable Tracking Control & Preview HUD */}
      <div
        ref={hudRef}
        onPointerDown={handleHudPointerDown}
        style={{
          position: 'fixed',
          left: `${hudPos.x}px`,
          top: `${hudPos.y}px`,
          zIndex: 99990,
        }}
        className={`w-64 rounded-2xl border shadow-2xl backdrop-blur-xl select-none overflow-hidden transition-shadow ${
          isUbuntuShell && isDarkTheme
            ? 'bg-[#1f1f1f]/92 border-white/15 text-zinc-100'
            : isUbuntuShell && !isDarkTheme
              ? 'bg-[#fafafa]/95 border-black/12 text-zinc-800'
              : 'bg-slate-900/92 border-slate-700 text-slate-100'
        }`}
        id="face-tracking-hud"
      >
        {/* Header (Drag Handle) */}
        <div className="px-3 py-2 flex items-center justify-between border-b border-white/10 cursor-grab active:cursor-grabbing touch-none">
          <div className="flex items-center gap-1.5 text-[11px] font-bold">
            <span
              className={`w-2 h-2 rounded-full ${
                cameraError
                  ? 'bg-red-500'
                  : isPaused
                    ? 'bg-sky-400'
                    : faceDetected
                      ? 'bg-emerald-400 animate-pulse'
                      : 'bg-amber-400'
              }`}
            />
            <span>{isJa ? 'フェイストラッキング' : 'Face Tracking'}</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIsPaused((v) => !v)}
              className="p-1 rounded hover:bg-white/10 opacity-80 hover:opacity-100 cursor-pointer"
              title={isPaused ? (isJa ? '追従を再開' : 'Resume') : (isJa ? 'ポインターを一時停止' : 'Pause Pointer')}
            >
              {isPaused ? <Play className="w-3 h-3 text-emerald-400" /> : <Pause className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={() => setIsMinimized((v) => !v)}
              className="p-1 rounded hover:bg-white/10 opacity-75 hover:opacity-100 cursor-pointer"
              title={isMinimized ? (isJa ? '展開' : 'Expand') : (isJa ? '最小化' : 'Minimize')}
            >
              {isMinimized ? <Maximize2 className="w-3 h-3" /> : <Minimize2 className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-red-500/20 text-red-400 cursor-pointer"
              title={isJa ? 'トラッキング終了' : 'Stop Tracking'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Camera Video Preview & Controls */}
        <div className={isMinimized ? 'hidden' : 'p-2.5 space-y-2'}>
          {cameraError ? (
            <div className="p-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-[11px] text-red-300 flex items-start gap-2 leading-relaxed">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{cameraError}</span>
            </div>
          ) : (
            <div className="relative rounded-xl overflow-hidden bg-black aspect-[4/3] border border-white/10">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="w-full h-full object-cover -scale-x-100 opacity-90"
              />
              {faceDot && (
                <div
                  style={{ left: `${faceDot.x}%`, top: `${faceDot.y}%` }}
                  className="absolute w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-400 border-2 border-white shadow-[0_0_8px_rgba(52,211,153,0.9)] pointer-events-none"
                />
              )}
              <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between text-[10px] font-semibold">
                <span className="px-1.5 py-0.5 rounded bg-black/65 text-white backdrop-blur-xs flex items-center gap-1">
                  <Camera className="w-2.5 h-2.5 text-emerald-400" />
                  {faceDetected
                    ? isJa
                      ? '顔認識中'
                      : 'Face Locked'
                    : isJa
                      ? '顔を探しています'
                      : 'Searching...'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-black/65 text-zinc-300 backdrop-blur-xs">
                  {engine === 'mediapipe' ? 'AI' : isJa ? '標準' : 'STD'}
                </span>
              </div>
            </div>
          )}

          {/* Pointer Position Picker & Center Reset */}
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setIsPickingPosition(true)}
              className="px-2 py-1.5 rounded-lg bg-[#E95420] hover:bg-[#d84a19] text-white font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
              title={isJa ? '画面をタップしてポインター位置を指定' : 'Pick pointer position on screen'}
            >
              <MapPin className="w-3 h-3 shrink-0" />
              <span>{isJa ? '位置を指定' : 'Set Point'}</span>
            </button>
            <button
              type="button"
              onClick={handleRecalibrate}
              className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 font-semibold flex items-center justify-center gap-1 cursor-pointer border border-white/10 transition-colors"
              title={isJa ? '画面中央にリセット' : 'Reset to center'}
            >
              <Crosshair className="w-3 h-3 shrink-0" />
              <span>{isJa ? '中央へ戻す' : 'Center'}</span>
            </button>
          </div>

          {/* Direct X / Y Pointer Anchor Position Sliders */}
          <div className="p-2 rounded-xl bg-black/15 border border-white/8 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold opacity-85">
              <span>{isJa ? '基準ポインター位置 (X / Y)' : 'Pointer Position (X / Y)'}</span>
              <span className="font-mono text-[9px]">
                {Math.round(anchorPos.x * 100)}%, {Math.round(anchorPos.y * 100)}%
              </span>
            </div>
            <div className="flex items-center gap-2 text-[10px]">
              <span className="w-3 font-mono opacity-70">X</span>
              <input
                type="range"
                min="5"
                max="95"
                step="1"
                value={Math.round(anchorPos.x * 100)}
                onChange={(e) => setPointerAnchor(parseInt(e.target.value, 10) / 100, anchorPosRef.current.y, false)}
                className="w-full accent-[#E95420] h-1.5 cursor-pointer"
              />
            </div>
            <div className="flex items-center gap-2 text-[10px]">
              <span className="w-3 font-mono opacity-70">Y</span>
              <input
                type="range"
                min="5"
                max="95"
                step="1"
                value={Math.round(anchorPos.y * 100)}
                onChange={(e) => setPointerAnchor(anchorPosRef.current.x, parseInt(e.target.value, 10) / 100, false)}
                className="w-full accent-[#E95420] h-1.5 cursor-pointer"
              />
            </div>
          </div>

          {/* Click Mode & Scroll Controls (Works inside WeTalks too!) */}
          <div className="grid grid-cols-3 gap-1 text-[10px]">
            <button
              type="button"
              onClick={() => setClickMode((m) => (m === 'single' ? 'double' : 'single'))}
              className={`px-1.5 py-1.5 rounded-lg font-semibold flex items-center justify-center gap-1 cursor-pointer border transition-colors ${
                clickMode === 'double'
                  ? 'bg-sky-600/80 border-sky-400/50 text-white'
                  : 'bg-white/8 border-white/10 hover:bg-white/15'
              }`}
              title={isJa ? 'クリック種別切替' : 'Toggle Single / Double Click'}
            >
              <MousePointerClick className="w-3 h-3 shrink-0" />
              <span>{clickMode === 'double' ? (isJa ? '2回' : '2x') : (isJa ? '1回' : '1x')}</span>
            </button>
            <button
              type="button"
              onClick={() => handleScrollTarget(-200)}
              className="px-1.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/16 border border-white/10 font-semibold flex items-center justify-center gap-0.5 cursor-pointer"
              title={isJa ? '上へスクロール' : 'Scroll Up'}
            >
              <ChevronUp className="w-3.5 h-3.5" />
              <span>{isJa ? '上' : 'Up'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleScrollTarget(200)}
              className="px-1.5 py-1.5 rounded-lg bg-white/8 hover:bg-white/16 border border-white/10 font-semibold flex items-center justify-center gap-0.5 cursor-pointer"
              title={isJa ? '下へスクロール' : 'Scroll Down'}
            >
              <ChevronDown className="w-3.5 h-3.5" />
              <span>{isJa ? '下' : 'Down'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[10px]">
            <button
              type="button"
              onClick={() => setDwellEnabled((v) => !v)}
              className={`px-2 py-1 rounded-lg border font-medium cursor-pointer transition-colors ${
                dwellEnabled
                  ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                  : 'bg-white/5 border-white/10 opacity-65'
              }`}
            >
              {isJa ? `静止クリック: ${dwellEnabled ? 'ON' : 'OFF'}` : `Dwell: ${dwellEnabled ? 'ON' : 'OFF'}`}
            </button>
            <button
              type="button"
              onClick={() => setMouthClickEnabled((v) => !v)}
              disabled={engine !== 'mediapipe'}
              className={`px-2 py-1 rounded-lg border font-medium cursor-pointer transition-colors flex items-center justify-center gap-1 disabled:opacity-40 ${
                mouthClickEnabled && engine === 'mediapipe'
                  ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                  : 'bg-white/5 border-white/10 opacity-65'
              }`}
              title={isJa ? '口を開けてクリック (AIモード時)' : 'Open mouth to click (AI mode)'}
            >
              <Smile className="w-3 h-3 shrink-0" />
              <span>{isJa ? `口クリック: ${mouthClickEnabled ? 'ON' : 'OFF'}` : `Mouth: ${mouthClickEnabled ? 'ON' : 'OFF'}`}</span>
            </button>
          </div>

          {/* Sensitivity Slider */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] opacity-80">
              <span>{isJa ? 'カーソル感度' : 'Sensitivity'}</span>
              <span className="font-mono">{sensitivity.toFixed(1)}x</span>
            </div>
            <input
              type="range"
              min="1.4"
              max="4.6"
              step="0.2"
              value={sensitivity}
              onChange={(e) => setSensitivity(parseFloat(e.target.value))}
              className="w-full accent-[#E95420] h-1.5 cursor-pointer"
            />
          </div>
        </div>
      </div>
    </>
  );
};
