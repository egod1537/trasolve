import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { ANALYTICS_SCREENS, ANALYTICS_TARGETS } from '@trasolve/shared';
import '@/features/auth/ui/map-user-controls.css';
import { useCurrentUser } from '@/features/auth/model/useCurrentUser';
import { AccountSettingsModal } from '@/features/auth/ui/AccountSettingsModal';
import { TokenBalanceControl, useBilling } from '@/features/billing';
import { PreferencesModal } from '@/features/preferences';
import { withMobileLayout } from '@/shared/config/mobileLayout';
import { useL } from '@/shared/i18n';
import { hasOpenDialog, isWithinTopDialog } from '@/shared/ui/Dialog';
import { trackEvent } from '@/shared/analytics';
import { withDemoRequest } from '../model/demoRequest';
import { ProfileAvatar } from './ProfileAvatar';

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}

function HomeIcon() {
  return (
    <Icon>
      <path d="m4 11 8-7 8 7" />
      <path d="M6 10v9a1 1 0 0 0 1 1h3v-5h4v5h3a1 1 0 0 0 1-1v-9" />
    </Icon>
  );
}

function MapPinIcon() {
  return (
    <Icon>
      <path d="M20.5 10c0 6-8.5 11-8.5 11s-8.5-5-8.5-11a8.5 8.5 0 0 1 17 0Z" />
      <circle cx="12" cy="10" r="2.75" />
    </Icon>
  );
}

function GearIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 13.5a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V19.5a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H4.5a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H10a1.7 1.7 0 0 0 1-1.55V4.5a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V10a1.7 1.7 0 0 0 1.55 1h.09a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z" />
    </Icon>
  );
}

function LogoutIcon() {
  return (
    <Icon>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </Icon>
  );
}

function LoginIcon() {
  return (
    <Icon>
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
      <path d="m10 17 5-5-5-5" />
      <path d="M15 12H3" />
    </Icon>
  );
}

function PersonIcon() {
  return (
    <Icon>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c0-3.6 3.1-6.5 7-6.5s7 2.9 7 6.5" />
    </Icon>
  );
}

type Props = {
  onOpenTripPicker: () => void;
  onBeforeLeave?: () => Promise<void>;
  showTokens?: boolean;
};

