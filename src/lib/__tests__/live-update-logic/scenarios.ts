// Scenario body for live-update-logic.test.ts: runs the REAL src/lib/live-update.ts against boundary stubs (see stubs.ts).
/* eslint-disable @typescript-eslint/no-explicit-any */
const g: any = globalThis;
const store = new Map<string, string>();
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
await import('./stubs');   // defines g.__calls / g.__upd
const lu = await import('../../live-update');
const { acquireLock, releaseLock } = await import('../../transaction-lock');

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra = '') => { if (cond) pass++; else fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); };
const row = (version: string, over: any = {}) => ({ version, channel: 'stable', storage_path: version + '.zip', sha256: 'abc', min_native_code: 685, signature: Buffer.from('GOOD-signature-bytes').toString('base64'), is_active: true, created_at: '2026-12-02T00:00:00Z', ...over });
const reset = () => { store.clear(); g.__native = true; g.__offline = false; g.__build = 685; g.__rows = []; g.__queries = 0; g.__session = true; g.__qerr = false; g.__authCb = null; g.__authUnsub = false; g.__deadUplink = false; g.__calls.length = 0; g.__tamper = []; g.__toasts = []; g.__upd.current = { id: 'builtin', version: 'builtin' }; g.__upd.bundles = []; g.__upd.n = 0; g.__appVersion = undefined; };
const dl = () => g.__calls.some((c: string) => c.startsWith('download'));

reset(); g.__native = false; g.__rows = [row('1.5.297-w9')];
ok('non-native: skipped, no query', (await lu.checkForWebUpdate({ force: true })) === 'skipped' && g.__queries === 0);

reset(); g.__offline = true; g.__rows = [row('1.5.297-w9')];
ok('offline: skipped, no query, no download', (await lu.checkForWebUpdate()) === 'skipped' && g.__queries === 0 && !dl());
ok('offline + force: still skipped', (await lu.checkForWebUpdate({ force: true })) === 'skipped' && g.__queries === 0);
g.__offline = false;
ok('back online: check runs and downloads', (await lu.checkForWebUpdate()) === 'downloaded' && g.__queries === 1, g.__calls.join(','));

reset(); g.__rows = [row('1.5.297-w9')];
ok('first check downloads + stages', (await lu.checkForWebUpdate()) === 'downloaded' && g.__calls.join(',') === 'download:1.5.297-w9,next:id1', g.__calls.join(','));
ok('stable device: no notification when an update is staged (owner decision 2026-12-06: shown in the sync menu)', g.__toasts.length === 0);
ok('update state is "ready" with the staged version', lu.getLiveUpdateState().phase === 'ready' && lu.getLiveUpdateState().version === '1.5.297-w9');
ok('immediate re-check throttled', (await lu.checkForWebUpdate()) === 'skipped');
const jit = Number(store.get('posflow_web_check_jitter_ms'));
ok('jitter persisted within (0,5min]', jit > 0 && jit <= 5 * 60_000, String(jit));
store.set('posflow_web_last_check', String(Date.now() - 30 * 60_000));
ok('30 min since last check: still throttled (owner 2026-12-08: hourly)', (await lu.checkForWebUpdate()) === 'skipped');
store.set('posflow_web_last_check', String(Date.now() - (60 * 60_000 + jit + 1000)));
ok('1h+jitter since last check: runs again', (await lu.checkForWebUpdate()) !== 'skipped');
ok('the sync button (force) checks at once, whatever the throttle', (await lu.checkForWebUpdate({ force: true })) !== 'skipped');

reset(); lu.setUpdateChannel('beta'); g.__rows = [row('1.5.297-w10', { channel: 'beta' })];
ok('beta first check downloads beta bundle', (await lu.checkForWebUpdate()) === 'downloaded');
ok('beta device: no notification either (sync menu shows it)', g.__toasts.length === 0 && lu.getLiveUpdateState().phase === 'ready');
store.set('posflow_web_last_check', String(Date.now() - 30_000));
ok('beta: 30 s -> throttled', (await lu.checkForWebUpdate()) === 'skipped');
store.set('posflow_web_last_check', String(Date.now() - 90_000));
ok('beta: 90 s -> runs', (await lu.checkForWebUpdate()) !== 'skipped');
reset(); g.__rows = [row('1.5.297-w10', { channel: 'beta' })];
ok('stable device never sees a beta bundle', (await lu.checkForWebUpdate()) === 'up-to-date' && !dl());

