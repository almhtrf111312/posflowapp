# PosFlow — Emulator round 3 (replaces round 2): latest version, clean account, the tests not done yet

> **For the testing agent (Antigravity / Gemini).** Report in **Arabic**. Keep IDs, numbers and invoice numbers as they are.
> Cashier passwords (`z1`, `x1`) come from the owner separately — never write them into a file, a screenshot name or the report.
>
> **ملخص للمالك:** الجولة الثانية انعملت على نسخة قديمة (v1.5.299 / w29) فما بتنحسب. هالملف بيبدأ بتثبيت آخر نسخة
> والتأكد منها، وتصفير الحساب وتنظيفه، بعدين الاختبارات اللي لسا ما انعملت، مع قاعدة: لا «ok» بلا دليل بعد إعادة الفتح.

---

## 0. What went wrong in rounds 1–2 (so it does not happen again)

- **Round 2 ran on an OLD app:** installed `v1.5.299` (build 687), web part `1.5.299-w29` — not the release under test. The
  emulator was brought back to an older state (snapshot / another AVD), with old local data: it showed products
  (`Hxjdjxj`, `حبر_طابعة`, 47 archived) that exist in **no** account on the server.
- Round 1 marked steps ✅/«ok» that never reached the server (partner capital in TRY, a credit sale, R2–R8, the tax sale,
  an offline sale and an offline 120 TRY expense).
- Round 2 re-added the 4 test products, so the server now has **two of each** (`منتج_مخزون`, `منتج_رابح`, `منتج_خاسر`,
  `منتج_آجل`) plus an empty purchase invoice `INV-T1-2`. The reset in A3 clears all of that.

## 1. Rules (read twice)

1. **Version gate.** Use **one** AVD for the whole round, cold boot (`emulator -avd <name> -no-snapshot-load`), and **never**
   load or save a snapshot during the round. Before ANY test, A2 must show the right version; if not, stop and report.
2. **No proof = no ✅ and no «ok».** A step counts only if, after it, you **kill and reopen the app with the network ON**
   (`adb shell am force-stop com.posflow.app`, reopen, wait 20 s) and the result is still on screen (invoice with its
   number in «الفواتير», expense in «المصاريف», movement in the drawer's details, the partner's new number). Screenshot it:
   `shots3/<ID>_proof.png`. Not there → ❌ (or «متوقف عند: …»), never ✅.
3. **The ledger row is written only after the proof** (`ledger3.csv`:
   `time,ID,actor,operation,amount,currency,drawer,invoice_no,proof_screenshot`). Never log a step you only attempted.
4. **Real input only.** Type with `adb shell input text` / keyevents and tap with `adb shell input tap`. JavaScript/CDP may
   only READ (round 2 filled fields with JS `fillInput` — not allowed: it can set a value the app never sees).
5. **Clear a field before typing:** tap it, `KEYCODE_MOVE_END`, 12× `KEYCODE_DEL`, then type. Dump and copy the field's
   real value into the report (`field=80`).
