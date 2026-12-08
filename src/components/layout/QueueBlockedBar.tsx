import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useLanguage } from '@/hooks/language-context';
import { useCloudSyncContext } from '@/providers/CloudSyncProvider';
import { EVENTS } from '@/lib/events';
import { getQueueBlocker } from '@/lib/sync-queue';
import { syncReasonKind } from '@/lib/sync-history';
import { syncOperationLabel } from '@/lib/sync-recovery';

type Blocker = ReturnType<typeof getQueueBlocker>;

/**
 * Owner 2026-12-09: a bar that stays while one operation that failed holds the queue up (the ones after it wait their
 * turn), with a retry button and a short plain reason. Gone by itself once the operation is uploaded or skipped.
 */
export function QueueBlockedBar() {
  const { t, language } = useLanguage();
  const { syncNow, isSyncing } = useCloudSyncContext();
  const [blocker, setBlocker] = useState<Blocker>(() => getQueueBlocker());
  const [showReason, setShowReason] = useState(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    const refresh = () => setBlocker(getQueueBlocker());
    window.addEventListener(EVENTS.SYNC_QUEUE_UPDATED, refresh);
    const timer = window.setInterval(refresh, 30_000); // the minutes left to the next automatic attempt
    return () => {
      window.removeEventListener(EVENTS.SYNC_QUEUE_UPDATED, refresh);
      window.clearInterval(timer);
    };
  }, []);

  const retry = useCallback(async () => {
    setRetrying(true);
    try {
      await syncNow(true, undefined, true); // manual: skips the retry wait, keeps the order
    } finally {
      setRetrying(false);
      setBlocker(getQueueBlocker());
    }
  }, [syncNow]);

  if (!blocker) return null;
  const { operation, behind, waitMs } = blocker;
  const label = language === 'ar' ? syncOperationLabel(operation.type) : t('sync.blocked.anOperation');
  const minutes = Math.ceil(waitMs / 60_000);
  const busy = retrying || isSyncing;

  return (
    <div className="sticky top-[calc(0.25rem+var(--app-safe-top,0px))] z-30 mx-3 mb-3 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm shadow-sm backdrop-blur-md">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p className="font-bold text-foreground">{t('sync.blocked.title').replace('{label}', label)}</p>
          <p className="text-xs text-muted-foreground">
            {behind > 0 && <>{t('sync.blocked.behind').replace('{count}', String(behind))} · </>}
            {minutes > 0 ? t('sync.blocked.nextTry').replace('{n}', String(minutes)) : t('sync.blocked.trying')}
          </p>
          {showReason && (
            <p className="mt-1 text-xs font-semibold text-foreground">{t(`sync.reason.${syncReasonKind(operation.error)}`)}</p>
          )}
        </div>
      </div>
      <div className="mt-2 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setShowReason(v => !v)}
          className="rounded-lg border border-border bg-background/70 px-3 py-1.5 text-xs font-semibold"
        >
          {t('sync.blocked.reason')}
        </button>
        <button
          type="button"
          onClick={retry}
          disabled={busy}
          className="flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-60"
        >
          <RefreshCw className={busy ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
          {t('sync.retry')}
        </button>
      </div>
    </div>
  );
}
