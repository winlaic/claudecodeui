import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { IS_PLATFORM } from '@/shared/utils';
import { FailureNotice } from '@/shared/ui/FailureNotice';
import { useAuth } from '@/modules/auth/context/AuthContext';
import { Onboarding } from '@/modules/onboarding';
import AuthLoadingScreen from '@/modules/auth/AuthLoadingScreen';
import LoginForm from '@/modules/auth/LoginForm';
import SetupForm from '@/modules/auth/SetupForm';

type ProtectedRouteProps = {
  children: ReactNode;
};

/** Used by App to gate the routed application behind setup, login and onboarding. */
export default function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { t } = useTranslation('auth');
  const { user, isLoading, needsSetup, hasCompletedOnboarding, refreshOnboardingStatus, startupError, retryStartup } = useAuth();

  if (isLoading) {
    return <AuthLoadingScreen />;
  }

  if (startupError) {
    return <main className="grid h-dvh place-items-center overflow-auto bg-background p-4">
      <FailureNotice title={t('errors.authStatusCheckFailed')} details={startupError}
        onRetry={retryStartup} retryLabel={t('common:failure.reconnect')} />
    </main>;
  }

  if (IS_PLATFORM) {
    if (!hasCompletedOnboarding) {
      return <Onboarding onComplete={refreshOnboardingStatus} />;
    }

    return <>{children}</>;
  }

  if (needsSetup) {
    return <SetupForm />;
  }

  if (!user) {
    return <LoginForm />;
  }

  if (!hasCompletedOnboarding) {
    return <Onboarding onComplete={refreshOnboardingStatus} />;
  }

  return <>{children}</>;
}