export function MapUserControls({
  onOpenTripPicker,
  onBeforeLeave,
  showTokens = true,
}: Props) {
  const billing = useBilling();
  const L = useL();
  const { state, login, logout, authNotice } = useCurrentUser();
  const homePath = withMobileLayout(withDemoRequest('/'));
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [departureError, setDepartureError] = useState<
    'save' | 'logout' | null
  >(null);
  const departurePending = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const profileButtonRef = useRef<HTMLButtonElement>(null);
  const profileMenuId = useId();

  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null);
  const profileMenuVisible =
    profileMenuOpen || (authNotice !== null && authNotice !== dismissedNotice);
  const closeProfileMenu = useCallback(
    (restoreFocus = false) => {
      setProfileMenuOpen(false);
      setDismissedNotice(authNotice);
      setDepartureError(null);
      if (restoreFocus) {
        profileButtonRef.current?.focus({ preventScroll: true });
      }
    },
    [authNotice],
  );

  useEffect(() => {
    if (!profileMenuVisible) {
      return;
    }
    const closeOnOutsidePointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !rootRef.current?.contains(event.target)
      ) {
        closeProfileMenu();
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        (hasOpenDialog() && !isWithinTopDialog(rootRef.current))
      ) {
        return;
      }
      event.preventDefault();
      closeProfileMenu(true);
    };
    document.addEventListener('pointerdown', closeOnOutsidePointerDown);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointerDown);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [profileMenuVisible, closeProfileMenu]);

  const leaveWorkspace = async (destination: 'home' | 'logout') => {
    if (departurePending.current) {
      return;
    }
    departurePending.current = true;
    setLoggingOut(destination === 'logout');
    setDepartureError(null);
    let failure: 'save' | 'logout' = 'save';
    try {
      await onBeforeLeave?.();
      if (destination === 'logout') {
        failure = 'logout';
        await logout();
      }
      window.location.assign(homePath);
      closeProfileMenu();
      setAccountSettingsOpen(false);
      setPreferencesOpen(false);
    } catch {
      setDepartureError(failure);
    } finally {
      departurePending.current = false;
      setLoggingOut(false);
    }
  };

  const goHome = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      closeProfileMenu();
      return;
    }
    event.preventDefault();
    void leaveWorkspace('home');
  };
  const errorMessage =
    departureError === 'save'
      ? L('map:tripEditController.runSave.error.failedSaveTrip')
      : departureError === 'logout'
        ? L('map:layerBulkActionBar.text.taskFailed')
        : null;
  const user = state.status === 'signed-in' ? state.user : null;
  const displayName = user ? (user.name ?? user.email ?? user.id) : null;
  const profileLabel = user
    ? L('auth:mapUserControls.text.profile', { displayName: displayName })
    : L('common:landing.navigation.signIn');

  return (
    <div
      ref={rootRef}
      className="map-user-controls"
      role="group"
      aria-label={L('auth:mapUserControls.ariaLabel.userMenu')}
    >
      {showTokens && user && billing.summary && (
        <TokenBalanceControl
          remaining={billing.summary.wallet.remaining}
          allowance={billing.summary.wallet.provided}
          mode={billing.summary.mode}
          plan={billing.summary.wallet.plan}
          unlimited={billing.summary.unlimited}
          open={billing.plansOpen}
          dialogId={billing.dialogId}
          onOpen={() => {
            closeProfileMenu();
            billing.openPlans();
          }}
        />
      )}
      <span className="map-user-control-anchor">
        <button
          ref={profileButtonRef}
          type="button"
          className="map-profile-button"
          aria-label={profileLabel}
          title={profileLabel}
          aria-haspopup="menu"
          aria-expanded={profileMenuVisible}
          aria-controls={profileMenuVisible ? profileMenuId : undefined}
          disabled={state.status === 'loading'}
          data-open={profileMenuVisible}
          data-status={state.status}
          onClick={() => {
            if (profileMenuVisible) {
              closeProfileMenu();
            } else {
              setProfileMenuOpen(true);
            }
          }}
        >
          {user ? (
            <ProfileAvatar
              displayName={displayName ?? '?'}
              pictureUrl={user.pictureUrl}
              demo={user.demo}
              imageClassName="map-profile-avatar-image"
            />
          ) : (
            <PersonIcon />
          )}
        </button>
        {profileMenuVisible && (
          <div
            id={profileMenuId}
            className="map-user-menu map-profile-menu"
            role="menu"
          >
            {state.status === 'signed-in' ? (
              <div className="map-profile-menu-header">
                <span className="map-profile-menu-avatar" aria-hidden="true">
                  <ProfileAvatar
                    displayName={displayName ?? '?'}
                    pictureUrl={state.user.pictureUrl}
                    demo={state.user.demo}
                  />
                </span>
                <span className="map-profile-menu-identity">
                  <span className="map-profile-menu-name">{displayName}</span>
                  <span className="map-profile-menu-email">
                    {state.user.email}
                  </span>
                </span>
              </div>
            ) : null}
            {(errorMessage || authNotice) && (
              <p className="map-profile-menu-notice" role="alert">
                {errorMessage ?? authNotice}
              </p>
            )}
            <a
              className="map-user-menu-item"
              role="menuitem"
              href={homePath}
              onClick={goHome}
            >
              <HomeIcon />
              <span>{L('auth:mapUserControls.text.goHome')}</span>
            </a>
            <button
              type="button"
              className="map-user-menu-item"
              role="menuitem"
              onClick={() => {
                closeProfileMenu(true);
                onOpenTripPicker();
              }}
            >
              <MapPinIcon />
              <span>{L('auth:mapUserControls.text.myTravelMap')}</span>
            </button>
            <button
              type="button"
              className="map-user-menu-item"
              data-analytics-id={ANALYTICS_TARGETS.preferencesOpen}
              data-analytics-screen={ANALYTICS_SCREENS.mapWorkspace}
              role="menuitem"
              onClick={() => {
                trackEvent({
                  eventType: 'button_click',
                  screen: ANALYTICS_SCREENS.mapWorkspace,
                  target: ANALYTICS_TARGETS.preferencesOpen,
                });
                closeProfileMenu(true);
                setPreferencesOpen(true);
              }}
            >
              <GearIcon />
              <span>{L('auth:mapUserControls.text.preferences')}</span>
            </button>
            <div className="map-user-menu-divider" role="separator" />
            {state.status === 'signed-in' ? (
              <>
                <button
                  type="button"
                  className="map-user-menu-item"
                  role="menuitem"
                  onClick={() => {
                    closeProfileMenu(true);
                    setAccountSettingsOpen(true);
                  }}
                >
                  <GearIcon />
                  <span>
                    {L('auth:accountSettingsModal.title.accountSettings')}
                  </span>
                </button>
                {!state.user.demo && (
                  <button
                    type="button"
                    className="map-user-menu-item is-danger"
                    role="menuitem"
                    disabled={loggingOut}
                    onClick={() => void leaveWorkspace('logout')}
                  >
                    <LogoutIcon />
                    <span>
                      {loggingOut
                        ? L('auth:accountSettingsModal.action.loggingOut')
                        : L('common:action.signOut')}
                    </span>
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className="map-user-menu-item is-accent"
                role="menuitem"
                onClick={() => {
                  closeProfileMenu();
                  void login();
                }}
              >
                <LoginIcon />
                <span>{L('common:landing.navigation.signIn')}</span>
              </button>
            )}
          </div>
        )}
      </span>
      {accountSettingsOpen && state.status === 'signed-in' && (
        <AccountSettingsModal
          user={state.user}
          loggingOut={loggingOut}
          logoutError={errorMessage}
          onClose={() => setAccountSettingsOpen(false)}
          onLogout={() => void leaveWorkspace('logout')}
        />
      )}
      {preferencesOpen && (
        <PreferencesModal
          onClose={() => setPreferencesOpen(false)}
          onBeforeReload={onBeforeLeave}
        />
      )}
    </div>
  );
}
