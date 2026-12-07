# PosFlow — Emulator round 3: LATEST version, clean account, currencies SAR + EUR

> **For the testing agent (Antigravity / Gemini).** Report in **Arabic**. Keep IDs, numbers and invoice numbers as they are.
> **Cashier passwords:** the cashiers `z1` and `x1` use the **same password as the owner's account** (the owner gives it to you).
> Never write it into a file, a screenshot name or the report.
>
> **ملخص للمالك:** أول شي يثبّت آخر نسخة ويتأكد منها، وإلا بيوقف. العملات هالمرة: الدولار + **الريال السعودي (SAR)** +
> **اليورو (EUR)**، والليرة التركية والسورية مطفأتين. في قسم كامل (C) يتأكد إنه العملات بتظهر صح بكل مكان.

---

## ⚠️ STEP ZERO — the LATEST version (round 2 tested an old app and was thrown away)

- Download the APK from **GitHub → `almhtrf111312/posflowapp` → Releases → «Latest»** (the build that contains the 2026-12-07 evening fixes: **`v1.5.304` or newer**,
  build **692+**; `v1.5.303` is now OUTDATED — do not use it). If the Telegram channel «Posflowapp» or the Releases page shows a **newer** version, use the newest one
  and write its number.
- `adb uninstall com.posflow.app` first, then `adb install <apk>`. Never test on an APK that was already on the emulator.
- Use **one** AVD, cold boot (`emulator -avd <name> -no-snapshot-load`), and **never** load or save a snapshot during the
  round (round 2 came back on an old snapshot: `v1.5.299` / web `1.5.299-w29`, with old local data).
- **A2 is a gate:** if the version check fails, STOP and report. Do not run any test on another version.

## 0. What went wrong in rounds 1–2

- Round 2 ran on `v1.5.299` / `w29` (not the release under test) and showed products that exist in **no** account on the
  server (`Hxjdjxj`, `حبر_طابعة`, 47 archived) — old local data.
- Round 1 marked steps ✅/«ok» that never reached the server (partner capital, a credit sale, R2–R8, the tax sale, an
  offline sale, an offline expense).
- Fields were filled with JavaScript (`fillInput`) instead of real typing; dropdowns were not really chosen.
- The server now has two of each test product and an empty purchase `INV-T1-2`: the reset in A3 clears them.

## 1. Rules (read twice)

