import { TRIP_DAY_MAX_PLACES } from '@trasolve/shared';
import { useId, useRef, useState, useEffect } from 'react';
import { Button } from '@/shared/ui/Button';
import { Dialog } from '@/shared/ui/Dialog';
import { LoadingSpinner } from '@/shared/ui/LoadingSpinner';
import { NL, useL } from '@/shared/i18n';
import {
  useTripData,
  useTripEditController,
  useTripState,
} from '../hooks/useTrip';
import {
  createImportTripFileCommand,
  downloadTripFile,
  readTripFile,
  TripFileError,
  type ParsedTripFile,
} from './tripFiles';
import './trip-files.css';
import { printTripSchedule } from './printTripSchedule';

export function DayFileImport({
  disabled,
  onOpen,
}: {
  disabled: boolean;
  onOpen: () => void;
}) {
  const L = useL();
  return (
    <button
      type="button"
      className="trip-file-import-action"
      disabled={disabled}
      onClick={onOpen}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14 3H5v18h14V8l-5-5Zm0 0v5h5M12 18v-7m-3 3 3-3 3 3" />
      </svg>
      {L('map:tripFiles.importSubmit')}
    </button>
  );
}

export type TripFileImportTarget = { id: string; title: string };

export function ImportDialog({
  target,
  onClose,
}: {
  target: TripFileImportTarget;
  onClose: () => void;
}) {
  const L = useL();
  const controller = useTripEditController();
  const { trip } = useTripState();
  const day = trip.days.find(({ id }) => id === target.id);
  const titleId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const importing = useRef(false);
  const pendingImport = useRef(false);
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ParsedTripFile | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const verify = controller.hasUnknownCommit;
  const overCapacity =
    day &&
    parsed &&
    day.places.length + parsed.places.length > TRIP_DAY_MAX_PLACES;
  const canImport = parsed && day && !overCapacity;
  const saveError = L('map:tripEditController.runSave.error.failedSaveTrip');
  const conflictError = L(
    'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
  );
  const visibleError = !day
    ? conflictError
    : overCapacity
      ? L('map:tripFiles.tooLarge')
      : error;
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const choose = async (file: File) => {
    const version = ++generation.current;
    setReading(true);
    setError(null);
    setParsed(null);
    setFileName(file.name);
    try {
      const data = await readTripFile(file);
      if (generation.current === version) {
        setParsed(data);
      }
    } catch (cause) {
      if (generation.current !== version) {
        return;
      }
      setError(
        cause instanceof TripFileError
          ? cause.code === 'tooLarge'
            ? L('map:tripFiles.tooLarge')
            : cause.code === 'noPlaces'
              ? L('map:tripFiles.noPlaces')
              : cause.code === 'invalidFile'
                ? L('map:tripFiles.invalidFile')
                : L('map:tripFiles.failed')
          : L('map:tripFiles.failed'),
      );
    } finally {
      if (generation.current === version) {
        setReading(false);
      }
    }
  };
  const apply = async () => {
    if (importing.current || (!controller.hasUnknownCommit && !canImport)) {
      return;
    }
    importing.current = true;
    setSaving(true);
    setError(null);
    try {
      if (controller.hasUnknownCommit) {
        const result = await controller.reconcileUnknownCommit();
        if (!result) {
          setError(saveError);
          return;
        }
        if (result === 'committed' && pendingImport.current) {
          onClose();
        } else if (result === 'conflict') {
          setError(conflictError);
        }
        pendingImport.current = false;
        return;
      }
      if (!parsed || !(await controller.save())) {
        setError(saveError);
        return;
      }
      const outcome = await controller.executePersistedBatchDetailed([
        createImportTripFileCommand(target.id, parsed),
      ]);
      if (outcome === 'committed') {
        onClose();
        return;
      }
      pendingImport.current = outcome === 'unknown_commit';
      setError(
        outcome === 'conflict'
          ? conflictError
          : outcome === 'rejected'
            ? L('map:tripFiles.failed')
            : saveError,
      );
    } catch {
      setError(saveError);
    } finally {
      importing.current = false;
      setSaving(false);
    }
  };
  return (
    <Dialog
      className="trip-file-dialog"
      labelledBy={titleId}
      busy={saving}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      onClose={() => {
        if (!importing.current) {
          onClose();
        }
      }}
    >
      <h2 id={titleId}>{L('map:tripFiles.importTitle')}</h2>
      <p>
        <strong>{day?.title ?? target.title}</strong>
      </p>
      <p className="trip-file-description">
        {L('map:tripFiles.importDescription')}
      </p>
      <input
        ref={fileInput}
        className="sr-only"
        type="file"
        accept=".kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz"
        aria-label={L('map:tripFiles.chooseFile')}
        disabled={reading || saving || verify || !day}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) {
            void choose(file);
          }
        }}
      />
      <Button
        disabled={reading || saving || verify || !day}
        onClick={() => fileInput.current?.click()}
      >
        {L('map:tripFiles.chooseFile')}
      </Button>
      {fileName && <p className="trip-file-name">{fileName}</p>}
      {reading && <LoadingSpinner />}
      {parsed && (
        <div className="trip-file-preview">
          <strong>
            {L('map:tripFiles.ready', {
              places: parsed.places.length,
              routes: parsed.routes.length,
            })}
          </strong>
          {parsed.places.some((place) => !place.placeId) && (
            <p>{L('map:tripFiles.missingPlaceIds')}</p>
          )}
        </div>
      )}
      {visibleError && (
        <p className="trip-file-error" role="alert">
          {visibleError}
        </p>
      )}
      <footer>
        <Button disabled={saving} onClick={onClose}>
          {L('common:action.cancel')}
        </Button>
        <Button
          variant="primary"
          disabled={reading || saving || (!verify && !canImport)}
          loading={saving}
          onClick={() => void apply()}
        >
          {verify
            ? L('common:action.refresh')
            : L('map:tripFiles.importSubmit')}
        </Button>
      </footer>
    </Dialog>
  );
}

