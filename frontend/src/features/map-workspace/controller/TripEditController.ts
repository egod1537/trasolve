import { runTripSave, type PendingSave } from './tripAutosave';
import {
  executeTripCommandInput,
  type CommandExecutionResult,
} from './tripCommandExecution';
import { TripEditCommands } from './TripEditCommands';
import {
  publishTripBatchReadback,
  readTripBatchCanonical,
  runPersistedTripBatch,
  type CanonicalBatchOutcome,
  type PersistedBatchOptions,
  type PersistedBatchOutcome,
  type UnconfirmedTripBatch,
} from './persistedTripBatch';
import { createTripInput } from './tripPersistenceMapping';
export type { PersistedBatchOutcome } from './persistedTripBatch';
import type { Trip } from '@trasolve/shared';
import { type TripCommand } from '@/features/map-workspace/command/TripCommand';
import {
  TripCommandDispatcher,
  type TripHistorySnapshot,
} from '@/features/map-workspace/command/TripCommandDispatcher';

import type { TripRepository } from '@/entities/trip';
import type { TripStore } from '@/features/map-workspace/store/TripStore';

const AUTOSAVE_DELAY_MS = 700;

export class TripEditController extends TripEditCommands {
  public constructor(
    private readonly store: TripStore,
    private readonly repository: TripRepository,
  ) {
    super();
    this.confirmedTrip = store.getState().trip;
    this.commandDispatcher = new TripCommandDispatcher(store);
  }

  public readonly subscribeHistory = (listener: () => void): (() => void) =>
    this.commandDispatcher.subscribeHistory(listener);

  public readonly getHistorySnapshot = (): TripHistorySnapshot =>
    this.commandDispatcher.getHistorySnapshot();

  public async save(): Promise<boolean> {
    if (this.persistedCompletion) {
      return this.persistedCompletion;
    }
    if (this.destroyed) {
      return false;
    }
    // While a save is unconfirmed, a PUT would carry a fresh If-Match for a
    // Trip the client has not seen. Only reconcileUnknownCommit may continue.
    if (this.unknownCommit) {
      return false;
    }
    await this.commandCompletion;
    // A confirmed batch can acquire persistence while this save is yielding.
    // Join it rather than saving the pre-Apply snapshot concurrently.
    if (this.persistedCompletion) {
      return this.persistedCompletion;
    }
    const targetRevision = this.revision;
    const currentStatus = this.store.getState().status;
    if (this.destroyed || this.unknownCommit || currentStatus === 'conflict') {
      return false;
    }
    if (currentStatus === 'unavailable') {
      return true;
    }
    this.clearAutosaveTimer();
    if (this.lastSavedRevision >= targetRevision && currentStatus !== 'error') {
      return true;
    }

    const activeSave = this.pendingPromise;
    const activeRevision = this.pending?.revision;
    if (activeSave) {
      if (activeRevision !== undefined && targetRevision > activeRevision) {
        this.flushAfterPending = true;
      }
      const saved = await activeSave;
      if (this.destroyed) {
        return false;
      }
      if (this.lastSavedRevision >= targetRevision) {
        return true;
      }
      if (!saved && activeRevision === targetRevision) {
        return false;
      }
    }

    return this.pendingPromise ?? this.startSave();
  }

  public get canUndo(): boolean {
    return this.canEdit && this.commandDispatcher.canUndo;
  }

  public get canRedo(): boolean {
    return this.canEdit && this.commandDispatcher.canRedo;
  }

  public undo(): Promise<boolean> {
    if (!this.canEdit) {
      return Promise.resolve(false);
    }
    return this.completeLocalChange(this.commandDispatcher.undo());
  }

  public redo(): Promise<boolean> {
    if (!this.canEdit) {
      return Promise.resolve(false);
    }
    return this.completeLocalChange(this.commandDispatcher.redo());
  }

  public executeBatch(commands: readonly TripCommand[]): Promise<boolean> {
    if (!this.canEdit || commands.length === 0) {
      return Promise.resolve(false);
    }
    return this.completeLocalChange(
      this.commandDispatcher.executeBatch(commands),
    );
  }

