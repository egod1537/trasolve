import { withMobileLayout } from '@/shared/config/mobileLayout';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthUser, DemoStatus, GoogleOAuthResult } from '@trasolve/shared';
import { consumeGoogleOAuthResult } from '@/features/auth/api/googleOAuth';
import {
  fetchCurrentUser,
  loginAsDebugGuest,
  logout as requestLogout,
} from '@/features/auth/api/auth';
import { getExternalApiDisabledMessage } from '@/shared/api/externalApiDisabled';
import { useLoginDialog } from './loginDialogContext';
import {
  readLastLoginProvider,
  rememberLastLoginProvider,
} from './lastLoginProvider';
import { L } from '@/shared/i18n';
import { AUTH_SESSION_EVENT } from '@/shared/api/authEvents';
import { enterDemo, fetchDemoStatus } from '../api/demo';
import { isDemoModeRequested } from './demoRequest';

export type CurrentUserState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; user: AuthUser };

const oauthErrorMessages: Record<
  Extract<GoogleOAuthResult, { status: 'error' }>['error'],
  string
> = {
  get access_denied() {
    return L(
      'auth:useCurrentUser.oauthErrorMessages.text.googleSignHasBeenCanceled',
    );
  },
  get provider_error() {
    return L(
      'auth:useCurrentUser.oauthErrorMessages.text.googleWasUnableCompleteSignRequest',
    );
  },
  get invalid_callback() {
    return L(
      'auth:useCurrentUser.oauthErrorMessages.text.loginRequestHasExpiredInvalidTry',
    );
  },
  get token_exchange_failed() {
    return L(
      'auth:useCurrentUser.oauthErrorMessages.text.failedProcessVerificationCodeTryAgain',
    );
  },
  get userinfo_request_failed() {
    return L(
      'auth:useCurrentUser.oauthErrorMessages.text.failedRetrieveGoogleProfileInformation',
    );
  },
};

/**
 * Tracks the logged-in account for the current session, and finishes
 * the OAuth round trip (`?oauth=complete`) when this page is the one the
 * backend redirected back to after either login provider.
 */
