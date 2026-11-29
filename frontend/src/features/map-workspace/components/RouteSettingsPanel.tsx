import { ScrollArea } from '@/shared/ui/ScrollArea';
import { useState, type CSSProperties, type RefObject } from 'react';
import type { TripPolylineMode } from '@trasolve/shared';
import type { QueryRouteDetails, RouteEndpoint } from '../domain/routeDetails';
import { useRouteOptions } from '../model/useRouteOptions';
import {
  isRetryableRouteQueryFailure,
  type RouteQueryState,
} from '../model/routeQueryState';
import { RouteModeTabs, formatRouteFailure } from './RouteModeTabs';
import { RouteResults } from './RouteResults';
import { PolylineModeIcon } from './PolylineModeIcon';
import { getLanguage, useL } from '@/shared/i18n';
import { IconButton } from '@/shared/ui/IconButton';
import { Button } from '@/shared/ui/Button';
import { CloseIcon } from '@/shared/ui/icons';

export function RouteSettingsPanel({
  mode,
  from,
  to,
  busy,
  mutationError,
  readOnly = false,
  onQuery,
  onUpdateMode,
  onClose,
  surfaceClassName,
  surfaceStyle,
  cardRef,
  layerDetail,
}: {
  mode: TripPolylineMode;
  from: RouteEndpoint;
  to: RouteEndpoint;
  busy: boolean;
  mutationError?: string | null;
  readOnly?: boolean;
  onQuery: QueryRouteDetails;
  onUpdateMode?: (mode: TripPolylineMode) => Promise<boolean>;
  onClose: () => void;
  surfaceClassName?: string;
  surfaceStyle?: CSSProperties;
  cardRef?: RefObject<HTMLElement | null>;
  layerDetail?: boolean;
}) {
  const L = useL();
  const [submitting, setSubmitting] = useState(false);
  const [previewMode, setPreviewMode] = useState(mode);
  const activeMode = readOnly ? previewMode : mode;
  const { states, key, retry } = useRouteOptions(
    from,
    to,
    getLanguage(),
    onQuery,
    activeMode,
  );
  const selected = activeMode === 'straight' ? null : states[activeMode];
  const selectMode = async (next: TripPolylineMode) => {
    if (readOnly) {
      setPreviewMode(next);
      return;
    }
    if (busy || submitting || mode === next || !onUpdateMode) {
      return;
    }
    setSubmitting(true);
    try {
      await onUpdateMode(next);
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      className={`route-settings-panel ${surfaceClassName ?? ''}`}
      style={surfaceStyle}
      role={surfaceClassName ? 'dialog' : undefined}
      aria-label={L('map:routeSettingsCard.ariaLabel.routeSettings')}
      data-layer-detail-card={layerDetail || undefined}
    >
      <header className="route-settings-endpoints">
        <div>
          <span>
            {L(
              'testbed:jobResultMapComparison.locationSequence.label.departure',
            )}
          </span>
          <strong>{from.name}</strong>
          <span>
            {L('testbed:jobResultMapComparison.locationSequence.label.arrival')}
          </span>
          <strong>{to.name}</strong>
        </div>
        <IconButton
          icon={<CloseIcon />}
          variant="ghost"
          size="sm"
          aria-label={L('common:action.close')}
          disabled={submitting}
          onClick={onClose}
        />
      </header>
      <RouteModeTabs
        mode={activeMode}
        states={states}
        disabled={busy || submitting}
        onSelect={(next) => void selectMode(next)}
      />
      <ScrollArea
        className="route-settings-body"
        key={`${key}:${activeMode}`}
        contentClassName="route-settings-body-content"
        viewportProps={{
          role: 'region',
          tabIndex: 0,
          'aria-label': L(
            'testbed:routeResultPanel.ariaLabel.directionsResults',
          ),
        }}
      >
        {activeMode === 'straight' ? (
          <div className="route-settings-summary">
            <span className="route-settings-summary-icon">
              <PolylineModeIcon mode="straight" />
            </span>
            <p>
              {L(
                'map:routeSettingsCard.mODEDESCRIPTIONS.text.straightLineConnectsTwoPlaces',
              )}
            </p>
          </div>
        ) : selected?.status === 'ready' ? (
          <RouteResults
            key={`${key}:${activeMode}`}
            routes={selected.routes}
            mode={activeMode}
            from={from}
            to={to}
          />
        ) : (
          <RouteOptionsStatus
            state={selected}
            busy={busy || submitting}
            onRetry={retry}
          />
        )}
        {submitting && (
          <p className="route-settings-state" role="status">
            {L('map:routeSettingsCard.description.weReSavingWayMoving')}
          </p>
        )}
        {mutationError && (
          <p className="route-settings-state is-error" role="alert">
            {mutationError}
          </p>
        )}
      </ScrollArea>
    </section>
  );
}

function RouteOptionsStatus({
  state,
  busy,
  onRetry,
}: {
  state: RouteQueryState | null;
  busy: boolean;
  onRetry: () => void;
}) {
  const L = useL();
  const failure = state?.status === 'error' ? state.failure : null;
  return (
    <div className="route-settings-state" data-error-code={failure?.code}>
      <p role="status">
        {failure
          ? formatRouteFailure(failure, L)
          : L(
              'map:routeSettingsCard.resolveDurationPresentation.ariaLabel.viewingEstimatedTime',
            )}
      </p>
      {failure && isRetryableRouteQueryFailure(failure) && (
        <Button size="sm" disabled={busy} onClick={onRetry}>
          {L('common:action.retry')}
        </Button>
      )}
    </div>
  );
}