reset(); g.__rows = [row('1.5.297-w11', { min_native_code: 686 }), row('1.5.297-w12', { is_active: false })];
ok('bundle needing newer APK / inactive bundle ignored', (await lu.checkForWebUpdate()) === 'up-to-date' && g.__calls.length === 0);

reset(); g.__rows = [row('1.5.297-w9')]; g.__upd.current = { id: 'x', version: '1.5.297-w9' };
ok('already on newest: up-to-date, no download', (await lu.checkForWebUpdate()) === 'up-to-date' && g.__calls.length === 0);

reset(); g.__rows = [row('1.5.297-w9', { created_at: '2026-12-02T00:00:00Z' }), row('1.5.297-w13', { created_at: '2026-12-02T05:00:00Z' })];
await lu.checkForWebUpdate();
ok('newest active bundle chosen', g.__calls[0] === 'download:1.5.297-w13', g.__calls[0]);

reset(); g.__rows = [row('1.5.297-bad', { signature: Buffer.from('BAD-signature-bytes').toString('base64') })];
ok('bad signature rejected, nothing downloaded', (await lu.checkForWebUpdate()) === 'bad-signature' && !dl());
ok('tamper reported license_tamper/bad_bundle_signature', g.__tamper.length === 1 && g.__tamper[0][0] === 'license_tamper' && g.__tamper[0][2].kind === 'bad_bundle_signature');

reset(); g.__rows = [row('1.5.297-w9')];
await lu.checkForWebUpdate();
store.set('posflow_web_last_check', '0');
ok('manual re-check of an already staged bundle reports downloaded', (await lu.checkForWebUpdate({ force: true })) === 'downloaded');
const got = await acquireLock('pos-sale-test');
ok('apply-now refused while a transaction lock is held', (await lu.applyStagedBundleNow()) === 'busy' && !g.__calls.some((c: string) => c.startsWith('set')), 'acquired=' + got.acquired);
releaseLock(got.lockId as string);
ok('apply-now switches to the staged bundle', (await lu.applyStagedBundleNow()) === 'applied' && g.__calls.includes('set:id1'), g.__calls.join(','));

reset(); g.__rows = [row('1.5.297-w9')];
await lu.checkForWebUpdate();
g.__calls.length = 0; g.__build = 686; g.__upd.bundles = []; store.set('posflow_web_last_check', '0'); // resetWhenUpdate deletes bundles on an APK update
ok('same bundle taken again after an APK update', (await lu.checkForWebUpdate()) === 'downloaded' && g.__calls[0] === 'download:1.5.297-w9');

reset(); g.__upd.current = { id: 'a', version: '1.5.297-w9' };
await lu.markAppReady();
ok('notifyAppReady called and bundle version cached', g.__calls.includes('notifyAppReady') && lu.getCachedWebBundleVersion() === '1.5.297-w9');
const st = await lu.getUpdateStatus();
ok('getUpdateStatus reads the live bundle version', st.bundleVersion === '1.5.297-w9' && st.nativeSupported === true);


// ---- review fixes ----
reset(); g.__session = false; g.__rows = [row('1.5.297-w9')];
ok('no session: skipped, no query, throttle NOT consumed', (await lu.checkForWebUpdate()) === 'skipped' && g.__queries === 0 && (store.get('posflow_web_last_check') ?? '0') === '0');
g.__session = true;
ok('after login: first check runs immediately', (await lu.checkForWebUpdate()) === 'downloaded');

