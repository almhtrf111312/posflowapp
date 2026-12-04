> **STATUS (2026-12-02): implemented and proven on a device** (download, apply-now, promote to stable). Plan deviations: hash-signature canonical string uses channel `any`; the updater's stats/update URLs are blank (nothing sent to Capgo); beta devices check every 5 min, others every 6 h + per-device jitter; beta-only «check now / apply now» buttons in the contact-developer page; bundles need APK build >= 685 (`minNativeForBundles`). Remaining proofs: see `docs/ISSUES_TRACKER.md` W-8.

# Live Update (no new APK) — implementation plan + full handover

> **For the next AI agent (new conversation).** Read this whole file first, then `AGENTS.md` (the constitution, mandatory).
> The owner speaks Arabic: every message and report to him is in Arabic, short, honest, with evidence. Code/commits in English.
> This file gives you (1) where the project stands, (2) exactly what to build, step by step, (3) how to prove it works.

## ملخص للمالك (بالعربي)
- **ليس APK صغيراً:** التطبيق نفسه يُنزّل "حزمة الواجهة" (ملف zip ~3–5 ميغا) من Supabase بالخلفية ويشتغل عليها في الفتحة التالية.
  الزبون لا ينزّل ولا يثبّت شيئاً. APK جديد يلزم فقط لتغييرات أندرويد الأصلية (أيقونة، أذونات، طابعة، كاميرا، مجلد النسخ).
- **مرة واحدة فقط:** APK أخير بالطريقة القديمة يحتوي إضافة التحديث. بعدها كل التعديلات تصل وحدها.
- **أمان:** كل حزمة موقّعة بمفتاح خاص لا يخرج من GitHub؛ التطبيق يرفض أي حزمة غير موقّعة أو معدّلة، ويرجع تلقائياً للنسخة السابقة إذا فشلت الجديدة بالتشغيل.
- **قناتان:** «تجريبي» (جهازك) ثم «عام» (الكل) بزر من تطبيق البوس.
- **ما يحتاجه منك:** موافقة على SQL (جدول + مخزن ملفات) وإضافة مفتاحين في GitHub Secrets (الخطوة 2).

---

## 0. Project handover (state on 2026-12-01)

**Product:** PosFlow, offline-first POS. React 18 + Vite + TS + Tailwind/shadcn; Supabase (Postgres, RLS, RPC, Edge Functions);
Capacitor 8 Android (`com.posflow.app`), Electron for Windows. Base currency USD; USD + up to 2 enabled currencies (from
Settings) apply everywhere — never hardcode TRY/SYP.

**Repos (GitHub, owner `almhtrf111312`):**
- `posflowapp` — the app. Work happens on `main` (owner authorizes pushing to `main`; also keep `ai/qa-fixes` in sync:
  `git push origin HEAD:main && git push origin ai/qa-fixes`). CI bumps `version.json` on every push to main → always
  `git pull --no-rebase --no-edit origin main` before pushing.
- `posflow-boss` — the Boss (admin) app, same Supabase project. Branch `ccr-ca3b8f12-bm4315` has an unmerged commit
  `e587a47` (Boss "الأحداث المهمة" panel reading `store_events`). Ask the owner whether to merge it.

**Supabase project id:** `bwlqfxfvchjvehnbvwaz`. Test owner account: `almhtrfzzxxccvv@gmail.com` (cashiers `z1@gmail.com`,
`x1@gmail.com`). Never touch real stores.

**Mandatory gates before every commit** (paste real output in your report):
`npx tsc --noEmit -p tsconfig.app.json` (0 errors) · `npm run lint` (only 3 old errors in frozen files) ·
`npm run finance:check` (GREEN) · `npm run finance:sql` (GREEN, ~2 min) · `npm run build` (exit 0) ·
`npm run maps` then `npm run maps:check` (add a one-line description of every new file to `scripts/map-descriptions.json`).

