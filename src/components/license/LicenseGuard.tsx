import { isAppOffline } from '@/hooks/use-network-status';
import { ReactNode, useEffect, useState } from 'react';
import { useLicense, cachedLicenseGrantsAccess, readLicenseCacheRaw } from '@/hooks/license-context';
import { useAuth } from '@/hooks/auth-context';
import { useDeviceBinding } from '@/hooks/use-device-binding';
import { useNotifications } from '@/hooks/notifications-context';
import { ActivationScreen } from './ActivationScreen';
import { TrialNoticeDialog } from './TrialNoticeDialog';
import { DeviceBlockedScreen } from '@/components/auth/DeviceBlockedScreen';
import { DataEncryptedScreen } from './DataEncryptedScreen';
import { ContactLinksSection } from '@/components/settings/ContactLinksSection';
import { Loader2, MessageCircle, LogOut, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Key, Clock } from 'lucide-react';
import { useLanguage } from '@/hooks/language-context';
import { useUserRole } from '@/hooks/user-role-context';
import { supabase } from '@/integrations/supabase/client';
import { toast } from '@/lib/sonner-bridge';
import { isGuestDemoMode } from '@/lib/demo-data';

interface LicenseGuardProps {
  children: ReactNode;
}

function LicenseChoiceScreen({ onChooseActivation, onChooseTrial, isStartingTrial }: {
  onChooseActivation: () => void;
  onChooseTrial: () => void;
  isStartingTrial: boolean;
}) {
  const { t, direction } = useLanguage();
  const { signOut } = useAuth();
  const [developerPhone, setDeveloperPhone] = useState<string>('');
  const [isSigningOut, setIsSigningOut] = useState(false);

  useEffect(() => {
    const fetchContactInfo = async () => {
      try {
        const { data: linksData } = await supabase
          .from('app_settings')
          .select('value')
          .eq('key', 'contact_links')
          .maybeSingle();

        if (linksData?.value) {
          const parsed = JSON.parse(linksData.value);
          if (parsed.whatsapp) {
            setDeveloperPhone(parsed.whatsapp);
            return;
          }
        }
        const { data, error } = await supabase
          .from('app_settings')
          .select('value')
          .eq('key', 'developer_phone')
          .maybeSingle();
        if (!error && data?.value) setDeveloperPhone(data.value);
      } catch (err) {
        console.error('Failed to fetch contact info:', err);
      }
    };
    fetchContactInfo();
  }, []);

  const handleContactDeveloper = () => {
    if (!developerPhone) return;
    const message = encodeURIComponent(t('license.wantCode'));
    const cleanPhone = developerPhone.replace(/[^\d+]/g, '');
    window.open(`https://wa.me/${cleanPhone}?text=${message}`, '_blank');
  };

  const handleSignOut = async () => {
    setIsSigningOut(true);
    await signOut();
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background to-muted p-4" dir={direction}>
      <Card className="w-full max-w-md shadow-xl">
        <CardHeader className="text-center pb-2">
          <CardTitle>
            {t('license.welcome')}
          </CardTitle>
          <CardDescription>
            {t('license.chooseActivation')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button variant="default" className="w-full h-auto py-4 flex flex-col items-center gap-2" onClick={onChooseActivation}>
            <Key className="w-6 h-6" />
            <span className="font-semibold">{t('license.haveCode')}</span>
            <span className="text-xs opacity-80">{t('license.haveCodeDesc')}</span>
          </Button>
          <Button variant="outline" className="w-full h-auto py-4 flex flex-col items-center gap-2" onClick={onChooseTrial} disabled={isStartingTrial}>
            {isStartingTrial ? <Loader2 className="w-6 h-6 animate-spin" /> : <Clock className="w-6 h-6" />}
            <span className="font-semibold">{t('license.freeTrial')}</span>
            <span className="text-xs opacity-80">{t('license.freeTrialDesc')}</span>
          </Button>
          {developerPhone && (
            <div className="pt-4 border-t space-y-3">
              <p className="text-sm text-muted-foreground text-center">
                {t('license.getCodeContact')}
              </p>
              <Button variant="secondary" className="w-full gap-2" onClick={handleContactDeveloper}>
                <MessageCircle className="w-4 h-4" />
                {t('license.contactDeveloper')}
              </Button>
            </div>
          )}
          <Button variant="ghost" className="w-full text-muted-foreground hover:text-foreground gap-2" onClick={handleSignOut} disabled={isSigningOut}>
            {isSigningOut ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
            {t('license.signOutOther')}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

export function LicenseGuard({ children }: LicenseGuardProps) {
  // Fast path for isolated guest demo mode. Demo is started from the login page without a reload: this guard was already
  // mounted with the license choice screen, so it listens for the start event (before: the choice screen stayed until a reload).
  const [demo, setDemo] = useState(isGuestDemoMode);
  useEffect(() => {
    const onDemo = () => setDemo(isGuestDemoMode());
    window.addEventListener('guest-demo-started', onDemo);
    return () => window.removeEventListener('guest-demo-started', onDemo);
  }, []);
  if (demo || isGuestDemoMode()) {
    return <>{children}</>;
  }
  return <LicenseGuardInner>{children}</LicenseGuardInner>;
}

function LicenseGuardInner({ children }: LicenseGuardProps) {
  const { user, isLoading: authLoading, signOut } = useAuth();
  const { isLoading, isValid, hasLicense, needsActivation, startTrial, isTrial, checkLicense, expiresAt, remainingDays, ownerNeedsActivation, role, dataEncrypted, isRevoked, offlineLeaseBlocked, offlineLeaseReason, deviceMismatch } = useLicense();
  const { isChecking: isCheckingDevice, isDeviceBlocked } = useDeviceBinding();
  const { checkLicenseStatus } = useNotifications();
  const { t, direction } = useLanguage();
  const [isStartingTrial, setIsStartingTrial] = useState(false);
  const [showActivation, setShowActivation] = useState(false);
  const [showTrialNotice, setShowTrialNotice] = useState(false);

  const [hasTimedOut, setHasTimedOut] = useState(false);
  // A cashier works under the store owner's license: never the activation/trial choice for a cashier.
  const { isCashier: isCashierByRole } = useUserRole();
  const isCashierAccount = role === 'cashier' || isCashierByRole;
  const cashierWaitingForLicense = isCashierAccount && !hasLicense && !ownerNeedsActivation;
  useEffect(() => {
    if (!cashierWaitingForLicense) return;
    const timer = setInterval(() => { void checkLicense(); }, 5000); // the owner's license check failed (weak network): retry
    return () => clearInterval(timer);
  }, [cashierWaitingForLicense, checkLicense]);

  // Fast-path: valid cached license (not expired, not revoked, belongs to this user)
  const hasCachedLicense = typeof window !== 'undefined' && cachedLicenseGrantsAccess(readLicenseCacheRaw(), user?.id);
  const hasActiveSession = Boolean(user && (hasLicense || hasCachedLicense));
  const isFullyLoading = (authLoading || isLoading || isCheckingDevice) && !hasActiveSession && !hasTimedOut;

  // Failsafe timer: never keep user on loading screen more than 8 seconds
  useEffect(() => {
    if (isFullyLoading) {
      const timer = setTimeout(() => {
        setHasTimedOut(true);
      }, 8000);
      return () => clearTimeout(timer);
    }
  }, [isFullyLoading]);

  useEffect(() => {
    if (isRevoked) {
      toast.error(t('license.accountRevoked' as Parameters<typeof t>[0]));
      signOut();
    }
  }, [isRevoked, signOut, t]);

  useEffect(() => {
    if (isValid && hasLicense && expiresAt && remainingDays !== null) {
      checkLicenseStatus(expiresAt, remainingDays, isTrial);
    }
  }, [isValid, hasLicense, expiresAt, remainingDays, isTrial, checkLicenseStatus]);

  if (isRevoked) return null;

  if (isFullyLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
          <p className="text-muted-foreground text-sm">{t('license.loading')}</p>
        </div>
      </div>
    );
  }

  if (!user) return <>{children}</>;
  if (dataEncrypted) return <DataEncryptedScreen />;

  // Offline lease blocked: expired, clock tampered, or offline invoice limit reached
  if (offlineLeaseBlocked && isAppOffline()) {
    const reasonMessages: Record<string, string> = {
      tampered: t('license.offlineTampered' as Parameters<typeof t>[0]),
      expired: t('license.offlineExpired' as Parameters<typeof t>[0]),
      limit_reached: t('license.offlineLimitReached' as Parameters<typeof t>[0]),
    };
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background to-muted p-4" dir={direction}>
        <Card className="w-full max-w-md shadow-xl">
          <CardHeader className="text-center pb-2">
            <div className="w-16 h-16 bg-destructive/10 rounded-full flex items-center justify-center mx-auto mb-4">
              <WifiOff className="w-8 h-8 text-destructive" />
            </div>
            <CardTitle>{t('license.internetRequired' as Parameters<typeof t>[0])}</CardTitle>
            <CardDescription>
              {reasonMessages[offlineLeaseReason || ''] || t('license.offlineVerifyFailed' as Parameters<typeof t>[0])}
              {' '}{t('license.offlineReconnectHint' as Parameters<typeof t>[0])}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button variant="default" className="w-full" onClick={() => checkLicense()}>
              {t('license.retryAfterConnect' as Parameters<typeof t>[0])}
            </Button>
            <ContactLinksSection />
            <Button variant="ghost" className="w-full text-muted-foreground" onClick={async () => { await supabase.auth.signOut(); }}>
              {t('license.signOut')}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Transient device check protection:
  // If user has a valid active session, do not mount DeviceBlockedScreen while isCheckingDevice is running.
  // Only mount if verified against both IDs, check has concluded (!isCheckingDevice), and device is confirmed blocked.
  if (isDeviceBlocked && !isCheckingDevice) return <DeviceBlockedScreen />;
  // License bound to another device: show DeviceBlockedScreen instead of signing out
  if (deviceMismatch) return <DeviceBlockedScreen />;

  if ((isValid && hasLicense) || (user && hasCachedLicense)) return <>{children}</>;

  if (ownerNeedsActivation && role === 'cashier') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background to-muted p-4" dir={direction}>
        <Card className="w-full max-w-md shadow-xl">
          <CardHeader className="text-center pb-2">
            <div className="w-16 h-16 bg-warning/15 rounded-full flex items-center justify-center mx-auto mb-4">
              <Clock className="w-8 h-8 text-warning" />
            </div>
            <CardTitle>{t('license.ownerNotActivated')}</CardTitle>
            <CardDescription>{t('license.ownerNotActivatedDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button variant="outline" className="w-full" onClick={() => checkLicense()}>{t('license.recheck')}</Button>
            <ContactLinksSection />
            <Button variant="ghost" className="w-full text-muted-foreground" onClick={async () => { await supabase.auth.signOut(); }}>{t('license.signOut')}</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (cashierWaitingForLicense) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground p-4" dir={direction}>
        <div className="flex flex-col items-center gap-4 text-center max-w-sm">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">جاري التحقق من ترخيص المتجر… تأكد من الاتصال بالإنترنت.</p>
          <Button variant="outline" onClick={() => checkLicense()}>{t('license.recheck')}</Button>
          <Button variant="ghost" className="text-muted-foreground" onClick={async () => { await supabase.auth.signOut(); }}>{t('license.signOut')}</Button>
        </div>
      </div>
    );
  }

  if (!hasLicense && !isStartingTrial) {
    if (showActivation) return <ActivationScreen />;
    return (
      <>
        <LicenseChoiceScreen
          onChooseActivation={() => setShowActivation(true)}
          onChooseTrial={() => setShowTrialNotice(true)}
          isStartingTrial={isStartingTrial}
        />
        <TrialNoticeDialog
          open={showTrialNotice}
          onOpenChange={setShowTrialNotice}
          onConfirm={async () => {
            setShowTrialNotice(false);
            setIsStartingTrial(true);
            const res = await startTrial();
            setIsStartingTrial(false);
            if (!res.success) {
              toast.error(res.error || t('license.trialStartFailed' as Parameters<typeof t>[0]));
            } else if (res.message) {
              toast.info(res.message);
            }
          }}
        />
      </>
    );
  }

  if (isStartingTrial) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
          <p className="text-muted-foreground text-sm">{t('license.startingTrial')}</p>
        </div>
      </div>
    );
  }

  if (needsActivation || (!isValid && hasLicense)) return <ActivationScreen />;

  return <>{children}</>;
}
