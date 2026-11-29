import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Trip } from '@trasolve/shared';
import { ANALYTICS_SCREENS, ANALYTICS_TARGETS } from '@trasolve/shared';
import type { TripEditController } from '@/features/map-workspace/controller/TripEditController';
import { applyPersistedOptimization } from '../controller/applyPersistedOptimization';
import type {
  RouteComparisonData,
  RouteComparisonMode,
  RouteComparisonView,
} from '@/features/route-optimization';
import { useL } from '@/shared/i18n';
import { trackEvent } from '@/shared/analytics';
import { useOptimizationTutorialProgress } from './useOptimizationTutorialProgress';

export function useRouteComparison(
  trip: Trip,
  controller: TripEditController,
  onApplied: (dayId: string) => void,
) {
  const L = useL();
  const [data, setData] = useState<RouteComparisonData | null>(null);
  const [mode, setMode] = useState<RouteComparisonMode>('result');
  const [applying, setApplying] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const applyingRef = useRef(false);
  const pendingResult = useRef<RouteComparisonData | null>(null);
  const latestTrip = useRef(trip);
  const {
    sync: syncTutorial,
    resetResult: resetTutorialResult,
    complete: completeTutorial,
  } = useOptimizationTutorialProgress(data);
  useLayoutEffect(() => {
    latestTrip.current = trip;
  }, [trip]);
  const onCompare = useCallback(
    (next: RouteComparisonData | null) => {
      syncTutorial(next);
      setData(next);
      setMode(
        next?.live?.hasResult === false && !next.live.illustrative
          ? 'current'
          : 'result',
      );
      setConfirming(false);
      setError(null);
      if (!next || next.live) {
        return;
      }
      trackEvent({
        eventType: 'result_view',
        screen: ANALYTICS_SCREENS.routeResult,
        metadata: { source: 'route_optimization' },
      });
    },
    [syncTutorial],
  );
  const onExit = useCallback(() => {
    if (data?.live) {
      (data.live.onClose ?? data.live.onCancel)();
      return;
    }
    if (!applyingRef.current) {
      resetTutorialResult();
      setData(null);
      setConfirming(false);
      setError(null);
    }
  }, [data, resetTutorialResult]);
  const finishApply = useCallback(
    (dayId: string) => {
      onApplied(dayId);
      completeTutorial();
      setData(null);
      setConfirming(false);
    },
    [completeTutorial, onApplied],
  );
  const onApply = useCallback(async () => {
    if (!data || data.live || !confirming || applyingRef.current) {
      return;
    }
    const day = latestTrip.current.days.find((day) => day.id === data.day.id);
    if (!day || JSON.stringify(day) !== data.fingerprint) {
      setError(
        L(
          'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
        ),
      );
      return;
    }
    applyingRef.current = true;
    setApplying(true);
    setError(null);
    try {
      trackEvent({
        eventType: 'button_click',
        screen: ANALYTICS_SCREENS.routeResult,
        target: ANALYTICS_TARGETS.optimizeApply,
      });
      const result = await applyPersistedOptimization(
        controller,
        data.day.id,
        data.update,
        data.fingerprint,
      );
      if (result === 'committed') {
        finishApply(data.day.id);
      } else {
        if (result === 'unknown_commit') {
          pendingResult.current = data;
        }
        setError(
          result === 'conflict'
            ? L(
                'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
              )
            : L(
                'routeOptimization:routeOptimizationModal.text.failedApplyOptimizationResultsDay',
              ),
        );
      }
    } catch {
      setError(
        L(
          'routeOptimization:routeOptimizationModal.text.failedApplyOptimizationResultsDay',
        ),
      );
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  }, [controller, data, L, confirming, finishApply]);
  const verify = useCallback(async () => {
    if (applyingRef.current || !controller.hasUnknownCommit) {
      return;
    }
    applyingRef.current = true;
    setApplying(true);
    try {
      const outcome = await controller.reconcileUnknownCommit();
      if (!outcome) {
        return;
      }
      const applied =
        outcome === 'committed' && data && pendingResult.current === data;
      pendingResult.current = null;
      if (applied) {
        finishApply(data.day.id);
      } else {
        setError(null);
      }
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  }, [controller, data, finishApply]);
  const day = data
    ? trip.days.find((day) => day.id === data.day.id)
    : undefined;
  const view: RouteComparisonView | null = data
    ? {
        data,
        mode,
        applying,
        confirming,
        error,
        stale: !day || JSON.stringify(day) !== data.fingerprint,
        onModeChange: setMode,
        onExit,
        onApply: () => {
          if (!data.live && !applyingRef.current) {
            setConfirming(true);
          }
        },
        onConfirmApply: () => void onApply(),
        onVerify:
          !data.live && controller.hasUnknownCommit
            ? () => void verify()
            : undefined,
        onCancelApply: () => {
          if (!applyingRef.current) {
            setConfirming(false);
          }
        },
      }
    : null;
  return { view, onCompare };
}
