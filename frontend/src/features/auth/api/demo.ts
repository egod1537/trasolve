import {
  API_ROUTES,
  demoEnterResponseSchema,
  demoStatusSchema,
  type DemoStatus,
} from '@trasolve/shared';
import { notifyAuthSessionChanged } from '@/shared/api/authEvents';

const DEMO_STATUS_TIMEOUT_MS = 5000;
const DEMO_ENTRY_TIMEOUT_MS = 15000;

export async function fetchDemoStatus(): Promise<DemoStatus> {
  const response = await fetch(API_ROUTES.authDemo, {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(DEMO_STATUS_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error('Demo status request failed.');
  }
  return demoStatusSchema.parse(await response.json());
}

export async function enterDemo(
  requested: boolean,
  reset: boolean,
): Promise<ReturnType<typeof demoEnterResponseSchema.parse>> {
  const response = await fetch(API_ROUTES.authDemo, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(DEMO_ENTRY_TIMEOUT_MS),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Trasolve-Demo': '1',
    },
    body: JSON.stringify({ requested, reset }),
  });
  if (!response.ok) {
    throw new Error('Demo entry request failed.');
  }
  const result = demoEnterResponseSchema.parse(await response.json());
  notifyAuthSessionChanged();
  return result;
}
