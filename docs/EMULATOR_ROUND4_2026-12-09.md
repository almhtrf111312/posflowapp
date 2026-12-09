# PosFlow — Emulator round 4 (v1.5.310): accounting accuracy, the 12-07 → 12-09 changes, and the old unconfirmed items

> **For the testing agent (Antigravity).** Report in **Arabic**. Keep IDs, numbers, invoice numbers and times exactly as they are.
> Run everything on the emulator you are already using; only the app is replaced (step zero).
> **Cashier passwords:** the cashiers `z1` and `x1` use the **same password as the owner's account** (the owner gives it to you).
> Never write a password into a file, a data file or the report.
>
> **ملخص للمالك:** يحذف النسخة القديمة ويثبّت 1.5.310، يصفّر حساب الاختبار، ثم يختبر الدقة المحاسبية بعمليات حقيقية
> (القديم + كل تعديلات 7 إلى 9 كانون الأول)، وأهمها هالمرة: **كل عملية تنعمل بلا نت لازم تنحفظ على السحابة بوقت عملها، مو
> بوقت المزامنة**. بدل الصور، يقرأ نص كل شاشة ويجمعه بملف واحد `SCREENS_DATA.md`، وبالآخر يكتب تقرير `REPORT4.md`.

---

## ⚠️ STEP ZERO — the latest version, on a clean install

- Download **`PosFlow-v1.5.310.apk`** from GitHub → `almhtrf111312/posflowapp` → Releases → **«latest»** (or the Telegram channel «Posflowapp»).
  If a **newer** version exists in either place, use the newest one and write its number.
- `adb uninstall com.posflow.app`, then `adb install <apk>`. Never test on the app that was already on the emulator.
- Cold boot (`emulator -avd <name> -no-snapshot-load`); never load or save an emulator snapshot during the round
  (an old snapshot once brought back `v1.5.299` with old local data and the whole round was thrown away).
- **A2 is a gate:** if the version is not right, STOP and report. Do not run any test on another version.

## 1. Rules (read twice)

1. **Proof = the data after a restart.** After every money step: `adb shell am force-stop com.posflow.app`, reopen with the network ON,
   wait 20 s, go to the place the result must appear (invoice list, drawer details, expenses, the partner card…) and **read the screen
   into `SCREENS_DATA.md`** as `<ID>_proof` (rule 2). Not there → ❌ or «متوقف عند: …», never ✅. No proof = no ✅.
2. **Screens as TEXT, not pictures (new this round).** For every screen you must keep, write its data, not a screenshot:
   - `adb shell uiautomator dump /sdcard/ui.xml` then `adb exec-out cat /sdcard/ui.xml` (repeat after 1 s if it says
     «could not get idle state»).
   - From the XML take, **in order from top to bottom**, every node with a non-empty `text` or `content-desc`; for input boxes
     (`EditText`) the value (or «فارغ»); for switches/checkboxes `checked=true/false`; buttons with `enabled="false"` mark «معطّل».
     Never copy a password box.
   - Long list: swipe up (`adb shell input swipe 540 1800 540 700 450`), dump again, add only the new lines; stop when nothing new.
   - If the dump has none of the app's text (WebView not exposed): open `chrome://inspect` on the host, inspect the app's WebView and
     **read only** `document.body.innerText` in the console. Say in the report which method you used.
   - Append to **one file** `results/SCREENS_DATA.md`, one section per read:
     ```
     ## T1.3_proof · 2026-12-09 14:05:12 (device time) · after paying مورد1 10 USD, kill+reopen
     - الصندوق العام
     - USD 210.00
     - ...
     ```
   - Keep each raw XML as `results/xml/<ID>.xml` (evidence; do not edit).
   - A **picture is allowed only** when text cannot show the point (overlapping buttons, cut text, wrong side in English) — at most
     10 pictures in the whole round, in `results/shots/`, each named by its ID and also described in one line in the report.
3. **Ledger row only after the proof** (`results/ledger4.csv`: `device_time,ID,actor,operation,amount,currency,drawer,invoice_no,proof_section`).
4. **Real input only:** `adb shell input text` / keyevents / `input tap`. JavaScript may only READ (rule 2), never fill or click.
5. **Clear a field before typing:** tap it, `KEYCODE_MOVE_END`, 12× `KEYCODE_DEL`, type, dump, and copy the real value into the report
   (`field=80`) before confirming.
