import { useState, type FormEvent } from 'react';
import { TRIP_PLACE_MAX_DURATION_MINUTES } from '@trasolve/shared';
import { useL } from '@/shared/i18n';
import { Button } from '@/shared/ui/Button';

type Props = {
  time: string;
  duration: number;
  disabled: boolean;
  onSave: (time: string, duration: number) => Promise<boolean>;
};

export function VisitTimeFields({ time, duration, disabled, onSave }: Props) {
  const L = useL();
  const [draftTime, setDraftTime] = useState(time);
  const [draftDuration, setDraftDuration] = useState(String(duration));
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const locked = disabled || submitting;
  const minutes = Number(draftDuration);
  const changed = draftTime !== time || minutes !== duration;

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (locked || !changed || !draftTime || !draftDuration) {
      return;
    }
    setFailed(false);
    setSubmitting(true);
    try {
      setFailed(!(await onSave(draftTime, minutes)));
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="place-time-fields" onSubmit={(event) => void save(event)}>
      <label>
        {L('map:tripCommandPlanAdapter.error.visitStartTime')}
        <input
          type="time"
          value={draftTime}
          required
          disabled={locked}
          onChange={(event) => setDraftTime(event.target.value)}
        />
      </label>
      <label>
        {L('map:tripCommandPlanAdapter.error.durationVisit')}
        <span className="place-time-duration-field">
          <input
            type="number"
            min={0}
            max={TRIP_PLACE_MAX_DURATION_MINUTES}
            step={1}
            value={draftDuration}
            required
            disabled={locked}
            aria-description={L(
              'place:placeDurationControl.text.enterDirectlyMinutes',
              {
                stepMinutes: 1,
              },
            )}
            onChange={(event) => setDraftDuration(event.target.value)}
          />
          <span aria-hidden="true">
            {L('place:placeDurationControl.text.minutes')}
          </span>
        </span>
      </label>
      <Button
        type="submit"
        size="sm"
        disabled={locked || !changed}
        loading={submitting}
      >
        {L('common:action.save')}
      </Button>
      {failed && (
        <p role="alert">{L('map:layerBulkActionBar.text.taskFailed')}</p>
      )}
    </form>
  );
}
