import { useId, useRef } from 'react';
import { useDeletionConfirmation } from '@/shared/hooks/useDeletionConfirmation';
import type { DeletionOutcome } from '@/shared/types/deletionOutcome';
import { useL } from '@/shared/i18n';
import { Dialog } from '@/shared/ui/Dialog';
import { Button } from '@/shared/ui/Button';

type Props = {
  day: { id: string; title: string };
  onRemove: (dayId: string) => Promise<DeletionOutcome>;
  onClose: () => void;
  onRemoved: () => void;
};

export function DayDeleteDialog({ day, onRemove, onClose, onRemoved }: Props) {
  const L = useL();
  const titleId = useId();
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const deletion = useDeletionConfirmation(() => onRemove(day.id), onRemoved);
  const verifying = deletion.status === 'unknown_commit';
  const conflict = deletion.status === 'conflict';
  const error = conflict
    ? L(
        'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
      )
    : L('map:tripEditController.runSave.error.failedSaveTrip');
  const close = () => {
    if (!deletion.busy) {
      onClose();
    }
  };

  return (
    <Dialog
      className="trip-day-delete-dialog"
      role="alertdialog"
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusRef={cancelRef}
      busy={deletion.busy}
      onClose={close}
    >
      <h2 id={titleId}>
        {L('place:placeDeleteConfirmCard.text.youSureYouWantDeleteIt')}
      </h2>
      <p id={descriptionId}>
        {L(
          'place:placeDeleteConfirmCard.text.willBeRemovedFromCurrentSchedule',
          { placeName: day.title },
        )}
      </p>
      {deletion.status !== 'idle' && !deletion.busy && (
        <p role="alert">{error}</p>
      )}
      <div className="trip-day-delete-actions">
        <Button ref={cancelRef} disabled={deletion.busy} onClick={close}>
          {L('common:action.cancel')}
        </Button>
        <Button
          variant={verifying ? 'primary' : 'danger'}
          disabled={conflict}
          loading={deletion.busy}
          onClick={() => void deletion.submit()}
        >
          {verifying ? L('common:action.refresh') : L('common:action.delete')}
        </Button>
      </div>
    </Dialog>
  );
}