reset(); g.__rows = [row('1.5.297-w9')]; g.__qerr = true;
ok('query error: returns error and does NOT consume throttle', (await lu.checkForWebUpdate()) === 'error' && (store.get('posflow_web_last_check') ?? '0') === '0');
g.__qerr = false;
ok('retry right after the failed query works', (await lu.checkForWebUpdate()) === 'downloaded');

reset(); g.__rows = [row('1.5.297-w9')]; g.__upd.failDownload = true;
const r1 = await lu.checkForWebUpdate();
ok('download failure: error and throttle kept (no hammering)', r1 === 'error' && Number(store.get('posflow_web_last_check')) > 0, r1);
g.__upd.failDownload = false;

reset(); g.__rows = [row('1.5.297-w9')]; await lu.checkForWebUpdate();
ok('throttle set after a good check', Number(store.get('posflow_web_last_check')) > 0);
lu.setUpdateChannel('beta');
ok('changing channel clears the throttle', store.get('posflow_web_last_check') === '0');

// native rollback simulation: the plugin marks the bundle status=error and current returns to the previous bundle
reset(); g.__rows = [row('1.5.297-w10', { channel: 'beta' })]; lu.setUpdateChannel('beta');
await lu.checkForWebUpdate();
g.__calls.length = 0; store.set('posflow_web_last_check', '0');
g.__upd.bundles = g.__upd.bundles.map((b: any) => ({ ...b, status: 'error' })); g.__upd.current = { id: 'builtin', version: 'builtin' };
ok('after native rollback: bad bundle is NOT downloaded again (no crash loop)', (await lu.checkForWebUpdate({ force: true })) === 'up-to-date' && !dl(), g.__calls.join(','));
await lu.markAppReady();
ok('after rollback the reported bundle is the previous one', lu.getCachedWebBundleVersion() === 'builtin');

// periodic + login triggers
reset(); g.__rows = [row('1.5.297-w9')];
const timers: any[] = []; const realSI = g.setInterval; const realCI = g.clearInterval;
g.setInterval = (fn: any, ms: number) => { timers.push({ fn, ms }); return 1; }; g.clearInterval = () => undefined;
const dispose = lu.initLiveUpdate();
ok('periodic tick registered (1 min; the real check is hourly)', timers.length === 1 && timers[0].ms === 60 * 1000);
await timers[0].fn(); await new Promise((r) => setTimeout(r, 50));
ok('periodic tick triggers a check', g.__queries >= 1 && dl());
ok('auth listener registered', typeof g.__authCb === 'function');
dispose();
ok('dispose unsubscribes auth listener', g.__authUnsub === true);
g.setInterval = realSI; g.clearInterval = realCI;

// VPN up, uplink dead: the interface looks online but the real probe fails.
reset(); g.__rows = [row('1.5.297-w9')]; g.__deadUplink = true;
ok('manual check with dead uplink (VPN): skipped, no query, no download', (await lu.checkForWebUpdate({ force: true })) === 'skipped' && g.__queries === 0 && !dl());
ok('automatic check with dead uplink: query fails -> error, throttle not burnt', (await (async () => { g.__qerr = true; const r = await lu.checkForWebUpdate(); g.__qerr = false; return r; })()) === 'error' && (store.get('posflow_web_last_check') ?? '0') === '0');
g.__deadUplink = false;
ok('uplink back: manual check works', (await lu.checkForWebUpdate({ force: true })) === 'downloaded');

// diagnostics: native events and lifecycle are recorded and shown with the bundle table
reset(); g.__listeners = {}; g.__failedUpdate = { bundle: { version: '1.5.298-w12-rbtest' } }; g.__upd.bundles = [{ id: 'id9', version: '1.5.298-w12-rbtest', status: 'pending' }]; g.__upd.next = { id: 'id9', version: '1.5.298-w12-rbtest', status: 'pending' };
const dispose2 = lu.initLiveUpdate(); await new Promise((r) => setTimeout(r, 50));
g.__listeners.setNext?.forEach((f: any) => f({ bundle: { version: '1.5.298-w12-rbtest' } }));
const diag = await lu.getLiveUpdateDiagnostics();
ok('diagnostics: lists next bundle, bundle statuses and recorded events', diag.includes('next: 1.5.298-w12-rbtest (pending)') && diag.includes('1.5.298-w12-rbtest=pending') && diag.includes('setNext 1.5.298-w12-rbtest') && diag.includes('start') && diag.includes('ROLLED_BACK_FROM 1.5.298-w12-rbtest') && diag.includes('start-native cur=builtin next=1.5.298-w12-rbtest(pending)'), diag.replace(/\n/g, ' | '));
dispose2(); g.__upd.next = null;