6. **Dropdowns:** A — native select (Android dialog; options are `CheckedTextView`/`TextView` in the dump; language, drawer currencies
   and «تحويل عملة» are native); B — app list (tap the box, wait 1 s, dump, tap the option by its text; in a search box type digits,
   e.g. the phone); C — focus + `KEYCODE_DPAD_DOWN` + `KEYCODE_ENTER`. The box must show the new value before you go on; say which way worked.
7. **Switches:** tap the switch itself, dump `checked="true"`, press the section's «حفظ», reopen to confirm.
8. Tap a confirm button **once**, wait 3 s. Write the device time (`adb shell date +%H:%M:%S`) of **every** money step.
9. Copy every message **word for word** (toast, dialog, sync log line).
10. **Offline** = `adb shell cmd connectivity airplane-mode enable` (back: `disable`); after going online wait 60 s.
11. **Rates for the whole round:** 1 USD = **4 SAR**; 1 USD = **0.5 EUR**.
12. A number on screen that differs from «Expected»: write the real number, mark ❌, **do not redo the step to make it match**.
13. **Never** use the Boss app, delete or ban an account, or close an accounting period (N5 only opens the dialog and cancels).
14. Use only the **test account** the owner gives you. A3 erases its data.

---

## A. Install, version gate, reset, setup

| ID | Step | Expected |
|---|---|---|
| A1 | Step zero | Installs |
| A2 | Log in as owner → «الإعدادات» → «تحديث التطبيق» → «تشخيص». Read the screen (`A2_diag`) | Installed **`v1.5.310`** (build **698**) or newer; web part (الواجهة) **`1.5.310-w65`** or newer (may show `builtin` on first launch, then `1.5.310-w65` after one restart). Anything older → **STOP** |
| A3 | Data management → «تصفير البيانات» → reason `اختبار جولة 4` → password → «تأكيد التصفير». Log in again if signed out | «تم تصفير جميع البيانات بنجاح» |
| A4 | Kill + reopen. Read: products (active **and** archive), customers, invoices, purchases, debts, expenses, partners, suppliers, «الصندوق العام», sync log | **All empty**, drawer 0, sync log clean. Any item you did not create → finding, list the names (`A4_stale`) |
| A5 | Settings → currencies: OFF every currency except USD; ON **SAR rate 4** and **EUR rate 0.5** → save → reopen | Only USD, SAR, EUR; rates 4 and 0.5. Tax OFF |
| A6 | Products (USD, category «عام»): `منتج_خاسر` cost 8 price 5 stock 20; `منتج_رابح` cost 10 price 20 stock 20; `منتج_آجل` cost 60 price 100 stock 10; `منتج_مخزون` cost 2 price 3 stock 10. Reopen each | Exact values, **one** of each |
| A7 | Customer `عميل1` (phone `0500000001`, credit limit 500 if asked); supplier `مورد1` | Saved |
| A8 | Partner `شريك1`, **50%**, whole store, capital 0 | Saved |
| A9 | Users: `z1` «إلزام فتح وردية» ON, expenses ON, refund ON; `x1` «إلزام فتح وردية» OFF → «حفظ», reopen | Persisted |
| A10 | «الصندوق العام» → «إيداع» **200 USD** | USD 200, SAR 0, EUR 0 |
| A11 | Cash sale **1 × منتج_رابح** (20 USD, profit 10) | Drawer USD **220**; `شريك1` profit **5** |

**Start of T:** drawer **USD 220 / SAR 0 / EUR 0**; `شريك1` profit **5**, capital 0. From here only the **change** of each number matters.

## C. Currencies shown everywhere (now in Arabic; again in English in L)

Read each place (`C<n>`) and write which currencies/symbols appear. Expected everywhere: **only USD ($), SAR, EUR (€)**, never `₺`, `TRY`,
`SYP`; `≈ $…` consistent with the rates.

