import { useMemo, useState, type ReactNode } from 'react';
import type { PlaceOpeningHours } from '@trasolve/shared';
import { LoadingSpinner } from '@/shared/ui/LoadingSpinner';
import {
  formatClockTime,
  getPlaceOpeningStatus,
  MIN_VISIT_DURATION_MINUTES,
  VISIT_TIME_GRANULARITY_MINUTES,
  type PlaceOpeningTimelineRange,
} from '@/entities/place';
import {
  MINUTES_PER_DAY,
  TimeRangeTimeline,
  type TimeRangeTimelineRange,
} from '@/features/place-editor/ui/TimeRangeTimeline';
import { useL, L, NL } from '@/shared/i18n';
import { formatDurationMinutes } from '@/shared/i18n/formatters';
import { VisitTimeFields } from './VisitTimeFields';

type Props = {
  time?: string;
  visitDurationMinutes?: number;
  openingHours?: PlaceOpeningHours;
  variant: 'compact' | 'expanded';
  readOnly?: boolean;
  busy?: boolean;
  saving?: boolean;
  onChangeTimeRange?: (
    time: string,
    visitDurationMinutes: number,
  ) => Promise<boolean>;
};

type TimelineModel = {
  arrival?: number;
  visitDurationMinutes?: number;
  label: string;
};

const DEFAULT_VISIT_DURATION_MINUTES = 60;

function snapVisitMinute(minute: number): number {
  return (
    Math.round(minute / VISIT_TIME_GRANULARITY_MINUTES) *
    VISIT_TIME_GRANULARITY_MINUTES
  );
}

function normalizeEditableVisitRange(
  range: TimeRangeTimelineRange,
): TimeRangeTimelineRange {
  let start = Math.max(
    0,
    Math.min(snapVisitMinute(range.start), MINUTES_PER_DAY),
  );
  let end = Math.max(0, Math.min(snapVisitMinute(range.end), MINUTES_PER_DAY));
  if (end - start < MIN_VISIT_DURATION_MINUTES) {
    end = Math.min(MINUTES_PER_DAY, start + MIN_VISIT_DURATION_MINUTES);
    start = Math.max(0, end - MIN_VISIT_DURATION_MINUTES);
  }
  return { start, end };
}

function parseClock(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    return undefined;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) {
    return undefined;
  }
  return hour * 60 + minute;
}

function formatCompactDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) {
    return L('place:placeTimeTimeline.formatCompactDuration.text.minutes', {
      remainder: remainder,
    });
  }
  return remainder
    ? `${hours}${NL('h')} ${remainder}${NL('m')}`
    : `${hours}${NL('h')}`;
}

function getOpeningRange(
  openingHours: PlaceOpeningHours | undefined,
  now: Date,
): PlaceOpeningTimelineRange | undefined {
  const status = getPlaceOpeningStatus(openingHours, now);
  return status.type === 'always-open'
    ? status.timelineRanges[0]
    : status.timeline;
}

function alignArrivalToOpening(
  arrival: number | undefined,
  opening: PlaceOpeningTimelineRange | undefined,
): number | undefined {
  if (
    arrival === undefined ||
    !opening ||
    opening.end <= MINUTES_PER_DAY ||
    arrival >= opening.start
  ) {
    return arrival;
  }
  return arrival < opening.end - MINUTES_PER_DAY
    ? arrival + MINUTES_PER_DAY
    : arrival;
}