export function TripExportDialog({ onClose }: { onClose: () => void }) {
  const L = useL();
  const trip = useTripData();
  const titleId = useId();
  const [format, setFormat] = useState<'kml' | 'kmz' | 'pdf'>('kmz');
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportFile = async () => {
    if (exporting) {
      return;
    }
    setError(null);
    setExporting(true);
    try {
      if (format === 'pdf') {
        await printTripSchedule(trip);
      } else {
        downloadTripFile(trip, format);
      }
      onClose();
    } catch {
      setError(L('map:tripFiles.failed'));
    } finally {
      setExporting(false);
    }
  };
  return (
    <Dialog
      className="trip-file-dialog"
      labelledBy={titleId}
      busy={exporting}
      onClose={onClose}
    >
      <h2 id={titleId}>{L('map:tripFiles.exportAction')}</h2>
      <p>
        <strong>{trip.title}</strong>
      </p>
      <p className="trip-file-description">
        {L('map:tripFiles.exportDescription')}
      </p>
      <fieldset disabled={exporting}>
        <legend>{L('map:tripFiles.format')}</legend>
        <label>
          <input
            type="radio"
            name={titleId}
            checked={format === 'kmz'}
            onChange={() => setFormat('kmz')}
          />
          {NL('KMZ')}
        </label>
        <label>
          <input
            type="radio"
            name={titleId}
            checked={format === 'kml'}
            onChange={() => setFormat('kml')}
          />
          {NL('KML')}
        </label>
        <label>
          <input
            type="radio"
            name={titleId}
            checked={format === 'pdf'}
            onChange={() => setFormat('pdf')}
          />
          {NL('PDF')}{' '}
          {L(
            'routeOptimization:routeSchedulePreview.beforeSchedule.tooltip.schedule',
          )}
        </label>
      </fieldset>
      {error && (
        <p className="trip-file-error" role="alert">
          {error}
        </p>
      )}
      <footer>
        <Button disabled={exporting} onClick={onClose}>
          {L('common:action.cancel')}
        </Button>
        <Button
          variant="primary"
          disabled={exporting}
          loading={exporting}
          onClick={() => void exportFile()}
        >
          {L('map:tripFiles.exportAction')}
        </Button>
      </footer>
    </Dialog>
  );
}
