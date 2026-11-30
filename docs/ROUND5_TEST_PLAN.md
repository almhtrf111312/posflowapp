# PosFlow — Round 5: remaining dropdowns + the untested money flows

> **For the testing agent (Antigravity).** Arabic report; IDs as they are. Rules of `docs/ROUND3_TEST_PLAN.md` §0 and §0-A
> apply: **real touch only**, JavaScript only to READ, kill + reopen after every setting, device time on every money step.
> **No reset.** First `git pull` on `main`, rebuild, reinstall; write `git log -1 --oneline`.
> Every row must end with ONE of: ✅ / ❌ / لم يُختبر — never "⚠️". If you typed a wrong amount, redo the step and say so.

---

## Part A — Dropdowns (find exactly which ones fail)

Round 3 showed that the app's styled dropdown (it opens a list drawn by the app, NOT the Android picker) did not take the
choice on the emulator. Three were replaced. These are the remaining ones. For each: open by tap, tap ONE item that is
different from the current value, then screenshot the closed control.

**Result per row:** ✅ the new value shows and the screen reacts (list filtered, field filled) · ❌ the old value stays.

| ID | Screen → dropdown | Choose |
|---|---|---|
| A1 | «التقارير» → filter bar → «الكاشير» | cashier A |
| A2 | «التقارير» → filter bar → «طريقة الدفع» | نقدي |
| A3 | «التقارير» → filter bar → «الحالة» | مسدد جزئياً |
| A4 | «التقارير» → filter bar → any 4th/5th dropdown there | any other value |
| A5 | «التقارير» → every other dropdown on the page (period type, report section…) — list each one you find | any other value |
| A6 | «التقارير» → «المخزون وقيمته» → its dropdown | any other value |
| A7 | «الورديات» → «فتح وردية لكاشير» → cashier dropdown | cashier B |
| A8 | Customer → «رصيد العميل» / store credit dialog → its dropdown | any |
| A9 | «المشتريات» → new invoice → supplier dropdown | «مورد1» |
| A10 | «المشتريات» → item row → its dropdown (unit/product) | any |
| A11 | Products → «شراء سريع» (quick purchase) → its two dropdowns | any |
| A12 | Suppliers dialog → its dropdown | any |
| A13 | Login screen → language selector (log out first) | English, then back |
| A14 | Any other dropdown you meet in Parts B–C: add a row `A15, A16…` | — |

**Second device, same Part A:** create a second AVD with a **newer Android image (API 35 or 36, Google APIs)** and repeat
A1, A7, A9, A13 there. This tells us whether the failure is only the old emulator browser (WebView 113 on API 34) or also
newer phones. Write the WebView version of each: `adb shell dumpsys package com.google.android.webview | grep versionName`.

## Part B — Money flows never tested (each with database-visible proof)

| ID | Step | Expected |
|---|---|---|
| B1 | **Recurring expense:** «مصروف ثابت» 7 USD, auto-pay ON, start today, every 17 days → save. Kill + reopen, wait 30 s. Kill + reopen again, wait 30 s | Exactly ONE 7 USD expense in «المصاريف»; general drawer −7 once |
| B2 | **Share invoice:** a credit invoice 40 USD, paid 10 USD as 120 TRY → «مشاركة» → text, then image → choose «Files» and save | Text: «المدفوع … (دُفع بـ TRY)», no exchange rate line; image saved; pull both |
| B3 | **Purchase:** owner, «المشتريات» → new invoice, «مورد1», 10 × a product at cost 2 USD → finalize | Stock +10; supplier balance +20 |
| B4 | Pay «مورد1» 12 USD from the general drawer | Drawer −12; supplier balance 8 |
| B5 | Supplier return of 2 units | Stock −2; supplier balance 4 |
| B6 | Purchase paid in TRY (5 × cost 1 USD, pay 60 TRY) | Supplier balance unchanged by the paid part; drawer TRY −60 |
| B7 | Cashier B (purchases ON): new supplier + finalize a purchase to step 3; then try supplier payment and return | Purchase works; payment/return refused or hidden |
| B8 | **Refund, partial:** sell 3 items paid in USD, refund 1 | Stock +1; drawer −1 item price |
| B9 | Refund of an invoice paid in TRY | Money back in TRY (drawer TRY line decreases) |
| B10 | Refund a credit invoice (unpaid part first) | Debt decreases; no cash out beyond what was paid |
| B11 | Refund the same invoice beyond what remains | Refused |
| B12 | Cashier A (refund ON, with shift) refunds a sale of his shift; cashier B (refund OFF) tries | A: works, out of his shift. B: button hidden or refused |
| B13 | **Shift variance:** open a shift for cashier A (20 USD); cashier A closes counting 15 USD. Kill + reopen as owner | Message «لديك 1 فرق ورديات بانتظار قرارك»; choose «قبول» → write what the general drawer and expenses show |
| B14 | Repeat B13 and choose the other option | Write the effect |
| B15 | **Open a cashier shift with more TRY than the general drawer holds** (e.g. 5000 TRY) | Write exactly: refused / warned / allowed and the drawer TRY line after |

## Part C — Read back

1. After Part B, screenshot «الورديات» (general drawer per currency), «المصاريف», «الموردين» (balance of مورد1), the 3
   products used (stock), the sync log (no failures, Arabic labels).
2. «التقارير» in USD and TRY, period «اليوم»: write the numbers of «المبيعات والأرباح», «المرتجعات والخصومات»,
   «فواتير المشتريات», «المصاريف», «الديون والبيع المؤجل» in `reports.csv` (numbers, not page text).
3. `ledger.csv` for every money step; at the end, ledger vs general drawer per currency (both numbers).

## Report

`REPORT_ROUND5.md` + `shots/` + `ledger.csv` + `reports.csv` + shared files from B2.
Two tables: **Part A** (ID, device API 34 ✅/❌, device API 35/36 ✅/❌, WebView versions) and **Parts B–C**
(`ID | ✅/❌/لم يُختبر | expected | seen | device time | screenshot`), «لمس حقيقي ✅» on each row.
