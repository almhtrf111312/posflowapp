# PosFlow — Round 3: full data, many currencies, every report, exports, logs — by real touch

> **For the testing agent (Antigravity).** Report in Arabic; keep IDs, numbers and labels as they are.
> This round runs ONE long scenario: reset once, fill the store with realistic data in several currencies, change rates
> in the middle, then read EVERY report in several currencies, periods and filters and check it against your own ledger.
> All tests of `docs/FULL_EMULATOR_TEST_PLAN.md` are part of this round (§4 below says which ones). Owner TEST accounts only.
> **Round 3 = round 2 again, done like a person holding a phone.** Round 2 was invalid: values were changed with JavaScript,
> so the screen changed but the app saved nothing (see rule 0). New in round 3: §0-A (how to drive the emulator), §5-A
> (exports: open and read every exported file), §5-B (logs), §5-C (language and numbers in screens and files).

## 0-A. Drive the emulator like a phone (mandatory)

1. Start the emulator **with its window visible** (`emulator -avd Pixel_7_API_34`, no `-no-window`). Keep it in portrait.
2. Find a button: `adb shell uiautomator dump /sdcard/ui.xml && adb pull /sdcard/ui.xml`, read its `bounds="[x1,y1][x2,y2]"`,
   tap its centre: `adb shell input tap X Y`. Type: tap the field, then `adb shell input text "123"`
   (Arabic text: use an IME such as ADBKeyboard, or paste via `adb shell am broadcast`; write which).
   Scroll: `adb shell input swipe X1 Y1 X2 Y2 300`. Back: `adb shell input keyevent 4`.
3. Dropdowns, switches, date pickers, currency choosers: open with a tap, choose the item with a tap, then screenshot the
   control showing the new value. Never set it any other way.
4. After each setting change: `adb shell am force-stop com.posflow.app`, reopen, screenshot the value (rule 0).
5. Optional: `scrcpy` to watch the screen. JavaScript/CDP is allowed only to READ text, never to click or change.
6. In the report, for every ID, the tap sequence is not needed, but write «لمس حقيقي ✅» to confirm you used real input.

---

## 0. Proof rules (the last two rounds failed on these — they are mandatory)

0. **REAL INPUT ONLY — the most important rule.** Never change a value with JavaScript / DevTools / CDP `Runtime.evaluate`
   (setting `.value`, `.checked`, dispatching synthetic events, "select:TRY"). The app is React: such changes only alter the
   screen, the app state stays the same, and nothing is saved. Round 2 proved it: the database still has TRY = 10 (not 12),
   no EUR/SAR at all, SYP = 14500, and cashier A's permissions unchanged since 00:04 — although the report showed them as
   changed. Use only `adb shell input tap X Y`, `adb shell input text`, `adb shell input keyevent`, or CDP
   `Input.dispatchTouchEvent` / `Input.insertText`. JavaScript may be used ONLY to READ the screen.
   **Persisted proof:** after changing a setting, kill and reopen the app (`am force-stop`) and screenshot it again. A value
   that does not survive the restart was not saved.

1. **Proof of save.** After every «حفظ» / «تأكيد» / «تصفير»: close the screen, reopen it and screenshot the saved value.
   For user permissions: close the dialog, reopen it, screenshot the switches. No reopened proof = the step did not happen.
2. **Proof of choice.** Before confirming any chooser (currency, «يُدفع من», period, cashier, payment method), screenshot
   the control showing the chosen value. If an Android picker does not take the tap, use `adb shell input` coordinates or
   keyboard navigation — never report a result for a choice that was not proven.
3. **Proof of reset.** After §1 reset: «الورديات» must show the general drawer at 0 and «الفواتير» empty. If not, STOP
   and report — every later number depends on it.
4. **Field order.** In multi-currency count/close dialogs, screenshot the filled fields before confirming and check each
   amount is in the right currency row (last round 300 and 35 were swapped between USD and TRY).
5. **Toasts:** `adb shell uiautomator dump /sdcard/ui.xml && adb pull /sdcard/ui.xml` right after the tap, then search the
   XML for the text. Write the exact text found, or «لم تُلتقط».
6. Device time for every money operation; `ledger.csv` row for every money operation (columns of the previous plan, plus
   `currency_units` and `rate_used`).
7. Fuzz/monkey only as cashier B. Never touch the database or code.

---

## 1. Reset (once, only here — it works now; do not reset again later)

| ID | Step | Expected |
|---|---|---|
| Z1 | `git pull` and rebuild first (the reset fix is in `main`). Owner → «الإعدادات» → «تصفير جميع البيانات» → password → wait for the countdown → final button. If the Android folder picker opens, choose `Documents/PosFlow App` and tap «استخدام هذا المجلد» / «السماح». Dump the UI (rule 5) right after | Success message; if it fails, the exact error toast text (an error is now always shown) |
| Z2 | Kill + reopen the app. «الورديات», «الفواتير», «العملاء», sync log | Drawer 0, lists empty, sync log empty of failures |
| Z3 | Write the time. If Z2 fails, stop (rule 3) | — |

