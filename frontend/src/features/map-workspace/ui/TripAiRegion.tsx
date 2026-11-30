import { TripPlanAction } from './TripPlanAction';
import { useTripAssistantDisposition } from './useTripAssistantDisposition';
import { commandFingerprint } from '../command-console/commandFingerprint';
import {
  commandAiInstructions,
  readCommandProposal,
} from '../command-console/commandAi';
import { useCommandRuntime } from '../command-console/CommandProvider';
import { WorkspaceCommandAction } from '../command-console/WorkspaceCommandAction';
import { useTripData } from '@/features/map-workspace/hooks/useTrip';
import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { chatMessageSchema } from '@trasolve/shared';
import { MapAiRegion, type ChatRequestPreamble } from '@/features/ai-chat';
import {
  useTripState,
  useTripEditController,
  useTripMode,
  useTripSnapshotReader,
} from '../hooks/useTrip';
import { useL } from '@/shared/i18n';
import { createTripCommandPlanContext } from '../ai-command/TripCommandPlanContext';
import { createTripCommandPlanSystemMessages } from '../ai-command/TripCommandPlanContextParts';
import { parseTripCommandPlanText } from '../ai-command/TripCommandPlanParser';
import { readFollowUpTripDestination } from '../ai-command/TripCommandPlanRequestedDestination';

type Props = {
  mobileScreen?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Current map selection (place IDs in selection order); never synthesized. */
  selectedPlaceIds?: readonly string[];
};

export function TripAiRegion(props: Props) {
  const mode = useTripMode();
  const trip = useTripData();
  return mode === 'edit' ? (
    <EditableTripAiRegion key={trip.id} {...props} />
  ) : (
    <MapAiRegion key={trip.id} singleSession {...props} />
  );
}

function EditableTripAiRegion({ selectedPlaceIds = [], ...props }: Props) {
  const trip = useTripData();
  const readTrip = useTripSnapshotReader();
  const runtime = useCommandRuntime();
  const L = useL();
  const currentRequest = useRef<string>(undefined);
  const [requestId, setRequestId] = useState<string>();
  const placeRequestIsCurrent = useCallback(
    (id: string) => id === requestId && id === currentRequest.current,
    [requestId],
  );
  const getRequestPreamble = async (
    userRequest: string,
    previousUserRequest?: string,
  ): Promise<ChatRequestPreamble> => {
    // Freeze the selection at send time, before any await, and return it with
    // the system message. It is stored on that request's answer, so the Plan in
    // the answer is only ever prepared against the selection the model saw.
    const id = crypto.randomUUID();
    currentRequest.current = id;
    setRequestId(id);
    const selection = [...selectedPlaceIds];
    const snapshot = readTrip();
    const planContext = await createTripCommandPlanContext(snapshot, selection);
    const contents = createTripCommandPlanSystemMessages(planContext);
    contents?.push(...commandAiInstructions(runtime.available));
    const messages = (contents ?? []).map((content) =>
      chatMessageSchema.safeParse({ role: 'system', content }),
    );
    // A context that cannot be sent whole is never sent in part.
    if (!contents || messages.some((message) => !message.success)) {
      throw new Error(L('errors:chat.error.answerCouldNotBeRetrievedTry'));
    }
    return {
      systemMessages: messages.flatMap((message) =>
        message.success ? [message.data] : [],
      ),
      context: JSON.stringify({
        requestId: id,
        planBase: {
          tripId: planContext.trip.tripId,
          fingerprint: planContext.trip.fingerprint,
        },
        userRequest,
        previousUserRequest,
        followUpDestination: readFollowUpTripDestination(
          userRequest,
          previousUserRequest,
        ),
        version: 1,
        selectedPlaceIds: selection,
        commandTrip: commandFingerprint(snapshot),
      }),
      tools: ['propose_trip_command_plan'],
    };
  };
  return (
    <MapAiRegion
      {...props}
      singleSession
      persistenceKey={`trasolve.trip-chat.v1:${trip.userId}:${trip.id}`}
      getRequestPreamble={getRequestPreamble}
      notice={<TripRecoveryNotice />}
      renderAssistantActions={(content, context, messageId) =>
        renderTripAssistantActions(
          content,
          context,
          messageId,
          placeRequestIsCurrent,
        )
      }
    />
  );
}

/** Only recognized structured responses replace the ordinary chat body. */
function renderTripAssistantActions(
  content: string,
  context: string | undefined,
  messageId: string,
  placeRequestIsCurrent: (requestId: string) => boolean,
) {
  const command = readCommandProposal(content);
  const parsed = parseTripCommandPlanText(content);
  if (command || parsed.success || parsed.error.kind !== 'json_parse') {
    return (
      <TripAssistantAction
        command={command}
        content={content}
        requestContext={context}
        messageId={messageId}
        placeRequestIsCurrent={placeRequestIsCurrent}
      />
    );
  }
  return null;
}

function TripAssistantAction({
  command,
  content,
  requestContext,
  messageId,
  placeRequestIsCurrent,
}: {
  command: ReturnType<typeof readCommandProposal>;
  content: string;
  requestContext: string | undefined;
  messageId: string;
  placeRequestIsCurrent: (requestId: string) => boolean;
}) {
  const trip = useTripData();
  const L = useL();
  const { disposition, restoring, finish, recordRecoveryReceipt } =
    useTripAssistantDisposition(trip, messageId, content, requestContext);
  if (restoring) {
    return <p role="status">{L('common:routes.loadingLabel.pageLoading')}</p>;
  }
  if (disposition === 'canceled') {
    return (
      <p role="status">{L('common:jobs.jOBSTATUSLABELS.text.canceled')}</p>
    );
  }
  if (disposition === 'applied') {
    return <p role="status">{L('common:jobs.jOBSTATUSLABELS.text.done')}</p>;
  }
  const actions = {
    onApplied: () => finish('applied'),
    onCancel: () => finish('canceled'),
  };
  return command ? (
    <WorkspaceCommandAction
      command={command}
      requestContext={requestContext}
      {...actions}
    />
  ) : (
    <TripPlanAction
      content={content}
      requestContext={requestContext}
      recordRecoveryReceipt={recordRecoveryReceipt}
      placeRequestIsCurrent={placeRequestIsCurrent}
      {...actions}
    />
  );
}

/**
 * Recovery entry point for an unconfirmed save. It belongs to the Trip session
 * (the controller), not to any Plan card, so closing a card cannot remove it.
 */
function TripRecoveryNotice() {
  const L = useL();
  const { status, error } = useTripState();
  const controller = useTripEditController();
  const unconfirmed =
    useSyncExternalStore(
      controller.subscribeRecovery,
      controller.getRecoverySnapshot,
      controller.getRecoverySnapshot,
    ) === 'unknown_commit';
  const [busy, setBusy] = useState(false);
  if (!unconfirmed) {
    return null;
  }
  const reconcile = async () => {
    setBusy(true);
    try {
      await controller.reconcileUnknownCommit();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="trip-ai-recovery" aria-busy={busy}>
      <p role="alert">
        {error ?? L('map:tripEditController.runSave.error.failedSaveTrip')}
      </p>
      <button
        type="button"
        disabled={busy || status === 'dirty' || status === 'saving'}
        onClick={() => void reconcile()}
      >
        {L('common:action.refresh')}
      </button>
    </div>
  );
}
