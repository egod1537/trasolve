import { useState } from 'react';
import type { PaymentCheckout, PaymentProductId } from '@trasolve/shared';
import { abandonCheckout, createCheckout } from '../api/billingApi';
import {
  createCheckoutProvider,
  isCheckoutCancellation,
} from '../api/checkoutProvider';
import type { BillingWorkflow, CheckoutDecision } from './billingStateTypes';
import {
  canRetryCheckout,
  getCheckoutResult,
  recoverCheckout,
} from './checkoutOutcome';
import {
  clearCheckoutConfirmation,
  rememberCheckoutConfirmation,
  submitCheckoutConfirmation,
} from './checkoutConfirmation';

export function useBillingCheckout(
  userId: string | null,
  { account, activity, report, onPaid, formatFailure }: BillingWorkflow,
) {
  const [pendingCheckout, setPendingCheckout] = useState<{
    order: PaymentCheckout;
    retry?: CheckoutDecision;
  } | null>(null);
  const purchase = async (product: PaymentProductId) => {
    if (!userId || pendingCheckout) {
      return;
    }
    const operation = activity.begin('payment');
    if (!operation) {
      return;
    }
    account.clearError();
    let order: PaymentCheckout | undefined;
    try {
      order = await createCheckout(product);
      if (!operation.isCurrent()) {
        return;
      }
      const outcome = await createCheckoutProvider(order.mode).start(
        order,
        operation.signal,
      );
      if (operation.isCurrent() && outcome === 'confirm') {
        setPendingCheckout({ order });
      }
    } catch (cause) {
      if (!operation.isCurrent()) {
        return;
      }
      const cancelled = isCheckoutCancellation(cause);
      const resolution =
        order && cancelled
          ? await recoverCheckout(
              { kind: 'provider-return', orderId: order.orderId },
              true,
              operation.signal,
            ).catch(() => null)
          : null;
      if (order && !cancelled) {
        await abandonCheckout(order.orderId).catch(() => undefined);
      }
      if (!operation.isCurrent()) {
        return;
      }
      if (order && resolution) {
        account.publish(resolution.value);
        report(resolution.result);
        if (resolution.celebrate) {
          onPaid({
            orderId: order.orderId,
            plan: resolution.value.wallet.plan,
          });
        }
      } else {
        report({ kind: 'error', message: formatFailure(cause) });
      }
    } finally {
      operation.finish();
    }
  };
  const finishCheckout = async (outcome: CheckoutDecision) => {
    if (
      !userId ||
      !pendingCheckout ||
      (pendingCheckout.retry && pendingCheckout.retry !== outcome) ||
      (pendingCheckout.order.mode !== 'debug' && outcome === 'failure')
    ) {
      return;
    }
    const { order } = pendingCheckout;
    const operation = activity.begin('payment');
    if (!operation) {
      return;
    }
    account.clearError();
    const confirmation = {
      orderId: order.orderId,
      mode: order.mode,
      outcome,
      upgrade: Boolean(order.upgrade),
    };
    rememberCheckoutConfirmation(userId, confirmation);
    let close = true;
    try {
      const value = await submitCheckoutConfirmation(confirmation);
      if (!operation.isCurrent()) {
        return;
      }
      account.publish(value);
      const result = getCheckoutResult(confirmation, value);
      report(result);
      if (result.kind === 'success' && outcome === 'success') {
        onPaid({ orderId: order.orderId, plan: value.wallet.plan });
      }
    } catch (cause) {
      close = !canRetryCheckout(cause);
      if (operation.isCurrent()) {
        if (!close) {
          setPendingCheckout({ order, retry: outcome });
        }
        report({ kind: 'error', message: formatFailure(cause) });
      }
    } finally {
      if (operation.isCurrent() && close) {
        clearCheckoutConfirmation(userId, order.orderId);
        setPendingCheckout(null);
      }
      operation.finish();
    }
  };
  return {
    pendingCheckout: pendingCheckout?.order ?? null,
    checkoutRetry: pendingCheckout?.retry,
    purchase,
    finishCheckout,
  };
}