  /**
   * Publish a batch after canonical persistence and readback.
   * An unknown commit blocks writes until the canonical Trip can be read.
   */
  public executePersistedBatchDetailed(
    commands: readonly TripCommand[],
    options: PersistedBatchOptions = {},
  ): Promise<PersistedBatchOutcome> {
    if (this.destroyed) {
      return Promise.resolve('destroyed');
    }
    if (this.unknownCommit) {
      return Promise.resolve('unknown_commit');
    }
    if (commands.length === 0) {
      return Promise.resolve('rejected');
    }
    if (
      this.persistedController ||
      this.pending ||
      this.store.getState().status !== 'ready'
    ) {
      return Promise.resolve('busy');
    }
    const controller = new AbortController();
    this.persistedController = controller;
    const completion = this.runPersistedBatch(commands, controller, options);
    this.persistedCompletion = completion.then(
      (outcome) => outcome === 'committed' || outcome === 'unavailable',
    );
    return completion;
  }

  public get hasUnknownCommit(): boolean {
    return this.unknownCommit !== null;
  }

  public get hasUnconfirmedChanges(): boolean {
    const { status } = this.store.getState();
    return (
      this.hasUnknownCommit ||
      this.revision > this.lastSavedRevision ||
      status === 'dirty' ||
      status === 'saving' ||
      status === 'conflict'
    );
  }

  public saveConflictCopy(signal: AbortSignal): Promise<Trip | null> {
    const { trip, status } = this.store.getState();
    if (this.destroyed || status !== 'conflict' || signal.aborted) {
      return Promise.resolve(null);
    }
    return this.repository.createTrip(createTripInput(trip), signal, {
      idempotencyKey: (this.conflictCopyKey ??= crypto.randomUUID()),
      template: 'none',
    });
  }

  /** Stable primitive snapshot so UI can observe recovery with useSyncExternalStore. */
  public readonly getRecoverySnapshot = (): 'none' | 'unknown_commit' =>
    this.unknownCommit ? 'unknown_commit' : 'none';

  public readonly subscribeRecovery = (listener: () => void): (() => void) => {
    this.recoveryListeners.add(listener);
    return () => {
      this.recoveryListeners.delete(listener);
    };
  };

  /**
   * Read the canonical Trip back after an unconfirmed save and adopt it. This
   * is the only path that clears the unknown state. It refuses to run while
   * local edits are unsaved or a save is in flight, so they are never replaced.
   */
  public async reconcileUnknownCommit(): Promise<CanonicalBatchOutcome | null> {
    const status = this.store.getState().status;
    const pending = this.unknownCommit;
    if (
      this.destroyed ||
      !pending ||
      this.persistedController ||
      this.pending ||
      status !== 'error' ||
      this.revision > this.lastSavedRevision
    ) {
      return null;
    }
    const controller = new AbortController();
    this.persistedController = controller;
    let outcome: CanonicalBatchOutcome;
    try {
      const canonical = await readTripBatchCanonical(
        this.repository,
        this.confirmedTrip.id,
        controller.signal,
      );
      if (!canonical || this.destroyed || controller.signal.aborted) {
        return null;
      }
      this.setUnknownCommit(null);
      const result = publishTripBatchReadback(
        this.confirmedTrip,
        pending.trip,
        canonical,
        {
          store: this.store,
          dispatcher: this.commandDispatcher,
          publish: (trip) => this.publishCanonical(trip),
        },
      );
      outcome = result === 'unavailable' ? 'conflict' : result;
    } catch {
      return null;
    } finally {
      if (this.persistedController === controller) {
        this.persistedController = null;
      }
    }
    pending.onRecovered?.(outcome);
    return outcome;
  }

  public executeTripCommandString(
    input: string,
  ): Promise<CommandExecutionResult> {
    return executeTripCommandInput(input, {
      destroyed: this.destroyed,
      canUndo: () => this.canUndo,
      canRedo: () => this.canRedo,
      dispatch: (command) => this.dispatch(command),
      undo: () => this.undo(),
      redo: () => this.redo(),
      getError: () => this.store.getState().error,
    });
  }

  public destroy(): void {
    this.destroyed = true;
    this.commandDispatcher.resetHistory();
    this.clearAutosaveTimer();
    this.flushAfterPending = false;
    const pending = this.pending;
    this.pending = null;
    this.pendingPromise = null;
    pending?.controller.abort();
    this.persistedController?.abort();
  }

  private confirmedTrip: Trip;

  private readonly commandDispatcher: TripCommandDispatcher;

  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;

  private commandCompletion: Promise<void> = Promise.resolve();

  private destroyed = false;
  private conflictCopyKey: string | null = null;

  private flushAfterPending = false;

  private lastSavedRevision = 0;

  private pending: PendingSave | null = null;

  private pendingPromise: Promise<boolean> | null = null;

  private revision = 0;

  private persistedController: AbortController | null = null;