| ID | Where | Check |
|---|---|---|
| C1 | POS → currency selector | USD, SAR, EUR only |
| C2 | POS → **SAR**, add 1 × منتج_رابح | **80 SAR** (≈ $20). Do not sell; clear the cart |
| C3 | POS → **EUR**, add 1 × منتج_مخزون | **1.5 €** (≈ $3). Clear; POS back to USD |
| C4 | «الصندوق العام» + «التفاصيل» | USD, then SAR, EUR; no other column |
| C5 | «إيداع» and «عدّ الصندوق» | USD, SAR, EUR only |
| C6 | «تحويل عملة» (both boxes) | USD, SAR, EUR only |
| C7 | «الورديات» → open-shift screen (do not open) | Opening per currency USD, SAR, EUR |
| C8 | Expenses → new → currency | USD, SAR, EUR |
| C9 | Partners → `شريك1` card + withdrawal dialog | $ with `≈ … SAR | ≈ … €`; withdrawal currencies USD, SAR, EUR |
| C10 | Purchases → new invoice currency; supplier payment currency | USD, SAR, EUR |
| C11 | Customers, a customer card, Debts | **$** (debts are always USD) |
| C12 | Dashboard, Reports (sales, profits, cashbox) | $; per-currency lines only USD/SAR/EUR |
| C13 | The A11 invoice details + its print/receipt preview | Payment currency + USD; no wrong symbol |

---

## T. Accounting tests (from round 3 — run all again on 1.5.310)

### T1 — Drawer currency guard (D-44)

| ID | Step | Expected |
|---|---|---|
| T1.1 | Purchase: supplier `مورد1`, invoice `R4-001`, USD; step 2 add `منتج_مخزون` qty 5 cost 2 — **the line shows total 10 before «التالي»**; step 3 **آجل** → finalize | `مورد1` owes **10**; stock `منتج_مخزون` **15**. 0 lines = ❌ |
| T1.2 | `مورد1` → pay **50 SAR** cash | **Refused (D-44)** «رصيد SAR في الدرج لا يكفي: المتاح 0.00، المطلوب 50.00 — سجّل تحويل عملة أولاً (D-44)»; supplier still 10 |
| T1.3 | `مورد1` → pay **10 USD** cash | Supplier 0; drawer USD **210** |
| T1.4 | `شريك1` → withdrawal «من الأرباح فقط» → SAR **12** | **Refused (D-44)**; partner still 5 |
| T1.5 | «تحويل عملة»: **USD 10** out → **SAR 40** in → «تأكيد التحويل» | «تم تسجيل التحويل»; USD **200** / SAR **40** |
| T1.6 | Repeat T1.4 | Accepted; partner **5 → 2**; SAR **28** |
| T1.7 | «تحويل عملة» **EUR 1 → USD 2** | **Refused (D-44)** «رصيد EUR … المتاح 0.00، المطلوب 1.00 …» |
| T1.8 | «تحويل عملة» **USD 6 → EUR 3**; cash expense **3 EUR** | USD 194, EUR 3 → expense accepted, EUR **0** |
| T1.9 | Cash expense **0.01 EUR** | **Refused (D-44)**, available 0.00 |

### T2 — Partner share changed after the sale (D-46)

| ID | Step | Expected change of `شريك1` |
|---|---|---|
| T2.1 | Cash sale **2 × منتج_رابح** (profit 20); write the invoice number | **+10** |
| T2.2 | Edit `شريك1` share → `80` → save → reopen | 80% |
| T2.3 | Partial refund **1 × منتج_رابح** of T2.1 | **−5** (50% at the sale, NOT −8) |
| T2.4 | Share back to **50** | 50% |
| T2.5 | Cash sale **3 × منتج_خاسر + 1 × منتج_رابح** (profit 1) → partial refund 1 خاسر → partial refund the رابح → refund the remaining 2 خاسر | **+0.5**, **+1.5**, **−5**, **+3** (ends at 0 for this invoice) |
| T2.6 | Cash sale **1 × منتج_رابح in SAR** (80 SAR) → partial refund it | Partner **+5** then **−5**; drawer SAR **+80** then **−80** |

### T3 — Credit sale with a down payment (KD-12, D-45)

