import { useState } from 'react';
import { useL } from '@/shared/i18n';
import type { BillingResult, BillingWorkflow } from './billingStateTypes';
import { canRetryCheckout, recoverCheckout } from './checkoutOutcome';
import {
  clearCheckoutConfirmation,
  readCheckoutConfirmation,
} from './checkoutConfirmation';
import { parsePaymentReturn } from './paymentReturn';

type RecoveryFailure = { message: string; canCancel: boolean };

export function useCheckoutRecovery(
  userId: string | null,
  workflow: BillingWorkflow,
): BillingResult | null {
  const L = useL();
  const pendingMessage = L('auth:billing.pending');
  const [confirmation, setConfirmation] = useState(() =>
    userId && !parsePaymentReturn(new URL(window.location.href))
      ? readCheckoutConfirmation(userId)
      : null,
  );
  const [failure, setFailure] = useState<RecoveryFailure | null>(null);

  const resolve = async (cancel = false) => {
    if (!userId || !confirmation) {
      return;
    }
    const { orderId } = confirmation;
    const operation = workflow.activity.begin('payment');
    if (!operation) {
      return;
    }
    const finish = () => {
      clearCheckoutConfirmation(userId, orderId);
      setConfirmation(null);
    };
    try {
      const recovery = await recoverCheckout(
        confirmation,
        cancel,
        operation.signal,
      );
      if (!operation.isCurrent()) {
        return;
      }
      if (!recovery) {
        reportRetry(pendingMessage, true);
        return;
      }
      const { value, result, celebrate } = recovery;
      finish();
      workflow.account.publish(value);
      workflow.report(result);
      if (celebrate && result.kind === 'success') {
        workflow.onPaid({ orderId, plan: value.wallet.plan });
      }
    } catch (cause) {
      if (operation.isCurrent()) {
        const message = workflow.formatFailure(cause);
        if (canRetryCheckout(cause)) {
          reportRetry(message, cancel || Boolean(failure?.canCancel));
        } else {
          finish();
          workflow.report({ kind: 'error', message });
        }
      }
    } finally {
      operation.finish();
    }
  };

  const recoveryResult = (
    message: string,
    canCancel: boolean,
  ): BillingResult => ({
    kind: 'error',
    message,
    retry: () => resolve(),
    ...(canCancel ? { cancel: () => resolve(true) } : {}),
  });
  const reportRetry = (message: string, canCancel: boolean) => {
    setFailure({ message, canCancel });
    workflow.report(recoveryResult(message, canCancel));
  };
  return confirmation
    ? recoveryResult(
        failure?.message ?? pendingMessage,
        Boolean(failure?.canCancel),
      )
    : null;
}
