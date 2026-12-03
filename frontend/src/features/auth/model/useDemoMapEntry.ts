import { useCallback, useEffect } from 'react';
import type { DemoStatus } from '@trasolve/shared';
import { withMobileLayout } from '@/shared/config/mobileLayout';
import { isDebugGuestMode } from './debugGuestMode';
import { isDemoModeRequested, withDemoRequest } from './demoRequest';

export function useDemoMapEntry(
  signedOut: boolean,
  status: DemoStatus | null,
  login: (
    returnTo: string,
    options: { requested: boolean; reset?: boolean },
  ) => Promise<void>,
) {
  const requested = isDemoModeRequested();
  const available = requested && status?.available === true;
  const enter = useCallback(() => {
    void login(window.location.pathname + window.location.search, {
      requested,
    });
  }, [login, requested]);

  useEffect(() => {
    if (!signedOut) {
      return;
    }
    if (available) {
      enter();
      return;
    }
    const landingPath = isDebugGuestMode(window.location.search)
      ? '/?debug=1'
      : '/';
    window.location.replace(withMobileLayout(withDemoRequest(landingPath)));
  }, [available, enter, signedOut]);

  return signedOut && available ? enter : undefined;
}
