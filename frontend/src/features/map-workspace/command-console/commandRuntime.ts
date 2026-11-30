import {
  validateWorkspaceCommand,
  type WorkspaceCommandRequest,
} from '@trasolve/shared';
export type CommandItem = {
  label: string;
  detail?: string;
  command?: WorkspaceCommandRequest;
};
export type CommandOutput = {
  items?: CommandItem[];
  data?: unknown;
  text?: string;
  handoff?: boolean;
  expectedTrip?: string;
};
export type RecoveredCommand =
  | { status: 'success'; output: CommandOutput }
  | { status: 'error'; error: string };
export type CommandExecutionContext = {
  confirmEdit: boolean;
  reportRecovery: (result: RecoveredCommand) => void;
};
type CommandVerification = () => Promise<void>;

export class UnconfirmedCommandError extends Error {
  public constructor(
    message: string,
    public readonly verify: CommandVerification,
  ) {
    super(message);
  }
}

export type CommandHandler = (
  args: WorkspaceCommandRequest['args'],
  signal: AbortSignal,
  execution?: CommandExecutionContext,
) => CommandOutput | Promise<CommandOutput>;
export type CommandHandlers = Record<string, CommandHandler>;
export type CommandRecord = {
  id: number;
  request: WorkspaceCommandRequest;
  status: 'running' | 'success' | 'error' | 'cancelled' | 'unconfirmed';
  output?: CommandOutput;
  error?: string;
  verify?: CommandVerification;
};
export function createCommandRuntime() {
  const bindings = new Map<
    string,
    { owner: object; handler: CommandHandler }
  >();
  const listeners = new Set<() => void>();
  let records: readonly CommandRecord[] = [];
  let nextId = 0;
  let departureGuard: (() => Promise<boolean>) | null = null;
  let active: { name: string; owner: object; abort: AbortController } | null =
    null;
  const publish = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const replaceRecord = (record: CommandRecord) => {
    records = records.map((current) =>
      current.id === record.id ? record : current,
    );
  };
  return {
    getSnapshot: () => records,
    guardNavigation(guard: () => Promise<boolean>) {
      departureGuard = guard;
      return () => {
        if (departureGuard === guard) {
          departureGuard = null;
        }
      };
    },
    async beforeNavigate(failureMessage = 'SAVE_NOT_CONFIRMED') {
      if (departureGuard && !(await departureGuard())) {
        throw new Error(failureMessage);
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    available: (name: string) => bindings.has(name) || name === 'help',
    cancel: () => active?.abort.abort(),
    bind(handlers: CommandHandlers) {
      const owner = {};
      for (const [name, handler] of Object.entries(handlers)) {
        bindings.set(name, { owner, handler });
      }
      publish();
      return () => {
        if (active?.owner === owner) {
          active.abort.abort();
        }
        for (const [name, entry] of bindings) {
          if (entry.owner === owner) {
            bindings.delete(name);
          }
        }
      };
    },
    async execute(
      input: WorkspaceCommandRequest,
      {
        signal,
        confirmEdit = false,
        onRecovered,
      }: {
        signal?: AbortSignal;
        confirmEdit?: boolean;
        onRecovered?: (result: RecoveredCommand) => void;
      } = {},
    ): Promise<CommandOutput> {
      const request = validateWorkspaceCommand(input);
      if (request.name === 'ai stop') {
        const stopped = active?.name === 'ai';
        if (stopped) {
          active?.abort.abort();
        }
        return { data: { stopped } };
      }
      if (active) {
        throw new Error('COMMAND_BUSY');
      }
      const binding = bindings.get(request.name);
      if (!binding) {
        throw new Error('COMMAND_UNAVAILABLE');
      }
      const abort = new AbortController();
      const execution = { name: request.name, owner: binding.owner, abort };
      active = execution;
      const combined = signal
        ? AbortSignal.any([abort.signal, signal])
        : abort.signal;
      const id = ++nextId;
      records = [...records.slice(-19), { id, request, status: 'running' }];
      publish();
      const reportRecovery = (result: RecoveredCommand) => {
        if (combined.aborted) {
          return;
        }
        replaceRecord({ id, request, ...result });
        publish();
        onRecovered?.(result);
      };
      try {
        combined.throwIfAborted();
        const output = await binding.handler(request.args, combined, {
          confirmEdit,
          reportRecovery,
        });
        combined.throwIfAborted();
        replaceRecord({ id, request, status: 'success', output });
        return output;
      } catch (error) {
        const verify =
          !combined.aborted && error instanceof UnconfirmedCommandError
            ? error.verify
            : undefined;
        replaceRecord({
          id,
          request,
          status: combined.aborted
            ? 'cancelled'
            : verify
              ? 'unconfirmed'
              : 'error',
          error: error instanceof Error ? error.message : 'COMMAND_FAILED',
          verify,
        });
        throw error;
      } finally {
        if (active === execution) {
          active = null;
        }
        publish();
      }
    },
  };
}
export type CommandRuntime = ReturnType<typeof createCommandRuntime>;
