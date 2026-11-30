# PosFlow — Full release test on an Android emulator (final round)

> **For the testing agent (e.g. Antigravity).** This replaces `EMULATOR_TEST_PLAN.md` for the final round. It covers the
> earlier plan, every point raised so far, and the areas never tested. Follow the sections in order. Write the report in
> Arabic; keep test IDs, file names and numbers as they are. UI labels are quoted as they appear («…»). If a label on
> screen differs slightly, use the closest one and write the exact label you saw.
> You test on the **live production database** with the owner's TEST accounts only (owner + cashier A `z1` + cashier B `x1`).
> Never type passwords into this file or the report. Never use a real store.

---

## 0. Rules (read fully before starting)

1. **Code:** branch `main`, build §1A of `EMULATOR_TEST_PLAN.md` (you already have the environment). Write
   `git log -1 --oneline` and `versionName`/`versionCode` in the report. Rebuild after `git pull`; never test an older APK.
2. **FIRST STEP, mandatory:** owner account → «الإعدادات» → data management → «تصفير البيانات» (reset all data) → confirm.
   Screenshot the success message. Write the device time. Then **kill and reopen the app** (`adb shell am force-stop com.posflow.app`)
   and check the sync log (sync icon in the header): it must contain **no** failed item. If an old failed item remains, ❌ `Z2`.
3. **A ledger file.** Keep `ledger.csv` with one row per money operation:
   `time,ID,actor,operation,amount,currency,drawer(general|shift-of-X),invoice_no`. After every section, compute the
   expected general drawer balance per currency from the ledger and compare with the screen. Any difference = ❌ with both numbers.
4. **Evidence:** screenshot every expected result (`shots/<ID>.png`), device time (`adb shell date +%H:%M:%S`) for every money
   operation. Wait ≥ 2 s for a stable screen. For a toast, screenshot within 0.5 s or use `adb shell uiautomator dump` right
   after the tap; if you still miss it, write «لم تُلتقط الرسالة» — not ✅ and not ❌ — and describe what happened instead.
5. **Do exactly the step.** Last round, some results were not valid because the step was not done (a deposit currency left on
   USD, a permission toggled but not saved, a restart skipped). Before marking ❌, re-check you did every sub-step; if unsure,
   repeat the test once and say so.
6. **Native selects:** the currency/period choosers may open an Android picker. Verify the chosen value is shown on the
   control before confirming (screenshot it).
7. Never edit code, settings files or the database to make a test pass. **[BLOCKING]** = stop that section and report.
8. Fuzz/monkey runs (§F) only while logged in as **cashier B** (no settings access) — never as the owner: random taps
   could reach «تصفير البيانات» or delete a user.

---

## 1. Setup after the reset

| ID | Step | Expected |
|---|---|---|
| Z1 | Reset (rule 2) | Success message; products, customers, invoices, debts, expenses lists empty |
| Z2 | Kill + reopen, open the sync log | No failed items; no shift open on «الورديات» |
| Z3 | «الورديات» → «الصندوق العام» | Balance 0 USD, no currency lines |
| S1 | Settings → currencies: enable **TRY** rate **10**; enable a second currency if available (e.g. SYP or EUR) | Saved |
| S2 | Add 6 products: 2 normal (USD price 1.5 and 12), 1 with stock 3 (low stock), 1 with stock 0, 1 multi-unit (piece + box of 12), 1 with barcode `1234567890128` | All saved; out-of-stock one is NOT in «النشطة» but in the archive |
| S3 | Add customers: «عميل1» (phone), «عميل2» (no phone), one named with emoji/long text (60 chars) | Saved, layout not broken |
| S4 | Add supplier «مورد1» | Saved |
| S5 | Users: cashier A → «إلزام فتح وردية» ON, «السماح بالاسترداد» ON, «إمكانية إضافة المنتجات» OFF, pages: products ON, reports OFF → «حفظ». Reopen the dialog: every switch shows what you saved | Saved and persisted |
| S6 | Cashier B → «إلزام فتح وردية» OFF, purchases ON, reports OFF, refund OFF → «حفظ», reopen and verify | Persisted |
| S7 | «الصندوق العام» → «إيداع» 200 **USD**; then «إيداع», change the currency to **TRY** (screenshot the chooser showing TRY), 1000 → save | USD 200; a line «1000 TRY» under the balance |

---

## 2. Re-tests of last round's open points