// "updated successfully" toast: only when a healthy launch runs a different bundle than last time
reset(); store.set('posflow_web_bundle_version', '1.5.298-w14'); g.__upd.current = { id: 'b', version: '1.5.298-w15' };
await lu.markAppReady();
ok('update applied: success toast once, with the new version', g.__toasts.length === 1 && g.__toasts[0].title === 'تم التحديث بنجاح' && String(g.__toasts[0].description).includes('1.5.298-w15'));
await lu.markAppReady();
ok('next launch on the same bundle: no toast', g.__toasts.length === 1);
reset(); g.__upd.current = { id: 'b', version: '1.5.298-w15' };
await lu.markAppReady();
ok('very first launch (no previous version): no toast', g.__toasts.length === 0);
reset(); store.set('posflow_web_bundle_version', '1.5.298-w15'); g.__upd.current = { id: 'builtin', version: 'builtin' };
await lu.markAppReady();
ok('rollback/APK reset to builtin: no toast', g.__toasts.length === 0);

// Downgrade guard (2026-12-07, found while publishing v1.5.304): a fresh APK 1.5.304 runs its builtin web layer and the
// only active bundle was 1.5.302-w46; the check took it (it only compared with the running version) and the next start
// replaced the APK's newer code with the older bundle. A bundle older than the APK is now never taken.
reset(); g.__appVersion = '1.5.304'; g.__build = 692; g.__rows = [row('1.5.302-w46')];
ok('bundle older than the APK is never downloaded (1.5.302-w46 on APK 1.5.304)', (await lu.checkForWebUpdate()) === 'up-to-date' && !dl(), g.__calls.join(','));
reset(); g.__appVersion = '1.5.304'; g.__build = 692; g.__rows = [row('1.5.304-w47')];
ok('bundle of the APK\'s version is taken (1.5.304-w47 on APK 1.5.304)', (await lu.checkForWebUpdate()) === 'downloaded', g.__calls.join(','));
reset(); g.__appVersion = '1.5.304'; g.__build = 692; g.__rows = [row('1.5.305-w48')];
ok('newer bundle is taken (1.5.305-w48 on APK 1.5.304)', (await lu.checkForWebUpdate()) === 'downloaded', g.__calls.join(','));
reset(); g.__rows = [row('1.5.297-w9')];
ok('app version unknown: behaviour unchanged (taken)', (await lu.checkForWebUpdate()) === 'downloaded');
const older = (lu as any).isBundleOlderThanApp;
ok('version compare is numeric, not text (1.5.99 < 1.5.304; 1.10.0 > 1.9.9)', typeof older === 'function'
  && older('1.5.99-w1', '1.5.304') && !older('1.10.0-w1', '1.9.9') && older('1.9.9-w1', '1.10.0'));
ok('suffixes and odd labels: same version not older, unparseable never blocks', typeof older === 'function'
  && !older('1.5.304-w47', '1.5.304') && older('1.5.298-w12-rbtest', '1.5.304') && !older('builtin', '1.5.304') && !older('1.5.302-w46', ''));

