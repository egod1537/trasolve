import { createContext, useContext } from 'react';
import type {
  BillingSummary,
  PaymentCheckout,
  PaymentProduct,
  PaymentProductId,
} from '@trasolve/shared';
import type { CheckoutDecision } from './billingStateTypes';

export type BillingContextValue = {
  summary: BillingSummary | null;
  loading: boolean;
  changingTokenMode: boolean;
  toggleDebugUnlimited: () => Promise<void>;
  busy: boolean;
  error: string | null;
  authenticated: boolean;
  pendingCheckout: PaymentCheckout | null;
  checkoutRetry: CheckoutDecision | undefined;
  plansOpen: boolean;
  initialPlansTab: PaymentProduct['kind'];
  dialogId: string;
  openPlans: () => void;
  openTopups: () => void;
  closePlans: () => void;
  refresh: () => Promise<void>;
  purchase: (product: PaymentProductId) => Promise<void>;
  finishCheckout: (outcome: CheckoutDecision) => Promise<void>;
  cancelSubscription: (immediate?: boolean) => Promise<void>;
  login: () => void;
};
export const BillingContext = createContext<BillingContextValue | null>(null);
export function useBilling(): BillingContextValue {
  const context = useContext(BillingContext);
  if (!context) {
    throw new Error('Billing provider is missing.');
  }
  return context;
}