| ID | Step | Expected |
|---|---|---|
| X8 | Make a credit sale of 10.50 USD to «عميل1» while the POS currency selector is on **TRY**. Open the debt → «تفاصيل الدين» | Amounts with `$` (e.g. `$10.50`), never `10.5 ₺` |
| X9 | «العملاء» page, POS currency still TRY | Summary tiles show `$10.50`, same as the customer card |
| X10a | Cashier A (reports OFF, verified in S5): log in, open `#/reports` by URL or any link | Redirected away; reports not visible |
| X10b | Owner: switch reports ON for cashier A → «حفظ» → reopen dialog (switch ON). Cashier A logs out/in → reports visible. Owner switches OFF again → «حفظ» → cashier logs out/in | Visible only while ON |
| X13 | Owner opens **own** shift (opening 50 USD). In the open shift → «تحويل عملة» 10 USD → 100 TRY. Leave the page, open POS, come back, then kill and reopen the app | The shift still shows 100 TRY and USD reduced by 10, after each step |
| W4 | Owner opens a shift for cashier A (20 USD + 300 TRY). Cashier A: CASH sale 15 USD + credit sale 30 USD. Owner → «التفاصيل» on that shift | Invoices: cash 15 / credit 30; movements list the cash sale (credit sales are not drawer movements) |
| W5 | Owner closes cashier A's shift counting 35 USD + 300 TRY | Closed; general drawer +35 USD and +300 TRY; never a negative TRY line |
| W6 | Open a shift for cashier A again; cashier A closes it counting 20 USD less than expected. **Kill and reopen the app as the owner** | Message «لديك 1 فرق ورديات بانتظار قرارك» (or similar) after reopening; decide «قبول» and check the general drawer/expense effect |
| W7 | Try to open a shift for cashier A with 5000 TRY when the general drawer has less TRY | Warned or refused; if allowed, write exactly what the general drawer shows |
| R1–R3 | Cashier A, no shift: cash, then digital («رقمي»), then credit with a customer chosen first | Each refused with «يجب فتح وردية قبل البيع»; capture the toast (rule 4) |
| E2 | Recurring expense: amount 7 USD, auto-pay ON, due today, every 17 days. Kill + reopen app, wait 30 s, then kill + reopen again | Paid exactly once (one expense row, general drawer −7) |
| I3 | Credit invoice 40 USD, paid 10 USD in TRY (100 TRY). Share → WhatsApp text and image (install WhatsApp or use the Android share sheet → "Save to Files"/"Copy") | Text: «المدفوع … (دُفع بـ TRY)», no exchange rate |
| D4/D5 | Products: press each of the three view buttons in turn, screenshot each | Large: no barcode, stock badge on image. List: nothing cut |

---

## 3. Sales (owner, no shift → general drawer)

| ID | Step | Expected |
|---|---|---|
| P-1 | Cash sale of 3 items, total paid in USD | Invoice number shown; general drawer + total |
| P-2 | Same, paid fully in **TRY** | Drawer TRY line + (total × 10); invoice shows TRY paid |
| P-3 | Mixed payment: part USD part TRY (if the UI allows) | Both currencies added correctly |
| P-4 | Discount 10% on the cart, then fixed discount 1 USD | Totals right to 2 decimals; no negative totals |
| P-5 | Try a discount larger than the total | Refused or capped at the total |
| P-6 | Sell quantity larger than stock (product with stock 3 → sell 5) | Refused or warned; stock never below 0 |
| P-7 | Multi-unit product: sell 1 box and 3 pieces | Stock reduces by 15 pieces |
| P-8 | Barcode: type `1234567890128` in the search/scan field | Product added to the cart |
| P-9 | Hold a cart («تعليق»), start another sale, restore the held cart | Both sales correct, nothing lost |
| P-10 | Partial credit sale: total 25, paid 10 cash, rest on «عميل2» | Debt 15; drawer +10 |
| P-11 | Credit sale with NO customer chosen | Refused («يرجى تحديد عميل») |
| P-12 | Price 1.5 × 3 = 4.5, then 0.1 × 3 items (if a 0.1 product exists or edit price) | Exactly 4.5 / 0.3 — no 0.30000004 |
| P-13 | Double-tap the confirm button fast (2 taps < 300 ms) | ONE invoice only (check «الفواتير» and the drawer) |
| P-14 | Rotate the device during checkout, press Android Back during the payment dialog | No duplicate, no crash, cart kept |

## 4. Refunds and store credit

| ID | Step | Expected |
|---|---|---|
| RF-1 | Owner: full refund of P-1 | Stock returns; general drawer − total; invoice marked refunded |
| RF-2 | Partial refund of 1 item from P-2 (paid in TRY) | Refund amount right; currency handled as the invoice was paid |
| RF-3 | Refund the same invoice again beyond what remains | Refused |
| RF-4 | Refund a credit invoice (P-10) | Debt reduced first; no cash out beyond what was paid |
| RF-5 | Cashier A (refund ON, with shift) refunds a sale from his shift | Works; comes out of his shift |
| RF-6 | Cashier B (refund OFF) | Refund button hidden or refused |
| RF-7 | Store credit (if offered on refund): refund to credit, then pay a new sale with it | Credit balance used once, not twice |