| ID | Step | Expected |
|---|---|---|
| T3.1 | POS USD → `منتج_آجل` ×1 (100) → «آجل» → `عميل1` (search by phone) → down payment **20 USD** cash | Debt **80**; drawer USD **+20**, ONE movement «دفعة أولى على بيع آجل»; partner profit **+4**, pending **+16** |
| T3.2 | «الديون» → `عميل1` → pay **120 SAR** cash (= $30) | Debt **50** ($); drawer SAR **+120**; partner **+6**, pending 10 |
| T3.3 | Write off the remaining **50** | Debt 0; pending 0; partner profit **−15** |

### T4 — Cash needs a drawer; maintenance; cashier invoice reaches the owner (D-42, D-40, D-41, Q-3)

| ID | Step | Expected |
|---|---|---|
| T4.1 | `z1`, no shift: cash sale 1 × منتج_مخزون | **Refused** (asks for a shift); no invoice |
| T4.2 | `z1`, no shift: maintenance cash 15, parts 5 | **Refused** |
| T4.3 | `z1` opens a shift (opening USD 20); maintenance cash **15**, parts **5** | Saved once; shift USD +15; partner **+5** |
| T4.4 | `z1` maintenance on credit to `عميل1` 25, parts 10 | Debt +25; no drawer movement; partner pending **+7.5** |
| T4.5 | `z1` cash sale **1 × منتج_رابح**; write its number and time | Shift USD +20 |
| T4.6 | `z1` closes the shift with a perfect count; log out; owner logs in. Within **10 s, without pressing sync**, open «الفواتير» | The T4.5 invoice is there (Q-3). Write the seconds it took. The shift is in «سجل الورديات» |
| T4.7 | `x1` (no shift required): cash sale 1 × منتج_مخزون | Accepted; general drawer USD **+3** |
| T4.8 | `x1` tries to change a product price | Refused / not possible |

### T5 — Stock (W-3, Q-2)

| ID | Step | Expected |
|---|---|---|
| T5.1 | Edit `منتج_مخزون` quantity → `-3` → save; also in «إضافة منتج» | **Refused** «لا يمكن أن تكون الكمية سالبة»; unchanged, still active |
| T5.2 | Quantity **20** → save → kill+reopen | 20, active |
| T5.3 | Airplane ON → cash sale 1 × منتج_مخزون (time + number) → OFF → wait 60 s → kill+reopen → «الفواتير» | Invoice listed **with its number**; stock **19** |
| T5.4 | Quick restock of `منتج_مخزون` («تزويد» / «إعادة التزويد» / «إضافة كمية»): read the dialog **before typing** | The quantity box opens **empty** (Q-2; not 10). Type 5 → **24** |

### T6 — Partners and prices through the server (W-6)

| ID | Step | Expected |
|---|---|---|
| T6.1 | New partner `شريك2` share **10**, capital 0; edit its phone; kill+reopen | Once, phone saved |
| T6.2 | Delete `شريك2` | Deleted |
| T6.3 | Try to delete `شريك1` | **Refused**; copy the message |
| T6.4 | Airplane ON → new partner `شريك3` share 5 → OFF → wait → kill+reopen | `شريك3` exactly once |
| T6.5 | `منتج_مخزون` cost **2.5**, price **3.75** → save → kill+reopen | 2.5 / 3.75; POS in EUR shows **1.875 €** (or 1.88) |

### T7 — Partner capital in SAR (D-39/D-40) + D-44

| ID | Step | Expected |
|---|---|---|
| T7.1 | `شريك1` capital deposit **400 SAR** → kill+reopen | Capital **100 USD**; drawer SAR **+400** |
| T7.2 | Capital withdrawal («من رأس المال فقط») **200 SAR** | «من رأس المال $50 (≈ 200 SAR)»; SAR −200 |
| T7.3 | Read SAR (X); cash expense **(X − 40) SAR** | SAR exactly **40** |
| T7.4 | Capital withdrawal **120 SAR** | **Refused (D-44)** «… المتاح 40.00، المطلوب 120.00 …» |
| T7.5 | Capital withdrawal **EUR 4** | Refused (D-44, EUR 0); copy the message |

### T8 — Refunds + reports (D-38, D-47, D-48, D-50)

