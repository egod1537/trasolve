import { useCallback, useEffect, useState } from 'react';
import type { DemoStatus } from '@trasolve/shared';
import { withMobileLayout } from '@/shared/config/mobileLayout';
import { isDebugGuestMode } from './debugGuestMode';
import { isDemoModeRequested, withDemoRequest } from './demoRequest';
import type { CurrentUserState } from './useCurrentUser';

export function useDemoMapEntry(
  state: CurrentUserState,
  status: DemoStatus | null,
  login: (reset: boolean) => Promise<boolean>,
  reviewPreviousActivity: boolean,
) {
  const [reviewHistory, setReviewHistory] = useState<boolean | null>(null);
  const signedOut = state.status === 'signed-out';
  const user = state.status === 'signed-in' ? state.user : null;
  const activeDemo = user?.demo === true;
  const available =
    isDemoModeRequested() &&
    status?.available === true &&
    (signedOut || activeDemo || user?.loginProvider === 'local');
  const needsChoice =
    available &&
    (reviewHistory ?? (reviewPreviousActivity && status.hasPreviousActivity));
  // Changes made after entry should only affect the next visit.
  if (available && reviewHistory === null) {
    setReviewHistory(needsChoice);
  }
  const needsLogin = available && !activeDemo;

  const enter = useCallback(
    async (reset = false) => {
      if ((activeDemo && !reset) || (await login(reset))) {
        setReviewHistory(false);
      }
    },
    [activeDemo, login],
  );

  useEffect(() => {
    if (needsChoice) {
      return;
    }
    if (needsLogin) {
      void login(false);
    } else if (!available && signedOut) {
      goToLanding();
    }
  }, [available, login, needsChoice, needsLogin, signedOut]);

  return { needsChoice, needsLogin, enter, cancel: goToLanding };
}

function goToLanding(): void {
  const path = isDebugGuestMode(window.location.search) ? '/?debug=1' : '/';
  window.location.replace(withMobileLayout(withDemoRequest(path)));
}
