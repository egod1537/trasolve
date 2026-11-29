import { useEffect, useEffectEvent } from 'react';
import { flushSync } from 'react-dom';

export function useBackForwardCache(
  onSuspend: () => void,
  onRestore: () => void,
): void {
  const suspend = useEffectEvent(onSuspend);
  const restore = useEffectEvent(onRestore);

  useEffect(() => {
    const hide = (event: PageTransitionEvent) => {
      if (event.persisted) {
        // Commit the safe screen before the browser freezes the document.
        flushSync(() => suspend());
      }
    };
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) {
        restore();
      }
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    };
  }, []);
}
