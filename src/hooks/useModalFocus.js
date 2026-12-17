import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'a[href]',
  'audio[controls]',
  'video[controls]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Modal keyboard behaviour: initial focus, Tab/Shift+Tab trapping, Escape
 * handling, scroll locking and focus restoration. The key listener lives on
 * `document` so Escape works even when focus never entered the dialog.
 */
export function useModalFocus(containerRef, {
  onEscape,
  initialFocusRef,
  lockScroll = true,
  active = true,
  paused = false,
} = {}) {
  const escapeRef = useRef(onEscape);
  const pausedRef = useRef(paused);

  useEffect(() => {
    escapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    if (!active) return undefined;

    const container = containerRef.current;
    const previousFocus = document.activeElement;
    const previousOverflow = lockScroll ? document.body.style.overflow : '';
    if (lockScroll) document.body.style.overflow = 'hidden';

    const target = initialFocusRef?.current || container;
    target?.focus?.({ preventScroll: true });

    const handleKeyDown = (event) => {
      if (pausedRef.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        escapeRef.current?.(event);
        return;
      }
      if (event.key !== 'Tab' || !container) return;

      const focusable = [...container.querySelectorAll(FOCUSABLE_SELECTOR)]
        .filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === container)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (lockScroll) document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, [active, containerRef, initialFocusRef, lockScroll]);
}
