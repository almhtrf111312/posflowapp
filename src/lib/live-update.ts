/**
 * Live Update (web bundle OTA) — تحديث الواجهة دون تثبيت APK جديد.
 *
 * يعمل على أندرويد/ويندوز-native فقط (Capacitor). يقرأ جدول app_bundles، يتحقق من توقيع Ed25519 الخاص بالحزمة
 * (المفتاح الخاص لا يغادر GitHub Secrets) ثم يُنزّلها بواسطة @capgo/capacitor-updater في الوضع اليدوي،
 * ويُفعّلها عند التشغيل التالي فقط (next) — لا إعادة تحميل أمام الكاشير أبداً.
 * إن لم تستدعِ الحزمة الجديدة notifyAppReady خلال 30 ثانية تعود الإضافة تلقائياً للحزمة السابقة
 * (الإضافة تفرض حداً أدنى 30 ث للحزمة المعلّقة مهما كان appReadyTimeout؛ الإعداد في capacitor.config.json = 30000 كي لا يتعارض).
 *
 * كل الدوال لا ترمي أخطاء للواجهة.
 */
import { Capacitor } from '@capacitor/core';
import { verifyAsync } from '@noble/ed25519';
import { supabase } from '@/integrations/supabase/client';
import { isLocalDataMode, recheckConnectivityNow } from '@/hooks/use-network-status';
import { reportSecurityTamper } from '@/lib/security-tamper';
import { getActiveLocks } from '@/lib/transaction-lock';

/**
 * المفتاح العام لتوقيع الحزم (Ed25519، base64 خام 32 بايت). القيمة الفارغة = التحديث الحي معطّل (يفشل مغلقاً).
 * المفتاح الخاص المقابل هو سر GitHub باسم BUNDLE_SIGNING_PRIVATE_KEY ولا يوجد في المستودع.
 */
export const BUNDLE_PUBLIC_KEY_B64 = 'DUdZKJLV46f95XOdEZ/tAu8daQRZdYaflpfNZAOlIEM=';

const BUCKET = 'app-bundles';
const CHANNEL_KEY = 'posflow_update_channel';
const LAST_CHECK_KEY = 'posflow_web_last_check';
const BUNDLE_VERSION_KEY = 'posflow_web_bundle_version';
const TRIED_KEY = 'posflow_web_tried_versions';
/** Production cadence (owner 2026-12-08: background check once an hour; the sync button checks at once). The open app also
 *  checks on start and when it returns to the foreground. A per-device offset keeps devices from hitting the server on the
 *  same second. The query is one indexed SELECT limit 1 (cheap at scale). Silent: it never shows «جاري المزامنة». */
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const JITTER_MAX_MS = 5 * 60 * 1000;
const JITTER_KEY = 'posflow_web_check_jitter_ms';
/** TEST-ONLY: beta (owner's own) devices check often so a fresh test bundle is not missed. Customers are never on beta. */
const BETA_CHECK_INTERVAL_MS = 60 * 1000;
const FIRST_CHECK_DELAY_MS = 10_000;
const EVENTS_KEY = 'posflow_lu_events';
const MAX_EVENTS = 40;
/** How often the open app asks "is a check due?" (cheap: a localStorage read unless the throttle has expired). Shorter
 *  than the interval so a due check is not delayed by a whole extra tick. */
const PERIODIC_TICK_MS = 60 * 1000;

export type UpdateChannel = 'beta' | 'stable';

export interface BundleRow {
  version: string;
  channel: string;
  storage_path: string;
  sha256: string;
  min_native_code: number;
  signature: string;
}

/** السلسلة الموقّعة: القناة ثابتة 'any' كي لا ينكسر التوقيع عند الترقية من beta إلى stable. */
export function canonicalManifest(b: Pick<BundleRow, 'version' | 'sha256' | 'min_native_code' | 'storage_path'>): string {
  return `${b.version}|${b.sha256}|any|${b.min_native_code}|${b.storage_path}`;
}

const b64ToBytes = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));

export async function verifyBundleSignature(b: BundleRow, publicKeyB64: string = BUNDLE_PUBLIC_KEY_B64): Promise<boolean> {
  if (!publicKeyB64 || !b?.signature) return false;
  try {
    return await verifyAsync(
      b64ToBytes(b.signature),
      new TextEncoder().encode(canonicalManifest(b)),
      b64ToBytes(publicKeyB64),
    );
  } catch {
    return false;
  }
}

const lsGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

export function getUpdateChannel(): UpdateChannel {
  return lsGet(CHANNEL_KEY) === 'beta' ? 'beta' : 'stable';
}

export function setUpdateChannel(channel: UpdateChannel): void {
  lsSet(CHANNEL_KEY, channel);
  // A channel change must be honoured promptly: drop the throttle so the next foreground/periodic check runs at once.
  lsSet(LAST_CHECK_KEY, '0');
}

/** نسخة حزمة الواجهة الحالية كما عرفها التطبيق آخر مرة (متزامنة، للسجلات وشاشة «حول»). */
export function getCachedWebBundleVersion(): string {
  return lsGet(BUNDLE_VERSION_KEY) || 'builtin';
}

const readTried = (): string[] => {
  try { const v = JSON.parse(lsGet(TRIED_KEY) || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
};

const getDeviceJitterMs = (): number => {
  const saved = Number(lsGet(JITTER_KEY));
  if (Number.isFinite(saved) && saved > 0) return saved;
  const v = 1 + Math.floor(Math.random() * (JITTER_MAX_MS - 1));
  lsSet(JITTER_KEY, String(v));
  return v;
};

const checkIntervalMs = (): number =>
  getUpdateChannel() === 'beta' ? BETA_CHECK_INTERVAL_MS : CHECK_INTERVAL_MS + getDeviceJitterMs();

/** Small persistent ring buffer of native/lifecycle events (survives reloads/rollbacks) so a device can explain what it did. */
function logLiveEvent(name: string, detail = ''): void {
  try {
    const list: string[] = JSON.parse(lsGet(EVENTS_KEY) || '[]');
    const t = new Date().toISOString().slice(11, 19);
    list.push(`${t} ${name}${detail ? ' ' + detail : ''}`);
    lsSet(EVENTS_KEY, JSON.stringify(list.slice(-MAX_EVENTS)));
  } catch { /* diagnostics are best-effort */ }
}

/** A downloaded bundle waiting for the next start (id needed to apply it immediately). */
let stagedBundle: { id: string; version: string } | null = null;
export const getStagedBundleVersion = (): string | null => stagedBundle?.version ?? null;

/** What the user can see about an update: downloading (with percent) → ready to install. Display only. */
export interface LiveUpdateState { phase: 'idle' | 'downloading' | 'ready'; version: string | null; percent: number }
let updateState: LiveUpdateState = { phase: 'idle', version: null, percent: 0 };
const updateListeners = new Set<(s: LiveUpdateState) => void>();
const setUpdateState = (s: LiveUpdateState): void => { updateState = s; updateListeners.forEach(fn => { try { fn(s); } catch { /* listener errors never break updates */ } }); };
export const getLiveUpdateState = (): LiveUpdateState => updateState;
export function subscribeLiveUpdate(fn: (s: LiveUpdateState) => void): () => void {
  updateListeners.add(fn);
  return () => { updateListeners.delete(fn); };
}

const isNative = (): boolean => {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
};

type UpdaterPlugin = (typeof import('@capgo/capacitor-updater'))['CapacitorUpdater'];

/**
 * IMPORTANT: never return the plugin object itself from an async function. Capacitor plugins are Proxies that throw on any
 * unknown property, and a Promise resolution reads `.then` from the returned value -> "CapacitorUpdater.then() is not
 * implemented on android". Wrap it in a plain object (same trap for any other Capacitor plugin).
 */
async function loadUpdater(): Promise<{ u: UpdaterPlugin }> {
  const mod = await import('@capgo/capacitor-updater');
  return { u: mod.CapacitorUpdater };
}

async function getNativeInfo(): Promise<{ code: number; version: string }> {
  const { App } = await import('@capacitor/app');
  const info = await App.getInfo();
  const n = parseInt(String(info.build), 10);
  return { code: Number.isFinite(n) ? n : 0, version: String(info.version ?? '') };
}

/** "1.5.302-w46" -> [1, 5, 302]; null when the label does not start with a dotted number ("builtin"). */
function versionParts(label: string): number[] | null {
  const m = /^(\d+(?:\.\d+)*)/.exec(String(label || '').trim());
  return m ? m[1].split('.').map(Number) : null;
}

/**
 * Is this web bundle built from an OLDER app version than the installed APK? (bundle "1.5.302-w46" on APK "1.5.304")
 * Such a bundle would replace the APK's newer web layer with older code, so it is never taken. Same version = not older
 * (a later bundle of the same release carries newer fixes). An unknown/unparseable version never blocks (old behaviour).
 */
export function isBundleOlderThanApp(bundleVersion: string, appVersion: string): boolean {
  const b = versionParts(bundleVersion);
  const a = versionParts(appVersion);
  if (!b || !a) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = b[i] ?? 0, y = a[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/** "1.5.302-w46" -> 46 (the publish run number, higher on every publish); null when the label has none. */
function publishNumber(label: string): number | null {
  const m = /-w(\d+)(?:\b|-)/.exec(String(label || ''));
  return m ? Number(m[1]) : null;
}

/**
 * Is the target bundle OLDER than the one running now? (review of 1.5.305 #4: APK 1.5.304 running 1.5.305-w50 took an
 * older active row 1.5.304-w47.) Never move below the running bundle. The publish number -wN decides first, because every
 * publish gets a higher one: a rollback = publishing a NEW bundle built from the good code (higher wN even with an older
 * version label, docs/PROJECT_NOTES.md) is still taken; re-activating an old row is not. Without wN on both sides the
 * version decides; 'builtin' (no bundle) and unparseable labels never block.
 */
export function isBundleOlderThanCurrent(targetVersion: string, currentVersion: string): boolean {
  if (!currentVersion || currentVersion === 'builtin') return false;
  const tw = publishNumber(targetVersion), cw = publishNumber(currentVersion);
  if (tw !== null && cw !== null) return tw < cw;
  return isBundleOlderThanApp(targetVersion, currentVersion);
}

/** يُستدعى فور رسم التطبيق بنجاح: يثبّت الحزمة الحالية ويمنع التراجع التلقائي. */
export async function markAppReady(): Promise<void> {
  if (!isNative()) return;
  try {
    const { u: updater } = await loadUpdater();
    const previousVersion = lsGet(BUNDLE_VERSION_KEY); // before this launch updates it
    await updater.notifyAppReady();
    const cur = await updater.current();
    const version = cur?.bundle?.version || 'builtin';
    lsSet(BUNDLE_VERSION_KEY, version);
    // Round 4 (2026-12-09): the plugin installs a bundle staged with next() only when the app goes to the background; a
    // process kill (no background step) keeps it pending across launches while «apply now» vanished with the module state.
    // Restore it so the sync menu offers «apply now» again (never a bundle older than the running one).
    try {
      const nx = await updater.getNextBundle();
      if (nx?.id && nx.id !== cur?.bundle?.id && nx.status !== 'error' && nx.version
        && !isBundleOlderThanCurrent(nx.version, version)) {
        stagedBundle = { id: nx.id, version: nx.version };
        setUpdateState({ phase: 'ready', version: nx.version, percent: 100 });
      }
    } catch { /* older plugin: nothing to restore */ }
    // The app started healthy on a DIFFERENT bundle than last time -> a live update was just applied. Tell the user once.
    // No toast on first launch ever (no previous), after a rollback/APK reset (back to builtin) or when nothing changed.
    if (previousVersion !== null && previousVersion !== version && version !== 'builtin') {
      logLiveEvent('UPDATED', `${previousVersion} -> ${version}`);
      try {
        const { showSmartToast } = await import('@/hooks/use-smart-toast');
        showSmartToast({ type: 'success', title: 'تم التحديث بنجاح', description: `الواجهة الآن ${version}`, duration: 4000 });
      } catch { /* toast is optional */ }
    }
  } catch (err) {
    console.warn('[LiveUpdate] notifyAppReady failed:', err);
  }
}

export interface UpdateStatus {
  bundleVersion: string;
  channel: UpdateChannel;
  lastCheckAt: number | null;
  nativeSupported: boolean;
}

export async function getUpdateStatus(): Promise<UpdateStatus> {
  let bundleVersion = getCachedWebBundleVersion();
  if (isNative()) {
    try {
      const cur = await (await loadUpdater()).u.current();
      bundleVersion = cur?.bundle?.version || 'builtin';
      lsSet(BUNDLE_VERSION_KEY, bundleVersion);
    } catch { /* keep cached */ }
  }
  const last = Number(lsGet(LAST_CHECK_KEY) || 0);
  return { bundleVersion, channel: getUpdateChannel(), lastCheckAt: last > 0 ? last : null, nativeSupported: isNative() };
}

export type CheckResult = 'skipped' | 'up-to-date' | 'downloaded' | 'bad-signature' | 'error';

/** Guards against two overlapping checks (periodic tick + appStateChange + SIGNED_IN can fire together) downloading the
 *  same bundle twice before it is marked 'tried'. */
let checkInFlight = false;

/** يفحص أحدث حزمة مسموحة، يتحقق من توقيعها، يُنزّلها ويجهّزها للتشغيل التالي. */
export async function checkForWebUpdate(opts: { force?: boolean } = {}): Promise<CheckResult> {
  if (!isNative()) return 'skipped';
  if (checkInFlight) return 'skipped';
  checkInFlight = true;
  let downloadStage = false;
  let releaseThrottleOnFailure: (() => void) | null = null;
  try {
    if (isLocalDataMode()) return 'skipped';
    // Manual check: don't trust the monitor's 30 s-old verdict (a VPN/Wi-Fi interface can stay "up" with a dead uplink).
    // One real probe, only when the owner presses the button; no persistent connection, no extra traffic otherwise.
    // Automatic checks need no probe: the app_bundles query below IS a real round-trip, and a failure never burns the throttle.
    if (opts.force && !(await recheckConnectivityNow(4000))) return 'skipped';
    const now = Date.now();
    const previousCheck = lsGet(LAST_CHECK_KEY) || '0';
    if (!opts.force && now - Number(previousCheck) < checkIntervalMs()) return 'skipped';
    // app_bundles is readable by signed-in users only (RLS). Without a session the query returns nothing, which must NOT
    // consume the throttle (a customer logging in later would otherwise wait a full interval for the first check).
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData?.session) return 'skipped';
    lsSet(LAST_CHECK_KEY, String(now));
    // A failed query/network error must not burn the throttle either: give the next trigger a chance to retry.
    const releaseThrottle = () => lsSet(LAST_CHECK_KEY, previousCheck);
    releaseThrottleOnFailure = releaseThrottle;

    const channels = getUpdateChannel() === 'beta' ? ['beta', 'stable'] : ['stable'];
    const { code: nativeCode, version: nativeVersion } = await getNativeInfo();

    const { data, error } = await (supabase.from('app_bundles' as never) as unknown as {
      select: (c: string) => { in: (c: string, v: string[]) => { eq: (c: string, v: boolean) => { lte: (c: string, v: number) => {
        order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => Promise<{ data: BundleRow[] | null; error: unknown }> } } } } };
    }).select('version,channel,storage_path,sha256,min_native_code,signature')
      .in('channel', channels).eq('is_active', true).lte('min_native_code', nativeCode)
      .order('created_at', { ascending: false }).limit(1);
    if (error) { releaseThrottle(); return 'error'; }
    if (!data || data.length === 0) return 'up-to-date';
    const target = data[0];
    // Downgrade guard (2026-12-07): a fresh APK of a newer version must not switch to an older bundle (it did: APK
    // 1.5.304 took 1.5.302-w46 and lost that day's fixes on the next start).
    if (isBundleOlderThanApp(target.version, nativeVersion)) return 'up-to-date';

    const { u: updater } = await loadUpdater();
    const current = await updater.current();
    const currentVersion = current?.bundle?.version || 'builtin';
    // Already running it, or already staged it (or tried it and it was rolled back): do nothing.
    // 'tried' is keyed by APK versionCode: a new APK wipes downloaded bundles (resetWhenUpdate), so it may take the same bundle again.
    const triedKey = `${nativeCode}:${target.version}`;
    if (target.version === currentVersion) return 'up-to-date';
    // Never move below the running bundle (review of 1.5.305 #4); a real rollback is a new publish (higher -wN).
    if (isBundleOlderThanCurrent(target.version, currentVersion)) return 'up-to-date';
    if (readTried().includes(triedKey)) {
      // Already staged earlier: remember its id so «apply now» works, and report it on a manual check.
      try {
        const listed = await updater.list();
        const b = listed.bundles.find((x) => x.version === target.version && x.status !== 'error');
        if (b) {
          stagedBundle = { id: b.id, version: b.version };
          setUpdateState({ phase: 'ready', version: b.version, percent: 100 });
          return opts.force ? 'downloaded' : 'up-to-date';
        }
      } catch { /* fall through */ }
      return 'up-to-date';
    }

    // Round 4 (2026-12-09): the device downloaded 1.5.310-w65 twice. A bundle of this version already on the device
    // (not failed) is staged again instead of downloading a second copy.
    try {
      const existing = (await updater.list()).bundles.find((x) => x.version === target.version && x.status !== 'error' && x.id !== current?.bundle?.id);
      if (existing) {
        await updater.next({ id: existing.id });
        stagedBundle = { id: existing.id, version: existing.version };
        lsSet(TRIED_KEY, JSON.stringify([...readTried(), triedKey].slice(-20)));
        setUpdateState({ phase: 'ready', version: existing.version, percent: 100 });
        return 'downloaded';
      }
    } catch { /* fall through to a normal download */ }

    if (!(await verifyBundleSignature(target))) {
      try {
        const { getDeviceId } = await import('@/lib/device-fingerprint');
        await reportSecurityTamper('license_tamper', await getDeviceId(), { kind: 'bad_bundle_signature', version: target.version });
      } catch { /* reporting is best-effort */ }
      return 'bad-signature';
    }

    downloadStage = true;
    const url = supabase.storage.from(BUCKET).getPublicUrl(target.storage_path).data.publicUrl;
    setUpdateState({ phase: 'downloading', version: target.version, percent: 0 });
    let progressHandle: { remove: () => Promise<void> } | null = null;
    try {
      progressHandle = await updater.addListener('download', (ev) => {
        setUpdateState({ phase: 'downloading', version: target.version, percent: Math.max(0, Math.min(99, Math.round(Number(ev?.percent) || 0))) });
      });
    } catch { /* progress is cosmetic */ }
    let bundle: Awaited<ReturnType<typeof updater.download>>;
    try {
      bundle = await updater.download({ url, version: target.version, checksum: target.sha256 });
    } finally {
      void progressHandle?.remove();
    }
    await updater.next({ id: bundle.id });
    stagedBundle = { id: bundle.id, version: target.version };
    lsSet(TRIED_KEY, JSON.stringify([...readTried(), triedKey].slice(-20)));
    setUpdateState({ phase: 'ready', version: target.version, percent: 100 });

    // Owner decision 2026-12-06: no notification. The download progress and the «apply» button live in the sync
    // menu (SyncStatusMenu → UpdateReadyCard). It is still applied automatically when the user leaves the app.
    return 'downloaded';
  } catch (err) {
    console.warn('[LiveUpdate] check failed:', err);
    if (updateState.phase === 'downloading') setUpdateState({ phase: 'idle', version: null, percent: 0 });
    if (!downloadStage) releaseThrottleOnFailure?.();
    return 'error';
  } finally {
    checkInFlight = false;
  }
}

/** Manual «apply now»: switches to the staged bundle and reloads the web layer immediately. Refused while a sale/transaction lock is held. */
export async function applyStagedBundleNow(): Promise<'applied' | 'busy' | 'none' | 'error'> {
  if (!isNative() || !stagedBundle) return 'none';
  if (getActiveLocks().length > 0) return 'busy';
  try {
    await (await loadUpdater()).u.set({ id: stagedBundle.id });
    return 'applied';
  } catch (err) {
    console.warn('[LiveUpdate] apply failed:', err);
    return 'error';
  }
}

/** Plain-text snapshot for the hidden beta diagnostics: current/next bundle, every stored bundle with status, recent events. */
/** Screen-layout facts (status-bar padding, viewport offset, drawer position) to diagnose content sitting too low. */
function layoutDiagnostics(): string[] {
  if (typeof document === 'undefined' || typeof window === 'undefined') return [];
  try {
    const cs = getComputedStyle(document.documentElement);
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;padding-top:env(safe-area-inset-top,0px)';
    document.body.appendChild(probe);
    const envTop = getComputedStyle(probe).paddingTop;
    probe.remove();
    const aside = document.querySelector('aside[data-tour="sidebar"]') as HTMLElement | null;
    const ar = aside?.getBoundingClientRect();
    const vv = window.visualViewport;
    return [
      `layout: appSafeTop=${cs.getPropertyValue('--app-safe-top').trim()} native=${cs.getPropertyValue('--native-status-bar-height').trim()} env=${envTop}`,
      `layout: innerH=${window.innerHeight} dpr=${window.devicePixelRatio} vvTop=${vv ? vv.offsetTop : '-'} scrollY=${window.scrollY}`,
      `layout: sidebarTop=${ar ? Math.round(ar.top) : '-'} sidebarPadTop=${aside ? getComputedStyle(aside).paddingTop : '-'}`,
    ];
  } catch { return []; }
}

export async function getLiveUpdateDiagnostics(): Promise<string> {
  const out: string[] = layoutDiagnostics();
  if (!isNative()) return out.length ? out.join('\n') + '\nnot native' : 'not native';
  try {
    const { u } = await loadUpdater();
    const cur = await u.current();
    out.push(`current: ${cur?.bundle?.version || 'builtin'} (${cur?.bundle?.status || '-'})`);
    try { const nx = await u.getNextBundle(); out.push(`next: ${nx ? `${nx.version} (${nx.status})` : 'none'}`); } catch (e) { out.push(`next: error ${String(e)}`); }
    const l = await u.list();
    out.push('bundles: ' + (l.bundles.map((b) => `${b.version}=${b.status}`).join(', ') || 'none'));
  } catch (e) { out.push('diag error: ' + String(e)); }
  out.push('events:');
  try { out.push(...(JSON.parse(lsGet(EVENTS_KEY) || '[]') as string[]).slice(-20)); } catch { /* ignore */ }
  return out.join('\n');
}

/** Records where the plugin thinks it is (current/next) at a lifecycle point, with the real time. */
async function logSnapshot(tag: string): Promise<void> {
  try {
    const { u } = await loadUpdater();
    const cur = await u.current();
    let nx = 'none';
    try { const n = await u.getNextBundle(); if (n) nx = `${n.version}(${n.status})`; } catch { /* ignore */ }
    logLiveEvent(tag, `cur=${cur?.bundle?.version || 'builtin'} next=${nx}`);
  } catch { /* best-effort */ }
}

async function attachDiagnostics(): Promise<void> {
  try {
    const { u } = await loadUpdater();
    // The native side keeps the last failed (rolled-back) bundle until read once; record it so a rollback leaves proof.
    try {
      const f = await (u as unknown as { getFailedUpdate: () => Promise<{ bundle?: { version?: string } } | null> }).getFailedUpdate();
      if (f?.bundle?.version) logLiveEvent('ROLLED_BACK_FROM', f.bundle.version);
    } catch { /* older plugin or none */ }
    // NOTE: retained native events are replayed here with the time of this attach, not the time they happened.
    for (const ev of ['set', 'setNext', 'appReloaded', 'appReady', 'updateFailed', 'downloadComplete', 'downloadFailed'] as const) {
      await (u as unknown as { addListener: (e: string, f: (d: { bundle?: { version?: string } } | undefined) => void) => Promise<unknown> })
        .addListener(ev, (d) => logLiveEvent(ev, d?.bundle?.version || ''));
    }
  } catch { /* best-effort */ }
}

let initialized = false;

/** نقطة الدخول الوحيدة من App.tsx: تثبيت الحزمة، فحص بعد 10 ثوانٍ، وفحص عند العودة للواجهة الأمامية. */
export function initLiveUpdate(): () => void {
  if (!isNative() || initialized) return () => undefined;
  initialized = true;
  logLiveEvent('start', 'cachedVersion=' + getCachedWebBundleVersion());
  void logSnapshot('start-native');
  void attachDiagnostics();
  void markAppReady();
  const timer = setTimeout(() => { void checkForWebUpdate(); }, FIRST_CHECK_DELAY_MS);
  // A POS tablet can stay open for days without ever going to the background: re-check periodically (the throttle inside
  // checkForWebUpdate keeps the real network cadence at ~1 hour + a small per-device offset) and right after a user signs in.
  const periodic = setInterval(() => { void checkForWebUpdate(); }, PERIODIC_TICK_MS);
  const { data: authSub } = supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN') setTimeout(() => { void checkForWebUpdate(); }, 3000);
  });
  let removeListener: (() => void) | null = null;
  let disposed = false;
  void import('@capacitor/app').then(async ({ App }) => {
    const handle = await App.addListener('appStateChange', (s) => { void logSnapshot(s.isActive ? 'fg' : 'bg'); if (s.isActive) void checkForWebUpdate(); });
    if (disposed) void handle.remove(); else removeListener = () => { void handle.remove(); };
  }).catch(() => undefined);
  return () => { disposed = true; clearTimeout(timer); clearInterval(periodic); authSub?.subscription?.unsubscribe(); removeListener?.(); initialized = false; };
}