export function useCurrentUser({ reportSessionFailure = false } = {}) {
  const openLoginDialog = useLoginDialog();
  const [state, setState] = useState<CurrentUserState>({ status: 'loading' });
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [demoStatus, setDemoStatus] = useState<DemoStatus | null>(null);
  const [demoEntryPending, setDemoEntryPending] = useState(false);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const demoEntryInFlight = useRef(false);
  const refreshRevision = useRef(0);

  const refresh = useCallback(async () => {
    const revision = ++refreshRevision.current;
    const demoRequest = fetchDemoStatus().catch(() => null);
    try {
      const user = await fetchCurrentUser();
      const demo = user ? undefined : await demoRequest;
      if (revision !== refreshRevision.current) {
        return;
      }
      if (reportSessionFailure && !user && !demo && isDemoModeRequested()) {
        setState({ status: 'loading' });
        setSessionUnavailable(true);
        return;
      }
      if (user && !readLastLoginProvider()) {
        rememberLastLoginProvider(user.loginProvider);
      }
      setState(user ? { status: 'signed-in', user } : { status: 'signed-out' });
      setSessionUnavailable(false);
      const resolvedDemo = demo === undefined ? await demoRequest : demo;
      if (revision === refreshRevision.current) {
        setDemoStatus(resolvedDemo);
      }
    } catch {
      if (revision !== refreshRevision.current) {
        return;
      }
      if (reportSessionFailure) {
        setSessionUnavailable(true);
      } else {
        setState((current) =>
          current.status === 'loading' ? { status: 'signed-out' } : current,
        );
      }
    }
  }, [reportSessionFailure]);

  const retrySession = useCallback(() => {
    setSessionUnavailable(false);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const reload = () => {
      void refresh();
    };
    window.addEventListener(AUTH_SESSION_EVENT, reload);
    window.addEventListener('online', reload);
    return () => {
      window.removeEventListener(AUTH_SESSION_EVENT, reload);
      window.removeEventListener('online', reload);
    };
  }, [refresh]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const justCompletedOAuth = params.get('oauth') === 'complete';
    let cancelled = false;

    void (async () => {
      if (justCompletedOAuth) {
        try {
          const result = await consumeGoogleOAuthResult();
          if (result.status === 'success') {
            rememberLastLoginProvider(
              result.provider ?? result.user.loginProvider,
            );
          } else if (result.status === 'error') {
            setAuthNotice(
              result.provider === 'ssu' && result.error !== 'invalid_callback'
                ? L('auth:useCurrentUser.text.failedLoadLoginResultsTryAgain')
                : oauthErrorMessages[result.error],
            );
          } else if (result.status === 'disabled') {
            setAuthNotice(
              getExternalApiDisabledMessage(
                result.provider === 'ssu' ? 'ssu-sso' : 'google-oauth',
              ),
            );
          } else if (result.status === 'unavailable') {
            setAuthNotice(
              result.provider === 'ssu'
                ? L('auth:useCurrentUser.text.failedLoadLoginResultsTryAgain')
                : L('auth:useCurrentUser.text.googleSignNotSetUpServer'),
            );
          } else if (result.status === 'missing') {
            setAuthNotice(
              L('auth:useCurrentUser.text.weCannotConfirmLoginResultsTry'),
            );
          }
        } catch {
          setAuthNotice(
            L('auth:useCurrentUser.text.failedLoadLoginResultsTryAgain'),
          );
        }

        params.delete('oauth');
        const nextSearch = params.toString();
        window.history.replaceState(
          null,
          '',
          window.location.pathname +
            (nextSearch ? `?${nextSearch}` : '') +
            window.location.hash,
        );
      }

      if (!cancelled) {
        await refresh();
      }
    })();

    return () => {
      cancelled = true;
      refreshRevision.current += 1;
    };
  }, [refresh]);

  const login = useCallback(
    (returnTo = window.location.pathname) => {
      setAuthNotice(null);
      openLoginDialog(withMobileLayout(returnTo));
    },
    [openLoginDialog],
  );

  const loginAsGuest = useCallback(
    async (returnTo = window.location.pathname) => {
      returnTo = withMobileLayout(returnTo);
      setAuthNotice(null);
      try {
        const user = await loginAsDebugGuest();
        setState({ status: 'signed-in', user });
        if (returnTo !== window.location.pathname + window.location.search) {
          window.location.assign(returnTo);
        }
      } catch {
        setState({ status: 'signed-out' });
        setAuthNotice(
          L('auth:useCurrentUser.text.failedLoadLoginResultsTryAgain'),
        );
      }
    },
    [],
  );

  const loginAsDemo = useCallback(
    async (
      returnTo = window.location.pathname,
      options: { requested: boolean; reset?: boolean },
    ) => {
      if (demoEntryInFlight.current) {
        return;
      }
      returnTo = withMobileLayout(returnTo);
      demoEntryInFlight.current = true;
      setDemoEntryPending(true);
      setAuthNotice(null);
      try {
        const result = await enterDemo(
          options.requested,
          options.reset === true,
        );
        setDemoStatus(result.status);
        setState({ status: 'signed-in', user: result.user });
        if (returnTo !== window.location.pathname + window.location.search) {
          window.location.assign(returnTo);
        }
      } catch {
        setState({ status: 'signed-out' });
        setAuthNotice(
          L('auth:useCurrentUser.text.failedLoadLoginResultsTryAgain'),
        );
      } finally {
        demoEntryInFlight.current = false;
        setDemoEntryPending(false);
      }
    },
    [],
  );

  const logout = useCallback(async () => {
    await requestLogout();
    setState({ status: 'signed-out' });
  }, []);

  return useMemo(
    () => ({
      state,
      demoStatus,
      demoEntryPending,
      login,
      loginAsGuest,
      loginAsDemo,
      logout,
      refresh,
      retrySession,
      sessionUnavailable,
      authNotice,
    }),
    [
      state,
      demoStatus,
      demoEntryPending,
      login,
      loginAsGuest,
      loginAsDemo,
      logout,
      refresh,
      retrySession,
      sessionUnavailable,
      authNotice,
    ],
  );
}