## 5. Debts and customers

| ID | Step | Expected |
|---|---|---|
| DB-1 | New cash debt (no invoice) 50 USD for «عميل1» | Listed; customer total updated |
| DB-2 | Pay 20 USD cash, then 100 TRY | Remaining 20 USD; drawer USD +20, TRY +100 |
| DB-3 | Pay more than remaining | Refused or capped |
| DB-4 | Write off the remainder («شطب») | Debt closed; reported as a loss, no drawer movement |
| DB-5 | Delete a fully paid debt / customer with debt | Customer with debt cannot be deleted |
| DB-6 | Share debt statement (WhatsApp/image) | Amounts with correct symbols |
| DB-7 | Customer search by name, phone, partial text | Correct results |

## 6. Expenses

| ID | Step | Expected |
|---|---|---|
| EX-1 | Expense 15 USD from the general drawer (no shift) | Drawer −15 |
| EX-2 | Owner with shift: expense 5 USD «يُدفع من» = the shift | Shift −5, general unchanged |
| EX-2b | Owner WITH an open own shift: expense 8 USD, «يُدفع من» = «الصندوق العام» (screenshot the chooser before saving) | General drawer −8, the shift unchanged |
| EX-3 | Expense in TRY 50 | TRY line −50 |
| EX-4 | Delete EX-3 | TRY line restored; history kept (not silently vanished in reports) |
| EX-5 | Expense with 0 or negative amount | Refused |

## 7. Purchases and suppliers

| ID | Step | Expected |
|---|---|---|
| PU-1 | Owner: purchase invoice from «مورد1»: 10 × product A at a new cost → finalize | Stock +10; average cost updated |
| PU-2 | Pay the supplier 30 USD from the general drawer | Drawer −30; supplier balance reduced |
| PU-3 | Supplier return of 2 units | Stock −2; supplier balance adjusted |
| PU-4 | Cashier B (purchases ON): create a supplier, make and finalize a purchase invoice to step 3 | Works |
| PU-5 | Cashier B: try supplier payment / return | Not allowed (owner only) |
| PU-6 | Leave a purchase draft, kill the app, reopen | Draft kept or clearly discarded — no half-saved stock |

## 8. Products and inventory

| ID | Step | Expected |
|---|---|---|
| PR-1 | Edit price of a product used in an old invoice | Old invoice keeps the old price |
| PR-2 | Product reaches 0 by a sale | Moves out of «النشطة» into the archive |
| PR-3 | Restock it by a purchase | Back in «النشطة» |
| PR-4 | Low-stock filter | Only stock > 0 and ≤ threshold |
| PR-5 | Cashier A (products:add OFF): add product / delete / edit name | All refused with a clear message |
| PR-6 | Add a product with a 0 price, a negative price, an empty name, a duplicate barcode | Each refused or warned |
| PR-7 | Product with a very long Arabic name + image | Card layout intact in all three views |
| PR-8 | Stock count (جرد) if available: count one product 2 less | Stock adjusted; a record kept |

## 9. Shifts (owner and cashiers)

| ID | Step | Expected |
|---|---|---|
| SH-1 | Owner opens own shift 100 USD + 500 TRY | General drawer −100 USD −500 TRY |
| SH-2 | Sales inside the shift go to the shift, not to the general drawer | Verified on both cards |
| SH-3 | Close with exact count | No variance; general drawer gets it back per currency |
| SH-4 | Close with a surplus of 5 USD | Surplus recorded |
| SH-5 | Two cashiers' shifts open at once (A by the owner, B by himself if allowed) | Each sale lands in its own shift |
| SH-6 | Cashier A closes while offline (airplane ON), then online | Closes once; no duplicate transfer to the general drawer |
| SH-7 | «فترة جديدة» on the general drawer | Balance unchanged; details list restarts |

## 10. Offline and sync (airplane mode)

| ID | Step | Expected |
|---|---|---|
| O-1 | Offline: 5 cash sales, 1 credit sale, 1 debt payment, 1 expense; then online, wait 60 s | Each appears ONCE in the sync log, invoices, drawer |
| O-2 | Offline sale, kill the app before going online, reopen online | Sale still synced once |
| O-3 | Toggle airplane mode ON/OFF 10 times quickly while making a sale | No duplicate, no lost sale |
| O-4 | Offline: add a product and a customer, then sell them | All synced; no orphan invoice |
| O-5 | Offline 10 minutes, then online | App works; no logout or license error |

## 11. Two devices at once (start a second emulator: `emulator -avd Pixel_7_API_34 -read-only` or create a 2nd AVD)

