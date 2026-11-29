import type { BillingSummary } from '@trasolve/shared';
import { L } from '@/shared/i18n';
import {
  abandonCheckout,
  BillingRequestError,
  confirmCheckout,
  fetchBillingSummary,
  fetchCheckoutStatus,
} from '../api/billingApi';
import type { BillingResult, PaymentReturn } from './billingStateTypes';
import {
  submitCheckoutConfirmation,
  type CheckoutConfirmation,
  type CheckoutRecovery,
} from './checkoutConfirmation';

type CheckoutResolution = {
  value: BillingSummary;
  result: BillingResult;
  celebrate?: boolean;
};

export function getCheckoutResult(
  { outcome, upgrade }: CheckoutConfirmation,
  summary: BillingSummary,
): BillingResult {
  const cancelled =
    outcome === 'cancel' && !(upgrade && summary.wallet.plan === 'pro');
  return { kind: cancelled ? 'cancelled' : 'success' };
}

export async function recoverCheckout(
  confirmation: CheckoutRecovery,
  cancel: boolean,
  signal: AbortSignal,
) {
  if ('kind' in confirmation) {
    return recoverPaymentReturn(confirmation.orderId, cancel, signal);
  }
  const value = await submitCheckoutConfirmation(confirmation);
  return {
    value,
    result: getCheckoutResult(confirmation, value),
    celebrate: confirmation.outcome === 'success',
  };
}

export async function settlePaymentCallback(
  callback: PaymentReturn,
  signal: AbortSignal,
): Promise<
  | CheckoutResolution
  | { result: BillingResult; value?: never; celebrate?: never }
> {
  if (callback.success) {
    const value = await confirmCheckout(callback.input);
    return { value, result: { kind: 'success' }, celebrate: true };
  }
  if (!callback.input.orderId) {
    return { result: { kind: 'cancelled' } };
  }
  const resolution = await recoverPaymentReturn(
    callback.input.orderId,
    true,
    signal,
  );
  if (!resolution) {
    throw new BillingRequestError(
      'PAYMENT_PENDING',
      409,
      L('auth:billing.pending'),
    );
  }
  return resolution;
}

async function recoverPaymentReturn(
  orderId: string,
  cancel: boolean,
  signal: AbortSignal,
): Promise<CheckoutResolution | null> {
  const abandoned = cancel ? await abandonCheckout(orderId) : undefined;
  const status = await fetchCheckoutStatus(orderId, signal);
  if (status === 'pending') {
    return null;
  }
  const value = abandoned ?? (await fetchBillingSummary(signal));
  switch (status) {
    case 'paid':
      return { value, result: { kind: 'success' }, celebrate: true };
    case 'cancelled':
      return { value, result: { kind: 'cancelled' } };
    case 'failed':
      return {
        value,
        result: { kind: 'error', message: L('auth:billing.declined') },
      };
    case 'refunded':
      return {
        value,
        result: { kind: 'error', message: L('auth:billing.expired') },
      };
  }
}

export function canRetryCheckout(cause: unknown): boolean {
  return (
    !(cause instanceof BillingRequestError) ||
    cause.code === 'PAYMENT_PENDING' ||
    cause.status === 408 ||
    cause.status === 429 ||
    cause.status >= 500
  );
}
