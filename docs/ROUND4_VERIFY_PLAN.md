# PosFlow — Round 4: verify the round-3 fixes (short, targeted)

> **For the testing agent (Antigravity).** Arabic report, IDs as they are. Same rules as `docs/ROUND3_TEST_PLAN.md` §0 and
> §0-A: **real touch only** (`adb shell input tap/text/swipe/keyevent`), JavaScript only to READ, kill + reopen after
> every setting. **No reset** — continue on the current data. Write the device time of every money operation.
> First: `git pull` on `main`, rebuild, reinstall (`adb install -r`). Write `git log -1 --oneline` in the report.

## Why this round
Round 3 found that **dropdown menus did not take the choice on the emulator** (expense source, app language, currency
exchange). Those three are now plain buttons or native Android selects. Reports export failed when the share sheet was
closed. The daily backup ran on the login screen. This round checks each fix and reads the numbers that round 3 did not.

## 1. Fixed items — each must now pass

| ID | Step | Expected (proof) |
|---|---|---|
| V1 | Owner: open own shift 50 USD. «المصاريف» → add 8 USD. «يُدفع من» now shows **two buttons**; tap «الصندوق العام» (it turns filled) → save | Toast says «دُفع من الصندوق العام». «الورديات»: shift expected still $50; general drawer −8 |
| V2 | Same, tap «الوردية المفتوحة» → expense 3 USD | Toast «دُفع من الوردية المفتوحة»; shift expected $47; general drawer unchanged |
| V3 | In the open shift → «تحويل عملة». The two currency boxes open the **Android picker** (native). Choose USD → TRY, amount 10 → the second amount fills itself (120 at rate 12) → «تأكيد التحويل» | Toast «تم تسجيل التحويل». Shift shows USD −10 and a TRY line +120. Leave the page, come back, kill + reopen: same |
| V4 | Close that shift counting exactly what it shows per currency (screenshot the fields before confirming) | General drawer gets the USD and the 120 TRY back |
| V5 | «الإعدادات» → language: the box opens the **Android picker**; choose English → «حفظ» | App in English immediately. Kill + reopen: still English. POS, invoices, reports, shifts in English, no raw keys like `pos.total` |
| V6 | Switch back to العربية the same way | Arabic, right-to-left, after kill + reopen too |
| V7 | «التقارير» → «المبيعات والأرباح» → «Excel». The Android share sheet opens: choose «Files»/«الملفات» → Downloads → save. Then «PDF» the same | No «فشل في تصدير التقرير». Files exist: `adb shell ls -t /sdcard/Download` |
| V8 | Export again and close the share sheet without choosing | No error toast |
| V9 | Log out, wait on the login screen 15 s, log in. `adb logcat -d | grep -i "backup"` | No «Failed to save backup locally: يجب تسجيل الدخول أولاً». After login + next app open: one backup file for today in `/sdcard/Documents/PosFlow App` |

## 2. Read the exported files (round 3 had none)

For each file from V7 and one more report of your choice (PDF + Excel), pull it (`adb pull`) and open it on the computer:
numbers equal the screen (write both), currency symbol right, Arabic readable and joined (no `???`, no isolated letters,
no `Ø§Ù`), store name and period printed. Repeat one export in English after V5. Fill `exports.csv`.

## 3. Reports — real numbers this time

Round 3's `reports.csv` held only the page header text, not numbers, so it proves nothing. For each report below write the
**numbers on screen** (total sales, profit, count, debts…) in `reports.csv`, in **USD, TRY and SYP**, periods **اليوم** and
**الكل**: «المبيعات والأرباح», «الأرباح والخسائر», «المرتجعات والخصومات», «الديون والبيع المؤجل», «المخزون وقيمته»,
«الأكثر مبيعاً», «الإغلاق اليومي», «أداء الكاشير», «المصاريف», «فواتير المشتريات».
Check: TRY value = USD value × 12 (rate in force) and SYP = USD × 13000; «الكل» ≥ «اليوم»; sales report total = sum of
the invoices on «الفواتير» (write the list).

## 4. Still open from round 3 (do if time allows)

E2 (recurring expense auto-pay once), I3 (share invoice to WhatsApp/Files), PU-1..PU-6 (purchases, supplier payment and
return), RF-2..RF-7 (refunds), W6/W7 (shift variance decision; open a cashier shift with more TRY than the drawer has).

## 5. Report

`REPORT_ROUND4.md` + `shots/` + `reports.csv` + `exports.csv` + exported files + `logcat_v9.txt`.
Table: `ID | ✅/❌/لم يُختبر | expected | seen | device time | screenshot`, «لمس حقيقي ✅» on each row.
