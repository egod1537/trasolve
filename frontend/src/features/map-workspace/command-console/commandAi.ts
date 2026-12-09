import {
  CHAT_LIMITS,
  validateWorkspaceCommand,
  workspaceCommandDefinitions,
  type WorkspaceCommandRequest,
} from '@trasolve/shared';
export function readCommandProposal(
  content: string,
): WorkspaceCommandRequest | null {
  try {
    const raw: unknown = JSON.parse(
      content
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    );
    if (
      !raw ||
      typeof raw !== 'object' ||
      (raw as { kind?: unknown }).kind !== 'workspace_command'
    ) {
      return null;
    }
    return validateWorkspaceCommand((raw as { command?: unknown }).command);
  } catch {
    return null;
  }
}
export function commandAiInstructions(
  available: (name: string) => boolean,
  allowPlan = true,
): string[] {
  const introduction = [
    allowPlan
      ? 'Use TripCommandPlan for every itinerary edit it supports, whether the request takes one operation or several. When a place lookup is part of an itinerary edit, use an add_place operation with a search source in the same plan. Use find for standalone lookups. A single connection mode change uses set_polyline_mode. The workspace format is for actions outside TripCommandPlan.'
      : 'In this console, propose one workspace_command per answer. Do not return a TripCommandPlan. For multi-step requests propose the next command, then wait for the user to apply it and ask to continue.',
    'To propose a workspace command, return ONLY JSON: {"kind":"workspace_command","command":{"name":"find","args":{"query":"exact place name"}}}.',
    'The client validates arguments and the current trip snapshot before the user applies a proposal. Never claim an operation has executed. Use read commands to request lookups; never invent place IDs or coordinates. No prefix such as > or / is used in the user console.',
  ].join('\n');
  const messages: string[] = [];
  const catalog = workspaceCommandDefinitions.filter((d) => available(d.name));
  let part = `${introduction}\n\nWorkspace command catalog:\n`;
  for (const definition of catalog) {
    const row = `${JSON.stringify(definition)}\n`;
    if (part.length + row.length > CHAT_LIMITS.messageLength) {
      messages.push(part);
      part = 'Workspace command catalog (continued):\n';
    }
    part += row;
  }
  messages.push(part);
  return messages;
}
