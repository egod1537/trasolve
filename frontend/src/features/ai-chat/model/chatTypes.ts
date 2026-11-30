import {
  type ChatMessage,
  type ChatRequest,
  type ChatResponse,
  type ChatToolProgress,
  type ChatWebImage,
} from '@trasolve/shared';

/** Request context is captured with its answer so actions use the original trip snapshot. */
export type ChatRequestPreamble = {
  systemMessages: readonly ChatMessage[];
  context?: string;
  /** Tools the model may call for this request (edit mode only). */
  tools?: ChatRequest['tools'];
};

export type ChatSessionOptions = {
  open: boolean;
  persistenceKey?: string;
  getRequestPreamble?: (
    userRequest: string,
    previousUserRequest?: string,
  ) => Promise<ChatRequestPreamble>;
  model?: string;
  onGeneratingChange?: (generating: boolean) => void;
  onUnreadPreviewsChange?: (previews: MapAiUnreadPreview[]) => void;
};

export type ChatSubmissionResult = ChatResponse & {
  toolProgress?: readonly ChatToolProgress[];
};

export type UiChatMessage = ChatMessage & {
  id: string;
  createdAt: number;
  unread: boolean;
  awaitingResponse?: true;
  requestContent?: string | null;
  /** Opaque context captured when the request for this answer was sent. */
  requestContext?: string;
  placeRecommendations?: import('@trasolve/shared').ChatResponse['placeRecommendations'];
  followUps?: string[];
  summary?: string;
  toolProgress?: readonly ChatToolProgress[];
  webImages?: ChatWebImage[];
};

export type MapAiUnreadPreview = {
  messageId: string;
  threadId: string;
  threadTitle: string;
  content: string;
  createdAt: number;
};

export type MapAiPanelHandle = {
  viewSelectedThread(): void;
  viewThread(threadId: string): void;
};

export type ChatThread = {
  id: string;
  title: string;
  titleIsDefault: boolean;
  messages: UiChatMessage[];
  updatedAt: number;
  archived: boolean;
  error: ChatThreadError | null;
};

export type ChatThreadError = { message: string; code?: string };

export type PersistedProductChat = {
  messages: UiChatMessage[];
  draft: string;
};
