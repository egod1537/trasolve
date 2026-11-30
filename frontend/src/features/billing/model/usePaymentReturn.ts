import { useEffect, useRef, useState } from 'react';
import type { BillingResult, BillingWorkflow } from './billingStateTypes';
import {
  clearCheckoutConfirmation,
  rememberCheckoutConfirmation,
} from './checkoutConfirmation';
import { canRetryCheckout, settlePaymentCallback } from './checkoutOutcome';
import { parsePaymentReturn } from './paymentReturn';

type ReturnFailure = Extract<BillingResult, { kind: 'error' }>;

export function usePaymentReturn(
  userId: string | null,
  workflow: BillingWorkflow,
) {
  const started = useRef(false);
  const [recovery, setRecovery] = useState<ReturnFailure | null>(null);
  useEffect(() => {
    if (!userId || started.current) {
      return;
    }
    const callback = parsePaymentReturn(new URL(window.location.href));
    if (!callback) {
      return;
    }
    started.current = true;
    const { orderId } = callback.input;
    rememberCheckoutConfirmation(userId, { kind: 'provider-return', orderId });
    window.history.replaceState(null, '', callback.cleanUrl);
    const settle = async () => {
      const operation = workflow.activity.begin('payment');
      if (!operation) {
        return;
      }
      try {
        const { value, result, celebrate } = await settlePaymentCallback(
          callback,
          operation.signal,
        );
        if (!operation.isCurrent()) {
          return;
        }
        clearCheckoutConfirmation(userId, orderId);
        setRecovery(null);
        workflow.report(result);
        if (value) {
          workflow.account.publish(value);
          if (celebrate) {
            workflow.onPaid({ orderId, plan: value.wallet.plan });
          }
        }
      } catch (cause) {
        if (operation.isCurrent()) {
          const retryable = canRetryCheckout(cause);
          if (!retryable) {
            clearCheckoutConfirmation(userId, orderId);
          }
          const failure: ReturnFailure = {
            kind: 'error',
            message: workflow.formatFailure(cause),
            ...(retryable ? { retry: settle } : {}),
          };
          setRecovery(failure.retry ? failure : null);
          workflow.report(failure);
        }
      } finally {
        operation.finish();
      }
    };
    // Begin after StrictMode's initial effect cleanup/replay, exactly once.
    void Promise.resolve().then(settle);
  }, [userId, workflow]);
  return recovery;
}