1. **No proof = no ✅ and no «ok».** After a step, **kill and reopen the app with the network ON**
   (`adb shell am force-stop com.posflow.app`, reopen, wait 20 s); the result must still be on screen (invoice with its
   number, expense in the list, movement in the drawer details, the partner's new number). Screenshot `shots3/<ID>_proof.png`.
   Not there → ❌ or «متوقف عند: …», never ✅.
2. **Ledger row only after the proof** (`ledger3.csv`: `time,ID,actor,operation,amount,currency,drawer,invoice_no,proof_screenshot`).
3. **Real input only:** `adb shell input text` / keyevents / `input tap`. JavaScript/CDP may only READ.
4. **Clear a field before typing:** tap it, `KEYCODE_MOVE_END`, 12× `KEYCODE_DEL`, type, then dump and copy the real value
   into the report (`field=80`).
5. **Dropdowns:** try A, then B, then C; say which worked.
   - **A — native select** (box with a small arrow): tap → Android dialog → options are `CheckedTextView`/`TextView` nodes
     in `uiautomator dump`; tap the one you need. Language, drawer currencies and «تحويل عملة» are native.
   - **B — app list** (opens inside the page): tap the box, wait 1 s, dump, tap the option node by its text; in a search
     field type digits (e.g. the customer's phone), not Arabic.
   - **C — keyboard:** focus the box, `KEYCODE_DPAD_DOWN` to the option, `KEYCODE_ENTER`.
   - The box must show the new value before you continue (`shots3/<ID>_choice.png`).
6. **Switches:** tap the switch itself, dump `checked="true"`, press the section's «حفظ», reopen to confirm.
7. Tap a confirm button **once**, wait 3 s. Device time (`adb shell date +%H:%M:%S`) for every money step.
8. Copy every message word for word.
9. **Offline** = `adb shell cmd connectivity airplane-mode enable` (back: `disable`); after going online wait 60 s.
10. **Rates for the whole round:** 1 USD = **4 SAR**; 1 USD = **0.5 EUR** (test rates, chosen so the math is easy).

---

## A. Install, version gate, reset, setup

| ID | Step | Expected |
|---|---|---|
| A1 | Step zero above (uninstall, install the latest APK) | Installs |
| A2 | Log in as owner. «الإعدادات» → «تحديث التطبيق» → «تشخيص». Screenshot `A2_diag.png` | Installed **`v1.5.304`** or newer, and the web part (الواجهة) the **same number or newer** (expected `1.5.304-w47`; it may show `builtin` on first launch, then switch to `1.5.304-w47` after one restart). Anything older (`1.5.303`, `1.5.302-w46`, `1.5.299`, `w29`) → **STOP** |
| A3 | Data management → «تصفير البيانات» → reason `اختبار جولة 3` → password → «تأكيد التصفير». Log in again if signed out | «تم تصفير جميع البيانات بنجاح» |
| A4 | Kill + reopen. Products (active **and** archive), customers, invoices, purchases, debts, expenses, partners, suppliers; «الصندوق العام»; sync log | **All empty**, drawer 0, sync log clean. **Any** item you did not create → `A4_stale.png` + the names (finding: old local data after a reset) |
| A5 | Settings → currencies: **turn OFF TRY and SYP** (and any other non-USD currency). Turn ON **SAR rate 4** and **EUR rate 0.5** → save → reopen | Only USD, SAR, EUR enabled; rates 4 and 0.5. Tax OFF |
| A6 | Products (USD, category «عام»): `منتج_خاسر` cost 8 price 5 stock 20; `منتج_رابح` cost 10 price 20 stock 20; `منتج_آجل` cost 60 price 100 stock 10; `منتج_مخزون` cost 2 price 3 stock 10. Reopen each | Exact values, **one** of each |
| A7 | Customer `عميل1` (phone `0500000001`, credit limit 500 if asked); supplier `مورد1` | Saved |
| A8 | Partner `شريك1`, **50%**, whole store, capital 0 | Saved |
| A9 | Users: `z1` «إلزام فتح وردية» ON, expenses ON, refund ON; `x1` «إلزام فتح وردية» OFF → «حفظ», reopen | Persisted |
| A10 | «الصندوق العام» → «إيداع» **200 USD** (no SAR, no EUR) | USD 200, SAR 0, EUR 0 |
| A11 | Cash sale **1 × منتج_رابح** (20 USD, profit 10) | Drawer USD **220**; `شريك1` profit **5** |

**Start of T:** drawer **USD 220 / SAR 0 / EUR 0**; `شريك1` profit **5**, capital 0; stock `منتج_رابح` 19, `منتج_مخزون` 10.
From here only the **change** of each number matters.

---

## C. Currencies shown everywhere (do it right after A, then again in English in L)

For every place: screenshot `shots3/C<n>.png` and write exactly what currencies/symbols you see. Expected everywhere:
**only USD ($), SAR, EUR (€)** — never `₺`, `TRY`, `SYP` or a currency you turned off; amounts with the right symbol;
USD equivalents (`≈ $…`) consistent with the rates (4 SAR = $1, 0.5 € = $1).

| ID | Where | Check |
|---|---|---|
| C1 | POS → currency selector | Lists USD, SAR, EUR (nothing else) |
| C2 | POS → choose **SAR**, add 1 × منتج_رابح | Price **80 SAR**; cart total 80 SAR (≈ $20). Do not sell; clear the cart |
| C3 | POS → choose **EUR**, add 1 × منتج_مخزون | Price **1.5 €**; total ≈ $3. Clear the cart, set POS back to USD |
| C4 | «الصندوق العام» main screen + «التفاصيل» | Columns/lines in the order USD, then SAR, EUR; no TRY/SYP column |
| C5 | «إيداع» and «عدّ الصندوق» dialogs | Currency choices USD, SAR, EUR only |
| C6 | «تحويل عملة» (both boxes) | USD, SAR, EUR only |
| C7 | «الورديات» → open-shift screen (do not open) | Opening per currency: USD, SAR, EUR |
| C8 | Expenses → new expense → currency chooser | USD, SAR, EUR |
| C9 | Partners → `شريك1` card | Amounts in $ with `≈ … SAR | ≈ … €` (no ₺/SYP). Withdrawal dialog currencies: USD, SAR, EUR |
| C10 | Purchases → new invoice step 1 currency; supplier payment currency buttons | USD, SAR, EUR |
| C11 | Customers page + a customer card; Debts page | Amounts in **$** (debts are always in USD) |
| C12 | Dashboard and Reports (sales, profits, cashbox) | $ amounts; any per-currency lines only USD/SAR/EUR |
| C13 | An invoice's details (the A11 invoice) and its print/receipt preview | Currency of the payment + USD; no wrong symbol |

---

## T. Tests

### T1 — Drawer currency guard (D-44)

| ID | Step | Expected |
|---|---|---|
| T1.1 | Purchases → new invoice: step 1 supplier `مورد1` (rule 5), invoice no. `R3-001`, currency USD; **step 2: add `منتج_مخزون`, quantity 5, cost 2 — the line must show with total 10 before «التالي»** (`T1.1_lines.png`); step 3 **آجل / unpaid** → finalize | `مورد1` owes **10 USD**; stock `منتج_مخزون` **15**. An invoice with 0 items = ❌ |
| T1.2 | `مورد1` → pay **50 SAR** cash from the general drawer | **Refused (D-44)**: «رصيد SAR في الدرج لا يكفي: المتاح 0.00، المطلوب 50.00 — سجّل تحويل عملة أولاً (D-44)». Supplier still 10 |
| T1.3 | `مورد1` → pay **10 USD** cash | Accepted; supplier 0; drawer USD **210** |
| T1.4 | `شريك1` → withdrawal → «من الأرباح فقط» → SAR → **12** (= $3; his profit is 5) | **Refused (D-44)** (SAR 0). Partner still 5. («تلقائي» refuses any foreign currency — expected; use «من الأرباح فقط») |
| T1.5 | «الصندوق العام» → «تحويل عملة»: first box **USD**, «المبلغ الخارج» **10**; second box **SAR**, «المبلغ الداخل» **40** → «تأكيد التحويل» | «تم تسجيل التحويل»; USD **200** / SAR **40** |
| T1.6 | Repeat T1.4 (12 SAR) | Accepted; partner **5 → 2**; SAR **28** |
| T1.7 | «تحويل عملة» **EUR 1 → USD 2** (drawer has 0 EUR) | **Refused (D-44)** «رصيد EUR … المتاح 0.00، المطلوب 1.00 …» |
| T1.8 | «تحويل عملة» **USD 6 → EUR 3**; then cash expense **3 EUR** | Exchange: USD 194, EUR 3. Expense accepted: EUR **0** |
| T1.9 | Cash expense **0.01 EUR** | **Refused (D-44)**, available 0.00 |

### T2 — Partner share changed after the sale (D-46)

| ID | Step | Expected change of `شريك1` |
|---|---|---|
| T2.1 | Cash sale **2 × منتج_رابح** (profit 20). Write the invoice number | **+10** |
| T2.2 | Edit `شريك1` → share field (find it by its label, rule 4) → `80` → dump shows `80` → save → reopen | 80% |
| T2.3 | Partial refund **1 × منتج_رابح** of the T2.1 invoice | **−5** (his 50% at the sale, NOT −8) |
| T2.4 | Share back to **50** | 50% |
| T2.5 | Cash sale **3 × منتج_خاسر + 1 × منتج_رابح** (profit 1) → partial refund 1 خاسر → partial refund the رابح → refund the remaining 2 خاسر | **+0.5**, **+1.5**, **−5**, **+3** (ends at 0 for this invoice) |
| T2.6 | Cash sale **1 × منتج_رابح paid in SAR** (POS currency SAR, 80 SAR) → partial refund it | Partner **+5** then **−5**; drawer SAR **+80** then **−80** |

### T3 — Credit sale with a down payment (KD-12)

| ID | Step | Expected |
|---|---|---|
| T3.1 | POS (USD) → `منتج_آجل` ×1 (100) → credit/«آجل» → customer `عميل1` (rule 5, search by phone) → down payment **20 USD** cash → confirm | Debt **80**; drawer USD **+20**, ONE movement «دفعة أولى على بيع آجل»; partner profit **+4**, pending **+16** |
| T3.2 | «الديون» → `عميل1` → pay **120 SAR** cash (= $30) | Debt **50** (in $); drawer SAR **+120**; partner **+6**, pending 10 |
| T3.3 | Write off the remaining **50** | Debt 0; pending 0; partner profit changes by **−15** |

### T4 — Cash needs a drawer; maintenance (D-42, D-40, D-41) — needs the cashier passwords

| ID | Step | Expected |
|---|---|---|
| T4.1 | `z1`, no shift. Cash sale 1 × منتج_مخزون | **Refused** (asks for a shift); no invoice |
| T4.2 | `z1`, no shift: maintenance invoice cash 15, parts 5 | **Refused** |
| T4.3 | `z1` opens a shift (opening USD 20). Maintenance cash **15**, parts **5** | Saved once; shift USD +15; partner **+5** |
| T4.4 | `z1` maintenance on credit to `عميل1` 25, parts 10 | Debt +25; no drawer movement; partner pending **+7.5** |
| T4.5 | `z1` closes the shift, perfect count; log out | Shift in «سجل الورديات» |
| T4.6 | `x1` (no shift required): cash sale 1 × منتج_مخزون | Accepted; general drawer USD **+3** |
| T4.7 | `x1` tries to change a product price | Refused / not possible |

Passwords: the owner's password (see the header).

### T5 — Stock (W-3)

| ID | Step | Expected |
|---|---|---|
| T5.1 | Edit `منتج_مخزون` quantity → clear → `-3` → save | **Refused** with «لا يمكن أن تكون الكمية سالبة» (fixed in v1.5.304); quantity unchanged, product still active. Also try it in «إضافة منتج» (refused the same way) |
| T5.2 | Set quantity **20** → save → kill+reopen | 20, product active (not archived) |
| T5.3 | Airplane ON → cash sale **1 × منتج_مخزون** → time + invoice number shown → airplane OFF → wait 60 s → sync log → kill+reopen → «الفواتير» | Sale in «الفواتير» **with an invoice number**; stock **19**. Not there after 2 minutes → ❌ + sync-log shots + `T5.3_queue.json` (read-only: `JSON.stringify(Object.keys(localStorage).filter(k=>/sync|queue|pending/i.test(k)).map(k=>[k,localStorage.getItem(k)]))`) |
| T5.4 | Restock `منتج_مخزون` +5 (card, its «⋮» menu, its edit screen: «تزويد» / «إعادة التزويد» / «إضافة كمية») | 24. Not found → list every button seen in the three places |

### T6 — Partners and prices through the server (W-6)

| ID | Step | Expected |
|---|---|---|
| T6.1 | New partner `شريك2`, share **10** (find the field by its label), capital 0 → save; edit its phone → save; kill+reopen | `شريك2` once, phone saved |
| T6.2 | Delete `شريك2` | Deleted |
| T6.3 | Try to delete `شريك1` | **Refused**; message |
| T6.4 | Airplane ON → new partner `شريك3` share 5 → airplane OFF → wait → kill+reopen | `شريك3` exactly once |
| T6.5 | `منتج_مخزون` cost 2 → **2.5**, price 3 → **3.75** → save → kill+reopen | 2.5 / 3.75; in POS with EUR it shows **1.875 €** (or rounded 1.88) |

### T7 — Partner capital in SAR (D-39/D-40) + D-44

| ID | Step | Expected |
|---|---|---|
| T7.1 | `شريك1` → capital deposit **400 SAR** → kill+reopen | Capital **100 USD**; drawer SAR **+400** |
| T7.2 | Capital withdrawal («من رأس المال فقط») **200 SAR** | «من رأس المال $50 (≈ 200 SAR)»; drawer SAR −200 |
| T7.3 | Write the drawer SAR (X). Cash expense **(X − 40) SAR** so the drawer holds exactly **40 SAR** | Accepted; SAR 40 |
| T7.4 | Capital withdrawal **120 SAR** (= $30, less than his $50 capital) | **Refused (D-44)** «… المتاح 40.00، المطلوب 120.00 …». A capital message instead = finding, copy it |
| T7.5 | Capital withdrawal **EUR 4** (he never deposited EUR; drawer EUR 0) | Refused (D-44, EUR 0). Copy the message |

### T8 — Refund rule + reports (D-38, ACC-08, ACC-09)

| ID | Step | Expected |
|---|---|---|
| T8.1 | Cash sale **3 × منتج_مخزون**; partial refund **1**; then «استرداد كامل» | «هذه الفاتورة مُسترجعة جزئياً سابقاً؛ سيتم استرجاع العناصر المتبقية فيها فقط»; only 2 refunded |
| T8.2 | Purchase `مورد1` `R3-002`: **10 × منتج_مخزون at cost 4** (credit; line visible). Then return **5** to the supplier | Reports → profits / daily closing: an inventory valuation adjustment line — write its value |
| T8.3 | Reports → returns | T8.1's partial refund listed with its amount |
| T8.4 | Dashboard → a recent invoice → «حذف» | Opens the full-refund screen; «إلغاء» |

### T9 — Tax (W-17)

| ID | Step | Expected |
|---|---|---|
| T9.1 | Settings → currencies and tax → tax switch ON (rule 6), **10%**, **prices include tax** → save → reopen | ON, 10%, inclusive |
| T9.2 | New product `منتج_ضريبة` cost 5 price **11** stock 10 | Saved (exact name) |
| T9.3 | Cash sale **2 × منتج_ضريبة** → partial refund **1** → Reports → sales/profits of today, this invoice | Revenue **10** (net of tax), profit **5** |
| T9.4 | Tax OFF → save → reopen | OFF |
| T9.5 | Cash sale **2 × منتج_خاسر** → partial refund **1** | Profit of this invoice **−3** |

### T11 — Offline batch: everything syncs, oldest first

Steps depend on each other, so a wrong order shows up as a refusal. Owner, **no shift open**. Device time of **every** step.

| ID | Step (all with airplane ON) | Expected on the device |
|---|---|---|
| T11.0 | Online: write the drawer per currency; spend SAR so **SAR = 0** (cash expense of the whole SAR balance). Then airplane ON | — |
| T11.1 | «تحويل عملة» USD **10** → SAR **40** | «سُجّل التحويل وسيُرفع عند عودة الاتصال» |
| T11.2 | Cash expense **32 SAR** | Accepted locally |
| T11.3 | Cash sale **1 × منتج_رابح** (20 USD) | Accepted locally (invoice number if shown) |
| T11.4 | Partial refund of that sale — if not allowed offline, copy the message and skip | Accepted locally, or the message |
| T11.5 | Cash expense **5 USD** | Accepted locally |
| T11.6 | Sync log before going online (`T11_pending.png`) | Every step listed |
| T11.7 | Airplane OFF. Sync log every 10 s for 1 minute | Items leave in the order made (exchange first). None parked, none failed |
| T11.8 | Kill + reopen. Drawer details, expenses, invoices | SAR **+8**; USD **−10 −5 +20 −20** (−15; or +5 if T11.4 skipped); each item once |

Round 2 of T11: SAR back to 0, then exchange USD 3 → SAR 12 and expense **12 SAR**.

### T10 — Offline adds + zeroing (AFTER T11)

| ID | Step | Expected |
|---|---|---|
| T10.1 | Airplane ON: supplier `مورد2`; a recurring expense; purchase `مورد2` 2 × منتج_رابح at 10 credit (line visible). Airplane OFF, wait, kill+reopen | All three once; stock `منتج_رابح` +2 |
| T10.2 | «الصندوق العام» → «عدّ الصندوق» → «تعبئة بالمبالغ المتوقعة» → save; then «تصفير الصندوق» → «تصفير الآن» | «مطابقة تامّة ✓»; then USD, SAR, EUR all 0 and no new shortage row |

### R — Re-confirm once

| ID | Step | Expected |
|---|---|---|
| R1 | «إيداع» 100 USD → cash sale 1 × منتج_رابح (USD) | Drawer +100, +20; invoice in the list |
| R2 | POS currency **SAR** → cash sale 1 × منتج_رابح | Drawer SAR **+80**; invoice 20 USD |
| R3 | Full refund of the R2 invoice | Drawer SAR −80; stock back |
| R4 | POS currency **EUR** → cash sale 2 × منتج_مخزون (3.75 × 2 = 7.5 USD) | Drawer EUR **+3.75**; invoice 7.5 USD |
| R5 | Expense **5 USD** → reverse it («تأكيد الاسترداد والتراجع») | Drawer −5 then +5 |
| R6 | Kill+reopen; sync log | Clean |

### L — Language

| ID | Step | Expected |
|---|---|---|
| L0 | «الإعدادات» → «إعدادات المتجر» → «اللغة» (native select, rule 5 A) → «English (English)» → press «Save» under it. (Or the language box on the login screen) | App in English |
| L1 | Screenshot every page in English: dashboard, POS, products, invoices, customers, debts, expenses, purchases, suppliers, partners, cash shifts (3 tabs + general drawer + «تحويل عملة»), reports (each tab), settings (each section), sync log | **LTR**: menu on the left, text left-aligned |
| L2 | Repeat C1, C4, C9, C11 in English | Same currencies (USD/SAR/EUR), symbols on the correct side, numbers not reversed |
| L3 | List every text still in Arabic (exact text + page). Fixed in v1.5.304, must now be English: «قائمة العملاء» → «Customers list», «خالص» → «Settled», «عملة التقرير» → «Report currency», currency names in the report banner (Dollar/Saudi Riyal/Euro), «الفواتير المستردة» → «Refunded invoices», «عميل نقدي» in the invoices list → «Walk-in customer» | List; any of the fixed ones still Arabic = ❌ |
| L4 | List overlaps: buttons on top of each other, cut text, horizontal scroll, dialog footer off screen | List + screenshots |
| L5 | One cash sale in English | Same amounts as in Arabic |
| L6 | Back to العربية | **RTL** everywhere |

---

## Report (Arabic) — what Claude needs back

1. `REPORT3_2026-12-07.md`: the A2 version first (`A2_diag.png`), the A4 stale-data result, the C table, then one table per
   section `ID | ما فعلته | قيمة الحقل قبل التأكيد | المتوقع | الظاهر بعد إعادة الفتح | النتيجة | الصورة`.
2. Messages word for word. **All invoice numbers + device times.**
3. `ledger3.csv` (only steps with proof) and any `*_queue.json`.
4. The `shots3/` folder: every `_choice`, `_lines`, `_before`, `_proof`, all C, T11 and L shots.
5. «ما لم يُنفَّذ ولماذا», with the method tried (A/B/C) for every dropdown that failed.
