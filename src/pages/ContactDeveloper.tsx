import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { MessageCircle, Headphones, AlertCircle, ArrowLeft, ArrowRight, Shield } from 'lucide-react';
import { useLanguage } from '@/hooks/language-context';
import { useLicense } from '@/hooks/license-context';
import { ContactLinksSection } from '@/components/settings/ContactLinksSection';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from '@/lib/sonner-bridge';
import { CURRENT_VERSION_NAME } from '@/lib/remote-updates';
import { getCachedWebBundleVersion, getUpdateChannel, setUpdateChannel, getUpdateStatus, checkForWebUpdate, applyStagedBundleNow, getLiveUpdateDiagnostics } from '@/lib/live-update';
import { checkTelegramRelease, compareReleaseVersions } from '@/lib/telegram-updates';
import { Download, Loader2 } from 'lucide-react';
import { InlineSupportChatPanel } from '@/components/support/InlineSupportChatPanel';
import { PageHeader } from '@/components/layout/PageHeader';

export default function ContactDeveloper() {
  const { direction, isRTL, language } = useLanguage();
  const isEn = language === 'en';
  const location = useLocation();
  const navigate = useNavigate();
  const supportReason = (location.state as { supportReason?: string } | null)?.supportReason;
  const userEmail = (location.state as { email?: string } | null)?.email;
  const license = useLicense();
  const licenseState = (license as typeof license & { licenseState?: typeof license })?.licenseState || license;
  // The chat is its own view (?chat=1, so the phone's Back returns to this page) and is loaded only when opened:
  // visiting «Contact developer» no longer fetches the conversation every time.
  const [searchParams, setSearchParams] = useSearchParams();
  const chatOpen = searchParams.get('chat') === '1';
  const pushedChatRef = useRef(false);
  const openChat = useCallback((replace = false) => {
    pushedChatRef.current = !replace;
    setSearchParams(prev => { const n = new URLSearchParams(prev); n.set('chat', '1'); return n; }, { replace });
  }, [setSearchParams]);
  const closeChat = () => {
    if (pushedChatRef.current) { pushedChatRef.current = false; navigate(-1); return; }
    setSearchParams(prev => { const n = new URLSearchParams(prev); n.delete('chat'); return n; }, { replace: true });
  };
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [publishedVersion, setPublishedVersion] = useState<string>();
  const [webBundle, setWebBundle] = useState<string>(getCachedWebBundleVersion());
  const [betaChannel, setBetaChannel] = useState<boolean>(getUpdateChannel() === 'beta');
  const [bundleTaps, setBundleTaps] = useState(0);
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveMsg, setLiveMsg] = useState('');
  const [canApplyNow, setCanApplyNow] = useState(false);
  const [liveDiag, setLiveDiag] = useState('');
  const checkLiveNow = async () => {
    setLiveBusy(true); setLiveMsg('');
    const r = await checkForWebUpdate({ force: true });
    setLiveBusy(false);
    setCanApplyNow(r === 'downloaded');
    setLiveMsg({
      downloaded: 'تحديث جاهز. اضغط «تطبيق الآن».',
      'up-to-date': 'لا يوجد تحديث أحدث.',
      skipped: 'غير متاح (بدون اتصال أو خارج التطبيق).',
      'bad-signature': 'رُفضت الحزمة: توقيع غير صالح.',
      error: 'تعذّر الفحص، حاول لاحقاً.',
    }[r]);
  };
  const applyLiveNow = async () => {
    if (!window.confirm('ستُعاد تحميل الواجهة الآن. تأكد أنه لا توجد عملية بيع جارية.')) return;
    const r = await applyStagedBundleNow();
    if (r === 'busy') setLiveMsg('توجد عملية جارية الآن. أعد المحاولة بعد انتهائها.');
    else if (r === 'error' || r === 'none') setLiveMsg('تعذّر التطبيق، سيُطبَّق عند فتح التطبيق القادم.');
  };
  useEffect(() => { void getUpdateStatus().then((st) => setWebBundle(st.bundleVersion)).catch(() => undefined); }, []);
  // Hidden toggle (15 taps on the interface line) puts THIS device on the beta live-update channel.
  const onBundleTap = () => {
    const n = bundleTaps + 1;
    if (n >= 15) {
      const next = !betaChannel;
      setUpdateChannel(next ? 'beta' : 'stable');
      setBetaChannel(next);
      setBundleTaps(0);
      toast.success(next ? 'قناة التحديث: تجريبي' : 'قناة التحديث: عام');
    } else {
      setBundleTaps(n);
    }
  };

  const checkUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const release = await checkTelegramRelease();
      setPublishedVersion(release.version);
      if (compareReleaseVersions(release.version, CURRENT_VERSION_NAME) > 0) {
        window.location.assign(release.url);
      } else {
        toast.info(isEn ? 'Your app is up to date.' : 'نسختك محدّثة.');
      }
    } catch {
      toast.error(isEn ? 'Could not check the latest version. Please try again.' : 'تعذّر فحص الإصدار المنشور. حاول مجدداً.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  useEffect(() => {
    if ((location.state as { openChat?: boolean } | null)?.openChat) {
      openChat(true);
    }
  }, [location.state, openChat]);

  useEffect(() => {
    const handleOpenChat = () => openChat();
    window.addEventListener('posflow:open-support-chat', handleOpenChat);
    return () => window.removeEventListener('posflow:open-support-chat', handleOpenChat);
  }, [openChat]);


  const reasonDetails = (() => {
    switch (supportReason) {
      case 'inactive':
        return {
          title: isEn ? 'Account Disabled' : 'الحساب معطل',
          desc: isEn ? 'This account has been disabled by administration. Please contact support or the developer to reactivate it.' : 'تم تعطيل هذا الحساب من قبل الإدارة. يرجى التواصل مع الدعم الفني أو المطور لإعادة التنشيط.',
          severity: 'destructive',
        };
      case 'deleted':
        return {
          title: isEn ? 'Account Deleted' : 'تم حذف الحساب',
          desc: isEn
            ? 'This account was deleted by the administration. Your data is kept for 30 days from the deletion and can be restored by contacting support; after that it is deleted for good and cannot be recovered.'
            : 'تم حذف هذا الحساب من قبل الإدارة. بياناتك محفوظة لمدة 30 يوماً من تاريخ الحذف ويمكن استعادتها بالتواصل مع الدعم، وبعدها تُحذف نهائياً ولا يمكن استرجاعها.',
          severity: 'destructive',
        };
      case 'owner_deleted':
        return {
          title: isEn ? 'Store Account Deleted' : 'تم حذف حساب المتجر',
          desc: isEn
            ? 'The store account this user belongs to was deleted by the administration. Please contact your store manager or support.'
            : 'تم حذف حساب المتجر التابع له هذا المستخدم من قبل الإدارة. يرجى مراجعة إدارة متجرك أو التواصل مع الدعم.',
          severity: 'destructive',
        };
      case 'owner_inactive':
        return {
          title: isEn ? 'Store Account Suspended' : 'حساب المتجر متوقف',
          desc: isEn ? 'The primary store account is suspended. Please contact your store manager or the developer.' : 'تم إيقاف حساب المتجر الأساسي التابع له. يرجى مراجعة إدارة متجرك أو التواصل مع المطور.',
          severity: 'destructive',
        };
      case 'revoked':
        return {
          title: isEn ? 'License Revoked' : 'تم إلغاء الترخيص',
          desc: isEn ? 'The license for this account or device has been revoked. Please contact the developer to restore access.' : 'تم إلغاء ترخيص هذا الحساب أو الجهاز. يرجى التواصل مع المطور لتسوية الترخيص وإعادة التفعيل.',
          severity: 'destructive',
        };
      case 'expired':
        return {
          title: isEn ? 'License Expired' : 'انتهت صلاحية الترخيص',
          desc: isEn ? 'Your license period (trial or annual) has expired. Please contact the developer to renew.' : 'انتهت فترة صلاحية الترخيص (تجريبي أو سنوي). يرجى التواصل مع المطور لتجديد الاشتراك.',
          severity: 'warning',
        };
      case 'activation_required':
        return {
          title: isEn ? 'Activation Code Required' : 'مطلوب كود التفعيل',
          desc: isEn ? 'An activation code is required to continue. Request one via the support channels below.' : 'يتطلب النظام كود تفعيل للمتابعة. يمكنك طلب كود التفعيل عبر قنوات الدعم أدناه.',
          severity: 'info',
        };
      default:
        return supportReason ? {
          title: isEn ? 'Support Review Required' : 'مطلوب مراجعة الدعم الفني',
          desc: isEn ? 'Your account requires contacting technical support to continue.' : 'يتطلب حسابك التواصل مع الدعم الفني لمتابعة الاستخدام.',
          severity: 'warning',
        } : null;
    }
  })();



  const isStandalone = location.pathname === '/contact-developer';

  if (chatOpen) {
    return (
      <div className="w-full p-3 sm:p-4 md:p-6 max-w-3xl mx-auto">
        <InlineSupportChatPanel onClose={closeChat} className="h-[calc(100dvh-7rem)]" />
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 max-w-4xl mx-auto p-3 sm:p-4 md:p-6 space-y-4 md:space-y-6" dir={direction}>
      <PageHeader
        title={isEn ? "Live Technical Support" : "الدعم الفني المباشر"}
        icon={<Headphones className="w-5 h-5" />}
        className={isStandalone ? "[&>div:first-child]:ps-0" : undefined}
      />
      {(supportReason === 'revoked' || supportReason === 'inactive' || supportReason === 'owner_inactive' || supportReason === 'deleted' || supportReason === 'owner_deleted') ? null : (
        /* للعملاء العاديين: بطاقة تجديد وترقية الاشتراك (لا تُعرض للحساب الملغى/المحظور) */
        <div className="rounded-2xl border border-primary/30 bg-gradient-to-br from-primary/10 via-card to-background p-5 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-primary/20 text-primary shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-foreground">{isEn ? "Renew & Upgrade Subscription" : "تجديد وترقية الاشتراك"}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {licenseState.isExpired 
                  ? (isEn ? 'Your current subscription has expired. Renew now to continue.' : 'انتهى اشتراكك الحالي. يمكنك التجديد فوراً لمتابعة العمل.')
                  : licenseState.remainingDays !== null && licenseState.remainingDays !== undefined
                    ? (isEn ? `Remaining in your subscription: ${licenseState.remainingDays} days` : `المتبقي في اشتراكك: ${licenseState.remainingDays} يوماً`)
                    : (isEn ? 'Choose the subscription plan that fits your store and product capacity' : 'اختر باقة الاشتراك المناسبة لمتجرك وسعة منتجاتك')}
              </p>
            </div>
          </div>
          <Button onClick={() => navigate('/renew')} className="gap-2 shrink-0 w-full sm:w-auto">
            {isEn ? "Renew / Upgrade Now" : "تجديد / ترقية الآن"}
            <ArrowRight className="w-4 h-4 rtl:rotate-180" />
          </Button>
        </div>
      )}
      {/* Support Reason Alert Banner */}
      {reasonDetails && (
        <div className={`rounded-2xl border p-5 shadow-sm space-y-3 ${
          reasonDetails.severity === 'destructive'
            ? 'border-destructive/30 bg-destructive/10 text-destructive-foreground'
            : reasonDetails.severity === 'warning'
            ? 'border-warning/30 bg-warning/10 text-foreground'
            : 'border-primary/30 bg-primary/10 text-foreground'
        }`}>
          <div className="flex items-start gap-3">
            <div className={`p-2.5 rounded-xl shrink-0 ${
              reasonDetails.severity === 'destructive'
                ? 'bg-destructive/20 text-destructive'
                : reasonDetails.severity === 'warning'
                ? 'bg-warning/20 text-warning'
                : 'bg-primary/20 text-primary'
            }`}>
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0 space-y-1">
              <h3 className="text-base font-bold text-foreground">
                {reasonDetails.title}
              </h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {reasonDetails.desc}
              </p>
              {userEmail && (
                <div className="pt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>{isEn ? "Linked Email:" : "البريد الإلكتروني المرتبط:"}</span>
                  <code className="font-mono bg-background/80 px-2 py-0.5 rounded border border-border text-foreground font-semibold" dir="ltr">
                    {userEmail}
                  </code>
                </div>
              )}
            </div>
          </div>
          <div className="pt-2 border-t border-border/50 flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => navigate('/login')}
              className="gap-2 text-xs"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              {isEn ? "Back to Login" : "العودة لتسجيل الدخول"}
            </Button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-1.5">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold">{isEn ? "App Update" : "تحديث التطبيق"}</p>
          <p className="text-[11px] text-muted-foreground">
            {isEn ? "Installed" : "المثبّت"} <bdi>v{CURRENT_VERSION_NAME}</bdi>
            {publishedVersion && <> · {isEn ? "Latest" : "المنشور"} <bdi>v{publishedVersion}</bdi></>}
          </p>
          <p className="text-[11px] text-muted-foreground" onClick={onBundleTap}>
            {isEn ? "Interface" : "الواجهة"} <bdi>{webBundle}</bdi>{betaChannel && <> · <bdi>beta</bdi></>}
          </p>
          {betaChannel && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={liveBusy} onClick={() => void checkLiveNow()}>
                {liveBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : 'تحقق الآن'}
              </Button>
              {canApplyNow && <Button type="button" size="sm" className="h-7 px-2 text-[11px]" onClick={() => void applyLiveNow()}>تطبيق الآن</Button>}
              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => void getLiveUpdateDiagnostics().then(setLiveDiag)}>تشخيص</Button>
              {liveMsg && <span className="text-[11px] text-muted-foreground">{liveMsg}</span>}
              {liveDiag && <pre dir="ltr" className="mt-1 w-full whitespace-pre-wrap break-all rounded bg-muted p-2 text-[10px] leading-tight">{liveDiag}</pre>}
            </div>
          )}
        </div>
        <Button type="button" size="sm" className="shrink-0 gap-1.5" disabled={checkingUpdate} onClick={() => void checkUpdate()}>
          {checkingUpdate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          {checkingUpdate ? (isEn ? 'Checking…' : 'جاري الفحص…') : (isEn ? 'Check Updates' : 'فحص التحديثات')}
        </Button>
      </div>

      {/* Live Support Chat CTA */}
      <div role="button" tabIndex={0} onClick={() => openChat()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openChat(); }}
        className="rounded-2xl border border-primary/30 bg-primary/5 p-5 flex items-center gap-4 cursor-pointer hover:bg-primary/10 transition-colors" data-testid="support-chat-card">
        <div className="w-12 h-12 rounded-xl bg-primary/20 flex items-center justify-center shrink-0">
          <Headphones className="w-6 h-6 text-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <h2 className="text-base sm:text-lg font-bold text-foreground tracking-tight">
              {isEn ? "Contact technical support" : "تواصل مع الدعم الفني"}
            </h2>
            <Badge variant="outline" className="bg-success/15 text-success border-success/30">
              <span className="w-1.5 h-1.5 rounded-full bg-success animate-pulse me-1 inline-block" />
              {isEn ? "Online" : "متصل"}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {isEn ? "Chat directly with the developer — we will reply as soon as possible" : "تواصل مع المطور مباشرة — سنرد عليك في أقرب وقت ممكن"}
          </p>
        </div>
        <Button
          size="sm"
          onClick={(e) => { e.stopPropagation(); openChat(); }}
          className="shrink-0 gap-1.5"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          {isEn ? "Start Chat" : "ابدأ المحادثة"}
        </Button>
      </div>

      {/* Social / Contact Links */}
      <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <ContactLinksSection />
      </div>
    </div>
  );
}
