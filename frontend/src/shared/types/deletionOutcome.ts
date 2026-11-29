export type DeletionOutcome =
  | { status: 'committed' | 'conflict' | 'not_committed' }
  | {
      status: 'unknown_commit';
      verify: () => Promise<DeletionOutcome>;
    };
