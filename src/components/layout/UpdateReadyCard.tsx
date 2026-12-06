// Update card shown at the top of the sync menu: a progress bar while a new version downloads, then an
// «apply update» button that restarts the app on the new version. The automatic update still runs by itself (applied when the user leaves the app),
// so this card is only a faster, visible way to install it. Display only — no business data is touched.
import { useEffect, useState } from 'react';
import { Download, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/sonner-bridge';
import { applyStagedBundleNow, getLiveUpdateState, subscribeLiveUpdate, type LiveUpdateState } from '@/lib/live-update';

export function UpdateReadyCard({ isEn = false }: { isEn?: boolean }) {
  const [state, setState] = useState<LiveUpdateState>(getLiveUpdateState());
  const [applying, setApplying] = useState(false);
  useEffect(() => subscribeLiveUpdate(setState), []);
  if (state.phase === 'idle') return null;


  const install = async () => {
    setApplying(true);
    try {
      const r = await applyStagedBundleNow();
      if (r === 'busy') toast.error(isEn ? 'Finish the current sale first, then try again' : 'أنهِ العملية الجارية (بيع/دفع) ثم أعد المحاولة');
      else if (r === 'error') toast.error(isEn ? 'Could not install now; it will install automatically when you leave the app' : 'تعذّر التثبيت الآن، وسيُثبَّت تلقائياً عند الخروج من التطبيق');
      else if (r === 'none') toast.error(isEn ? 'No update is ready' : 'لا يوجد تحديث جاهز');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="rounded-2xl border border-primary/30 bg-primary/5 p-3 sm:p-4 space-y-2.5" dir={isEn ? 'ltr' : 'rtl'}>
      <div className="flex items-center gap-2">
        <div className="w-9 h-9 rounded-xl bg-primary/10 ring-1 ring-primary/20 flex items-center justify-center shrink-0">
          {state.phase === 'downloading' ? <Download className="h-5 w-5 text-primary" /> : <RefreshCw className="h-5 w-5 text-primary" />}
        </div>
        <div className="min-w-0 text-start">
          <p className="text-sm font-bold text-foreground">
            {state.phase === 'downloading'
              ? (isEn ? 'Downloading the new version…' : 'جارٍ تنزيل النسخة الجديدة…')
              : (isEn ? 'A new version is ready' : 'نسخة جديدة جاهزة')}
          </p>
          <p className="text-xs text-muted-foreground" dir="ltr">{state.version}</p>
        </div>
      </div>
      {state.phase === 'downloading' ? (
        <div className="space-y-1">
          <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
            <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${state.percent}%` }} />
          </div>
          <p className="text-[11px] text-muted-foreground tabular-nums" dir="ltr">{state.percent}%</p>
        </div>
      ) : (
        <>
          <Button className="w-full" onClick={() => void install()} disabled={applying}>
            {applying && <Loader2 className="h-4 w-4 animate-spin" />}
            {isEn ? 'Apply update' : 'تطبيق التحديث'}
          </Button>
          <p className="text-[11px] text-muted-foreground text-start">
            {isEn ? 'The app restarts on the new version. If you do nothing, it installs when you leave the app.' : 'يُعاد تشغيل التطبيق على النسخة الأخيرة. إن لم تضغط، يُثبَّت تلقائياً عند خروجك من التطبيق.'}
          </p>
        </>
      )}
    </div>
  );
}
