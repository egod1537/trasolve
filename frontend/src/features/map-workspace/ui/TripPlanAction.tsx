import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { isDebugMode } from '@/shared/config/debugMode';
import { useL } from '@/shared/i18n';
import { Button } from '@/shared/ui/Button';
import type { TripPlanDiagnostic } from '../ai-command/TripCommandPlanDiagnostics';
import { readRequestUserText } from '../ai-command/TripCommandPlanDestination';
import { serializeTripCommandPlanState } from '../ai-command/TripCommandPlanFingerprint';
import {
  prepareTripCommandPlan,
  executePreparedTripCommandPlan,
  type PreparedTripCommandPlan,
} from '../ai-command/TripCommandPlanExecutor';
import { parseTripCommandPlanText } from '../ai-command/TripCommandPlanParser';
import {
  createTripPlanRecoveryReceipt,
  type TripPlanRecoveryReceipt,
} from '../ai-command/tripPlanRecoveryReceipt';
import { useTripState, useTripEditController } from '../hooks/useTrip';
import { TripPlanChanges } from './TripPlanChanges';

export function TripPlanAction({
  content,
  requestContext,
  recordRecoveryReceipt,
  onApplied,
  onCancel,
}: {
  content: string;
  requestContext: string | undefined;
  recordRecoveryReceipt: (receipt: TripPlanRecoveryReceipt | null) => void;
  onApplied: () => void;
  onCancel: () => void;
}) {
  const L = useL();
  const { trip, status, error: saveError } = useTripState();
  const controller = useTripEditController();
  const parsed = useMemo(() => {
    const result = parseTripCommandPlanText(content);
    if (!result.success) {
      // Ordinary conversational answers do not create an actionable plan.
      if (result.error.kind === 'json_parse') {
        return null;
      }
      return {
        error: L(
          'map:tripCommandPlanExecutor.prepareTripCommandPlan.message.travelCommandPlanFormatIncorrect',
        ),
      };
    }
    return { plan: result.plan };
  }, [L, content]);
  const [preparation, setPreparation] = useState<{
    parsed: typeof parsed;
    trip: typeof trip;
    prepared?: PreparedTripCommandPlan;
    error?: string;
    retryable?: boolean;
  } | null>(null);
  const [preparationAttempt, setPreparationAttempt] = useState(0);
  const selectedPlaceIds = useMemo(
    () => readSelectionContext(requestContext),
    [requestContext],
  );
  const userRequest = readRequestUserText(requestContext);
  const [busy, setBusy] = useState(false);
  const [awaitingRecovery, setAwaitingRecovery] = useState(false);
  const applyingRef = useRef(false);
  const [executionError, setExecutionError] = useState<string | null>(null);
  // Owned by the controller so it survives card close/reopen and re-renders.
  const unconfirmed =
    useSyncExternalStore(
      controller.subscribeRecovery,
      controller.getRecoverySnapshot,
      controller.getRecoverySnapshot,
    ) === 'unknown_commit';
  const wasUnconfirmedRef = useRef(unconfirmed);
  useEffect(() => {
    // The recovery notice owns the error while unconfirmed; once resolved, an
    // error recorded before it no longer describes the Trip.
    if (wasUnconfirmedRef.current && !unconfirmed) {
      setExecutionError(null);
    }
    wasUnconfirmedRef.current = unconfirmed;
  }, [unconfirmed]);
  const currentPreparation =
    preparation?.parsed === parsed && preparation.trip === trip
      ? preparation
      : null;
  const prepared = unconfirmed ? null : currentPreparation?.prepared;
  const error = executionError ?? parsed?.error ?? currentPreparation?.error;
  useEffect(() => {
    // Re-run when busy flips back: a failed Apply replaces the Trip while it
    // is still busy, and its Preview must then be regenerated.
    if (busy || applyingRef.current || !parsed?.plan) {
      return;
    }
    const abort = new AbortController();
    const debugDiagnostics =
      import.meta.env.DEV && isDebugMode(window.location.search);
    const attemptId = debugDiagnostics ? crypto.randomUUID() : undefined;
    let diagnosticCount = 0;
    const onDiagnostic = debugDiagnostics
      ? (event: TripPlanDiagnostic) => {
          if (!abort.signal.aborted && diagnosticCount++ < 64) {
            console.debug('trip_plan_prepare', { attemptId, ...event });
          }
        }
      : undefined;
    void prepareTripCommandPlan(parsed.plan, trip, {
      signal: abort.signal,
      selectedPlaceIds,
      userRequest,
      onDiagnostic,
    })
      .then((result) => {
        if (abort.signal.aborted) {
          return;
        }
        setPreparation({
          parsed,
          trip,
          ...(result.success
            ? { prepared: result.prepared }
            : {
                error: result.error.message,
                retryable: result.error.code === 'lookup_unavailable',
              }),
        });
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setPreparation({
            parsed,
            trip,
            error: L(
              'map:tripCommandPlanExecutor.prepareTripCommandPlan.message.travelCommandPlanFormatIncorrect',
            ),
          });
        }
      });
    return () => abort.abort();
  }, [
    L,
    busy,
    parsed,
    preparationAttempt,
    selectedPlaceIds,
    trip,
    userRequest,
  ]);
  const stale =
    prepared && serializeTripCommandPlanState(trip) !== prepared.baseState;
  const apply = async () => {
    if (applyingRef.current || !prepared || status !== 'ready' || stale) {
      return;
    }
    applyingRef.current = true;
    setBusy(true);
    setExecutionError(null);
    try {
      const result = await executePreparedTripCommandPlan(
        prepared,
        trip,
        controller,
        {
          persist: true,
          beforeSave: async (before, staged, signal) => {
            const receipt = await createTripPlanRecoveryReceipt(
              before,
              staged,
            ).catch(() => null);
            if (receipt && !signal.aborted) {
              recordRecoveryReceipt(receipt);
            }
          },
          onRecovered: (outcome) => {
            setAwaitingRecovery(false);
            if (outcome === 'committed') {
              onApplied();
            } else {
              recordRecoveryReceipt(null);
            }
          },
        },
      );
      if (result.success) {
        onApplied();
      } else {
        setAwaitingRecovery(result.outcome === 'unknown_commit');
        if (result.outcome !== 'unknown_commit') {
          recordRecoveryReceipt(null);
        }
        setExecutionError(result.error.message);
      }
    } catch {
      recordRecoveryReceipt(null);
      setExecutionError(
        L(
          'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.preparedTravelCommandCannotBeSafely',
        ),
      );
    } finally {
      applyingRef.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="trip-ai-plan" aria-busy={busy || (!prepared && !error)}>
      {!prepared && !error && !busy && (
        <p role="status">{L('common:routes.loadingLabel.pageLoading')}</p>
      )}
      {prepared && <TripPlanChanges preview={prepared.preview} />}
      {busy && (
        <p role="status">{L('map:layerPanelHeader.saveLabel.text.saving')}</p>
      )}
      {!unconfirmed && (error || saveError) && (
        <p role="alert">{saveError ?? error}</p>
      )}
      <div className="trip-plan-actions">
        {!unconfirmed && currentPreparation?.retryable && (
          <Button
            disabled={busy || status !== 'ready'}
            onClick={() => {
              setPreparation(null);
              setPreparationAttempt((current) => current + 1);
            }}
          >
            {L('common:action.retry')}
          </Button>
        )}
        <Button
          variant="primary"
          disabled={busy || !prepared || !!stale || status !== 'ready'}
          onClick={() => void apply()}
        >
          {L('common:action.apply')}
        </Button>
        <Button disabled={busy || awaitingRecovery} onClick={onCancel}>
          {L('common:action.cancel')}
        </Button>
      </div>
    </div>
  );
}

const SELECTION_CONTEXT_VERSION = 1;

/**
 * Selection ordinals in a Plan refer to the selection sent with its own
 * request. A missing or malformed context (for example a chat stored before the
 * context was recorded) yields an empty selection, so selection references are
 * rejected instead of being resolved against whatever is selected now.
 */
function readSelectionContext(context: string | undefined): readonly string[] {
  if (context === undefined) {
    return [];
  }
  try {
    const value: unknown = JSON.parse(context);
    if (
      value !== null &&
      typeof value === 'object' &&
      (value as { version?: unknown }).version === SELECTION_CONTEXT_VERSION
    ) {
      const ids = (value as { selectedPlaceIds?: unknown }).selectedPlaceIds;
      if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) {
        return ids as string[];
      }
    }
  } catch {
    // Fall through: unverifiable context is treated as no selection.
  }
  return [];
}