| ID | Step | Expected |
|---|---|---|
| T8.1 | Cash sale **3 × منتج_مخزون**; partial refund **1**; then «استرداد كامل» | «هذه الفاتورة مُسترجعة جزئياً سابقاً؛ سيتم استرجاع العناصر المتبقية فيها فقط»; only 2 refunded |
| T8.2 | Purchase `مورد1` `R4-002`: **10 × منتج_مخزون at cost 4** (credit, line visible); return **5** to the supplier | Reports → profits / daily closing: an inventory valuation adjustment line; write its value |
| T8.3 | Reports → returns | T8.1's partial refund with its amount |
| T8.4 | Dashboard → a recent invoice → «حذف» | Opens the full-refund screen; «إلغاء» |
| T8.5 | Reports → today → «كشف الفواتير» (detailed list) and export **Excel** and **PDF**. Find the files (`adb shell ls -t /sdcard/Download /sdcard/Documents`), pull both (`adb pull`) into `results/exports/` and write their rows for the T8.1 invoice | **One row per movement** (D-50): the sale row, then a refund row for each refund, each with its own time; the rows add up to the sales card |
| T8.6 | Reports payment filter: options; choose «آجل», then «نقدي» | Options include cash / **digital** / credit (no «بطاقة»/«تحويل»). «آجل» shows T3.1; «نقدي» does not |
| T8.7 | Reports status filter «مكتمل» | The report is **not empty** (paid invoices show) |
| T8.8 | Reports → daily closing card for today vs its detail | Same invoice count and net on the card and in the detail |

### T9 — Tax (W-17)

| ID | Step | Expected |
|---|---|---|
| T9.1 | Tax ON, **10%**, **prices include tax** → save → reopen | ON, 10%, inclusive |
| T9.2 | Product `منتج_ضريبة` cost 5 price **11** stock 10 | Saved |
| T9.3 | Cash sale **2 × منتج_ضريبة** → partial refund **1** → Reports today, this invoice | Revenue **10** (net of tax), profit **5** |
| T9.4 | Tax OFF → save → reopen | OFF |
| T9.5 | Cash sale **2 × منتج_خاسر** → partial refund **1** | Profit of this invoice **−3** |

---

## N. NEW since 2026-12-07 (never tested on a device)

### N1 — ⭐ Offline operations keep the time they were made (W-19 / D-54, D-51) — the main test of this round

Owner, general drawer, no shift. Online first:
- **N1.0** Cash sale **2 × منتج_مخزون** (3.75 each); write its number. Manual debt for `عميل1` **10 USD** («دين يدوي»). Read the drawer per currency.

Then **airplane ON** and do each step below. Before each step write the **device time with seconds**, and keep **at least 1 minute**
between steps (so a wrong time is visible):

| ID | Step (offline) | Expected on the device |
|---|---|---|
| N1.1 | Cash expense **2 USD** «اختبار وقت 1» | Accepted locally |
| N1.2 | Reverse that expense («تأكيد الاسترداد والتراجع») — if not allowed offline copy the message and skip | Accepted locally, or the message |
| N1.3 | «الصندوق العام» → «إيداع» **5 USD** | Accepted locally |
| N1.4 | «الديون» → `عميل1` manual debt → pay **4 USD** cash | Accepted locally |
| N1.5 | Partial refund **1 × منتج_مخزون** of the N1.0 invoice (skip with the message if not allowed offline) | Accepted locally |
| N1.6 | Edit `منتج_مخزون` quantity **+1** (current + 1) → save | Accepted locally |
| N1.7 | «تحويل عملة» **USD 2 → SAR 8** | «سُجّل التحويل وسيُرفع عند عودة الاتصال» |
| N1.8 | `شريك1` withdrawal «من الأرباح فقط» **1 USD** | Accepted locally |
| N1.9 | Write off the remaining **6** of the manual debt | Accepted locally |
| N1.10 | Read the sync log (`N1_pending`) | All the steps listed, in the order made |

Then **wait 5 more minutes** with airplane ON. Write the time, airplane OFF, read the sync log every 15 s for 2 minutes (`N1_sync_1`, `_2`…),
then kill+reopen.