| ID | Step | Expected |
|---|---|---|
| M-1 | Owner on device 1, cashier B on device 2: both sell the last 2 units of the same product at the same second | Only stock-available sales succeed; stock never negative |
| M-2 | Owner edits a product price while device 2 has it in the cart | Device 2 sells at the price it shows or is warned; no crash |
| M-3 | Owner revokes cashier B's purchases page while B is on it | After reopen/refresh B loses access |
| M-4 | Both pay the same debt at the same time | Total paid never exceeds the debt |

## 12. Reports and reconciliation

| ID | Step | Expected |
|---|---|---|
| RP-1 | Reports for today: sales, profit, expenses, refunds | Match your ledger exactly (write both numbers) |
| RP-2 | General drawer per currency | Equals the ledger |
| RP-3 | Change the report currency to TRY | Values converted at the rate; labels in TRY |
| RP-4 | Period filters today/week/month/all on «الفواتير» and reports | Consistent counts |

## 13. Printing, sharing, backup

| ID | Step | Expected |
|---|---|---|
| BK-1 | Back up now | File in `/sdcard/Documents/PosFlow App` (`adb shell ls`) |
| BK-2 | Add 1 sale, then restore the backup from «النسخ المحفوظة على الجهاز» | Warning first; after restore the app works; write what happened to the extra sale |
| BK-3 | Share a backup file | Android share sheet opens |
| BK-4 | Change the backup folder (folder picker), back up again | File in the new folder; no repeated permission prompt on the 2nd backup |
| PT-1 | Print an invoice (no printer): «طباعة» | Clear message, no crash, no `window.print` dialog |

## 14. Settings, languages, UI

| ID | Step | Expected |
|---|---|---|
| UI-1 | Switch language EN, TR, then back to AR | No mojibake, no missing labels (raw keys like `pos.xxx`), RTL correct in AR |
| UI-2 | Dark mode on/off | All pages readable |
| UI-3 | Font size / display size of Android set to the largest | No overlapping text on POS, invoices, shifts |
| UI-4 | Status bar on every dialog and full-screen page | Content below the status bar |
| UI-5 | Android Back on every page | Goes back, never exits the app with unsaved data silently |
| UI-6 | App lock / PIN (if enabled in settings) | Locks after the set time; unlocks |
| UI-7 | Cashier A: «الدعم الفني», settings pages, users | Hidden |

## 15. Security / permissions by direct URL (cashier A logged in)

For each: type the hash route (`#/settings`, `#/reports`, `#/purchases`, `#/partners`, `#/dashboard`, `#/settings/users`).
Expected: redirected, nothing shown. Screenshot each. (Use `adb shell am start -a android.intent.action.VIEW -d ...` only if
the app accepts deep links; otherwise run the same with the §1B web build logged in as cashier A.)

## 16. Fuzz and stress (cashier B only — rule 8)

| ID | Step | Expected |
|---|---|---|
| F-1 | `adb shell monkey -p com.posflow.app --throttle 150 --pct-syskeys 0 -v 3000` | No crash (no "has stopped"); log `adb logcat -d *:E > fuzz1.txt`; list every JS error with "posflow" |
| F-2 | Repeat with seed `-s 42` and `-s 7` | Same |
| F-3 | After the monkey runs, as the owner: check invoices/drawer | Every invoice created has matching drawer rows; no negative stock; no invoice with total ≠ sum of items |
| F-4 | Random input in every numeric field: `-1`, `0`, `00.5`, `1e9`, `١٢٣` (Arabic digits), `12,5`, letters, 20-digit numbers | Refused or normalized; never NaN, Infinity or a crash |
| F-5 | Random text in name fields: 500 chars, emoji, `<script>`, quotes `' "`, SQL `'; drop table` | Saved as plain text or refused; layout intact |
| F-6 | 100 sales in a row by script (`adb shell input tap` loop on a product + pay) | All 100 invoices, numbers continuous, drawer = 100 × price |
| F-7 | Kill the app at random moments during F-6 (5 times) | No partial invoice; on reopen everything syncs once |
| F-8 | Memory: open every page 5 times in a row | No crash; `adb shell dumpsys meminfo com.posflow.app` before/after in the report |

---

## 17. Report

`REPORT_FINAL.md` + `shots/` + `ledger.csv` + `fuzz*.txt`:
1. Build (commit, version) and reset time.
2. Results table: `| ID | ✅/❌/لم يُختبر/لم تُلتقط | المتوقع | الذي ظهر فعلاً | وقت الجهاز | الصورة |`.
3. Ledger vs screen at the end of each section (both numbers).
4. Failures in detail: exact steps, exact message, screenshot.
5. Not tested and why.
Do not change any code, setting file or database row yourself.
