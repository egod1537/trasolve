import { useBilling } from '@/features/billing';
import { useL } from '@/shared/i18n';
import { Button } from '@/shared/ui/Button';
import type { ChatThreadError } from '../model/chatTypes';

export function ChatErrorMessage({
  error,
  className,
}: {
  error: ChatThreadError;
  className: string;
}) {
  const L = useL();
  const billing = useBilling();
  return (
    <div className={className} role="alert">
      <p>{error.message}</p>
      {error.code === 'TOKENS_INSUFFICIENT' &&
        billing.summary?.topupAvailable && (
          <Button size="sm" aria-haspopup="dialog" onClick={billing.openTopups}>
            {L('auth:billing.topup')}
          </Button>
        )}
    </div>
  );
}
