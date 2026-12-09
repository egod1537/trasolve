import { withMobileLayout } from '@/shared/config/mobileLayout';
import { Component } from 'react';
import {
  ANALYTICS_SCREENS,
  ANALYTICS_TARGETS,
  type AnalyticsTarget,
} from '@trasolve/shared';
import { checkApiHealth } from '@/shared/api/health';
import { FeatureSection } from '@/pages/landing/components/FeatureSection';
import { Header } from '@/pages/landing/components/Header';
import { Hero } from '@/pages/landing/components/Hero';
import { PlanningSection } from '@/pages/landing/components/PlanningSection';
import {
  DemoBadge,
  isDebugGuestMode,
  isDemoModeRequested,
  useCurrentUser,
  withDemoRequest,
} from '@/features/auth';
import { NL, useL, type Localize } from '@/shared/i18n';
import { trackEvent, useScreenView } from '@/shared/analytics';
import { LegalLinks } from '@/shared/ui/LegalLinks';

type ApiHealth = 'checking' | 'available' | 'unavailable';

interface LandingPageState {
  apiHealth: ApiHealth;
}

type LandingPageProps = {
  L: Localize;
  authNotice: string | null;
  headerProfile: {
    displayName: string;
    pictureUrl?: string;
    demo?: boolean;
  } | null;
  headerActionLabel: string;
  authLoading: boolean;
  heroPrimaryLabel: string;
  heroPrimaryTarget: AnalyticsTarget;
  onHeaderAction: () => void;
  onHeroPrimaryAction: () => void;
  onLogout: () => Promise<void>;
  demo: boolean;
};

export function LandingPage() {
  const L = useL();
  const { state, demoStatus, login, loginAsGuest, logout, authNotice } =
    useCurrentUser();
  const debugGuestMode = isDebugGuestMode(window.location.search);
  const demoRequested = isDemoModeRequested();
  const demoEntryAvailable = demoRequested && demoStatus?.available !== false;
  const authLoading = state.status === 'loading';
  useScreenView(ANALYTICS_SCREENS.landing);

  const trackLandingButton = (target: AnalyticsTarget): void => {
    trackEvent({
      eventType: 'button_click',
      screen: ANALYTICS_SCREENS.landing,
      target,
    });
  };

  const enterService = (): void => {
    if (authLoading) {
      return;
    }
    const mapPath = withMobileLayout(
      withDemoRequest(debugGuestMode ? '/map?debug=1' : '/map'),
    );
    if (state.status === 'signed-out' && debugGuestMode) {
      trackLandingButton(ANALYTICS_TARGETS.landingEnterMap);
      void loginAsGuest(mapPath);
      return;
    }
    if (state.status === 'signed-in' || demoEntryAvailable) {
      trackLandingButton(ANALYTICS_TARGETS.landingEnterMap);
      window.location.assign(mapPath);
      return;
    }
    trackLandingButton(ANALYTICS_TARGETS.landingLogin);
    void login(mapPath);
  };

  const handleHeaderAction = (): void => {
    if (state.status === 'signed-out') {
      if (debugGuestMode || demoEntryAvailable) {
        enterService();
        return;
      }
      trackLandingButton(ANALYTICS_TARGETS.landingLogin);
      void login();
      return;
    }
    enterService();
  };

  return (
    <LandingPageView
      L={L}
      authNotice={authNotice}
      headerProfile={
        state.status === 'signed-in'
          ? {
              displayName: state.user.name ?? state.user.email ?? state.user.id,
              pictureUrl: state.user.pictureUrl,
              demo: state.user.demo,
            }
          : null
      }
      headerActionLabel={
        state.status === 'signed-out'
          ? debugGuestMode || demoEntryAvailable
            ? L('common:landing.action.startTrip')
            : L('common:landing.navigation.signIn')
          : L('common:header.text.goServices')
      }
      authLoading={authLoading}
      heroPrimaryLabel={
        authLoading
          ? L('auth:mapUserControls.tooltip.preparing')
          : state.status === 'signed-out' &&
              !debugGuestMode &&
              !demoEntryAvailable
            ? L('auth:loginDialog.signIn')
            : L('common:landing.action.planTrip')
      }
      heroPrimaryTarget={
        state.status === 'signed-in' || debugGuestMode || demoEntryAvailable
          ? ANALYTICS_TARGETS.landingEnterMap
          : ANALYTICS_TARGETS.landingLogin
      }
      onHeaderAction={handleHeaderAction}
      onHeroPrimaryAction={enterService}
      onLogout={logout}
      demo={state.status === 'signed-in' && state.user.demo === true}
    />
  );
}

class LandingPageView extends Component<LandingPageProps, LandingPageState> {
  public componentDidMount(): void {
    const request = new AbortController();
    this.request = request;
    void checkApiHealth(request.signal)
      .then((available) => {
        if (!request.signal.aborted) {
          this.setState({ apiHealth: available ? 'available' : 'unavailable' });
        }
      })
      .catch(() => {
        if (!request.signal.aborted) {
          this.setState({ apiHealth: 'unavailable' });
        }
      });
  }

  public componentWillUnmount(): void {
    this.request?.abort();
    this.request = null;
  }

  public render() {
    const {
      L,
      authNotice,
      headerProfile,
      headerActionLabel,
      authLoading,
      heroPrimaryLabel,
      heroPrimaryTarget,
      onHeaderAction,
      onHeroPrimaryAction,
      onLogout,
      demo,
    } = this.props;
    const { apiHealth } = this.state;
    const healthLabel = {
      checking: L(
        'common:landingPage.healthLabels.text.checkingServiceConnectionStatus',
      ),
      available: L(
        'common:landingPage.healthLabels.text.serviceApiConnectionPossible',
      ),
      unavailable: L(
        'common:landingPage.healthLabels.text.serviceApiConnectionNotPossible',
      ),
    }[apiHealth];
    return (
      <div className="landing-page" data-api-health={apiHealth}>
        {demo && <DemoBadge />}
        <Header
          actionLabel={headerActionLabel}
          actionDisabled={authLoading}
          profile={headerProfile}
          onAction={onHeaderAction}
          onLogout={onLogout}
        />
        <main>
          <Hero
            authNotice={authNotice}
            primaryActionLabel={heroPrimaryLabel}
            primaryActionTarget={heroPrimaryTarget}
            primaryActionDisabled={authLoading}
            onPrimaryAction={onHeroPrimaryAction}
          />
          <FeatureSection />
          <PlanningSection />
        </main>
        <footer className="site-footer">
          <LegalLinks />
          <p>
            {NL('©')} {new Date().getFullYear()} {NL('Trasolve')}
          </p>
        </footer>
        <span className="sr-only" role="status" aria-live="polite">
          {healthLabel}
        </span>
      </div>
    );
  }

  public state: LandingPageState = { apiHealth: 'checking' };

  private request: AbortController | null = null;
}