// Review of 1.5.305 #4: the target is also compared with the RUNNING bundle. APK 1.5.304 running 1.5.305-w50 was offered
// an older active row 1.5.304-w47 and took it (only equality was checked), losing the fixes 1.5.305-w50 brought.
// Rule: never move below the running bundle. Publish number -wN first (every publish gets a higher one), so a rollback =
// publishing a NEW bundle from the good code (higher wN, even with an older version label) is still taken; re-activating
// an old row is not.
reset(); g.__appVersion = '1.5.304'; g.__build = 692; g.__upd.current = { id: 'r', version: '1.5.305-w50' }; g.__rows = [row('1.5.304-w47')];
ok('an older bundle than the running one is never downloaded (1.5.304-w47 while running 1.5.305-w50)', (await lu.checkForWebUpdate()) === 'up-to-date' && !dl(), g.__calls.join(','));
reset(); g.__appVersion = '1.5.304'; g.__build = 692; g.__upd.current = { id: 'r', version: '1.5.305-w50' }; g.__rows = [row('1.5.304-w51')];
ok('a rollback published as a new bundle is taken (1.5.304-w51 while running 1.5.305-w50)', (await lu.checkForWebUpdate()) === 'downloaded', g.__calls.join(','));
reset(); g.__appVersion = '1.5.304'; g.__build = 692; g.__upd.current = { id: 'r', version: '1.5.305-w50' }; g.__rows = [row('1.5.305-w52')];
ok('a newer bundle is taken (1.5.305-w52 while running 1.5.305-w50)', (await lu.checkForWebUpdate()) === 'downloaded', g.__calls.join(','));
const olderRun = (lu as any).isBundleOlderThanCurrent;
ok('running-bundle compare: wN first, builtin never blocks, no wN falls back to the version', typeof olderRun === 'function'
  && olderRun('1.5.304-w47', '1.5.305-w50') && !olderRun('1.5.304-w51', '1.5.305-w50') && !olderRun('1.5.302-w46', 'builtin')
  && olderRun('1.5.298-w12-rbtest', '1.5.298-w15') && olderRun('1.5.300', '1.5.301') && !olderRun('1.5.302', '1.5.302') && !olderRun('weird', '1.5.302-w3'));

// Round 4 (2026-12-09, emulator, APK 1.5.310): 1.5.310-w65 was downloaded twice, and after a process kill «apply now»
// vanished while the plugin still held it as the pending next bundle (it installs next() only on going to background).
reset(); g.__rows = [row('1.5.297-w9')]; g.__upd.bundles = [{ id: 'old7', version: '1.5.297-w9', status: 'pending' }];
ok('a bundle of the same version already on the device is staged again, not downloaded twice',
  (await lu.checkForWebUpdate()) === 'downloaded' && !dl() && g.__calls.includes('next:old7') && lu.getLiveUpdateState().phase === 'ready', g.__calls.join(','));
reset(); g.__rows = [row('1.5.297-w9')]; g.__upd.bundles = [{ id: 'bad1', version: '1.5.297-w9', status: 'error' }];
ok('a failed copy of that version is not reused (downloaded fresh)', (await lu.checkForWebUpdate()) === 'downloaded' && dl(), g.__calls.join(','));
reset(); g.__upd.next = { id: 'p9', version: '1.5.310-w65', status: 'pending' }; g.__upd.current = { id: 'builtin', version: '1.5.310' };
await lu.markAppReady();
ok('after a restart a pending next bundle brings «apply now» back', lu.getLiveUpdateState().phase === 'ready' && lu.getLiveUpdateState().version === '1.5.310-w65');
ok('apply-now then switches to it', (await lu.applyStagedBundleNow()) === 'applied' && g.__calls.includes('set:p9'), g.__calls.join(','));
reset(); g.__upd.next = { id: 'p1', version: '1.5.304-w47', status: 'pending' }; g.__upd.current = { id: 'r', version: '1.5.305-w50' };
await lu.markAppReady();
ok('an older pending bundle is not offered after a restart', lu.getLiveUpdateState().phase !== 'ready' || lu.getLiveUpdateState().version !== '1.5.304-w47');
g.__upd.next = undefined;

console.log(`live-update-logic: ${pass} passed, ${fail} failed`);
(globalThis as any).__luResult = { pass, fail };
if (fail) throw new Error(`${fail} live-update logic scenario(s) failed`);
