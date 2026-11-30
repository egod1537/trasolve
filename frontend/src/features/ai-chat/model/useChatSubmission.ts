import { parseDebugDelayCommand, type DebugDelayCommand } from './debugDelay';
import { logThreadRequestLifecycle } from './requestLifecycle';
import {
  appendSubmittedMessage,
  appendChatAnswer,
  recoverChatSubmission,
} from './chatSubmissionMessages';
import { sendChatSubmission } from './chatSubmissionRequest';
import { ChatResponseError } from '../api/chatResponseError';
import type {
  ChatSubmissionOptions,
  SubmissionLogger,
} from './chatSubmissionTypes';

export function useChatSubmission(options: ChatSubmissionOptions) {
  return async (followUp?: { threadId: string; text: string }) => {
    const {
      selectedThreadIdRef,
      draftsRef,
      isThreadSending,
      beginRequest,
      finishRequest,
      L,
    } = options;
    const threadId = selectedThreadIdRef.current;
    if (followUp && followUp.threadId !== threadId) {
      return;
    }
    const content = (
      followUp?.text ??
      draftsRef.current[threadId] ??
      ''
    ).trim();
    if (!content || isThreadSending(threadId)) {
      return;
    }
    const command: DebugDelayCommand = followUp
      ? { kind: 'none' }
      : parseDebugDelayCommand(content);
    const request = command.kind === 'invalid' ? null : beginRequest(threadId);
    if (command.kind !== 'invalid' && !request) {
      return;
    }
    const log: SubmissionLogger = (stage, details = {}) => {
      if (request) {
        logThreadRequestLifecycle(stage, {
          ...request,
          ...details,
          threadId,
          selectedThreadId: selectedThreadIdRef.current,
        });
      }
    };
    const submission = appendSubmittedMessage(
      options,
      threadId,
      content,
      command,
      log,
      followUp === undefined,
    );
    if (!submission || command.kind === 'invalid' || !request) {
      if (request) {
        finishRequest(threadId, request);
      }
      return;
    }
    try {
      const { result, context } = await sendChatSubmission(
        options,
        threadId,
        request,
        submission.requestMessages,
        command,
        log,
      );
      if (!request.controller.signal.aborted) {
        appendChatAnswer(
          options,
          threadId,
          submission.messageId,
          result,
          context,
          log,
        );
      }
    } catch (cause) {
      if (request.controller.signal.aborted) {
        return;
      }
      const message =
        cause instanceof Error
          ? cause.message
          : L('ai:mapAiPanel.submitMessage.error.answerCouldNotBeRetrievedTry');
      recoverChatSubmission(options, threadId, submission.messageId, {
        message,
        ...(cause instanceof ChatResponseError && cause.code
          ? { code: cause.code }
          : {}),
      });
    } finally {
      if (request.controller.signal.reason === 'explicit-cancel') {
        recoverChatSubmission(options, threadId, submission.messageId, null);
      }
      finishRequest(threadId, request);
    }
  };
}
