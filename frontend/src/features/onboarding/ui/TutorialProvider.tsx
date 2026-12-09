import { useCallback, useRef, useState, type ReactNode } from 'react';
import {
  initialTutorialProgress,
  TUTORIAL_STEPS,
  TUTORIAL_VERSION,
  type TutorialProgress,
  type TutorialStep,
} from '@trasolve/shared';
import {
  TutorialContext,
  type TutorialController,
} from '../model/tutorialContext';
import { useTutorialProgress } from '../model/useTutorialProgress';
import {
  resolveTutorialMode,
  saveTutorialMode,
  type TutorialMode,
} from '../opts';
import { TutorialGuide } from './TutorialGuide';
import { TutorialReentry } from './TutorialReentry';

type Props = {
  userId: string;
  enabled: boolean;
  debug: boolean;
  demo: boolean;
  autoStartOnCreate: boolean;
  children: ReactNode;
};

export function TutorialProvider({
  userId,
  enabled,
  debug,
  demo,
  autoStartOnCreate,
  children,
}: Props) {
  const [mode, updateMode] = useState(() => resolveTutorialMode(debug));
  const [active, setActive] = useState(false);
  const activeRef = useRef(active);
  const [run, setRun] = useState(0);
  const [progress, setProgress] = useState(initialTutorialProgress);
  const progressRef = useRef(progress);
  const preview = useRef(false);
  const startOnCreate = autoStartOnCreate && mode !== 'off';

  const begin = useCallback(
    (initial: TutorialProgress | null, nextMode: TutorialMode) => {
      setActive(false);
      activeRef.current = false;
      if (
        !enabled ||
        nextMode === 'off' ||
        (!initial && nextMode !== 'always')
      ) {
        return;
      }
      preview.current = nextMode === 'always';
      if (!preview.current && initial!.version > TUTORIAL_VERSION) {
        return;
      }
      const next =
        preview.current || initial!.version < TUTORIAL_VERSION
          ? initialTutorialProgress()
          : initial!;
      progressRef.current = next;
      setProgress(next);
      if (
        (demo && !preview.current && next.status === 'not-started') ||
        next.status === 'completed' ||
        next.status === 'skipped' ||
        next.status === 'paused'
      ) {
        return;
      }
      setRun((value) => value + 1);
      setActive(true);
      activeRef.current = true;
    },
    [demo, enabled],
  );
  const store = useTutorialProgress(userId, (initial) => begin(initial, mode));
  const { save } = store;

  const update = useCallback(
    (next: TutorialProgress) => {
      progressRef.current = next;
      setProgress(next);
      if (!preview.current) {
        save(next);
      }
    },
    [save],
  );

  const step = useCallback(
    (nextStep: TutorialStep) => {
      const current = progressRef.current;
      if (current.status === 'completed' || current.status === 'skipped') {
        return;
      }
      if (current.step === nextStep && current.status === 'in-progress') {
        return;
      }
      update({ ...current, step: nextStep, status: 'in-progress' });
      if (!activeRef.current) {
        activeRef.current = true;
        setRun((value) => value + 1);
        setActive(true);
      }
    },
    [update],
  );

  const created = useCallback(
    (tripId: string) => {
      const current = progressRef.current;
      if (
        activeRef.current &&
        current.step === 'create' &&
        current.status === 'in-progress'
      ) {
        update({ ...current, tripId, step: 'days' });
        return;
      }
      if (!startOnCreate) {
        return;
      }
      preview.current = mode === 'always';
      update({
        ...initialTutorialProgress(),
        tripId,
        step: 'days',
        status: 'in-progress',
      });
      setRun((value) => value + 1);
      setActive(true);
      activeRef.current = true;
    },
    [mode, startOnCreate, update],
  );

  const completeStep = useCallback(
    (expected: 'days' | 'add-place') => {
      const current = progressRef.current;
      if (current.step === expected && current.status === 'in-progress') {
        const index = TUTORIAL_STEPS.findIndex((value) => value === expected);
        const nextStep = TUTORIAL_STEPS[index + 1];
        if (nextStep) {
          step(nextStep);
        }
      }
    },
    [step],
  );

  const restart = useCallback(() => {
    preview.current = !demo;
    const next = initialTutorialProgress();
    progressRef.current = next;
    setProgress(next);
    if (demo) {
      save(next);
    }
    setRun((value) => value + 1);
    setActive(true);
    activeRef.current = true;
  }, [demo, save]);

  const resume = useCallback(() => {
    const current = progressRef.current;
    if (current.status === 'completed' || current.status === 'not-started') {
      return;
    }
    const next = { ...current, status: 'in-progress' as const };
    progressRef.current = next;
    setProgress(next);
    if (!preview.current) {
      save(next);
    }
    setRun((value) => value + 1);
    setActive(true);
    activeRef.current = true;
  }, [save]);

  const stop = useCallback(
    (completed = false) => {
      update({
        ...progressRef.current,
        status: completed ? 'completed' : 'paused',
      });
      setActive(false);
      activeRef.current = false;
    },
    [update],
  );

  const reset = useCallback(() => {
    setActive(false);
    activeRef.current = false;
    preview.current = false;
    update(initialTutorialProgress());
  }, [update]);

  const setMode = useCallback(
    (next: TutorialMode) => {
      if (!debug) {
        return;
      }
      saveTutorialMode(next);
      updateMode(next);
      begin(store.initial, next);
    },
    [debug, begin, store.initial],
  );

  const value: TutorialController = {
    active,
    run,
    progress,
    debug,
    mode,
    loading: store.loading,
    error: store.error,
    step,
    created,
    completeStep,
    restart,
    resume,
    stop,
    reset,
    setMode,
    retry: store.retry,
  };

  return (
    <TutorialContext value={enabled ? value : null}>
      {children}
      {enabled && active && <TutorialGuide />}
      {enabled && demo && !active && <TutorialReentry />}
    </TutorialContext>
  );
}
