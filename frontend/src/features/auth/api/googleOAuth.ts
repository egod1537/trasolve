import {
  API_ROUTES,
  googleOAuthResultSchema,
  type GoogleOAuthResult,
} from '@trasolve/shared';
import { notifyExternalApiDisabled } from '@/shared/api/externalApiDisabled';
import { notifyAuthSessionChanged } from '@/shared/api/authEvents';

let resultRequest: Promise<GoogleOAuthResult> | undefined;

export function startGoogleOAuth(returnTo: string): void {
  const url = new URL(API_ROUTES.googleOAuthStart, window.location.origin);
  url.searchParams.set('returnTo', returnTo);
  window.location.assign(url.toString());
}

export function consumeGoogleOAuthResult(): Promise<GoogleOAuthResult> {
  resultRequest ??= requestGoogleOAuthResult();
  return resultRequest;
}

async function requestGoogleOAuthResult(): Promise<GoogleOAuthResult> {
  const response = await fetch(API_ROUTES.googleOAuthResult, {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error('Google OAuth result request failed');
  }

  const result = googleOAuthResultSchema.parse(await response.json());
  if (result.status === 'disabled') {
    notifyExternalApiDisabled('google-oauth');
  } else if (result.status === 'success') {
    notifyAuthSessionChanged();
  }
  return result;
}
