# PosFlow — Round 5 FINAL (step by step, no guessing)

> **For the testing agent (Antigravity).** Round 5 finished only 1 of 28 items. This file tells you exactly HOW to do each
> item. Do them **in order**. Arabic report; IDs as they are. No reset. First: `git pull` on `main`, rebuild, reinstall,
> write `git log -1 --oneline` (must be `b9d2b8a` or newer).

---

## 0. Working rules (read twice)

1. **Real touch only:** `adb shell input tap X Y`, `input text`, `input swipe`, `input keyevent`. JavaScript/CDP may only READ.
2. **How to find anything on screen:** `adb shell uiautomator dump /sdcard/ui.xml && adb pull /sdcard/ui.xml`, search the XML
   for the visible text (Arabic label or value), take its `bounds`, tap the centre. Do NOT search the web page for
   `button[role=combobox]` or `select` — round 5 failed because of that. Search by **visible text** only.
3. **Before every «حفظ» / «تأكيد»:** dump the UI and check EVERY field shows what you typed (amount, days, name, checkbox
   `checked="true"`, the chosen item). Fields marked `*` are required — fill them all. Screenshot `<ID>_before.png`.
4. **After saving:** screenshot `<ID>_after.png`, then do the "Proof" of the item.
5. **Tap a button ONCE**, then wait 3 s. Never tap twice (round 5 created a duplicate this way).
6. **Time box: 10 minutes per item.** If stuck, write in the report: the exact screen, the exact label/button you could not
   find or that did nothing, a screenshot, and go to the next item. That is a valid result («متوقف عند: …»), not a skip.
7. Each row ends with exactly one of: ✅ / ❌ / «متوقف عند: …». No ⚠️, no «لم يُنفذ» without a reason.
8. Device time (`adb shell date +%H:%M:%S`) for every money step; `ledger.csv` row for every money step.

---

## Part 1 — Dropdowns (how to test one)

A dropdown in this app is a box that shows the current value (e.g. «جميع موظفي الكاشير», «— اختر المورد —»).
1. Dump UI, find the box by its **current text**, tap it.
2. Dump again: a list of options appears (text nodes). Tap ONE option different from the current one.
3. Dump again: the box now shows the new text → ✅. Still old text, or the list did not open → ❌ (screenshot both).

| ID | Where | Box shows (current text) | Choose |
|---|---|---|---|
| D1 | «التقارير» → open «المبيعات والأرباح» → button «تصفية إضافية» (opens the filter area) | «جميع موظفي الكاشير» | a cashier name |
| D2 | same filter area | «جميع الطرق» | نقدي |
| D3 | same filter area | «جميع الحالات» | مسدد |
| D4 | «الورديات» → «فتح وردية لكاشير» | the cashier box | cashier B (then «إلغاء», do not open) |
| D5 | «المنتجات» → open a product's menu → «شراء سريع» (if not found: write where you looked) | each box in the dialog | any other value, then «إلغاء» |
| D6 | «المشتريات» → new purchase invoice → step 1 | «— اختر المورد —» | «مورد1» |
| D7 | Log out (Settings → «تسجيل الخروج»). On the login screen, the language box | «العربية» | English, then back to العربية |
| D8 | Any other dropdown you meet in Part 2: add D9, D10… | — | — |

**Newer Android (mandatory try):** in Android Studio → «SDK Manager» → «SDK Platforms» tick **Android 15 (API 35)** →
«Show Package Details» → «Google APIs Intel x86_64 Atom System Image» → Apply. Or with command-line tools:
`sdkmanager "system-images;android-35;google_apis;x86_64"`. Create AVD `Pixel_7_API_35`, install the same APK, log in, repeat
D1, D4, D6, D7. Write the WebView version of both emulators:
`adb shell dumpsys package com.google.android.webview | findstr versionName` (Windows) / `grep` (Linux).
If the download is impossible, write the exact error.

## Part 2 — Money flows (exact steps)

**M1 — Purchase invoice (owner)**
1. «المشتريات» → new purchase invoice. Step 1: supplier «مورد1» (D6), **«رقم الفاتورة *» = `R5-001`**, date today → next.
2. Step 2: add product «صنف_عام1», quantity `10`, cost `2` (USD) → next.
3. Step 3: payment «آجل» / unpaid (no cash) → finalize.
Proof: «المنتجات» stock of صنف_عام1 +10; supplier «مورد1» balance shows 20 USD owed.