**Hard rules (from AGENTS.md, do not break):** frozen files `src/pages/Warehouses.tsx`, `src/pages/StockTransfer.tsx`,
`src/lib/cloud/warehouses-cloud.ts`; every `@capacitor/*` call behind `Capacitor.isNativePlatform()` with dynamic import;
**no SQL/migration on the live DB without showing it to the owner and getting explicit approval**; never edit an existing
file in `supabase/migrations/`; never auto-wipe local data; never commit secrets; no `push --force`.

**APK build + Telegram:** `.github/workflows/build-apk.yml` (manual). Trigger:
`gh api -X POST repos/almhtrf111312/posflowapp/actions/workflows/build-apk.yml/dispatches -f ref=main -f 'inputs[publish_telegram]=true' -f 'inputs[custom_notes]=...'`.

**Recently done (all on main, verified by gates; most also on the owner's phone):** general drawer (D-35), per-cashier
permissions, purchases/supplier payments in any enabled currency, invoice currency fixed per purchase invoice, suppliers tab
inside Debts page, due fixed expenses as cards with «دفع الآن», shift opening warns (then allows) when the general drawer
lacks that currency, store reset v2 (mandatory reason, everything incl. products deleted, summary kept in `store_events`,
`stores.data_epoch` → stale devices wipe + sign out: `src/lib/data-epoch.ts`), new offline-lease public key (owner set
`LEASE_SIGNING_PRIVATE_KEY`). Laws: `docs/FINANCE_LAW.md` (read it before touching money).

**Open items (not part of this task, just know them):** Boss PR above; owner phone checks of the latest APK (reset flow,
shift warning, suppliers tab, purchase currency); verify `issue-signed-lease` now returns 200 (Supabase function logs).

---

## 1. Design (what we build)

Use the open-source Capacitor plugin **`@capgo/capacitor-updater`** in **manual mode** (no Capgo cloud, no subscription).
It downloads a zip of `dist/`, verifies its checksum, swaps the web layer on next start, and auto-rolls back if the new
bundle does not call `notifyAppReady()` within the timeout. Our server = Supabase (table + Storage). Our trust = an
Ed25519 signature on a small manifest (same technique as `src/lib/offline-lease.ts`).

```
GitHub (push to main) ──workflow "publish-web-bundle"──▶ build dist → zip → sha256 → sign manifest
        │                                                  ↓ upload zip to Storage bucket `app-bundles`
        │                                                  ↓ insert row in `app_bundles` (channel = beta)
        └─ Telegram message to the OWNER only: "bundle X ready on beta"
App start (native, online) → notifyAppReady() → read newest active bundle of its channel → verify signature
   → plugin.download({url, version, checksum}) → plugin.next({id}) (applied on next start) → old one kept for rollback
Boss app → «تحديثات الواجهة»: promote beta → stable, or deactivate a bundle (instant rollback for everyone)
```

## 2. Step by step

### Step 1 — SQL (show to owner, get «موافق», then apply with a migration file `supabase/migrations/2026120x_app_bundles.sql`)
```sql
CREATE TABLE IF NOT EXISTS public.app_bundles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version text NOT NULL UNIQUE,            -- e.g. '1.5.300-w1' (versionName + '-w' + run number)
  channel text NOT NULL DEFAULT 'beta' CHECK (channel IN ('beta','stable')),
  storage_path text NOT NULL,              -- path inside bucket app-bundles
  sha256 text NOT NULL,
  min_native_code integer NOT NULL,        -- lowest APK versionCode that can run it (has the plugin + needed native plugins)
  signature text NOT NULL,                 -- base64 Ed25519 over the canonical manifest string (step 2)
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_bundles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read active bundles" ON public.app_bundles FOR SELECT TO authenticated USING (is_active);
CREATE POLICY "boss manages bundles" ON public.app_bundles FOR ALL USING (public.is_boss(auth.uid())) WITH CHECK (public.is_boss(auth.uid()));
-- Storage: public-read bucket (safe: the app verifies the signature + checksum before using any file)
INSERT INTO storage.buckets (id, name, public) VALUES ('app-bundles','app-bundles', true) ON CONFLICT (id) DO NOTHING;
```
Writes from CI use the service role (bypasses RLS). Verify after applying: `select * from app_bundles` works as authenticated.

### Step 2 — Signing keys
- Generate a NEW Ed25519 pair (do not reuse the lease key), on the owner's machine or in CI once:
  `node -e "const c=require('crypto');const k=c.generateKeyPairSync('ed25519');console.log('PRIVATE='+k.privateKey.export({type:'pkcs8',format:'der'}).toString('base64'));console.log('PUBLIC='+k.publicKey.export({type:'spki',format:'der'}).subarray(12).toString('base64'))"`
- Owner adds GitHub secret `BUNDLE_SIGNING_PRIVATE_KEY` = the PRIVATE value (never in chat, never in the repo).
- PUBLIC goes into `src/lib/live-update.ts` as `BUNDLE_PUBLIC_KEY_B64`.
- Canonical manifest string (sign and verify exactly this): `${version}|${sha256}|${channel}|${min_native_code}|${storage_path}`.
  Note: promoting beta→stable changes `channel`, so the Boss promote action must NOT break the signature → sign with
  channel fixed to `'any'` in the string, i.e. `${version}|${sha256}|any|${min_native_code}|${storage_path}`. Use this.

### Step 3 — Install the plugin (needs one last classic APK)
- `npm i @capgo/capacitor-updater@<exact latest 7.x/8.x compatible with Capacitor 8 — check its README>` (pin exact version).
- `capacitor.config.*`: `plugins: { CapacitorUpdater: { autoUpdate: false, appReadyTimeout: 30000, resetWhenUpdate: true } }`.
  `resetWhenUpdate: true` = when a NEW APK is installed, drop downloaded bundles (the APK's own web layer wins).
- `npx cap sync android`. No other native change.

### Step 4 — App code: `src/lib/live-update.ts` (new file)
Responsibilities (all guarded by `Capacitor.isNativePlatform()`, dynamic imports, never throws to the UI):
1. `markAppReady()` — call `CapacitorUpdater.notifyAppReady()` as early as possible after the app rendered successfully
   (in `App.tsx`, inside the first `useEffect`). If a new bundle crashes before this, the plugin rolls back automatically.
2. `checkForWebUpdate()` — run 10 s after start and when the app returns to foreground (`@capacitor/app` `appStateChange`),
   at most once per hour, only online (`isLocalDataMode()` false):
   - channel = `localStorage['posflow_update_channel']` (`'beta'` only on devices the Boss marks; default `'stable'`).
   - native code = `(await App.getInfo()).build` (versionCode).
   - query `app_bundles` where `is_active` and channel matches (beta devices accept beta OR stable, newest first) and
     `min_native_code <= native code`, order by `created_at desc` limit 1.
   - skip if `version` equals `(await CapacitorUpdater.current()).bundle.version`.
   - verify Ed25519 signature of the canonical string with `crypto.subtle` (copy the verify helper pattern from
     `src/lib/offline-lease.ts`). Bad signature → `reportSecurityTamper('license_tamper', deviceId, {kind:'bad_bundle_signature'})`
     (from `src/lib/security-tamper.ts`) and stop.
   - `const b = await CapacitorUpdater.download({ url: publicUrlOf(storage_path), version, checksum: sha256 })`
     then `await CapacitorUpdater.next({ id: b.id })` (applies on next cold start — never reload under the cashier).
   - show `showSmartToast` once: «تحديث جاهز — يُطبَّق عند فتح التطبيق المرة القادمة».
3. `getUpdateStatus()` for Settings → «حول التطبيق»: current bundle version, channel, last check time.
4. Never reload while the POS cart has items or a sale is in progress (`transaction-lock.ts`); `next()` only.

Also: show the web bundle version next to the APK version in Settings → About, and include it in error logs
(`error_logs`) so the Boss can see which bundle a store runs.

### Step 5 — CI: `.github/workflows/publish-web-bundle.yml` (new)
- Trigger: `workflow_dispatch` with input `channel` (default beta) + `notes`; optionally on push to main later.
- Steps: checkout → `npm ci` → `npm run build` (same `VITE_*` env secrets as `build-apk.yml`) →
  `cd dist && zip -r ../bundle.zip .` → `sha256sum` → node script `scripts/sign-bundle.mjs` (new: reads
  `BUNDLE_SIGNING_PRIVATE_KEY`, prints base64 signature of the canonical string) → upload with
  `curl -X POST "$SUPABASE_URL/storage/v1/object/app-bundles/$VERSION.zip" -H "Authorization: Bearer $SERVICE_KEY" -H "Content-Type: application/zip" --data-binary @bundle.zip`
  → insert row via `POST $SUPABASE_URL/rest/v1/app_bundles` with service key → Telegram message to the owner chat only
  (reuse the Telegram step pattern from `build-apk.yml`).
- `min_native_code`: the versionCode of the first APK that contains the plugin (store it in `version.json` as
  `minNativeForBundles`, bump it only when a release adds/changes native plugins).
- Version string: `${versionName}-w${GITHUB_RUN_NUMBER}`.

### Step 6 — Boss app (`posflow-boss`): «تحديثات الواجهة»
List `app_bundles` (version, channel, created, active). Buttons: «تعميم للجميع» (channel → stable),
«إيقاف» (is_active=false → devices stop taking it; already-applied devices stay until a newer one comes — for a real
rollback publish/promote the previous good bundle again), «جهاز تجريبي» (set a store as beta: easiest = a column
`stores.update_channel` read by the app instead of localStorage — needs SQL approval, else keep localStorage + a hidden
toggle in Settings for the owner's own phone).

### Step 7 — Tamper rules from the server (phase 2, optional now)
Move offline-lease limits (max offline days, max clock skew) into `app_settings` key `license_rules`, signed with the lease
key by an Edge Function; the app accepts only signed rules. Do this after Live Update works.

## 3. Proof (definition of done)
1. Gates green (section 0), output pasted.
2. Build APK N (with plugin), install on emulator (`Pixel_7_API_34`) and owner phone.
3. Publish bundle W1 on beta that changes a visible text (e.g. Settings → About shows «W1»). Beta device: after
   restart shows W1. Stable device: unchanged.
4. Promote W1 to stable → stable device gets it after restart. No APK installed.
5. Publish W2 whose `App.tsx` throws before `notifyAppReady` (test only, beta) → device rolls back to W1 by itself.
   Then deactivate W2.
6. Tamper test: change one byte of `signature` in the table → app refuses, a `license_tamper` row with
   `bad_bundle_signature` appears in `store_events`.
7. Offline: airplane mode at start → no crash, no check; online again → check runs.
8. Report to the owner in Arabic: what changed, versions, the 7 results with screenshots/DB rows, what is left.

## 4. Risks to tell the owner
- A bad bundle reaches everyone fast → always beta first; rollback by promoting the previous good bundle.
- Bundle needs a native plugin the installed APK lacks → `min_native_code` prevents it; bump it when native code changes.
- Google Play policy allows JS/HTML updates for Capacitor apps (no new native code) — fine; we distribute APK directly anyway.

> **تحديث 2026-12-04 (قرار المالك):** جُعل الفحص شبه فوري بدل كل 6 ساعات — فحص قصير كل ~دقيقتين (beta كل 60 ث)، فيُلتقط التحديث المنشور خلال دقيقتين على أي جهاز مفتوح ويُطبَّق عند إغلاق المستخدم للتطبيق. الحزمة لقطة كاملة لا رُقعة، فالجهاز الذي تأخّر يأخذ الأحدث مباشرةً ولا يحتاج تطبيق التحديثات المفقودة واحداً واحداً.