| ID | Check after reopen (online) | Expected |
|---|---|---|
| N1.11 | Expenses list (the 2 USD expense and its reversal) | Time/date = **the offline time** of N1.1 / N1.2, **not** the sync time |
| N1.12 | «الصندوق العام» → «التفاصيل»: deposit 5, debt collection 4, refund 3.75, exchange out 2 / in 8 SAR, partner withdrawal 1, expense 2 + reversal | Each line **once**, each at **its offline time** (± 1 min). Drawer change: USD **−2 +2 +5 +4 −3.75 −2 −1 = +2.25**; SAR **+8** |
| N1.13 | `عميل1` debt detail: payment 4 and write-off 6 | Debt 0; both at their offline times |
| N1.14 | The N1.0 invoice: the refund line; `شريك1` statement: the withdrawal | At their offline times |
| N1.15 | Sync log after upload | Uploaded oldest first; nothing «مرفوضة», nothing stuck |

Make a table in the report: `ID | device time made | time shown after sync | equal? (±1 min)`. Any time equal to the **sync** time instead of the
made time = ❌ (write which screen). Claude will check the same rows on the server with your times.

### N2 — Order: a deposit made offline before a withdrawal (D-52)

| ID | Step | Expected |
|---|---|---|
| N2.1 | Online: spend SAR down to **0** (cash expense of the whole SAR balance). Airplane ON | — |
| N2.2 | Offline: «إيداع» **400 SAR**, then (1 min later) cash expense **300 SAR** | Both accepted locally (if the expense is refused locally, copy the message: finding) |
| N2.3 | Airplane OFF, wait, kill+reopen | Both on the server **in that order**; SAR **+100**; the expense NOT refused / not parked «بانتظار المطابقة اليدوية» |

### N3 — A refusal is shown with its reason and can be hidden (sync log, D-52/D-53)

| ID | Step | Expected |
|---|---|---|
| N3.1 | Online: read SAR (X). Airplane ON. Cash expense **(X + 100) SAR** | Either refused at once on the device (copy the message — fine), or accepted locally |
| N3.2 | If accepted locally: airplane OFF, wait 60 s, open the sync log | The item labelled **«مرفوضة»** (not «خطأ في المزامنة») with a reason under it, e.g. «رصيد العملة في الصندوق لا يكفي» or the D-44 text; a persistent message at the top with the reason. Copy both |
| N3.3 | Press «إخفاء من السجل» on it; kill+reopen | Gone from the log; the expense is **not** in the list; SAR still X |
| N3.4 | While N3.2 is shown, if a bar appears at the top («لم تُرفع بعد: …» / «تؤخر رفع … عملية بعدها» / «محاولة تلقائية بعد … دقيقة») read it | Copy it exactly. Not appearing is fine for a parked refusal — just say so |

### N4 — Offline batch (T11 from round 3, D-52)

Owner, **no shift open**. Device time of **every** step.

| ID | Step (all with airplane ON) | Expected |
|---|---|---|
| N4.0 | Online: SAR to **0** (cash expense of the SAR balance). Airplane ON | — |
| N4.1 | «تحويل عملة» USD **10** → SAR **40** | «سُجّل التحويل وسيُرفع عند عودة الاتصال» |
| N4.2 | Cash expense **32 SAR** | Accepted locally |
| N4.3 | Cash sale **1 × منتج_رابح** (20 USD) | Accepted locally |
| N4.4 | Partial refund of that sale (or the message) | Accepted locally, or the message |
| N4.5 | Cash expense **5 USD** | Accepted locally |
| N4.6 | Sync log before going online | Every step listed |
| N4.7 | Airplane OFF; read the sync log every 10 s for 1 minute | Leave in the order made (exchange first); none parked, none failed |
| N4.8 | Kill + reopen: drawer details, expenses, invoices | SAR **+8**; USD **−10 −5 +20 −20 = −15** (or **+5** if N4.4 skipped); each item once |

### N5 — Closing a period warns about devices that did not upload (D-53 (4)) — DO NOT CLOSE

| ID | Step | Expected |
|---|---|---|
| N5.1 | Airplane ON, one cash expense 1 USD (so one operation waits). Reports → period closing → open the close confirmation | Warning: «تأكد أن كل الأجهزة رفعت عملياتها قبل الإقفال؛ أي عملية لم تُرفع بعد وتاريخها داخل هذه الفترة ستُسجَّل بوقت رفعها.» and «على هذا الجهاز 1 عملية لم تُرفع بعد.» Copy both. Press **«إلغاء»** — never confirm |
| N5.2 | Airplane OFF, wait 60 s | The 1 USD expense uploaded once |

