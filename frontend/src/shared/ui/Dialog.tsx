import {
  useEffect,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import '@/shared/ui/primitives.css';

const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  'input:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[href]',
  'details > summary:first-of-type',
  '[tabindex]:not([tabindex="-1"])',
].join(',');
type ActiveDialog = { root: HTMLDivElement; panel: HTMLElement };
const activeDialogs: ActiveDialog[] = [];
let scrollLocks = 0;
let previousBodyOverflow = '';

export function hasOpenDialog(): boolean {
  return activeDialogs.length > 0;
}

export function isWithinTopDialog(element: HTMLElement | null): boolean {
  return activeDialogs.at(-1)?.root.contains(element) ?? false;
}

type Props = {
  children: ReactNode;
  accessory?: ReactNode;
  /** Hide without unmounting children, preserving drafts and in-flight work. */
  open?: boolean;
  className?: string;
  backdropClassName?: string;
  id?: string;
  role?: 'dialog' | 'alertdialog';
  labelledBy: string;
  describedBy?: string;
  busy?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  portal?: boolean;
  onClose: () => void;
};

export function Dialog({
  children,
  accessory,
  open = true,
  className = '',
  backdropClassName = '',
  id,
  role = 'dialog',
  labelledBy,
  describedBy,
  busy = false,
  closeOnBackdrop = true,
  closeOnEscape = true,
  initialFocusRef,
  portal = true,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const active = useRef<ActiveDialog | null>(null);

  useLayoutEffect(() => {
    const root = backdropRef.current;
    const panel = dialogRef.current;
    if (!open || !root || !panel) {
      return;
    }
    const dialog = { root, panel };
    const previousFocus = document.activeElement;
    active.current = dialog;
    activeDialogs.push(dialog);
    focusDialog(dialog, initialFocusRef?.current);
    return () => {
      const wasTop = activeDialogs.at(-1) === dialog;
      activeDialogs.splice(activeDialogs.indexOf(dialog), 1);
      active.current = null;
      if (!wasTop) {
        return;
      }
      const remaining = activeDialogs.at(-1);
      if (remaining) {
        focusDialog(remaining, previousFocus);
      } else if (canFocus(previousFocus)) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [initialFocusRef, open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (scrollLocks === 0) {
      previousBodyOverflow = document.body.style.overflow;
    }
    scrollLocks += 1;
    document.body.style.overflow = 'hidden';
    return () => {
      scrollLocks -= 1;
      if (scrollLocks === 0) {
        document.body.style.overflow = previousBodyOverflow;
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const dialog = active.current;
      if (
        !dialog ||
        event.defaultPrevented ||
        activeDialogs.at(-1) !== dialog
      ) {
        return;
      }
      if (event.key === 'Tab') {
        trapDialogFocus(dialog, event);
      } else if (event.key === 'Escape' && closeOnEscape) {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeOnEscape, onClose, open]);

  const closeFromBackdrop = (event: MouseEvent<HTMLDivElement>): void => {
    if (closeOnBackdrop && event.target === event.currentTarget) {
      onClose();
    }
  };
  const content = (
    <div
      ref={backdropRef}
      className={`ui-dialog-backdrop ${backdropClassName}`.trim()}
      hidden={!open}
      inert={!open}
      role={accessory ? role : undefined}
      aria-modal={accessory ? true : undefined}
      aria-labelledby={accessory ? labelledBy : undefined}
      aria-describedby={accessory ? describedBy : undefined}
      aria-busy={accessory ? busy || undefined : undefined}
      onMouseDown={closeFromBackdrop}
    >
      <section
        ref={dialogRef}
        id={id}
        className={`ui-dialog ${className}`.trim()}
        role={accessory ? undefined : role}
        aria-modal={accessory ? undefined : true}
        aria-labelledby={accessory ? undefined : labelledBy}
        aria-describedby={accessory ? undefined : describedBy}
        aria-busy={busy || undefined}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {children}
      </section>
      {accessory && (
        <div
          className="ui-dialog-accessory"
          onMouseDown={(event) => event.stopPropagation()}
        >
          {accessory}
        </div>
      )}
    </div>
  );
  return portal ? createPortal(content, document.body) : content;
}

function focusDialog(dialog: ActiveDialog, preferred?: Element | null): void {
  const target =
    dialog.root.contains(preferred ?? null) && canFocus(preferred)
      ? preferred
      : (getFocusable(dialog.root)[0] ?? dialog.panel);
  target.focus({ preventScroll: true });
}

function trapDialogFocus(dialog: ActiveDialog, event: KeyboardEvent): void {
  const focusable = getFocusable(dialog.root);
  const first = focusable[0];
  const last = focusable.at(-1);
  const focused = document.activeElement;
  if (
    !first ||
    !dialog.root.contains(focused) ||
    focused === dialog.panel ||
    focused === (event.shiftKey ? first : last)
  ) {
    event.preventDefault();
    (event.shiftKey ? (last ?? dialog.panel) : (first ?? dialog.panel)).focus();
  }
}

function canFocus(element: Element | null | undefined): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    element.isConnected &&
    element !== document.body &&
    !element.matches(':disabled') &&
    !element.closest('[inert]') &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== 'hidden'
  );
}

function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter((element) => {
    const closedDetails = element.closest('details:not([open])');
    return (
      canFocus(element) &&
      (!closedDetails ||
        closedDetails
          .querySelector(':scope > summary:first-of-type')
          ?.contains(element))
    );
  });
}
