import {
  createContext,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { MapAdapter } from '@/map/adapters/MapAdapter';
import type { MapOverlayHost } from '@/map/adapters/MapOverlayHost';
import type { MapRuntime } from '@/map/adapters/MapRuntime';
import type { MapObjectController } from '@/map/adapters/MapObjectController';
import { useTheme } from '@/shared/theme/useTheme';
import type { MapCameraState, MapPolyline } from '@/shared/types/mapTypes';
import { useMapPolyline } from '@/map/hooks/useMapPolyline';
import { createGoogleMapRuntime } from '@/map/runtime/createGoogleMapRuntime';
import {
  GoogleMapsLocaleMismatchError,
  mapsAuthErrorEvent,
  mapsConfig,
} from '@/map/runtime/googleMaps';
import type {
  GoogleMapHandle,
  GoogleMapProps,
  GoogleMapStatus,
} from '@/map/types/googleMapComponent';
import '@/map/components/google-map.css';
import {
  getExternalApiDisabledMessage,
  notifyExternalApiDisabled,
} from '@/shared/api/externalApiDisabled';
import { getLanguage, useL } from '@/shared/i18n';

type MapContextValue = {
  adapter: MapAdapter;
  objects: MapObjectController;
  overlayHost: MapOverlayHost;
  canvasRef: RefObject<HTMLDivElement | null>;
  isZooming: boolean;
};

const MapContext = createContext<MapContextValue | null>(null);
const isGoogleMapsAvailable = mapsConfig.enabled && Boolean(mapsConfig.apiKey);

function initialGoogleMapStatus(): GoogleMapStatus {
  return !mapsConfig.enabled
    ? 'disabled'
    : mapsConfig.apiKey
      ? 'loading'
      : 'missing-key';
}

function RuntimePolyline({ line }: { line: MapPolyline }) {
  const { objects } = useGoogleMap();
  useMapPolyline(objects, {
    id: `google-map-polyline-${line.id}`,
    layer: 'route',
    path: line.path,
    style: { color: line.color, width: line.weight, opacity: line.opacity },
  });
  return null;
}

// Custom overlays can use the existing provider-neutral boundaries.
export function useGoogleMap() {
  const map = useContext(MapContext);
  if (!map) {
    throw new Error('useGoogleMap must be used inside a ready GoogleMap.');
  }
  return map;
}

export function GoogleMap(props: GoogleMapProps) {
  const L = useL();
  const language = getLanguage();
  const { resolvedTheme } = useTheme();
  const {
    ref,
    center,
    zoom,
    mapId,
    options,
    polylines,
    className,
    style,
    ariaLabel = L('map:googleMap.ariaLabel.map'),
    children,
    renderStatus,
  } = props;
  const canvasRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<MapRuntime | null>(null);
  const cameraRef = useRef<MapCameraState | null>(null);
  const readyMapIdRef = useRef<{
    initialized: boolean;
    mapId: string | undefined;
  }>({ initialized: false, mapId: undefined });
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [runtime, setRuntime] = useState<MapRuntime | null>(null);
  const [isZooming, setIsZooming] = useState(false);
  const [status, setStatus] = useState<GoogleMapStatus>(initialGoogleMapStatus);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((previous) => previous + 1);
  const handle = useMemo<GoogleMapHandle>(
    () => ({
      getCenter: () => runtimeRef.current?.adapter.getCenter() ?? null,
      panTo: (point, offset) =>
        runtimeRef.current?.adapter.panTo(point, offset),
      setZoom: (value) => runtimeRef.current?.adapter.setZoom(value),
      fitBounds: (bounds, padding) =>
        runtimeRef.current?.adapter.fitBounds(bounds, padding),
    }),
    [],
  );
  useImperativeHandle(ref, () => handle, [handle]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    setRuntime(null);
    setIsZooming(false);
    const initialStatus = initialGoogleMapStatus();
    setStatus(initialStatus);
    if (initialStatus === 'disabled') {
      notifyExternalApiDisabled('google-maps');
    }
    if (!isGoogleMapsAvailable) {
      return;
    }
    const controller = new AbortController();
    let ownedRuntime: MapRuntime | null = null;
    const preservedCamera = cameraRef.current;
    const authFailed = () => {
      controller.abort();
      ownedRuntime?.dispose();
      ownedRuntime = null;
      runtimeRef.current = null;
      setRuntime(null);
      setStatus('error');
      latest.current.onError?.(
        new Error(L('map:googleMap.text.googleMapsAuthenticationFailed')),
      );
    };
    window.addEventListener(mapsAuthErrorEvent, authFailed);
    void createGoogleMapRuntime(canvas, controller.signal, {
      center: preservedCamera?.center ?? latest.current.center,
      zoom: preservedCamera?.zoom ?? latest.current.zoom,
      options: latest.current.options,
      mapId,
      language,
      theme: resolvedTheme,
    }).then(
      (created) => {
        if (controller.signal.aborted) {
          created.dispose();
          return;
        }
        ownedRuntime = created;
        runtimeRef.current = created;
        setRuntime(created);
        setStatus('ready');
      },
      (error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (error instanceof GoogleMapsLocaleMismatchError) {
          window.location.reload();
          return;
        }
        setStatus('error');
        latest.current.onError?.(
          error instanceof Error ? error : new Error(String(error)),
        );
      },
    );
    return () => {
      controller.abort();
      window.removeEventListener(mapsAuthErrorEvent, authFailed);
      cameraRef.current =
        ownedRuntime?.adapter.getCamera() ?? cameraRef.current;
      runtimeRef.current = null;
      ownedRuntime?.dispose();
    };
  }, [L, attempt, language, mapId, resolvedTheme]);

  useEffect(() => {
    if (!runtime) {
      return;
    }
    const unsubscribeEvents = runtime.subscribeEvents({
      onMapClick: (event) => latest.current.onMapClick?.(event),
      onCenterChanged: (point) => latest.current.onCenterChanged?.(point),
      onZoomChanged: (value) => {
        setIsZooming(true);
        latest.current.onZoomChanged?.(value);
      },
    });
    const unsubscribeIdle = runtime.adapter.subscribeCameraChange(() => {
      setIsZooming(false);
    });
    return () => {
      unsubscribeEvents();
      unsubscribeIdle();
    };
  }, [runtime]);

  const lat = center?.lat;
  const lng = center?.lng;
  useEffect(() => {
    if (!runtime || lat === undefined || lng === undefined) {
      return;
    }
    const current = runtime.adapter.getCenter();
    if (current?.lat !== lat || current?.lng !== lng) {
      runtime.adapter.panTo({ lat, lng });
    }
  }, [runtime, lat, lng]);
  useEffect(() => {
    if (runtime && zoom !== undefined && runtime.adapter.getZoom() !== zoom) {
      runtime.adapter.setZoom(zoom);
    }
  }, [runtime, zoom]);
  useEffect(() => {
    if (options) {
      runtime?.setOptions(options);
    }
  }, [runtime, options]);
  useEffect(() => {
    if (
      runtime &&
      (!readyMapIdRef.current.initialized ||
        readyMapIdRef.current.mapId !== mapId)
    ) {
      readyMapIdRef.current = { initialized: true, mapId };
      latest.current.onReady?.(handle);
    }
  }, [runtime, handle, mapId]);

  const context = useMemo(
    () =>
      runtime
        ? {
            adapter: runtime.adapter,
            objects: runtime.objects,
            overlayHost: runtime.overlayHost,
            canvasRef,
            isZooming,
          }
        : null,
    [isZooming, runtime],
  );

  return (
    <div className={`google-map ${className ?? ''}`} style={style}>
      <div
        ref={canvasRef}
        className="google-map-canvas"
        data-scroll-gesture-surface
        aria-label={ariaLabel}
      />
      {status !== 'ready' &&
        (renderStatus ? (
          renderStatus(status, retry)
        ) : (
          <div
            className="google-map-status"
            role={status === 'loading' ? 'status' : 'alert'}
          >
            <p>
              {status === 'loading'
                ? L('map:mapCanvas.renderMapStatus.title.mapLoading')
                : status === 'disabled'
                  ? getExternalApiDisabledMessage('google-maps')
                  : status === 'missing-key'
                    ? L('map:googleMap.description.setUpMapConnection')
                    : L(
                        'map:googleMap.description.mapCannotBeLoadedCheckConnection',
                      )}
            </p>
            {status === 'error' && (
              <button type="button" onClick={retry}>
                {L('common:action.retry')}
              </button>
            )}
          </div>
        ))}
      {context && (
        <MapContext.Provider value={context}>
          {polylines?.map((line) => (
            <RuntimePolyline key={line.id} line={line} />
          ))}
          {children}
        </MapContext.Provider>
      )}
    </div>
  );
}
