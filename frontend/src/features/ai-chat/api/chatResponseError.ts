import {
  billingErrorMessage,
  readBillingErrorCode,
} from '@/shared/api/billingErrors';
import { L } from '@/shared/i18n';

export class ChatResponseError extends Error {
  public constructor(body: unknown) {
    const code = readBillingErrorCode(body);
    super(
      billingErrorMessage(code) ??
        L('errors:chat.error.answerCouldNotBeRetrievedTry'),
    );
    this.code = code;
  }

  public readonly code: string | null;
}
