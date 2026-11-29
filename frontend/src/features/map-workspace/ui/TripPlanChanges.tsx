import type { ReactNode } from 'react';
import type { Trip, TripDay, TripPlace } from '@trasolve/shared';
import { getLanguage, useL, type Localize } from '@/shared/i18n';
import { formatDurationMinutes } from '@/shared/i18n/formatters';
import { formatPolylineMode } from '../lib/mapFormatters';
import type { TripCommandPlanDiffEntry } from '../ai-command/TripCommandPlanDiff';
import type { TripCommandPlanPreview } from '../ai-command/TripCommandPlanExecutor';
import './trip-plan-changes.css';

type ChangeRow = {
  key: string;
  label: ReactNode;
  before?: ReactNode;
  after?: ReactNode;
};

function indexTrip(trip: Trip) {
  const days = new Map(trip.days.map((day) => [day.id, day]));
  const places = new Map(
    trip.days.flatMap((day) =>
      day.places.map((place) => [place.id, place] as const),
    ),
  );
  const routes = new Map(
    trip.days.flatMap((day) =>
      day.polylines.map((route) => [route.id, route] as const),
    ),
  );
  return { days, places, routes };
}

function position(
  day: TripDay | undefined,
  index: number,
  numbers: Intl.NumberFormat,
) {
  return day
    ? `${day.title} (${numbers.format(index + 1)})`
    : numbers.format(index + 1);
}

function addedPlace(place: TripPlace | undefined, name: string, L: Localize) {
  if (!place) {
    return name;
  }
  return (
    <>
      <b>{place.name}</b>
      {place.address && <div>{place.address}</div>}
      <dl className="trip-plan-place-fields">
        {place.memo && (
          <>
            <dt>{L('place:placeDetailContent.title.memo')}</dt>
            <dd>{place.memo}</dd>
          </>
        )}
        {place.time && (
          <>
            <dt>{L('map:tripCommandPlanAdapter.error.visitStartTime')}</dt>
            <dd>{place.time}</dd>
          </>
        )}
        {place.visitDurationMinutes !== undefined && (
          <>
            <dt>{L('map:tripCommandPlanAdapter.error.durationVisit')}</dt>
            <dd>{formatDurationMinutes(place.visitDurationMinutes, L)}</dd>
          </>
        )}
        {place.preferredDurationMinutes !== undefined && (
          <>
            <dt>{L('place:placeDetailContent.title.desiredStayTime')}</dt>
            <dd>{formatDurationMinutes(place.preferredDurationMinutes, L)}</dd>
          </>
        )}
      </dl>
    </>
  );
}

function describeChange(
  change: TripCommandPlanDiffEntry,
  before: ReturnType<typeof indexTrip>,
  after: ReturnType<typeof indexTrip>,
  numbers: Intl.NumberFormat,
  L: Localize,
): ChangeRow {
  const missing = L('place:placeDurationControl.text.notSet');
  switch (change.op) {
    case 'rename_trip':
      return {
        key: change.op,
        label: L('map:layerPanelHeader.action.changeTourName'),
        before: change.before,
        after: change.after,
      };
    case 'add_day':
      return {
        key: `${change.op}:${change.dayId}`,
        label: L('map:layer.add'),
        after: position(after.days.get(change.dayId), change.index, numbers),
      };
    case 'rename_day':
      return {
        key: `${change.op}:${change.dayId}`,
        label: L('map:dayLayerSection.ariaLabel.editName', {
          title: change.before,
        }),
        before: change.before,
        after: change.after,
      };
    case 'move_day': {
      const title = after.days.get(change.dayId)?.title;
      return {
        key: `${change.op}:${change.dayId}`,
        label: L('common:dragHandle.ariaLabel.changeOrder', {
          label: title ?? '',
        }),
        before: numbers.format(change.beforeIndex + 1),
        after: numbers.format(change.afterIndex + 1),
      };
    }
    case 'add_place':
      return {
        key: `${change.op}:${change.placeId}`,
        label: (
          <>
            {L('common:action.add')}
            <div>
              {position(after.days.get(change.dayId), change.index, numbers)}
            </div>
          </>
        ),
        after: addedPlace(after.places.get(change.placeId), change.name, L),
      };
    case 'remove_place':
      return {
        key: `${change.op}:${change.placeId}`,
        label: (
          <>
            {L('common:action.delete')}
            <div>
              {position(before.days.get(change.dayId), change.index, numbers)}
            </div>
          </>
        ),
        before: change.name,
      };
    case 'move_place':
      return {
        key: `${change.op}:${change.placeId}`,
        label: after.places.get(change.placeId)?.name,
        before: position(
          before.days.get(change.beforeDayId),
          change.beforeIndex,
          numbers,
        ),
        after: position(
          after.days.get(change.afterDayId),
          change.afterIndex,
          numbers,
        ),
      };
    case 'rename_place':
      return {
        key: `${change.op}:${change.placeId}`,
        label: L('map:placeLayerItem.content.ariaLabel.editName', {
          name: change.before,
        }),
        before: change.before,
        after: change.after,
      };
    case 'set_memo':
    case 'set_visit_time':
    case 'set_visit_duration':
    case 'set_preferred_duration': {
      const fields = {
        set_memo: L('place:placeDetailContent.title.memo'),
        set_visit_time: L('map:tripCommandPlanAdapter.error.visitStartTime'),
        set_visit_duration: L('map:tripCommandPlanAdapter.error.durationVisit'),
        set_preferred_duration: L(
          'place:placeDetailContent.title.desiredStayTime',
        ),
      };
      const value = (input: string | number | undefined) =>
        typeof input === 'number'
          ? formatDurationMinutes(input, L)
          : (input ?? missing);
      return {
        key: `${change.op}:${change.placeId}`,
        label: (
          <>
            {after.places.get(change.placeId)?.name}
            <div>{fields[change.op]}</div>
          </>
        ),
        before: value(change.before),
        after: value(change.after),
      };
    }
    case 'set_polyline_mode': {
      const route = after.routes.get(change.polylineId);
      const from = route && after.places.get(route.fromPlaceId)?.name;
      const to = route && after.places.get(route.toPlaceId)?.name;
      return {
        key: `${change.op}:${change.polylineId}`,
        label: (
          <>
            {from}
            {' → '}
            {to}
            <div>{L('map:layerBulkActionBar.text.meansTransportation')}</div>
          </>
        ),
        before: formatPolylineMode(change.before, L),
        after: formatPolylineMode(change.after, L),
      };
    }
  }
}

export function TripPlanChanges({
  preview,
}: {
  preview: TripCommandPlanPreview;
}) {
  const L = useL();
  const before = indexTrip(preview.before);
  const after = indexTrip(preview.after);
  const numbers = new Intl.NumberFormat(getLanguage());
  return (
    <div className="trip-plan-changes">
      <table>
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">
              {L('routeOptimization:comparison.label.before')}
            </th>
            <th scope="col">{L('routeOptimization:comparison.label.after')}</th>
          </tr>
        </thead>
        <tbody>
          {preview.diff.map((change) => {
            const row = describeChange(change, before, after, numbers, L);
            return (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td>{row.before}</td>
                <td>{row.after}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
