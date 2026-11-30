import type { ReactNode } from 'react';
import type { ChatSessionOptions } from '../model/chatTypes';
import type { RenderChatAssistantActions } from './ChatAssistantBody';

export type Props = ChatSessionOptions & {
  modal?: boolean;
  singleSession?: boolean;
  renderAssistantActions?: RenderChatAssistantActions;
  /** Always visible above the messages, independent of any message. */
  notice?: ReactNode;
  onClose?: () => void;
};