## 2. Currencies (many, and changing)

| ID | Step | Expected |
|---|---|---|
| C1 | Enable **TRY = 10**, **EUR = 0.9**, **SYP = 13000**, **SAR = 3.75** (or the nearest available four). Reopen settings, screenshot | All saved |
| C2 | Choose a non-USD display/POS currency (TRY), then EUR, then SYP; open POS, invoices, customers, reports each time | Base amounts shown with the right symbol or converted, never a USD number with another symbol |
| C3 | Large numbers: SYP prices give totals in millions | No overflow, no scientific notation, separators correct |
| C4 | **Mid-test rate change** (do it after §3 day 1): TRY 10 → 12, EUR 0.9 → 0.95 | Old invoices keep their original rate (snapshot); new ones use the new rate |
| C5 | Disable SAR after it was used in a sale | Old SAR invoices still display; SAR not offered for new sales |
| C6 | Switch report currency USD → TRY → EUR → SYP on the same report | Values = USD × the current rate of that currency; labels change |

## 3. Fill the store (realistic data so every report has rows)

Create at least: 15 products in 4 categories (2 multi-unit, 2 with serial/barcode, 2 low stock, 1 zero stock), 8 customers,
3 suppliers, both cashiers active. Then run three "days" (if you cannot change the date, run three blocks and use the time
filters; write which).

**Each block, do ALL of the following, spread across USD, TRY, EUR, SYP, SAR and mixed payments:**
- 15 cash sales (owner without shift → general drawer; cashier A in his shift; cashier B without shift).
- 5 digital (card/transfer) sales; 5 credit sales (full and partial) to different customers.
- 3 refunds (full, partial, of a credit invoice) and 1 refund in a non-USD currency.
- 4 debt payments in different currencies; 1 debt write-off; 1 standalone cash debt.
- 4 expenses (2 from the general drawer, 1 from a shift, 1 in a non-USD currency); 1 recurring expense paid automatically.
- 2 purchase invoices (one paid in TRY), 1 supplier payment, 1 supplier return.
- 1 stock count with a difference; 1 damaged item if the feature exists.
- 1 currency exchange inside a shift (`تحويل عملة`), 1 general drawer count with a shortage, 1 deposit in EUR.
- Shift closes: one exact, one with surplus, one with shortage (decide it on the next start: once «قبول», once the other option).
- Discounts: 1 percent, 1 fixed, 1 on a single item.

Record every operation in `ledger.csv`.

## 4. Re-run the earlier plan

Run every ID of `docs/FULL_EMULATOR_TEST_PLAN.md` §2 to §16 that was **not** ✅ in `REPORT_FINAL.md`, with the proof rules
above. Mandatory again: X8, X10a, X10b, X13, W5, W7, EX-2b, R1–R3, E2, I3, M-1..M-4 (second emulator: create a second AVD
with less RAM, 2 GB), F-6, F-7, PU-1..PU-6, PR-1..PR-8, RF-2..RF-7, DB-2..DB-6, O-1, O-3..O-5, UI-1, UI-3..UI-7, PT-1, BK-3, BK-4.

**X13-bis (adoption):** owner opens a shift, sells 50 TRY, makes `تحويل عملة` 10 USD → 100 TRY. Then «الإعدادات» →
data management → **clear local data only** if it exists — otherwise log in to the same owner account on the second
emulator. Open «الورديات» there. Expected: the open shift shows the TRY line (50 + 100 TRY) and the USD line correctly.
Write exactly what each currency line shows.

## 5. Read EVERY report

Open «التقارير». For **each** report below, read it in: currencies **USD, TRY, EUR** (and SYP once), periods **اليوم,
الأسبوع, الشهر, مخصص (block 1 only), الكل**, and every extra filter it has (الكاشير, طريقة الدفع, الحالة, المنتج, المورد).
Export/share once per report if a button exists (PDF/Excel/image) and open the file.

Reports: «الأرباح والخسائر», «ملخص المبيعات اليومية», «المبيعات حسب وسيلة الدفع», «المرتجعات والخصومات», «مقارنة الفترات»,
«التدفق النقدي», «أعمار ديون العملاء», «الديون والبيع المؤجل», «سجل الديون المشطوبة», «ذمم ومستحقات الموردين»,
«فواتير المشتريات», «المخزون وقيمته», «حركة منتج», «الجرد وفروقات المخزون», «الأكثر مبيعاً», «ربحية المنتجات»,
«المخزون الراكد وبطيء الحركة», «الإغلاق اليومي», «إقفال الفترة», «أداء الكاشير», «إقرار وملخص الضرائب», «الميزانية العمومية»,
«ميزان المراجعة», the smart and the professional display modes («الواجهة الذكية» / «الواجهة الاحترافية»), and any report
in the list not named here. A report showing «قريباً» or «يتطلب بيانات إضافية»: write it, screenshot, move on.

