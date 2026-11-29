import { useEffect, useRef, useState } from 'react';
import {
  useEditTripSession,
  useTripState,
} from '@/features/map-workspace/hooks/useTrip';
import { Button } from '@/shared/ui/Button';
import { LoadingSpinner } from '@/shared/ui/LoadingSpinner';
import { getLanguage, useL, L } from '@/shared/i18n';

function formatSavedAt(value: string): { label: string; title: string } {
  const savedAt = new Date(value);
  if (Number.isNaN(savedAt.getTime())) {
    return {
      label: L('map:layerPanelHeader.formatSavedAt.label.saved'),
      title: value,
    };
  }

  const now = new Date();
  const sameDay =
    savedAt.getFullYear() === now.getFullYear() &&
    savedAt.getMonth() === now.getMonth() &&
    savedAt.getDate() === now.getDate();
  const time = `${String(savedAt.getHours()).padStart(2, '0')}:${String(
    savedAt.getMinutes(),
  ).padStart(2, '0')}`;
  const date = `${savedAt.getMonth() + 1}/${savedAt.getDate()}`;

  return {
    label: L('map:layerPanelHeader.formatSavedAt.label.lastSaved', {
      value: sameDay
        ? time
        : L('map:layerPanelHeader.formatSavedAt.label.message', {
            date: date,
            time: time,
          }),
    }),
    title: new Intl.DateTimeFormat(getLanguage(), {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(savedAt),
  };
}

export function TripSaveStatus() {
  const { trip, status: saveStatus, error } = useTripState();
  const { controller, onSelectTrip } = useEditTripSession();
  const L = useL();
  const copyRequest = useRef<AbortController | null>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'saving' | 'error'>(
    'idle',
  );
  const [verifying, setVerifying] = useState(false);
  useEffect(() => () => copyRequest.current?.abort(), []);

  const saveCopy = async () => {
    if (copyRequest.current) {
      return;
    }
    const abort = new AbortController();
    copyRequest.current = abort;
    setCopyStatus('saving');
    try {
      const copy = await controller.saveConflictCopy(abort.signal);
      if (copy && !abort.signal.aborted) {
        onSelectTrip(copy);
      }
    } catch {
      if (!abort.signal.aborted) {
        setCopyStatus('error');
      }
    } finally {
      copyRequest.current = null;
    }
  };

  const saved = formatSavedAt(trip.updatedAt);
  const conflicted = saveStatus === 'conflict';
  const saveError = saveStatus === 'error' || conflicted;
  const unconfirmed = controller.hasUnknownCommit;
  const copyError =
    copyStatus === 'error' ? L('trip:publicSharePage.error.copyFailed') : null;
  const canRetry =
    saveStatus === 'error' &&
    controller.hasUnconfirmedChanges &&
    !unconfirmed;
  const verify = async () => {
    setVerifying(true);
    try {
      await controller.reconcileUnknownCommit();
    } finally {
      setVerifying(false);
    }
  };
  const saveLabel =
    saveStatus === 'saving'
      ? L('map:layerPanelHeader.saveLabel.text.saving')
      : unconfirmed
        ? L('map:tripRecovery.status.unconfirmed')
        : saveError
          ? L('map:layerPanelHeader.saveLabel.text.saveFailed')
          : saveStatus === 'dirty'
            ? L('map:layerPanelHeader.saveLabel.text.waitingSave')
            : saved.label;
  return (
    <div
      className={`trip-last-saved is-${saveStatus}`}
      title={
        saveStatus === 'ready' ? saved.title : (copyError ?? error ?? undefined)
      }
    >
      {(saveStatus === 'dirty' || saveStatus === 'saving') && (
        <span
          className={`trip-save-status-spinner${saveStatus === 'dirty' ? ' is-dirty' : ''}`}
          aria-hidden="true"
        >
          <LoadingSpinner size="sm" />
        </span>
      )}
      <span
        className={saveStatus === 'dirty' ? 'sr-only' : 'trip-last-saved-label'}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {copyError ?? saveLabel}
      </span>
      {canRetry && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void controller.save()}
        >
          {L('common:action.retry')}
        </Button>
      )}
      {unconfirmed && (
        <Button
          variant="ghost"
          size="sm"
          loading={verifying}
          onClick={() => void verify()}
        >
          {L('common:action.refresh')}
        </Button>
      )}
      {conflicted && (
        <Button
          variant="ghost"
          size="sm"
          disabled={copyStatus === 'saving'}
          onClick={() => void saveCopy()}
        >
          {copyStatus === 'saving'
            ? L('map:layerPanelHeader.saveLabel.text.saving')
            : L('trip:publicSharePage.action.copyToMyMap')}
        </Button>
      )}
    </div>
  );
}
