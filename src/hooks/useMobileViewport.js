import { useEffect, useState } from 'react';

export const MOBILE_BREAKPOINT_QUERY = '(max-width: 768px)';
export const COARSE_POINTER_QUERY = '(pointer: coarse)';

function readMediaMatch(query, defaultValue) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return defaultValue;
  }
  return window.matchMedia(query).matches;
}

/**
 * Subscribe to a CSS media query safely in both browser and Node SSR environments.
 */
export function useMediaQuery(query, defaultValue = false) {
  const [matches, setMatches] = useState(() => readMediaMatch(query, defaultValue));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();

    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update);
      return () => media.removeEventListener('change', update);
    }
    if (typeof media.addListener === 'function') {
      media.addListener(update);
      return () => media.removeListener(update);
    }
    return undefined;
  }, [query]);

  return matches;
}

/**
 * True when viewport width is <= 768px.
 */
export function useIsMobile() {
  return useMediaQuery(MOBILE_BREAKPOINT_QUERY, false);
}

/**
 * True when the primary input device is a coarse pointer (touchscreen).
 */
export function useIsCoarsePointer() {
  return useMediaQuery(COARSE_POINTER_QUERY, false);
}
