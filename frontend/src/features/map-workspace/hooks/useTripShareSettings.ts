import { useCallback, useEffect, useState } from 'react';
import type {
  TripShareSettings,
  UpdateTripShareRequest,
} from '@trasolve/shared';
import {
  getTripShareSettings,
  updateTripShareSettings,
} from '@/shared/api/tripSharing';
import { useL } from '@/shared/i18n';
import { useTripEditController } from './useTrip';

type TripShareSettingsState = {
  settings: TripShareSettings | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  saveSettings: (
    input: UpdateTripShareRequest,
  ) => Promise<TripShareSettings | null>;
};

export function useTripShareSettings(tripId: string): TripShareSettingsState {
  const L = useL();
  const controller = useTripEditController();
  const [settings, setSettings] = useState<TripShareSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getTripShareSettings(tripId, controller.signal)
      .then((nextSettings) => {
        setSettings(nextSettings);
        setError(null);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError(L('trip:shareTripModal.error.loadFailed'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [L, tripId]);

  const saveSettings = useCallback(
    async (
      input: UpdateTripShareRequest,
    ): Promise<TripShareSettings | null> => {
      setSaving(true);
      setError(null);
      try {
        if (input.enabled && !settings?.enabled && !(await controller.save())) {
          setError(L('map:tripEditController.runSave.error.failedSaveTrip'));
          return null;
        }
        const nextSettings = await updateTripShareSettings(tripId, input);
        setSettings(nextSettings);
        return nextSettings;
      } catch {
        setError(L('trip:shareTripModal.error.updateFailed'));
        return null;
      } finally {
        setSaving(false);
      }
    },
    [controller, L, settings, tripId],
  );

  return { settings, loading, saving, error, saveSettings };
}
