import React, { useEffect, useRef, useCallback } from 'react';

export function clampMenuPosition(
  x: number,
  y: number,
  menuWidth = 220,
  menuHeight = 280,
  margin = 8
): { x: number; y: number } {
  if (typeof window === 'undefined') {
    return { x, y };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return {
    x: Math.max(margin, Math.min(x, Math.max(margin, vw - menuWidth - margin))),
    y: Math.max(margin, Math.min(y, Math.max(margin, vh - menuHeight - margin))),
  };
}

interface UseTouchLongPressOptions<T extends HTMLElement = HTMLElement> {
  onLongPress: (clientX: number, clientY: number, event: React.PointerEvent<T>) => void;
  delay?: number;
  moveThreshold?: number;
  stopPropagation?: boolean;
}

export function useTouchLongPress<T extends HTMLElement = HTMLElement>({
  onLongPress,
  delay = 480,
  moveThreshold = 12,
  stopPropagation = false,
}: UseTouchLongPressOptions<T>) {
  const onLongPressRef = useRef(onLongPress);
  onLongPressRef.current = onLongPress;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const activePointerIdRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const suppressClickUntilRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<T>) => {
      if (e.pointerType === 'mouse') return;
      if (stopPropagation) {
        e.stopPropagation();
      }
      clearTimer();
      const clientX = e.clientX;
      const clientY = e.clientY;
      startPosRef.current = { x: clientX, y: clientY };
      activePointerIdRef.current = e.pointerId;
      longPressFiredRef.current = false;

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        longPressFiredRef.current = true;
        suppressClickUntilRef.current = Date.now() + 900;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(35);
          } catch {
            // Ignore vibration failures
          }
        }
        onLongPressRef.current(clientX, clientY, e);
      }, delay);
    },
    [clearTimer, delay, stopPropagation]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<T>) => {
      if (e.pointerType === 'mouse') return;
      if (activePointerIdRef.current !== e.pointerId || timerRef.current === null) return;
      const dx = e.clientX - startPosRef.current.x;
      const dy = e.clientY - startPosRef.current.y;
      if (Math.hypot(dx, dy) > moveThreshold) {
        clearTimer();
      }
    },
    [clearTimer, moveThreshold]
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent<T>) => {
      if (e.pointerType === 'mouse') return;
      if (activePointerIdRef.current !== e.pointerId) return;
      clearTimer();
      if (longPressFiredRef.current) {
        suppressClickUntilRef.current = Date.now() + 450;
        longPressFiredRef.current = false;
      }
      activePointerIdRef.current = null;
    },
    [clearTimer]
  );

  const onPointerCancel = useCallback(
    (e: React.PointerEvent<T>) => {
      if (activePointerIdRef.current !== e.pointerId && e.pointerType !== 'mouse') return;
      clearTimer();
      longPressFiredRef.current = false;
      activePointerIdRef.current = null;
    },
    [clearTimer]
  );

  const shouldSuppressClick = useCallback(() => {
    return longPressFiredRef.current || Date.now() < suppressClickUntilRef.current;
  }, []);

  const cancelPending = useCallback(() => {
    clearTimer();
    longPressFiredRef.current = false;
    activePointerIdRef.current = null;
  }, [clearTimer]);

  return {
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
    shouldSuppressClick,
    cancelPending,
  };
}