function createTimelineModel(
  time: string | undefined,
  visitDurationMinutes: number | undefined,
  openingHours: PlaceOpeningHours | undefined,
  now: Date,
): TimelineModel {
  const opening = getOpeningRange(openingHours, now);
  const arrival = alignArrivalToOpening(parseClock(time), opening);
  const arrivalText =
    arrival === undefined ? undefined : formatClockTime(arrival);
  const labels: string[] = [];
  if (arrivalText) {
    labels.push(
      L('place:placeTimeTimeline.createTimelineModel.text.visit', {
        arrivalText: arrivalText,
      }),
    );
  }
  if (visitDurationMinutes !== undefined) {
    labels.push(
      L('place:placeTimeTimeline.createTimelineModel.text.visitDuration', {
        formatDurationMinutes: formatDurationMinutes(visitDurationMinutes, L),
      }),
    );
  }
  if (opening) {
    labels.push(
      L('place:placeTimeTimeline.createTimelineModel.text.fromSales', {
        startText: opening.startText,
        endText: opening.endText,
      }),
    );
  }

  return {
    arrival,
    visitDurationMinutes,
    label: labels.join(', '),
  };
}

function ExpandedTimeline({
  children,
  saving,
  showCreateHint,
}: {
  children: ReactNode;
  saving: boolean;
  showCreateHint: boolean;
}) {
  const L = useL();
  return (
    <section
      className="place-time-detail"
      aria-label={L(
        'place:placeTimeTimeline.expandedTimeline.ariaLabel.timeTimeline',
      )}
      aria-busy={saving}
    >
      <div className="place-time-detail-heading">
        <h3>{L('place:placeTimeTimeline.expandedTimeline.title.time')}</h3>
        <span
          className={`place-time-saving-indicator${saving ? ' is-visible' : ''}`}
          aria-hidden="true"
        >
          <LoadingSpinner size="sm" />
        </span>
        {saving && (
          <span className="sr-only" role="status">
            {L('place:placeTimeTimeline.expandedTimeline.text.youSavingTime')}
          </span>
        )}
      </div>
      {children}
      {showCreateHint && (
        <p className="place-time-create-hint">
          {L(
            'place:placeTimeTimeline.expandedTimeline.description.clickTimelineSetVisitTimes',
          )}
        </p>
      )}
    </section>
  );
}

