import { CHAT_LIMITS, type ChatRequest } from '@trasolve/shared';
import { sendChat } from '../api/chat';
import { waitForDebugDelay, type DebugDelayCommand } from './debugDelay';
import type { ThreadRequestHandle } from './useThreadRequests';
import type {
  ChatSubmissionOptions,
  SubmissionLogger,
  SubmittedMessages,
} from './chatSubmissionTypes';

/** Capture the trip preamble once, then use either normal or streaming transport. */
export async function sendChatSubmission(
  options: ChatSubmissionOptions,
  threadId: string,
  request: ThreadRequestHandle,
  messages: SubmittedMessages,
  command: DebugDelayCommand,
  log: SubmissionLogger,
) {
  const { signal } = request.controller;
  if (command.kind === 'valid') {
    options.setDebugDelayPending(threadId, request, true);
    log('DELAY_STARTED');
    try {
      await waitForDebugDelay(command.delayMs, signal);
      log('DELAY_FINISHED');
    } finally {
      options.setDebugDelayPending(threadId, request, false);
    }
  }
  log('SEND_CHAT_STARTED', { messageCount: messages.length });
  const userMessages = messages.filter((message) => message.role === 'user');
  const preamble = await options.getRequestPreamble?.(
    userMessages.at(-1)?.content ?? '',
    userMessages.at(-2)?.content,
  );
  const systemMessages = preamble?.systemMessages ?? [];
  const requestWithContext: ChatRequest = {
    messages: [...systemMessages],
    ...(options.model ? { model: options.model } : {}),
    ...(preamble?.tools ? { tools: preamble.tools } : {}),
  };
  const history = fitConversationHistory(requestWithContext, messages);
  if (!history.length) {
    throw new Error(
      options.L(
        'ai:mapAiPanel.submitMessage.error.answerCouldNotBeRetrievedTry',
      ),
    );
  }
  signal.throwIfAborted();
  const result = await (options.sendRequest ?? sendChat)(
    {
      ...requestWithContext,
      messages: [...systemMessages, ...history],
    },
    signal,
    threadId,
  );
  log('SEND_CHAT_RESOLVED');
  signal.throwIfAborted();
  return { result, context: preamble?.context };
}

function fitConversationHistory(
  preamble: ChatRequest,
  messages: SubmittedMessages,
): SubmittedMessages {
  const encoder = new TextEncoder();
  const size = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
  let remaining = CHAT_LIMITS.bodyBytes - size(preamble);
  let start = messages.length;
  const slots = CHAT_LIMITS.messages - preamble.messages.length;
  const earliest = Math.max(0, messages.length - slots);
  while (start > earliest) {
    // Reserve one byte for the separator between messages in the JSON array.
    const bytes = size(messages[start - 1]) + 1;
    if (bytes > remaining) {
      break;
    }
    remaining -= bytes;
    start--;
  }
  return messages.slice(start);
}
