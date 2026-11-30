import type {
  ChatSubmissionResult,
  ChatThreadError,
  UiChatMessage,
} from './chatTypes';
import type { DebugDelayCommand } from './debugDelay';
import {
  buildChatRequestMessages,
  recoverPendingChatMessage,
} from './chatThreads';
import type {
  ChatSubmissionStore,
  SubmissionLogger,
  SubmittedMessages,
} from './chatSubmissionTypes';

export function appendSubmittedMessage(
  store: ChatSubmissionStore,
  threadId: string,
  content: string,
  command: DebugDelayCommand,
  log: SubmissionLogger,
  clearDraft: boolean,
): { messageId: string; requestMessages: SubmittedMessages } | null {
  const submittedAt = Date.now();
  const message: UiChatMessage = {
    id: `user-${store.nextMessageIdRef.current++}`,
    role: 'user',
    content,
    createdAt: submittedAt,
    unread: false,
    requestContent:
      command.kind === 'valid'
        ? command.prompt
        : command.kind === 'invalid'
          ? null
          : undefined,
  };
  const current = store.threadMessagesRef.current.get(threadId);
  if (!current) {
    logDroppedMessage(store, threadId, log);
    return null;
  }
  const requestMessages = buildChatRequestMessages([...current, message]);
  const messages = [
    ...current,
    command.kind === 'invalid'
      ? message
      : { ...message, awaitingResponse: true as const },
  ];
  store.threadMessagesRef.current.set(threadId, messages);
  log('USER_MESSAGE_APPENDED', { messageCount: messages.length });
  store.setThreads((threads) =>
    threads.map((thread) =>
      thread.id === threadId
        ? {
            ...thread,
            messages,
            updatedAt: submittedAt,
            error:
              command.kind === 'invalid' ? { message: command.error } : null,
          }
        : thread,
    ),
  );
  if (clearDraft) {
    store.draftsRef.current = { ...store.draftsRef.current, [threadId]: '' };
    store.setDrafts(store.draftsRef.current);
  }
  return { messageId: message.id, requestMessages };
}

export function appendChatAnswer(
  store: ChatSubmissionStore,
  threadId: string,
  messageId: string,
  result: ChatSubmissionResult,
  context: string | undefined,
  log: SubmissionLogger,
): void {
  const completedAt = Date.now();
  const message: UiChatMessage = {
    ...result.message,
    ...(result.placeRecommendations
      ? { placeRecommendations: result.placeRecommendations }
      : {}),
    ...(result.followUps ? { followUps: result.followUps } : {}),
    ...(result.summary ? { summary: result.summary } : {}),
    ...(result.toolProgress?.length
      ? { toolProgress: result.toolProgress }
      : {}),
    ...(result.webImages ? { webImages: result.webImages } : {}),
    id: `assistant-${store.nextMessageIdRef.current++}`,
    createdAt: completedAt,
    unread:
      !store.openRef.current || store.selectedThreadIdRef.current !== threadId,
    ...(context === undefined ? {} : { requestContext: context }),
  };
  let latest = store.threadMessagesRef.current.get(threadId);
  if (!latest && store.threadIdsRef.current.has(threadId)) {
    latest = store.threadsRef.current.find(
      (thread) => thread.id === threadId,
    )?.messages;
    if (latest) {
      store.threadMessagesRef.current.set(threadId, latest);
    }
  }
  if (!latest) {
    logDroppedMessage(store, threadId, log);
    return;
  }
  const answered = latest.map((item) =>
    item.id === messageId ? { ...item, awaitingResponse: undefined } : item,
  );
  const messages = [...answered, message];
  store.threadMessagesRef.current.set(threadId, messages);
  log('ASSISTANT_MESSAGE_APPENDED', { messageCount: messages.length });
  store.setThreads((threads) =>
    threads.map((thread) =>
      thread.id === threadId
        ? { ...thread, messages, updatedAt: completedAt }
        : thread,
    ),
  );
}

export function recoverChatSubmission(
  store: ChatSubmissionStore,
  threadId: string,
  messageId: string,
  error: ChatThreadError | null,
): void {
  const messages = store.threadMessagesRef.current.get(threadId);
  if (!messages) {
    return;
  }
  const draft = store.draftsRef.current[threadId] ?? '';
  const recovery = recoverPendingChatMessage(
    { messages, draft },
    messageId,
    error !== null,
  );
  if (recovery.messages === messages) {
    return;
  }
  const isLatest = messages.at(-1)?.id === messageId;
  store.threadMessagesRef.current.set(threadId, recovery.messages);
  store.setThreads((threads) =>
    threads.map((thread) =>
      thread.id === threadId
        ? {
            ...thread,
            messages: recovery.messages,
            error: isLatest ? error : thread.error,
          }
        : thread,
    ),
  );
  if (recovery.draft !== draft) {
    store.draftsRef.current = {
      ...store.draftsRef.current,
      [threadId]: recovery.draft,
    };
    store.setDrafts(store.draftsRef.current);
  }
}

function logDroppedMessage(
  store: ChatSubmissionStore,
  threadId: string,
  log: SubmissionLogger,
) {
  log('REQUEST_DROPPED', {
    reason: store.threadIdsRef.current.has(threadId)
      ? 'missing-message-snapshot'
      : 'thread-deleted',
  });
}