**M2 — Pay the supplier:** «الموردين» → «مورد1» → payment `12` USD, from the general drawer → save.
Proof: supplier balance 8; general drawer USD −12.

**M3 — Return to supplier:** from «مورد1» or the purchase invoice R5-001 → return `2` × صنف_عام1 → confirm.
Proof: stock −2; supplier balance 4.

**M4 — Purchase paid in TRY:** new invoice `R5-002`, 5 × صنف_عام1 at cost 1 USD; at step 3 pay now in **TRY** `60`.
Proof: drawer TRY line −60; supplier balance unchanged by the paid part.

**M5 — Cashier B purchases:** log in as cashier B (x1). Do M1 with `R5-003`, 1 unit. Then try to pay the supplier or return.
Proof: invoice finalized; payment/return button hidden or refused (write the message).

**M6 — Partial refund:** owner, «الفواتير» → invoice `20261130-00075` (3 × صنف_عام1) → «استرداد» → choose 1 unit → confirm.
Proof: stock +1; general drawer −1.50 USD; invoice shows partly refunded.

**M7 — Refund beyond what remains:** same invoice, try to refund 3 units.
Proof: refused (write the message).

**M8 — Refund of a TRY-paid invoice:** sell 1 × صنف_عام1 paid fully in TRY (POS → currency TRY → pay), then refund it.
Proof: TRY line goes up then back down by the same amount.

**M9 — Refund of a credit invoice:** sell 2 × صنف_عام1 on credit to «عميل1» (no payment), then refund 1.
Proof: customer debt drops by 1.50 USD; no cash out of the drawer.

**M10 — Refund permissions:** cashier A (refund ON) in his own shift: sell 1 item, refund it → works. Cashier B (refund OFF):
open an invoice → refund button hidden or refused.

**M11 — Recurring expense with auto-pay**
1. «المصاريف» → «مصاريف ثابتة» → add. Name `R5-auto`, amount `7`, currency USD, **«التكرار كل *» = `17`**,
   start date today, **tick «دفع تلقائي…»** (dump: `checked="true"`). Screenshot `M11_before.png`, tap «حفظ» ONCE.
2. Reopen it (edit): days 17 and auto-pay ticked must still show.
3. Kill + reopen the app, wait 30 s. Kill + reopen again, wait 30 s.
Proof: «المصاريف» has exactly ONE 7 USD expense named R5-auto; general drawer −7 once; the fixed expense shows next date in 17 days.

**M12 — Shift variance «قبول»:** owner opens a shift for cashier A with 20 USD. Log in as cashier A, close the shift counting
`15` USD. Log in as owner, kill + reopen. Proof: message «لديك 1 فرق ورديات بانتظار قرارك» → open it → «قبول». Write what
the general drawer and «المصاريف» show (expected: the 5 USD shortage recorded once).

**M13 — Shift variance, other option:** repeat M12 and choose the other option. Write the effect.

**M14 — Shift with more TRY than the drawer:** «فتح وردية لكاشير» → cashier A → TRY `5000` (drawer has 42 TRY) → confirm.
Proof: write exactly: refused / warning / opened, and the drawer TRY line after. Close that shift afterwards.

**M15 — Share an invoice:** credit invoice 40 USD for «عميل2», pay 10 USD as `120` TRY. Open it → «مشاركة» → text → Android
sheet → «Files» → Downloads. Then image the same way. `adb pull` both.
Proof: text contains «المدفوع … (دُفع بـ TRY)» and no exchange-rate line; image readable.

## Part 3 — Read back (numbers only)

Screenshot and write the numbers: general drawer per currency; stock of صنف_عام1; balance of مورد1; «المصاريف» list.
«التقارير» period «اليوم», USD and TRY: «المبيعات والأرباح», «المرتجعات والخصومات», «فواتير المشتريات», «المصاريف» — numbers
only into `reports.csv`. Ledger vs drawer per currency (both numbers).

## Report

`REPORT_ROUND5_FINAL.md` + `shots/` + `ledger.csv` + `reports.csv` + shared files.
Tables: Part 1 (ID | API 34 | API 35 | note), Part 2–3 (ID | result | expected | seen | device time | screenshots).
