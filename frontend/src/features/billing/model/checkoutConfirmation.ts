import { checkoutSchema } from '@trasolve/shared';
import { z } from 'zod';
import { isDebugMode } from '@/shared/config/debugMode';
import { abandonCheckout, confirmCheckout } from '../api/billingApi';

const confirmationSchema = z.object({
  orderId: z.uuid(),
  mode: checkoutSchema.shape.mode,
  outcome: z.enum(['success', 'failure', 'cancel']),
  upgrade: z.boolean(),
});
const checkoutRecoverySchema = z.union([
  confirmationSchema,
  z.object({ kind: z.literal('provider-return'), orderId: z.uuid() }),
]);

export type CheckoutConfirmation = z.infer<typeof confirmationSchema>;
export type CheckoutRecovery = z.infer<typeof checkoutRecoverySchema>;

export function submitCheckoutConfirmation({
  orderId,
  mode,
  outcome,
}: CheckoutConfirmation) {
  return outcome === 'cancel' && mode !== 'debug'
    ? abandonCheckout(orderId)
    : confirmCheckout({
        orderId,
        ...(mode === 'debug' ? { outcome } : {}),
      });
}

export function readCheckoutConfirmation(
  userId: string,
): CheckoutRecovery | null {
  try {
    const value = window.sessionStorage.getItem(confirmationKey(userId));
    const parsed = checkoutRecoverySchema.safeParse(
      JSON.parse(value ?? 'null'),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function rememberCheckoutConfirmation(
  userId: string,
  confirmation: CheckoutRecovery,
): void {
  if (!checkoutRecoverySchema.safeParse(confirmation).success) {
    return;
  }
  try {
    window.sessionStorage.setItem(
      confirmationKey(userId),
      JSON.stringify(confirmation),
    );
  } catch {
    // The open checkout keeps its confirmation in memory if storage fails.
  }
}

export function clearCheckoutConfirmation(
  userId: string,
  orderId: string,
): void {
  if (readCheckoutConfirmation(userId)?.orderId !== orderId) {
    return;
  }
  try {
    window.sessionStorage.removeItem(confirmationKey(userId));
  } catch {
    // The persisted order still resolves repeated confirmation requests.
  }
}

function confirmationKey(userId: string): string {
  const context = isDebugMode(window.location.search) ? 'debug' : 'default';
  return `trasolve.billing.confirmation:${context}:${userId}`;
}
