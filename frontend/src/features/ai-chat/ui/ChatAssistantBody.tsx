import type { ReactNode } from 'react';
import {
  readChatAssistantDocument,
  type ChatAssistantDocument,
  type ChatResponse,
} from '@trasolve/shared';
import { useL } from '@/shared/i18n';
import { ChatMarkdown } from './ChatMarkdown';

export type RenderChatAssistantActions = (
  content: string,
  context: string | undefined,
  messageId: string,
  document: Exclude<ChatAssistantDocument, { kind: 'text' }>,
) => ReactNode;

export function ChatAssistantBody({
  content,
  context,
  messageId,
  placeRecommendations,
  renderActions,
}: {
  content: string;
  context?: string;
  messageId: string;
  placeRecommendations?: ChatResponse['placeRecommendations'];
  renderActions?: RenderChatAssistantActions;
}) {
  const L = useL();
  const document = readChatAssistantDocument(content, !!renderActions);
  if (document.kind !== 'text') {
    return (
      renderActions?.(content, context, messageId, document) ?? (
        <p>{L('common:featureSection.features.title.travelItinerary')}</p>
      )
    );
  }
  return (
    <>
      <ChatMarkdown content={content} />
      {placeRecommendations?.length ? (
        <ol className="chat-place-recommendations">
          {placeRecommendations.map(
            ({ id, name, reason, sourceLabel, sourceUrl }) => (
              <li key={id}>
                <strong>{name}</strong>
                <p>{reason}</p>
                <cite>
                  <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
                    {sourceLabel}
                  </a>
                </cite>
              </li>
            ),
          )}
        </ol>
      ) : null}
    </>
  );
}