  private persistedCompletion: Promise<boolean> | null = null;

  private unknownCommit: UnconfirmedTripBatch | null = null;

  private readonly recoveryListeners = new Set<() => void>();

  private setUnknownCommit(value: UnconfirmedTripBatch | null): void {
    if (this.unknownCommit === value) {
      return;
    }
    this.unknownCommit = value;
    [...this.recoveryListeners].forEach((listener) => listener());
  }

  private runPersistedBatch(
    commands: readonly TripCommand[],
    controller: AbortController,
    { beforeSave, onRecovered }: PersistedBatchOptions,
  ): Promise<PersistedBatchOutcome> {
    return runPersistedTripBatch(commands, controller, {
      store: this.store,
      repository: this.repository,
      tripId: this.confirmedTrip.id,
      dispatcher: this.commandDispatcher,
      isDestroyed: () => this.destroyed,
      clearAutosaveTimer: () => this.clearAutosaveTimer(),
      publish: (canonical) => this.publishCanonical(canonical),
      markUnknown: (trip) => this.setUnknownCommit({ trip, onRecovered }),
      beforeSave,
      release: () => {
        if (this.persistedController === controller) {
          this.persistedController = null;
          this.persistedCompletion = null;
        }
      },
    });
  }

  private publishCanonical(trip: Trip): void {
    this.confirmedTrip = trip;
    this.lastSavedRevision = ++this.revision;
    this.store.setState({ trip, status: 'ready', error: null });
  }

  protected dispatch(command: TripCommand): Promise<boolean> {
    if (!this.canEdit) {
      return Promise.resolve(false);
    }
    return this.completeLocalChange(this.commandDispatcher.execute(command));
  }

  private get canEdit(): boolean {
    const { status } = this.store.getState();
    return (
      !this.destroyed &&
      !this.persistedController &&
      !this.unknownCommit &&
      status !== 'conflict' &&
      status !== 'unavailable'
    );
  }

  private completeLocalChange(execution: Promise<boolean>): Promise<boolean> {
    const completion = execution.then((success) => {
      if (!success || this.destroyed) {
        return false;
      }
      this.revision += 1;
      this.scheduleAutosave();
      return true;
    });
    this.commandCompletion = completion.then(() => undefined);
    return completion;
  }

  private clearAutosaveTimer(): void {
    if (this.autosaveTimer === null) {
      return;
    }
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = null;
  }

  private scheduleAutosave(): void {
    this.clearAutosaveTimer();
    // A newer edit restarts the debounce window, even while a save is active.
    this.flushAfterPending = false;
    this.autosaveTimer = setTimeout(() => {
      this.autosaveTimer = null;
      if (this.destroyed) {
        return;
      }
      if (this.pending) {
        this.flushAfterPending = true;
        return;
      }
      void this.startSave();
    }, AUTOSAVE_DELAY_MS);
  }

  private startSave(): Promise<boolean> {
    if (this.persistedCompletion) {
      return this.persistedCompletion;
    }
    if (!this.canEdit) {
      return Promise.resolve(false);
    }
    if (this.pendingPromise) {
      return this.pendingPromise;
    }

    this.clearAutosaveTimer();
    const current = this.store.getState();
    const pending: PendingSave = {
      controller: new AbortController(),
      revision: this.revision,
      trip: current.trip,
      base: this.confirmedTrip,
    };
    this.pending = pending;
    this.store.setState({ ...current, status: 'saving', error: null });
    const promise = this.runSave(pending);
    this.pendingPromise = promise;
    return promise;
  }

  private runSave(pending: PendingSave): Promise<boolean> {
    return runTripSave(pending, {
      repository: this.repository,
      store: this.store,
      isCurrent: () =>
        !this.destroyed &&
        this.pending === pending &&
        !pending.controller.signal.aborted,
      getRevision: () => this.revision,
      markSaved: (trip, idChanges) => {
        this.confirmedTrip = trip;
        this.lastSavedRevision = pending.revision;
        this.commandDispatcher.remapHistoryIds(idChanges);
      },
      onConflict: () => {
        this.clearAutosaveTimer();
        this.flushAfterPending = false;
        this.commandDispatcher.resetHistory();
      },
      release: () => {
        if (this.pending === pending) {
          this.pending = null;
          this.pendingPromise = null;
          const shouldFlush =
            this.flushAfterPending &&
            this.revision > this.lastSavedRevision &&
            !this.destroyed;
          this.flushAfterPending = false;
          if (shouldFlush) {
            void this.startSave();
          }
        }
      },
    });
  }
}
