import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { ANALYTICS_SCREENS, type SharedTrip } from '@trasolve/shared';
import { useCurrentUser, withDemoRequest } from '@/features/auth';
import { buildMapWorkspaceTripPath } from '@/features/map-workspace';
import { trackEvent } from '@/shared/analytics';
import {
  copySharedTrip,
  getSharedTrip,
  TripSharingApiError,
} from '@/shared/api/tripSharing';
import { useBackForwardCache } from '@/shared/hooks/useBackForwardCache';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; sharedTrip: SharedTrip }
  | { status: 'error'; retryable: boolean };

type CopyState = 'idle' | 'copying' | 'error';

export function usePublicShare(token: string | null) {
  const [loadState, setLoadState] = useState<LoadState>(() =>
    token ? { status: 'loading' } : { status: 'error', retryable: false },
  );
  const shareRequest = useRef<AbortController | null>(null);
  const { resetCopy, ...copy } = useSharedTripCopy(token);

  const loadShare = useCallback(() => {
    if (!token) {
      return;
    }
    shareRequest.current?.abort();
    const controller = new AbortController();
    shareRequest.current = controller;
    void getSharedTrip(token, controller.signal).then(
      (sharedTrip) => {
        if (!controller.signal.aborted) {
          trackShareView(sharedTrip);
          setLoadState({ status: 'ready', sharedTrip });
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setLoadState({
            status: 'error',
            retryable: !(
              cause instanceof TripSharingApiError && cause.status === 404
            ),
          });
        }
      },
    );
  }, [token]);

  useEffect(() => {
    loadShare();
    return () => shareRequest.current?.abort();
  }, [loadShare]);

  useBackForwardCache(() => {
    shareRequest.current?.abort();
    resetCopy();
    if (token) {
      setLoadState({ status: 'loading' });
    }
  }, loadShare);

  const retryShareLoad = () => {
    setLoadState({ status: 'loading' });
    loadShare();
  };

  return { loadState, retryShareLoad, ...copy };
}

function useSharedTripCopy(token: string | null) {
  const { state: authState, login, authNotice } = useCurrentUser();
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const copyRequest = useRef<AbortController | null>(null);
  const abortCopy = useCallback(() => {
    copyRequest.current?.abort();
    copyRequest.current = null;
  }, []);
  useEffect(() => abortCopy, [abortCopy]);

  const handleCopy = async () => {
    if (!token || authState.status === 'loading' || copyRequest.current) {
      return;
    }
    const returnTo = window.location.pathname + window.location.search;
    if (authState.status === 'signed-out') {
      login(returnTo);
      return;
    }

    const controller = new AbortController();
    const userId = authState.user.id;
    let key: string | undefined;
    copyRequest.current = controller;
    setCopyState('copying');
    try {
      key = getCopyAttemptKey(userId);
      const { tripId } = await copySharedTrip(token, key, controller.signal);
      if (!controller.signal.aborted) {
        clearCopyAttempt(userId, key);
        window.location.assign(
          withDemoRequest(buildMapWorkspaceTripPath(tripId)),
        );
      }
    } catch (cause) {
      if (controller.signal.aborted) {
        return;
      }
      if (
        key &&
        cause instanceof TripSharingApiError &&
        cause.status === 409 &&
        cause.code === 'TRIP_SHARE_COPY_CONFLICT'
      ) {
        clearCopyAttempt(userId, key);
      }
      if (cause instanceof TripSharingApiError && cause.status === 401) {
        setCopyState('idle');
        login(returnTo);
      } else {
        setCopyState('error');
      }
    } finally {
      if (copyRequest.current === controller) {
        copyRequest.current = null;
      }
    }
  };

  const resetCopy = () => {
    abortCopy();
    setCopyState('idle');
  };

  return { copyState, authState, authNotice, handleCopy, resetCopy };
}

const copyAttemptStateKey = 'trasolveShareCopyAttempt';
const copyAttemptSchema = z.object({ userId: z.string(), key: z.uuidv4() });

function readHistoryState(): Record<string, unknown> {
  const state: unknown = window.history.state;
  return state && typeof state === 'object' ? { ...state } : {};
}

function getCopyAttemptKey(userId: string): string {
  const state = readHistoryState();
  const previous = copyAttemptSchema.safeParse(state[copyAttemptStateKey]);
  if (previous.success && previous.data.userId === userId) {
    return previous.data.key;
  }
  const key = crypto.randomUUID();
  // Keep the attempt with this history entry so a reload can retry it.
  state[copyAttemptStateKey] = { userId, key };
  window.history.replaceState(state, '');
  return key;
}

function clearCopyAttempt(userId: string, key: string): void {
  const state = readHistoryState();
  const previous = copyAttemptSchema.safeParse(state[copyAttemptStateKey]);
  if (
    !previous.success ||
    previous.data.userId !== userId ||
    previous.data.key !== key
  ) {
    return;
  }
  delete state[copyAttemptStateKey];
  window.history.replaceState(state, '');
}

const trackedShareViews = new Set<string>();

function trackShareView({ attribution }: SharedTrip): void {
  const { shareId, viewerType } = attribution;
  if (trackedShareViews.has(shareId)) {
    return;
  }
  trackedShareViews.add(shareId);
  trackEvent({
    eventType: 'shared_trip_view',
    screen: ANALYTICS_SCREENS.sharedTripViewer,
    metadata: { shareId, viewerType },
  });
}
