import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { TripPolyline, TripPolylineMode } from '@trasolve/shared';
import { useDeletionConfirmation } from '@/shared/hooks/useDeletionConfirmation';
import type { DeletionOutcome } from '@/shared/types/deletionOutcome';
import { formatPolylineMode } from '@/features/map-workspace/lib/mapFormatters';
import { PolylineModeIcon } from '@/features/map-workspace/components/PolylineModeIcon';
import { PolylineModeOptions } from '@/features/map-workspace/components/PolylineModeOptions';
import '@/features/map-workspace/styles/bottom-context-panel.css';
import { useL } from '@/shared/i18n';
import { hasOpenDialog } from '@/shared/ui/Dialog';

type Props = {
  selectedPlaceIds: readonly string[];
  selectedPolylines: readonly TripPolyline[];
  busy: boolean;
  mutationError: string | null;
  onUpdatePolylineModes: (
    ids: readonly string[],
    mode: TripPolylineMode,
  ) => Promise<boolean>;
  onDeletePlaces: (ids: readonly string[]) => Promise<DeletionOutcome>;
  onClearSelection: () => void;
};

export function LayerBulkActionBar({
  selectedPlaceIds,
  selectedPolylines,
  busy,
  mutationError,
  onUpdatePolylineModes,
  onDeletePlaces,
  onClearSelection,
}: Props) {
  const L = useL();
  const rootRef = useRef<HTMLDivElement>(null);
  const modeTriggerRef = useRef<HTMLButtonElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);
  const modePopupId = useId();
  const deletePopupId = useId();
  const deleteTitleId = useId();
  const deleteDescriptionId = useId();
  const [modeOpen, setModeOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [updatingMode, setUpdatingMode] = useState(false);
  const [modeError, setModeError] = useState<string | null>(null);
  const deletion = useDeletionConfirmation(
    () => onDeletePlaces(selectedPlaceIds),
    () => setDeleteOpen(false),
  );
  const operation = deletion.busy ? 'delete' : updatingMode ? 'mode' : null;
  const disabled = busy || operation !== null;
  const verifying = deletion.status === 'unknown_commit';
  const deleteConflict = deletion.status === 'conflict';
  const deleteError = deleteConflict
    ? L(
        'map:tripCommandPlanExecutor.executePreparedTripCommandPlan.message.tripHasChangedSinceItWas',
      )
    : L('map:layerBulkActionBar.text.failedDeleteSelectedLocation');
  const selectedPolylineIds = useMemo(
    () => selectedPolylines.map((polyline) => polyline.id),
    [selectedPolylines],
  );
  const commonMode = useMemo<TripPolylineMode | null>(() => {
    const modes = new Set(selectedPolylines.map((polyline) => polyline.mode));
    return modes.size === 1 ? (modes.values().next().value ?? null) : null;
  }, [selectedPolylines]);
  const totalCount = selectedPlaceIds.length + selectedPolylines.length;

  useLayoutEffect(() => {
    if (deleteOpen) {
      deleteCancelRef.current?.focus();
    }
  }, [deleteOpen]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (
        operation !== 'delete' &&
        !hasOpenDialog() &&
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target)
      ) {
        setModeOpen(false);
        setDeleteOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        hasOpenDialog() ||
        operation
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (deleteOpen) {
        setDeleteOpen(false);
        requestAnimationFrame(() => deleteTriggerRef.current?.focus());
      } else if (modeOpen) {
        setModeOpen(false);
        requestAnimationFrame(() => modeTriggerRef.current?.focus());
      } else {
        onClearSelection();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [deleteOpen, modeOpen, onClearSelection, operation]);

  const updateModes = async (mode: TripPolylineMode) => {
    if (disabled || !selectedPolylineIds.length) {
      return;
    }
    if (commonMode === mode) {
      setModeOpen(false);
      requestAnimationFrame(() => modeTriggerRef.current?.focus());
      return;
    }
    setUpdatingMode(true);
    setModeError(null);
    try {
      if (await onUpdatePolylineModes(selectedPolylineIds, mode)) {
        setModeOpen(false);
        requestAnimationFrame(() => modeTriggerRef.current?.focus());
      } else {
        setModeError(
          L('map:layerBulkActionBar.text.failedChangeModeTransportation'),
        );
      }
    } finally {
      setUpdatingMode(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className="layer-bulk-action-bar"
      role="toolbar"
      aria-label={L(
        'map:layerBulkActionBar.ariaLabel.batchOperationsSelections',
      )}
      aria-busy={operation !== null}
    >
      <span className="layer-bulk-selection-count">
        <strong>
          {L('map:layerBulkActionBar.text.selected', {
            totalCount: totalCount,
          })}
        </strong>
        {!!selectedPolylines.length && (
          <span>
            {L('map:layerBulkActionBar.text.paths', {
              length: selectedPolylines.length,
            })}
          </span>
        )}
      </span>
      {mutationError && !deleteOpen && (
        <span
          className="layer-bulk-status-error"
          role="alert"
          title={mutationError}
        >
          {L('map:layerBulkActionBar.text.taskFailed')}
        </span>
      )}

      <span className="layer-bulk-actions">
        {!!selectedPolylines.length && (
          <span className="layer-bulk-action-anchor">
            <button
              ref={modeTriggerRef}
              type="button"
              className="layer-bulk-mode-trigger"
              aria-label={L(
                'map:layerBulkActionBar.ariaLabel.changeSelectedRouteTransportationMethod',
              )}
              aria-haspopup="dialog"
              aria-expanded={modeOpen}
              aria-controls={modeOpen ? modePopupId : undefined}
              disabled={disabled}
              onClick={() => {
                setDeleteOpen(false);
                setModeError(null);
                setModeOpen((open) => !open);
              }}
            >
              {commonMode && <PolylineModeIcon mode={commonMode} />}
              <span>
                {commonMode
                  ? formatPolylineMode(commonMode, L)
                  : L('map:layerBulkActionBar.text.transportationMixed')}
              </span>
              <svg
                className="layer-bulk-chevron"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <path d="m4 6 4 4 4-4" />
              </svg>
            </button>
            {modeOpen && (
              <div
                id={modePopupId}
                className="layer-bulk-mode-popover"
                role="dialog"
                aria-label={L(
                  'map:layerBulkActionBar.ariaLabel.bulkChangeMeansTransportation',
                )}
              >
                <strong>
                  {L('map:layerBulkActionBar.text.meansTransportation')}
                </strong>
                <PolylineModeOptions
                  mode={commonMode}
                  busy={disabled}
                  showLabels
                  onSelect={(mode) => void updateModes(mode)}
                />
                {modeError && <p role="alert">{modeError}</p>}
              </div>
            )}
          </span>
        )}

        {!!selectedPlaceIds.length && (
          <span className="layer-bulk-action-anchor">
            <button
              ref={deleteTriggerRef}
              type="button"
              className="layer-bulk-delete-trigger"
              aria-label={L(
                'map:layerBulkActionBar.ariaLabel.deleteSelectedLocations',
                { length: selectedPlaceIds.length },
              )}
              aria-haspopup="dialog"
              aria-expanded={deleteOpen}
              aria-controls={deleteOpen ? deletePopupId : undefined}
              disabled={disabled}
              onClick={() => {
                setModeOpen(false);
                deletion.reset();
                setDeleteOpen(true);
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" />
              </svg>
              <span>{L('common:action.delete')}</span>
            </button>
            {deleteOpen && (
              <section
                id={deletePopupId}
                className="layer-bulk-delete-popover"
                role="alertdialog"
                aria-labelledby={deleteTitleId}
                aria-describedby={deleteDescriptionId}
              >
                <div>
                  <strong id={deleteTitleId}>
                    {L(
                      'map:layerBulkActionBar.text.youSureYouWantDeleteSelected',
                      { length: selectedPlaceIds.length },
                    )}
                  </strong>
                  <p id={deleteDescriptionId}>
                    {L(
                      'map:layerBulkActionBar.description.connectionRoutesAutomaticallyReorganizedMatchOrder',
                    )}
                  </p>
                </div>
                {deletion.status !== 'idle' && !deletion.busy && (
                  <p className="layer-bulk-error" role="alert">
                    {deleteError}
                  </p>
                )}
                <div className="layer-bulk-delete-actions">
                  <button
                    ref={deleteCancelRef}
                    type="button"
                    disabled={operation === 'delete'}
                    onClick={() => {
                      setDeleteOpen(false);
                      requestAnimationFrame(() =>
                        deleteTriggerRef.current?.focus(),
                      );
                    }}
                  >
                    {L('common:action.cancel')}
                  </button>
                  <button
                    type="button"
                    className={verifying ? undefined : 'is-destructive'}
                    aria-busy={operation === 'delete'}
                    disabled={disabled || deleteConflict}
                    onClick={() => void deletion.submit()}
                  >
                    {verifying
                      ? L('common:action.refresh')
                      : deletion.busy
                        ? L('map:layerBulkActionBar.action.deleting')
                        : L('common:action.delete')}
                  </button>
                </div>
              </section>
            )}
          </span>
        )}
      </span>
    </div>
  );
}