For each report × currency × period write in `reports.csv`:
`report,currency,period,filter,key_numbers_on_screen,expected_from_ledger,match(✅/❌),screenshot`

**Cross-checks that must hold (write both numbers):**
1. Sales (P&L) = sum of sales in ledger − refunds, same period.
2. Sales by payment method: cash + digital + credit = total sales.
3. Cash flow / daily closing: cash in − cash out = change of (general drawer + all shifts).
4. Debts aging total = debts report total = sum of customer balances on «العملاء».
5. Supplier payables = purchases − supplier payments − returns.
6. Inventory value = Σ stock × average cost (pick 3 products and compute by hand).
7. Top products / product profitability: quantities match the invoices.
8. Cashier performance: each cashier's sales = his invoices.
9. Same report in TRY = USD value × the rate in force (and old periods: check what rate the report uses — write it).
10. Period «الكل» ≥ «الشهر» ≥ «الأسبوع» ≥ «اليوم» for every total.
11. Trial balance: debits = credits (if the report exists).

## 5-A. Exports — open and READ every exported file

For every report and screen that has «تصدير» / «مشاركة» / PDF / Excel / صورة / طباعة (also: invoices list, single invoice,
debt statement, customer statement, shift details, general drawer details, products list, backup file):
1. Export it. The Android share sheet opens: choose «Files»/«الملفات» → save to Downloads (closing the sheet without choosing is not an error any more). Pull the file: `adb shell ls -t /sdcard/Download /sdcard/Documents "/sdcard/Documents/PosFlow App"`, then `adb pull`.
2. Open it on the computer (PDF reader, Excel/LibreOffice, image viewer) and check:
   - **Numbers:** every total equals the screen it came from and your ledger; decimals correct (2 for USD, 0 for SYP if the app
     uses 0); thousands separators; no `NaN`, `undefined`, `Infinity`, `0.30000000004`.
   - **Currency:** symbol/code matches the chosen report currency; amounts converted with the rate in force; USD amounts never
     shown with another symbol.
   - **Language:** Arabic text readable and in the right direction (RTL), letters joined (not isolated ﻡ ﺭ ﺡ), no `???`, no
     boxes, no mojibake (`Ø§Ù`), no raw keys like `reports.totalSales`. Numbers in Western digits as the app shows them.
   - **Content:** store name, date range and currency written on the file; columns not cut; every row present (count them).
3. Repeat one export in English (after switching the app language) and check the same. The app has only Arabic and English.
Write `exports.csv`: `source,format,currency,period,file_name,numbers_match,language_ok,issues`.

## 5-B. Logs — read them

1. Sync log (sync icon in the header): after each block of §3, screenshot it; every operation listed once, «تمت المزامنة»,
   Arabic labels (no English type names), no failed items. Any failed item: write its exact text and the time.
2. Activity log («سجل النشاط» in settings, if present): the block's operations are there with the right user and amount.
3. Android log: `adb logcat -c` before each block, `adb logcat -d *:E chromium:I > logcat_blockN.txt` after it. List every line
   containing `Error`, `Uncaught`, `TypeError`, `posflow`, `Capacitor` with its time, and say which operation was running.
4. Shift details and general drawer «التفاصيل»: every movement once, with invoice number, correct currency and amount.

## 5-C. Language and numbers on screen

1. Switch the app language AR → EN → AR by real taps (only these two languages exist); on each: POS, invoices, one report,
   shifts, settings. Check: no raw keys, no mixed languages in one label, RTL only in AR, numbers formatted the same way.
   Spend the saved time on currencies (§2, §3, C1–C6): every operation type in every enabled currency.
2. One invoice printed/shared in Arabic and in English: labels translated, amounts identical.
3. Long numbers: an SYP invoice of several million; a report total over 1,000,000 — no overflow or cut digits on screen and in files.

## 6. Final report

`REPORT_ROUND3.md` + `shots/` + `ledger.csv` + `reports.csv` + `exports.csv` + `logcat_block*.txt` + `fuzz*.txt`:
1. Build, reset proof, currencies used and rate changes with times.
2. Results table of every ID: `✅ / ❌ / لم يُختبر / لم تُلتقط` with the proof screenshot (rule 1–2).
3. Reports table summary: how many report×currency×period readings, how many matched.
4. A written **reading of the reports** (in Arabic, for the owner): what the store earned, cost, owes and is owed in each
   currency and period, which products/cashiers stand out, and anything that looks inconsistent.
5. Exports and logs summary (§5-A, §5-B, §5-C): files checked, issues found.
6. Every ❌ with exact steps, message and screenshots. 7. Not tested and why.
