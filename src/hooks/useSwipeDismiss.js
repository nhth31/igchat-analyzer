import { useCallback, useRef, useState } from 'react';

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Pure-DOM touch swipe hook for drawers (left), bottom sheets/lightboxes (down),
 * and horizontal photo navigation (left/right).
 */
export function useSwipeDismiss({
  direction = 'down',
  enabled = true,
  threshold = 72,
  scrollRef = null,
  onDismiss,
  onSwipeLeft,
  onSwipeRight,
} = {}) {
  const gestureRef = useRef(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const reset = useCallback(() => {
    gestureRef.current = null;
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
  }, []);

  const onTouchStart = useCallback((event) => {
    if (!enabled || event.touches.length !== 1) return;
    const touch = event.touches[0];
    gestureRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: Date.now(),
      axis: null,
      dx: 0,
      dy: 0,
      blocked: false,
    };
  }, [enabled]);

  const onTouchMove = useCallback((event) => {
    const state = gestureRef.current;
    if (!enabled || !state || state.blocked || event.touches.length !== 1) return;

    const touch = event.touches[0];
    const dx = touch.clientX - state.startX;
    const dy = touch.clientY - state.startY;
    state.dx = dx;
    state.dy = dy;

    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (!state.axis) {
      if (absX < 8 && absY < 8) return;

      if (direction === 'left') {
        if (dx < 0 && absX > absY * 1.2) {
          state.axis = 'x-left';
        } else {
          state.blocked = true;
          return;
        }
      } else if ((onSwipeLeft || onSwipeRight) && absX > absY * 1.25) {
        state.axis = 'x-nav';
      } else if (dy > 0 && absY > absX * 1.2) {
        if (scrollRef?.current && scrollRef.current.scrollTop > 0) {
          state.blocked = true;
          return;
        }
        state.axis = 'y-down';
      } else {
        state.blocked = true;
        return;
      }
      setIsDragging(true);
    }

    if (prefersReducedMotion()) return;

    if (state.axis === 'x-left') {
      setDragOffset({ x: Math.min(0, dx), y: 0 });
    } else if (state.axis === 'y-down') {
      setDragOffset({ x: 0, y: Math.max(0, dy) });
    } else if (state.axis === 'x-nav') {
      setDragOffset({ x: dx * 0.45, y: 0 });
    }
  }, [direction, enabled, onSwipeLeft, onSwipeRight, scrollRef]);

  const onTouchEnd = useCallback(() => {
    const state = gestureRef.current;
    if (!state) return;

    const elapsed = Math.max(1, Date.now() - state.startTime);
    const { axis, dx, dy } = state;
    reset();

    if (!enabled || state.blocked || !axis) return;

    if (axis === 'x-left') {
      const velocity = dx / elapsed;
      if (dx <= -threshold || velocity < -0.45) {
        onDismiss?.();
      }
      return;
    }

    if (axis === 'y-down') {
      const velocity = dy / elapsed;
      if (dy >= threshold || velocity > 0.45) {
        onDismiss?.();
      }
      return;
    }

    if (axis === 'x-nav') {
      const velocity = dx / elapsed;
      if (dx <= -56 || velocity < -0.4) {
        onSwipeLeft?.();
      } else if (dx >= 56 || velocity > 0.4) {
        onSwipeRight?.();
      }
    }
  }, [enabled, onDismiss, onSwipeLeft, onSwipeRight, reset, threshold]);

  const dragStyle = isDragging && !prefersReducedMotion() && (dragOffset.x !== 0 || dragOffset.y !== 0)
    ? {
      transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
      transition: 'none',
    }
    : undefined;

  return {
    handlers: enabled
      ? {
        onTouchStart,
        onTouchMove,
        onTouchEnd,
        onTouchCancel: reset,
      }
      : {},
    dragStyle,
    isDragging,
  };
}