export function PlaceTimeTimeline({
  time,
  visitDurationMinutes,
  openingHours,
  variant,
  readOnly = true,
  busy = false,
  saving = false,
  onChangeTimeRange,
}: Props) {
  const L = useL();
  const [previewRange, setPreviewRange] =
    useState<TimeRangeTimelineRange | null>(null);
  const model = useMemo(
    () =>
      createTimelineModel(time, visitDurationMinutes, openingHours, new Date()),
    [openingHours, time, visitDurationMinutes],
  );
  const canEditTimeline =
    !readOnly && variant === 'expanded' && onChangeTimeRange !== undefined;
  const timelineDisabled = busy || saving;
  if (!model.label && !canEditTimeline) {
    return null;
  }

  const effectiveVisitDuration =
    canEditTimeline &&
    model.arrival !== undefined &&
    model.visitDurationMinutes === undefined
      ? DEFAULT_VISIT_DURATION_MINUTES
      : model.visitDurationMinutes;
  const visitRange =
    model.arrival !== undefined &&
    effectiveVisitDuration !== undefined &&
    effectiveVisitDuration > 0
      ? {
          start: model.arrival,
          end: model.arrival + effectiveVisitDuration,
        }
      : undefined;
  const displayedVisitRange = previewRange ?? visitRange;
  const displayedDuration = displayedVisitRange
    ? displayedVisitRange.end - displayedVisitRange.start
    : effectiveVisitDuration;
  const canEditExistingRange =
    canEditTimeline &&
    visitRange !== undefined &&
    visitRange.start >= 0 &&
    visitRange.end <= MINUTES_PER_DAY &&
    visitRange.end - visitRange.start >= MIN_VISIT_DURATION_MINUTES;
  const canCreateRange = canEditTimeline && model.arrival === undefined;
  const awaitingRangeCreation =
    canCreateRange && displayedVisitRange === undefined;
  const previewRangeChange = (range: TimeRangeTimelineRange) => {
    const normalizedRange = normalizeEditableVisitRange(range);
    setPreviewRange(
      visitRange &&
        normalizedRange.start === visitRange.start &&
        normalizedRange.end === visitRange.end
        ? null
        : normalizedRange,
    );
  };
  const saveRange = (range: TimeRangeTimelineRange) => {
    if (!onChangeTimeRange || timelineDisabled) {
      return;
    }
    void (async () => {
      try {
        await onChangeTimeRange(
          formatClockTime(range.start),
          range.end - range.start,
        );
      } catch {
        // The owning card surfaces mutation failures and the controlled data
        // restores the last persisted range.
      } finally {
        setPreviewRange(null);
      }
    })();
  };
  const saveRangeChange = (range: TimeRangeTimelineRange) =>
    saveRange(normalizeEditableVisitRange(range));
  const createRange = (startMinute: number) => {
    if (!canCreateRange || timelineDisabled) {
      return;
    }
    const visitDuration = snapVisitMinute(
      Math.min(
        MINUTES_PER_DAY,
        Math.max(
          MIN_VISIT_DURATION_MINUTES,
          model.visitDurationMinutes ?? DEFAULT_VISIT_DURATION_MINUTES,
        ),
      ),
    );
    const snappedStart = snapVisitMinute(startMinute);
    const start = Math.max(
      0,
      Math.min(snappedStart, MINUTES_PER_DAY - VISIT_TIME_GRANULARITY_MINUTES),
    );
    const range = { start, end: start + visitDuration };
    setPreviewRange(range);
    saveRange(range);
  };
  const shouldRenderTimeline =
    model.arrival !== undefined || (variant === 'expanded' && canEditTimeline);
  const timeline = !shouldRenderTimeline ? undefined : (
    <TimeRangeTimeline
      ranges={
        displayedVisitRange
          ? [displayedVisitRange]
          : model.arrival === undefined
            ? []
            : [{ start: model.arrival, end: model.arrival }]
      }
      ariaLabel={
        awaitingRangeCreation
          ? L('place:placeTimeTimeline.ariaLabel.visitingHoursHaveNotBeenSet')
          : previewRange &&
              displayedVisitRange &&
              displayedDuration !== undefined
            ? L('place:placeTimeTimeline.ariaLabel.visitVisitDuration', {
                formatClockTime: formatClockTime(displayedVisitRange.start),
                formatDurationMinutes: formatDurationMinutes(
                  displayedDuration,
                  L,
                ),
              })
            : model.label
      }
      rangeLabel={
        variant === 'compact' &&
        displayedVisitRange &&
        displayedDuration !== undefined
          ? L('place:placeTimeTimeline.text.visit', {
              formatCompactDuration: formatCompactDuration(displayedDuration),
            })
          : undefined
      }
      variant={variant}
      wrapAroundMidnight
      editable={canEditTimeline}
      disabled={timelineDisabled}
      stepMinutes={VISIT_TIME_GRANULARITY_MINUTES}
      minimumRangeMinutes={MIN_VISIT_DURATION_MINUTES}
      onRangeChange={canEditExistingRange ? previewRangeChange : undefined}
      onRangeChangeEnd={canEditExistingRange ? saveRangeChange : undefined}
      onCreateRange={canCreateRange ? createRange : undefined}
    />
  );

  return variant === 'compact' ? (
    timeline ? (
      <span className="place-time-summary">{timeline}</span>
    ) : null
  ) : (
    <ExpandedTimeline saving={saving} showCreateHint={awaitingRangeCreation}>
      {timeline}
      {time &&
        effectiveVisitDuration !== undefined &&
        canEditTimeline &&
        (!canEditExistingRange || visitRange?.end === MINUTES_PER_DAY) && (
          <VisitTimeFields
            key={`${time}-${effectiveVisitDuration}`}
            time={time}
            duration={effectiveVisitDuration}
            disabled={timelineDisabled}
            onSave={onChangeTimeRange}
          />
        )}
    </ExpandedTimeline>
  );
}
