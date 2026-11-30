import type { Trip, WorkspaceCommandRequest } from '@trasolve/shared';
import { resolvePlaceStyle } from '@/entities/place';
import { defineTripCommand, type TripCommand } from '../command/TripCommand';
import {
  createAddDayCommand,
  createMoveDayCommand,
  createMovePlaceCommand,
  createRemovePlaceCommand,
  createRenameDayCommand,
  createRenameTripCommand,
  createUpdateDayColorCommand,
  createUpdateMemoCommand,
  createUpdatePlaceCommand,
  createUpdatePlaceStyleCommand,
  createUpdatePolylineModesCommand,
  createUpdateVisitTimeRangeCommand,
} from '../command/tripCommands';
import type { TripEditController } from '../controller/TripEditController';
import type { useMapWorkspace } from '../model/useMapWorkspace';
import type { CommandHandler, CommandHandlers } from './commandRuntime';
import { L } from '@/shared/i18n';
import { applyWorkspaceEdit } from './applyWorkspaceEdit';
import {
  clockMinutes,
  colorValue,
  resolveDay,
  resolvePlace,
} from './commandTargets';
export type EditCommandContext = {
  trip: Trip;
  controller: TripEditController;
  ui: ReturnType<typeof useMapWorkspace>;
  currentTrip: () => Trip;
};
export function createEditCommands(ctx: EditCommandContext): CommandHandlers {
  const { trip, controller, ui } = ctx;
  const day = (value?: string | number) =>
    resolveDay(trip, value, ui.selectedDayId);
  const place = (value?: string | number) =>
    resolvePlace(trip, value, ui.selectedPlaceId);
  const edit =
    (
      prepare: (args: WorkspaceCommandRequest['args']) => TripCommand,
    ): CommandHandler =>
    (args, signal, execution) =>
      applyWorkspaceEdit(controller, trip, prepare(args), signal, execution);
  const history = async (operation: Promise<boolean>, confirmEdit = false) => {
    if (!(await operation)) {
      throw new Error('CHANGE_REJECTED');
    }
    if (confirmEdit && !(await controller.save())) {
      throw new Error(L('map:tripEditController.runSave.error.failedSaveTrip'));
    }
    return { data: { applied: true, saved: confirmEdit } };
  };
  const visibility = (value: string | number | undefined, hidden: boolean) => {
    const ids = new Set(
      String(value) === 'all' ? trip.days.map((d) => d.id) : [day(value).id],
    );
    return defineTripCommand((draft) => {
      for (const d of draft.days) {
        if (ids.has(d.id)) {
          d.hidden = hidden;
        }
      }
      return draft;
    });
  };
  return {
    'trip rename': edit((a) => createRenameTripCommand(String(a.title).trim())),
    'day list': () => ({
      items: trip.days.map((d) => ({
        label: d.title,
        detail: String(d.places.length),
        command: { name: 'day select', args: { day: d.id } },
      })),
      data: trip.days.map((d, i) => ({
        index: i + 1,
        id: d.id,
        title: d.title,
        places: d.places.length,
        hidden: !!d.hidden,
      })),
    }),
    'day add': edit((a) => createAddDayCommand(String(a.title))),
    'day select': (a) => {
      const target = day(a.day);
      if (target.hidden) {
        throw new Error('DAY_HIDDEN');
      }
      ui.selectDay(target.id);
      ui.focusDay(target.id);
      return { data: { dayId: target.id } };
    },
    'day rename': edit((a) =>
      createRenameDayCommand(day(a.day).id, String(a.title).trim()),
    ),
    'day move': edit((a) => {
      if (Number(a.order) > trip.days.length) {
        throw new Error('INVALID_ORDER');
      }
      return createMoveDayCommand(day(a.day).id, Number(a.order) - 1);
    }),
    'day show': edit((a) => visibility(a.day, false)),
    'day hide': edit((a) => visibility(a.day, true)),
    'day color': edit((a) =>
      createUpdateDayColorCommand(day(a.day).id, colorValue(a.color)),
    ),
    find: (a) => {
      const query = String(a.query).normalize('NFKC').toLocaleLowerCase();
      return {
        items: trip.days.flatMap((d) =>
          d.places
            .filter((p) =>
              [p.name, p.memo, p.address].some((v) =>
                v?.normalize('NFKC').toLocaleLowerCase().includes(query),
              ),
            )
            .map((p) => ({
              label: p.name,
              detail: d.title,
              command: { name: 'place select', args: { place: p.id } },
            })),
        ),
      };
    },
    'place rename': edit((a) =>
      createUpdatePlaceCommand(place(a.place).id, { name: String(a.title) }),
    ),
    'place move': edit((a) => {
      const p = place(a.place);
      const target = day(a.day);
      const count = target.places.filter((item) => item.id !== p.id).length;
      const order = a.order === undefined ? count : Number(a.order) - 1;
      if (order > count) {
        throw new Error('INVALID_ORDER');
      }
      return createMovePlaceCommand(p.id, target.id, order);
    }),
    'place time': edit((a) => {
      const start = clockMinutes(String(a.start));
      const end = clockMinutes(String(a.end));
      if (end <= start || start % 10 || end % 10) {
        throw new Error('INVALID_VISIT_RANGE');
      }
      return createUpdateVisitTimeRangeCommand(
        place(a.place).id,
        String(a.start),
        end - start,
      );
    }),
    'place memo': edit((a) =>
      createUpdateMemoCommand(place(a.place).id, String(a.memo)),
    ),
    'place color': edit((a) => {
      const p = place(a.place);
      const d = trip.days.find((d) => d.places.some((p2) => p2.id === p.id))!;
      return createUpdatePlaceStyleCommand(p.id, {
        ...resolvePlaceStyle(p.placeStyle, d.color),
        color: colorValue(a.color),
      });
    }),
    'place remove': edit((a) => createRemovePlaceCommand(place(a.place).id)),
    'route mode': edit((a) => {
      const ids =
        a.day === undefined
          ? ui.selectedPolylineIds
          : new Set(day(a.day).polylines.map((p) => p.id));
      if (!ids.size) {
        throw new Error('ROUTE_REQUIRED');
      }
      return createUpdatePolylineModesCommand(
        [...ids],
        String(a.mode) as 'walking' | 'transit' | 'driving' | 'straight',
      );
    }),
    undo: (_args, _signal, execution) =>
      history(controller.undo(), execution?.confirmEdit),
    redo: (_args, _signal, execution) =>
      history(controller.redo(), execution?.confirmEdit),
  };
}
