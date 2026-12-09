import { useId, useRef } from 'react';
import { NL, useL } from '@/shared/i18n';
import { Button } from '@/shared/ui/Button';
import { Dialog } from '@/shared/ui/Dialog';
import { IconButton } from '@/shared/ui/IconButton';
import { CloseIcon, FolderOpenIcon, RefreshIcon } from '@/shared/ui/icons';
import './demo-choice.css';

export function DemoChoiceDialog({
  pending,
  error,
  onClose,
  onContinue,
  onReset,
}: {
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onContinue: () => void;
  onReset: () => void;
}) {
  const L = useL();
  const titleId = useId();
  const descriptionId = useId();
  const continueRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      className="demo-choice"
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusRef={continueRef}
      busy={pending}
      closeOnEscape={!pending}
      closeOnBackdrop={!pending}
      onClose={onClose}
    >
      <header className="demo-choice-header">
        <span className="demo-choice-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <circle cx="6" cy="17" r="2" />
            <circle cx="18" cy="7" r="2" />
            <path d="M7.8 16.1 16.2 7.9" />
            <path d="M10 7H5v5" />
          </svg>
        </span>
        <div className="demo-choice-heading">
          <span className="demo-choice-eyebrow">{NL('DEMO')}</span>
          <h2 id={titleId}>{L('common:landing.demoChoice.title')}</h2>
        </div>
        <IconButton
          className="demo-choice-close"
          variant="ghost"
          size="sm"
          icon={<CloseIcon />}
          aria-label={L('common:action.close')}
          disabled={pending}
          onClick={onClose}
        />
      </header>
      <p id={descriptionId} className="demo-choice-description">
        {L('common:landing.demoChoice.description')}
      </p>
      {error && (
        <p className="demo-choice-error" role="alert">
          {error}
        </p>
      )}
      <div className="demo-choice-actions">
        <Button
          ref={continueRef}
          className="demo-choice-continue"
          variant="primary"
          startIcon={<FolderOpenIcon />}
          disabled={pending}
          onClick={onContinue}
        >
          {L('common:landing.demoChoice.action.continue')}
        </Button>
        <Button
          startIcon={<RefreshIcon />}
          disabled={pending}
          onClick={onReset}
        >
          {L('common:landing.demoChoice.action.resetAndStart')}
        </Button>
      </div>
    </Dialog>
  );
}
