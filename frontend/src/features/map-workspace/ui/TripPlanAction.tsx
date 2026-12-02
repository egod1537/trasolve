import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { NL, useL } from '@/shared/i18n';
import { Button } from '@/shared/ui/Button';
import { serializeTripCommandPlanState } from '../ai-command/TripCommandPlanFingerprint';
import { executePreparedTripCommandPlan } from '../ai-command/TripCommandPlanExecutor';
import { canRetryTripPlanLookup } from '../ai-command/TripCommandPlanError';
import type { TripCommandPlanParseResult } from '../ai-command/TripCommandPlanParser';
import {
  createTripPlanRecoveryReceipt,
  type TripPlanRecoveryReceipt,
} from '../ai-command/tripPlanRecoveryReceipt';
import { useTripState, useTripEditController } from '../hooks/useTrip';
import { TripPlanChanges } from './TripPlanChanges';
import { useTripPlanPreparation } from './useTripPlanPreparation';

export function TripPlanAction({
  parsed,
  requestContext,
  recordRecoveryReceipt,
  placeRequestIsCurrent,
  onApplied,
  onCancel,
}: {
  parsed: TripCommandPlanParseResult;
  requestContext: string | undefined;
  placeRequestIsCurrent: (requestId: string) => boolean;
  recordRecoveryReceipt: (receipt: TripPlanRecoveryReceipt | null) => void;
  onApplied: () => void;
  onCancel: () => void;
}) {
  const L = useL();
  const { trip, status, error: saveError } = useTripState();
  const controller = useTripEditController();
  const [preparationAttempt, setPreparationAttempt] = useState(0);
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
  const preparation = useTripPlanPreparation(
    parsed.success ? parsed.plan : undefined,
    trip,
    requestContext,
    placeRequestIsCurrent,
    preparationAttempt,
  );
  const choice = preparation?.choice;
  const refinementQuery =
    choice?.kind === 'refine' ? choice.query : choice?.refineQuery;
  const prepared = unconfirmed ? null : preparation?.prepared;
  const parseError = !parsed.success
    ? parsed.error.kind === 'unsupported_operation'
      ? L(
          'map:tripCommandPlanExecutor.prepareTripCommandPlan.message.containsUnsupportedTravelCommands',
        )
      : L(
          'map:tripCommandPlanExecutor.prepareTripCommandPlan.message.travelCommandPlanFormatIncorrect',
        )
    : undefined;
  const error = executionError ?? parseError ?? preparation?.error?.message;
  const failedOperation =
    parsed.success && preparation?.error?.stepId
      ? parsed.plan.operations.find(
          ({ stepId }) => stepId === preparation.error?.stepId,
        )
      : undefined;
  const failedPlace =
    failedOperation?.op === 'add_place' &&
    failedOperation.source.kind === 'search'
      ? failedOperation.source.name
      : undefined;
  const stale =
    prepared && serializeTripCommandPlanState(trip) !== prepared.baseState;
  const apply = async () => {
    if (
      applyingRef.current ||
      !prepared ||
      !preparation?.isCurrent?.() ||
      status !== 'ready' ||
      stale
    ) {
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
    <div
      className="trip-ai-plan"
      aria-busy={busy || (!prepared && !error && !choice)}
    >
      {!prepared && !error && !busy && !choice && (
        <p role="status">{L('common:routes.loadingLabel.pageLoading')}</p>
      )}
      {choice && (
        <fieldset className="trip-ai-place-choices">
          <legend>
            {choice.kind === 'refine'
              ? L('place:mapSearchToolbar.description.noSearchResults')
              : L('common:action.select')}
          </legend>
          <p>{choice.name}</p>
          {choice.kind !== 'refine' && (
            <ul>
              {choice.candidates.map((candidate) => (
                <li key={candidate.id}>
                  <button
                    type="button"
                    onClick={() => choice.select(candidate.id)}
                  >
                    {candidate.name}
                    {candidate.address && <small>{candidate.address}</small>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {refinementQuery !== undefined && (
            <form
              key={refinementQuery}
              onSubmit={(event) => {
                event.preventDefault();
                const query = String(
                  new FormData(event.currentTarget).get('query') ?? '',
                );
                choice.select(choice.kind === 'refine' ? query : { query });
              }}
            >
              <input
                name="query"
                aria-label={L('place:mapSearchToolbar.ariaLabel.searchPlace')}
                defaultValue={refinementQuery}
                minLength={2}
                maxLength={1024}
                required
              />
              <Button type="submit">
                {L('place:mapSearchToolbar.ariaLabel.search')}
              </Button>
            </form>
          )}
        </fieldset>
      )}
      {preparation?.error?.code === 'place_lookup_limit' && (
        <code>{NL('PLACE_LOOKUP_LIMIT')}</code>
      )}
      {preparation?.error?.code === 'lookup_rate_limited' && (
        <code>{NL('PLACES_RATE_LIMITED')}</code>
      )}
      {preparation?.error?.code === 'lookup_timeout' && (
        <code>{NL('PLACES_TIMEOUT')}</code>
      )}
      {preparation?.error?.code === 'lookup_network_error' && (
        <code>{NL('PLACES_NETWORK_ERROR')}</code>
      )}
      {preparation?.error?.code === 'lookup_provider_denied' && (
        <code>{NL('PLACES_PROVIDER_DENIED')}</code>
      )}
      {preparation?.error?.code === 'lookup_invalid_response' && (
        <code>{NL('PLACES_INVALID_RESPONSE')}</code>
      )}
      {preparation?.error?.code === 'stale_plan' && (
        <code>{NL('STALE_PLAN')}</code>
      )}
      {preparation?.error?.code === 'destination_required' && (
        <code>{NL('DESTINATION_REQUIRED')}</code>
      )}
      {preparation?.error?.code === 'destination_ambiguous' && (
        <code>{NL('DESTINATION_AMBIGUOUS')}</code>
      )}
      {preparation?.error?.code === 'destination_not_found' && (
        <code>{NL('DESTINATION_NOT_FOUND')}</code>
      )}
      {preparation?.error?.code === 'intent_conflict' && (
        <code>{NL('INTENT_CONFLICT')}</code>
      )}
      {prepared && <TripPlanChanges preview={prepared.preview} />}
      {busy && (
        <p role="status">{L('map:layerPanelHeader.saveLabel.text.saving')}</p>
      )}
      {!unconfirmed && (error || saveError) && (
        <div role="alert">
          <p>{saveError ?? error}</p>
          {!saveError && failedPlace && <small>{failedPlace}</small>}
        </div>
      )}
      <div className="trip-plan-actions">
        {!unconfirmed && canRetryTripPlanLookup(preparation?.error) && (
          <Button
            disabled={busy || status !== 'ready'}
            onClick={() => {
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