### N6 — Screens changed on 12-08 (layout, navigation, Back)

Read each screen with its button positions (`bounds` of the clickable nodes); say if any two buttons overlap or a text is cut.

| ID | Step | Expected |
|---|---|---|
| N6.1 | Phone home screen | A **bottom bar**: المنتجات، الفواتير، نقطة البيع، المصاريف، and a more/options button. It floats over the content: the last item of a long list can still be scrolled above it |
| N6.2 | Settings → «المظهر» → «قائمة الوصول السريع» → «قائمة جانبية» → kill+reopen; then back to «بار سفلي» | Side menu after reopen; bar again after switching back. Appearance tabs fit on the screen |
| N6.3 | «تسجيل الخروج» | Asks for a confirmation first; cancel |
| N6.4 | POS with items in the cart: tap the floating cart button at its **left edge, right edge, top and bottom** (4 taps, closing the cart each time) | Each tap opens the cart; **no product is added** (cart count unchanged) |
| N6.5 | Open in turn: a dialog (e.g. «إيداع»), a sheet (cart), the sync screen, a dropdown. Press Back (`KEYCODE_BACK`) on each | Back closes only the top one (a confirmation inside first); it never leaves the app or the page |
| N6.6 | Arabic layout: POS cart (title, clear/close buttons, add-customer, quantity buttons), products, invoices, customers, debts, expenses | The main actions sit on the **right** side (right thumb). Invoice card: options, name and badges at the start, total at the end, number/date row, items/cashier row |
| N6.7 | Sync button in the header (manual sync) | Full sync; if a newer web part exists, an update notice at once; otherwise nothing or «محدّث». Copy what appears |

### N7 — Live update never goes below the APK

| ID | Step | Expected |
|---|---|---|
| N7.1 | «تحديث التطبيق» → «تحقق الآن» | Up to date at **`1.5.310-w65`** (or newer). Never offers an older version (`1.5.309-w64` or lower) |

---

## O. Old items never confirmed on a device (`ISSUES_TRACKER` 1.2)