6. **Dropdowns:** try A, then B, then C; say which worked.
   - **A — native select** (box with a small arrow): tap it → Android dialog → the options are `CheckedTextView`/`TextView`
     nodes in `uiautomator dump`; tap the one you need. The language box, the drawer currencies and «تحويل عملة» are native.
   - **B — app list** (opens inside the page): tap the box, wait 1 s, dump, tap the option node by its text; if there is a
     search field, type digits (e.g. the customer's phone) rather than Arabic.
   - **C — keyboard:** focus the box, `KEYCODE_DPAD_DOWN` until the option, `KEYCODE_ENTER`.
   - The box must show the new value before you continue (`shots3/<ID>_choice.png`).
7. **Switches:** tap the switch itself, dump `checked="true"`, press the section's «حفظ», reopen the section to confirm.
8. Tap a confirm button **once**, wait 3 s. Device time (`adb shell date +%H:%M:%S`) for every money step.
9. Copy every message word for word (dump right after the tap).
10. **Offline** = `adb shell cmd connectivity airplane-mode enable` (back: `disable`). After going online wait 60 s, then
    the sync log. 1 USD = **10 TRY** all round.

---

## A. Install, version check, reset, setup

| ID | Step | Expected |
|---|---|---|
| A1 | `adb uninstall com.posflow.app`. Install **`PosFlow-v1.5.303.apk`** (Telegram «Posflowapp», or GitHub Actions artifact `PosFlow-v1.5.303` of `main`) | Installs |
| A2 | Log in as owner. «الإعدادات» → «تحديث التطبيق» → «تشخيص». Screenshot `A2_diag.png` | **Installed `v1.5.303`**, and the web part (الواجهة) **`1.5.303`** or **`1.5.302-w46`**. Anything else (e.g. `1.5.299`, `w29`) → **STOP**, report it, do not test |
| A3 | Data management → «تصفير البيانات» → reason `اختبار جولة 3` → password → «تأكيد التصفير». Log in again if signed out | «تم تصفير جميع البيانات بنجاح» |
| A4 | Kill + reopen. Products (active **and** archive), customers, invoices, purchases, debts, expenses, partners, suppliers; «الصندوق العام»; sync log | **All empty**, drawer 0, sync log clean. **Any** product/customer you did not create (old names) → screenshot `A4_stale.png` + list the names: that is a finding (old local data surviving a reset) |
| A5 | Currencies: TRY on, rate **10**. Tax **OFF** | Saved |
| A6 | Products (USD, category «عام»): `منتج_خاسر` cost 8 price 5 stock 20; `منتج_رابح` cost 10 price 20 stock 20; `منتج_آجل` cost 60 price 100 stock 10; `منتج_مخزون` cost 2 price 3 stock 10. Reopen each | Exact values; **exactly one** of each |
| A7 | Customer `عميل1` (phone `0500000001`, credit limit 500 if asked); supplier `مورد1` | Saved |
| A8 | Partner `شريك1`, **50%**, whole store, capital 0 | Saved |
| A9 | Users: `z1` «إلزام فتح وردية» ON, expenses ON, refund ON; `x1` «إلزام فتح وردية» OFF → «حفظ» each, reopen | Persisted |
| A10 | «الصندوق العام» → «إيداع» **200 USD** (no TRY) | Drawer USD 200, TRY 0 |
| A11 | Cash sale **1 × منتج_رابح** (20 USD, profit 10) | Invoice number shown; drawer USD **220**; `شريك1` profit balance **5** |

**Start of T:** drawer **USD 220 / TRY 0**; `شريك1` profit **5**, capital 0; stock `منتج_رابح` 19, `منتج_مخزون` 10.
Only the **change** of each number matters from here on.

---

## T. Tests

### T1 — Drawer currency guard (D-44), the corrected steps

| ID | Step | Expected |
|---|---|---|
| T1.1 | Purchases → new invoice: step 1 supplier `مورد1` (dropdown rule 6), invoice no. `R3-001`; **step 2: add `منتج_مخزون`, quantity 5, cost 2 — the line must show in the list with total 10 before «التالي»** (screenshot `T1.1_lines.png`); step 3 **آجل / unpaid** → finalize | `مورد1` owes **10 USD**; stock `منتج_مخزون` **15**. An invoice with 0 items = ❌ |
| T1.2 | `مورد1` → pay **50 TRY** cash from the general drawer | **Refused (D-44)**: «رصيد TRY في الدرج لا يكفي: المتاح 0.00، المطلوب 50.00 — سجّل تحويل عملة أولاً (D-44)». Supplier still 10 |
| T1.3 | `مورد1` → pay **10 USD** cash | Accepted; supplier 0; drawer USD **210** |
| T1.4 | `شريك1` → withdrawal → «من الأرباح فقط» → currency TRY → **30** | **Refused (D-44)** (TRY 0). Partner still 5. (The «تلقائي» mode refuses any foreign currency with «السحب التلقائي بالدولار فقط…» — that is expected, use «من الأرباح فقط») |
| T1.5 | «الصندوق العام» → **«تحويل عملة»** (this button exists in v1.5.303): first box **USD**, «المبلغ الخارج» **10**; second box **TRY**, «المبلغ الداخل» **100** → «تأكيد التحويل» | «تم تسجيل التحويل»; drawer USD **200** / TRY **100** |
| T1.6 | Repeat T1.4 (30 TRY) | Accepted; partner **5 → 2**; drawer TRY **70** |

### T2 — Partner share changed after the sale (D-46)

| ID | Step | Expected change of `شريك1` |
|---|---|---|
| T2.1 | Cash sale **2 × منتج_رابح** (profit 20). Write the invoice number | **+10** |
| T2.2 | Edit `شريك1` → share field: clear (rule 5) → `80` → dump shows `80` → save → reopen | Shows 80% |
| T2.3 | Partial refund **1 × منتج_رابح** of the T2.1 invoice | **−5** (his 50% at the sale, NOT −8) |
| T2.4 | Share back to **50** → save → reopen | 50% |
| T2.5 | Cash sale **3 × منتج_خاسر + 1 × منتج_رابح** (profit 1) → partial refund 1 خاسر → partial refund the رابح → refund the remaining 2 خاسر | **+0.5**, **+1.5**, **−5**, **+3** (ends at 0 for this invoice) |

### T3 — Credit sale with a down payment (KD-12)

| ID | Step | Expected |
|---|---|---|
| T3.1 | POS → `منتج_آجل` ×1 (100) → credit/«آجل» → customer `عميل1` (rule 6, search by phone) → down payment **20 USD** cash → confirm | Debt **80**; drawer USD **+20**, ONE movement «دفعة أولى على بيع آجل»; partner profit **+4**, pending **+16** |
| T3.2 | «الديون» → `عميل1` → pay **30 USD** cash | Debt 50; drawer +30; partner **+6**, pending 10 |
| T3.3 | Write off the remaining **50** | Debt 0; pending 0; partner profit changes by **−15** (his result for this invoice −5) |

### T4 — Cash needs a drawer; maintenance (D-42, D-40, D-41) — needs the cashier passwords

| ID | Step | Expected |
|---|---|---|
| T4.1 | Log in as `z1`, no shift. Cash sale 1 × منتج_مخزون | **Refused** (asks for a shift); no invoice |
| T4.2 | `z1`, no shift: maintenance invoice cash 15, parts 5 | **Refused** |
| T4.3 | `z1` opens a shift (opening USD 20). Maintenance cash **15**, parts **5** | Saved once; shift USD +15; partner **+5** |
| T4.4 | `z1` maintenance on credit to `عميل1` 25, parts 10 | Debt +25; no drawer movement; partner pending **+7.5** |
| T4.5 | `z1` closes the shift, perfect count; log out | Shift in «سجل الورديات» |
| T4.6 | `x1` (no shift required): cash sale 1 × منتج_مخزون | Accepted; general drawer USD **+3** |
| T4.7 | `x1` tries to change a product price | Refused / not possible (write which) |

No passwords → «متوقف عند: لا توجد كلمة سر» for T4 only.

### T5 — Stock (W-3)

| ID | Step | Expected |
|---|---|---|
| T5.1 | Edit `منتج_مخزون` quantity → clear → `-3` → save → kill+reopen | The app refuses, or the server keeps it ≥ 0. Write what the screen did AND the quantity after reopening. The product must NOT vanish into the archive |
| T5.2 | Set quantity **20** → save → kill+reopen | 20 |
| T5.3 | Airplane ON → cash sale **1 × منتج_مخزون** → write the time and the invoice number shown → airplane OFF → wait 60 s → sync log → kill+reopen → «الفواتير» | The sale is in «الفواتير» **with an invoice number**; stock **19**. Not there after 2 minutes → ❌ + sync-log screenshots + `T5.3_queue.json` (read-only: `JSON.stringify(Object.keys(localStorage).filter(k=>/sync|queue|pending/i.test(k)).map(k=>[k,localStorage.getItem(k)]))`) |
| T5.4 | Restock `منتج_مخزون` +5 (look on its card, in its menu «⋮», and in its edit screen for «تزويد» / «إعادة التزويد» / «إضافة كمية») | 24. Not found → list every button you saw in the three places |

### T6 — Partners and prices through the server (W-6)

| ID | Step | Expected |
|---|---|---|
| T6.1 | New partner `شريك2`: name, then the **share** field (find it by its label «النسبة» / «%» in the dump, not by position) = 10, capital 0 → save; edit its phone → save; kill+reopen | `شريك2` once, phone saved |
| T6.2 | Delete `شريك2` | Deleted |
| T6.3 | Try to delete `شريك1` | **Refused**; write the message |
| T6.4 | Airplane ON → new partner `شريك3` share 5 → airplane OFF → wait → kill+reopen | `شريك3` exactly once; sync log clean |
| T6.5 | `منتج_مخزون` cost 2 → **2.5**, price 3 → **3.75** → save → kill+reopen | 2.5 / 3.75 |

### T7 — Partner capital in TRY (D-39/D-40) + D-44

| ID | Step | Expected |
|---|---|---|
| T7.1 | `شريك1` → capital deposit **1000 TRY** → kill+reopen | Capital **100 USD**; drawer TRY **+1000** |
| T7.2 | Capital withdrawal («من رأس المال فقط») **500 TRY** | «من رأس المال $50 (≈ 500 TRY)»; drawer TRY −500 |
| T7.3 | Write the drawer TRY (call it X). Cash expense **(X − 100) TRY** so the drawer holds exactly **100 TRY** | Accepted; TRY 100 |
| T7.4 | Capital withdrawal **300 TRY** (= 30 USD, less than his 50 USD capital) | **Refused (D-44)**: «… المتاح 100.00، المطلوب 300.00 …». If it is refused with a capital message instead, copy it — that would be a finding |

### T8 — Refund rule + reports (D-38, ACC-08, ACC-09)

| ID | Step | Expected |
|---|---|---|
| T8.1 | Cash sale **3 × منتج_مخزون**; partial refund **1**; then «استرداد كامل» | «هذه الفاتورة مُسترجعة جزئياً سابقاً؛ سيتم استرجاع العناصر المتبقية فيها فقط»; only 2 refunded |
| T8.2 | Purchase `مورد1` `R3-002`: **10 × منتج_مخزون at cost 4** (credit; line visible before «التالي»). Then return **5** to the supplier | Reports → profits / daily closing: an inventory valuation adjustment line — write its value |
| T8.3 | Reports → returns | T8.1's partial refund listed with its amount |
| T8.4 | Dashboard → a recent invoice → «حذف» | Opens the full-refund screen; press «إلغاء» |

### T9 — Tax (W-17)

| ID | Step | Expected |
|---|---|---|
| T9.1 | Settings → currencies and tax → tax switch ON (rule 7), **10%**, **prices include tax** → save → reopen | ON, 10%, inclusive |
| T9.2 | New product `منتج_ضريبة` cost 5 price **11** stock 10 | Saved (check the name is exact) |
| T9.3 | Cash sale **2 × منتج_ضريبة** → partial refund **1** → Reports → sales/profits of today, this invoice | Revenue **10** (net of tax), profit **5** |
| T9.4 | Tax OFF → save → reopen | OFF |
| T9.5 | Cash sale **2 × منتج_خاسر** → partial refund **1** | Profit of this invoice **−3** |

### T11 — Offline batch: everything syncs, oldest first

The steps depend on each other, so a wrong order shows up as a refusal (expense needs the exchange first — D-44; the refund
needs the sale first). Owner, **no shift open**. Write the device time of **every** step.

| ID | Step (all with airplane ON) | Expected on the device |
|---|---|---|
| T11.0 | Write the general drawer per currency. Spend TRY first if needed so **TRY = 0** (cash expense of the whole TRY balance, online). Then airplane ON | — |
| T11.1 | «تحويل عملة» USD **10** → TRY **100** | «سُجّل التحويل وسيُرفع عند عودة الاتصال» |
| T11.2 | Cash expense **80 TRY** | Accepted locally |
| T11.3 | Cash sale **1 × منتج_رابح** (20 USD) | Accepted locally (write the invoice number if shown) |
| T11.4 | Partial refund of that sale — if the app does not allow it offline, copy the message and skip | Accepted locally, or the message |
| T11.5 | Cash expense **5 USD** | Accepted locally |
| T11.6 | Sync log before going online (`T11_pending.png`) | Every step above listed |
| T11.7 | Airplane OFF. Screenshot the sync log every 10 s for 1 minute | Items leave in the order they were made (exchange first). None parked, none failed |
| T11.8 | Kill + reopen. Drawer details, expenses, invoices | TRY **+20**; USD **−10 −5 +20 −20** (−15; or +5 if T11.4 was skipped); each item exactly once |

Round 2 of T11: TRY back to 0, then exchange USD 3 → TRY 30 and expense **30 TRY**.

### T10 — Offline adds + zeroing (do this AFTER T11)

| ID | Step | Expected |
|---|---|---|
| T10.1 | Airplane ON: supplier `مورد2`; a recurring expense; purchase `مورد2` 2 × منتج_رابح at 10 credit (line visible). Airplane OFF, wait, kill+reopen | All three once; stock `منتج_رابح` +2 |
| T10.2 | «الصندوق العام» → «عدّ الصندوق» → «تعبئة بالمبالغ المتوقعة» → save; then «تصفير الصندوق» → «تصفير الآن» | «مطابقة تامّة ✓»; then every currency 0 and no new shortage row |

### R — Re-confirm once

| ID | Step | Expected |
|---|---|---|
| R1 | «إيداع» 100 USD → cash sale 1 × منتج_رابح (USD) | Drawer +100, +20; invoice in the list |
| R2 | POS currency → **TRY** (rule 6) → cash sale 1 × منتج_رابح | Drawer TRY **+200**; invoice 20 USD |
| R3 | Full refund of the R2 invoice | Drawer TRY −200; stock back |
| R4 | Expense **5 USD** → reverse it («تأكيد الاسترداد والتراجع») | Drawer −5 then +5 |
| R5 | Kill+reopen; sync log | Clean |

### L — Language

| ID | Step | Expected |
|---|---|---|
| L0 | «الإعدادات» → «إعدادات المتجر» → scroll to «اللغة» → the box is a **native select** (rule 6 A) → choose «English (English)» → press the «Save» button that appears under it. (Other way: the language box on the login screen) | The app switches to English |
| L1 | Screenshot every page in English: dashboard, POS, products, invoices, customers, debts, expenses, purchases, suppliers, partners, cash shifts (3 tabs + general drawer + «تحويل عملة»), reports (each tab), settings (each section), sync log | **LTR**: menu on the left, text left-aligned |
| L2 | List every text still in Arabic (exact text + page) | List (some new cashbox texts may still be Arabic) |
| L3 | List overlaps: buttons on top of each other, cut text, horizontal scroll, reversed numbers, dialog footer off screen | List + screenshots |
| L4 | One cash sale in English | Same amounts as in Arabic |
| L5 | Back to العربية the same way | **RTL** again everywhere |

---

## Report (Arabic) — what Claude needs back

1. `REPORT3_2026-12-07.md`: A2 version first (with `A2_diag.png`), the A4 stale-data result, then one table per section
   `ID | ما فعلته | قيمة الحقل قبل التأكيد | المتوقع | الظاهر بعد إعادة الفتح | النتيجة | الصورة`.
2. Messages word for word. **All invoice numbers + device times.**
3. `ledger3.csv` (only steps with proof) and any `*_queue.json`.
4. The `shots3/` folder: every `_choice`, `_lines`, `_before`, `_proof`, the A/T11 sync-log shots and all L shots.
5. «ما لم يُنفَّذ ولماذا», with the method tried (A/B/C) for every dropdown that failed.