| ID | Item | Step | Expected |
|---|---|---|---|
| O1 | T-4 | Owner opens a shift (opening USD 50): cash sale 10 USD (any product, write it), «إيداع» 5, cash refund of 2 (partial refund) | Each movement **once** in the shift screen; expected **50 + 10 + 5 − 2 = 63** (+ the sale's exact price if not 10) |
| O2 | T-10 | With the O1 shift open: kill+reopen and try to open a second shift for the owner | Refused; the device shows the open shift |
| O3 | T-5 | Credit sale 13 to `عميل1`, pay 10; in «الفواتير» press «تحديد كمدفوع» on it **twice quickly** | ONE payment of 3; debt 0; invoice paid; drawer +3 |
| O4 | T-5 | Close the O1 shift with a perfect count. Then repeat O3 on a new credit sale of 13 (pay 10) **with no open shift** | A clear message that it needs an open shift — copy it |
| O5 | T-6 | If the app offers store credit («رصيد المتجر»): give `عميل1` credit by refunding to credit, then pay a debt from it | No drawer movement; the credit drops once. Not offered → say so |
| O6 | T-7 | Copy the exact messages: a sale in a currency you turned off (if reachable); a movement for a closed shift; any server refusal you met in this round | Clear Arabic messages |
| O7 | T-17 | «دين يدوي»: type the first letter of `عميل1` | Suggestions (name + phone); choosing fills the phone; the same name with a different phone asks for a confirmation |
| O8 | T-19 | `z1` opens a shift, cash expense 1 USD; airplane ON; close the shift; airplane OFF; wait; owner opens «سجل الورديات» | The shift closed and listed; the expense inside it once |
| O9 | T-21 | Settings → backup → first manual backup | Asks for a folder → «المستندات» → «استخدام هذا المجلد»; the file appears in `Documents/PosFlow App` (`adb shell ls /sdcard/Documents/"PosFlow App"`); the next backup asks nothing. Open «استعادة» and «مشاركة» from its menu but **do not restore** (cancel) |
| O10 | T-2 | PDF and Excel export (done in T8.5), share sheet opens, Back works (N6.5), offline/online indicator changes with airplane mode | All work |

Not in this round (say «غير مشمول» in the report): T-1 Google login, T-8 and T-15 (Boss app), T-9 (warehouses), T-14 (needs a new device),
deleted-account notices (need the Boss app).

---

## R. Re-confirm once, then zero the drawer

| ID | Step | Expected |
|---|---|---|
| R1 | «إيداع» 100 USD → cash sale 1 × منتج_رابح (USD) | +100, +20; invoice listed |
| R2 | POS **SAR** → cash sale 1 × منتج_رابح | SAR **+80**; invoice 20 USD |
| R3 | Full refund of R2 | SAR −80; stock back |
| R4 | POS **EUR** → cash sale 2 × منتج_مخزون (7.5 USD) | EUR **+3.75**; invoice 7.5 USD |
| R5 | Expense **5 USD** → reverse it | −5 then +5 |
| R6 | Airplane ON: supplier `مورد2`, a recurring expense, purchase `مورد2` 2 × منتج_رابح at 10 credit (line visible). OFF, wait, kill+reopen | All three once; stock `منتج_رابح` +2 |
| R7 | **Final state (before zeroing):** read the drawer per currency, every partner card, every debt, the supplier balances, every product's stock (`R7_final`) | Claude compares these with the server |
| R8 | «عدّ الصندوق» → «تعبئة بالمبالغ المتوقعة» → save; then «تصفير الصندوق» → «تصفير الآن» | «مطابقة تامّة ✓»; then USD, SAR, EUR 0 and no shortage row |

## L. Language

| ID | Step | Expected |
|---|---|---|
| L0 | Settings → «إعدادات المتجر» → «اللغة» → «English (English)» → «Save» | App in English; the picker lists **only العربية and English** |
| L1 | Read every page in English: dashboard, POS, products, invoices, customers, debts, expenses, purchases, suppliers, partners, cash shifts (3 tabs + general drawer + exchange), reports (each tab), settings (each section), sync log, the bottom bar | **LTR**. List every text still in Arabic (exact text + page) |
| L2 | Repeat C1, C4, C9, C11 in English | USD/SAR/EUR only, symbols on the correct side |
| L3 | Airplane ON, one cash expense 1 USD; open the sync log and the top bar in English; airplane OFF | Operation type in **English** (e.g. «Expense»), not an internal name or Arabic |
| L4 | One cash sale in English | Same amounts as in Arabic |
| L5 | Back to العربية | **RTL** everywhere |

---

## FINAL REPORT — what you hand back (Arabic)

Folder `results/` with exactly:

1. **`REPORT4.md`** in this order:
   1. Header: APK version + build and web part read in A2; emulator name and Android version; start and end time; screen-reading method
      (uiautomator / innerText).
   2. **Summary table:** `القسم | عدد البنود | ✅ | ❌ | متوقف/لم يُنفَّذ`.
   3. **❌ and findings first** (most serious first): `ID | ما فعلته | المتوقع | الظاهر فعلاً (نص حرفي) | قسم الدليل في SCREENS_DATA`.
   4. One table per section (A, C, T1–T9, N1–N7, O, R, L): `ID | ما فعلته | قيمة الحقل قبل التأكيد | المتوقع | الظاهر بعد إعادة الفتح | النتيجة | قسم الدليل`.
   5. **N1 time table** (`ID | وقت العمل | الوقت الظاهر بعد المزامنة | متطابق؟`).
   6. **All invoice numbers** with device times, and every message word for word.
   7. **R7 final state** in one table (drawer per currency, partners, debts, suppliers, stock).
   8. «ما لم يُنفَّذ ولماذا» (with the dropdown method tried), and «غير مشمول» (the O list above).
2. **`SCREENS_DATA.md`** — the data of every screen read, in order (rule 2). This replaces screenshots.
3. **`ledger4.csv`** — only steps with proof.
4. **`xml/`** raw dumps, **`exports/`** the T8.5 files, **`shots/`** at most 10 pictures (rule 2).

Never mark ✅ without its `_proof` section. A step you could not finish is «متوقف عند: …», not ✅.
