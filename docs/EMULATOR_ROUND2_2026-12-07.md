# PosFlow — Emulator round 2 (2026-12-07): evidence + the tests not done in round 1

> **For the testing agent (Antigravity / Gemini).** Continue on the **same emulator and the same owner TEST account** as
> round 1 (`REPORT_2026-12-07_EN.md`). **DO NOT reset, DO NOT reinstall, DO NOT clear app data** — Part E needs what is still
> stored on the emulator. Report in **Arabic**. Keep IDs, numbers and invoice numbers as they are.
> Cashier passwords (`z1`, `x1`) come from the owner separately — never write them into a file, a screenshot name or the report.
>
> **ملخص للمالك:** الجزء E يجمع أدلة لمعرفة هل عمليتا «بدون نت» من الجولة الأولى عالقتان في الطابور أم ضاعتا. بعده
> البنود التي لم تُختبر، مع طريقة مضمونة للقوائم المنسدلة، وقاعدة: لا «ok» بلا دليل ظاهر بعد إعادة فتح التطبيق.

---

## 0. Why round 1 must not repeat (read first)

Round 1 was checked against the server. These rows were marked ✅/«ok» but **left no trace on the server**:
N7.1–N7.3 (partner capital in TRY), N3.1 (×7 ledger rows), R2, R5, R6, R8, N9.2, the offline cash sale of N5.3 (18:48) and
the offline **120 TRY** expense of N1 round 2 (17:55). Also N10.2 was done by counting the drawer as 0 (it recorded a
**shortage** of 50 USD + 70.5 TRY) instead of «تصفير الصندوق», and N1.5 exchanged USD 10 → TRY 1 (the opposite direction).
So, new rules:

1. **No proof = no ✅ and no «ok».** A step counts only if, after it, you **kill and reopen the app with the network ON**
   (`adb shell am force-stop com.posflow.app`, reopen, wait 20 s) and the result is still on screen: the invoice with its
   number in «الفواتير», the expense in «المصاريف», the movement in the drawer's details, the partner's new number.
   Screenshot that proof: `shots2/<ID>_proof.png`. If it is not there → ❌ (or «متوقف عند: …»), never ✅.
2. **The ledger row is written only after the proof**, with the invoice number / the value you saw. Never log a step you
   only attempted.
3. **Read every field before confirming.** After typing, `uiautomator dump` and copy the field's real value into the report
   (`field=80`). Round 1 probably typed into a field that already had text (e.g. `50` + `80`, or `3` + `1`).
4. **Clearing a field before typing:** tap it, then `adb shell input keyevent KEYCODE_MOVE_END`, then 10×
   `adb shell input keyevent KEYCODE_DEL`, then `adb shell input text 80`. Dump and confirm the value.
5. **Dropdowns (the round-1 blocker).** Two kinds exist; try A, then B, then C, and say which one worked:
   - **A — native select** (a box with a small arrow; e.g. the currency in «تحويل عملة», the drawer's deposit currency): tap
     it; Android opens a dialog. Dump: the options are `android.widget.CheckedTextView` (or `TextView`) nodes with the
     option text (`TRY`, `English`…). Tap the centre of that node's bounds. Dump again and read the box's new text.
   - **B — app list** (a box that opens a list inside the page; e.g. customer in the credit sale, POS currency, language):
     tap the box, wait 1 s, dump; the options appear as nodes with their visible text (customer name, `TRY`, `English`).
     Tap one. If the list has a search field, type 2–3 letters first (`adb shell input text عم` may not work for Arabic —
     then type the phone number or scroll with `input swipe`).
   - **C — keyboard:** tap the box so it is focused, then `KEYCODE_DPAD_DOWN` until the wanted option, then
     `KEYCODE_ENTER`. Dump to confirm.
   - After any of them: **the box must show the new value** before you continue. Screenshot `shots2/<ID>_choice.png`.
6. **Switches** (tax, permissions): tap the switch itself (not its label), dump, read `checked="true"`, then press the
   section's «حفظ» and reopen the section to confirm it stayed on.
7. Tap a confirm button **once**, wait 3 s. Device time (`adb shell date +%H:%M:%S`) for every money step.
8. Copy every message word for word (dump right after the tap).

---

## E. Evidence first — before touching anything (network ON, logged in as owner)

Open the app and do **nothing else** until E is done. Each E row = screenshot(s); write what you see in the report.

| ID | What | Screenshot(s) |
|---|---|---|
| E1 | Header sync icon → the sync log / pending list. Scroll to the end. Write every item: type, amount, status, error text | `E1_sync_1.png`, `E1_sync_2.png`… |
| E2 | The «stuck / بانتظار المطابقة» list if it is a separate screen | `E2_stuck.png` |
| E3 | Read-only: in DevTools (CDP) run `JSON.stringify(Object.keys(localStorage).filter(k=>/sync|queue|pending/i.test(k)).map(k=>[k,localStorage.getItem(k)]))` and save the output to `E3_queue.json` (read only — do NOT change or delete anything) | `E3_queue.json` |
| E4 | «الفواتير»: the full list of today | `E4_invoices.png` |
| E5 | «المصاريف»: the full list of today (count the rows, write amounts) | `E5_expenses.png` |
| E6 | «المنتجات» → `منتج_مخزون` quantity | `E6_stock.png` |
| E7 | «الصندوق العام» → «التفاصيل» / «السجل الكامل»: every movement of today | `E7_drawer_1.png`… |
| E8 | «الشركاء» → `شريك1`: capital, profit balance, history | `E8_partner.png` |
| E9 | «الإعدادات» → «تحديث التطبيق» → «تشخيص» | `E9_diag.png` |

Expected on the server (Claude checked): invoices **00089** (refunded) and **00090** (20 USD) only; expenses 1500, 300,
400, 79.5, 100, 150 TRY; `منتج_مخزون` = 12; general drawer USD 100 / TRY 0; `شريك1` capital 0, profit balance 5.
**Anything the device shows beyond that (a sale of 3 USD, a 120 TRY expense, a capital deposit) = an operation the server
never got — write it in red in the report with its screenshot. That is the most important finding of this round.**

After E: wait 2 minutes with the network ON, open the sync log again (`E10_sync_after.png`). Did anything sync now?

---

## Starting state for the tests below (from the server)

General drawer **USD 100 / TRY 0**. `شريك1` 50% (whole store), capital 0, profit balance **5**. Stock: `منتج_مخزون` 12,
`منتج_رابح` 19, `منتج_خاسر` 20, `منتج_آجل` 10. TRY rate 10, tax OFF. A wrongly named product `من10` exists (ignore it).
If E shows other numbers, start from what the screen shows and write the starting numbers in the report.

Only the **change** of each number matters. Keep `ledger2.csv`
(`time,ID,actor,operation,amount,currency,drawer,invoice_no,proof_screenshot`).

---

## T. Tests not done in round 1

### T1 — Drawer currency guard, the two corrected steps (D-44)

| ID | Step | Expected |
|---|---|---|
| T1.1 | Purchases → new purchase invoice: supplier `مورد1`, **5 × منتج_مخزون at cost 2**, **credit (unpaid)** → finalize | `مورد1` owes **10 USD**; stock `منتج_مخزون` +5 |
| T1.2 | `مورد1` → pay **50 TRY** cash from the general drawer (drawer TRY 0) | **Refused (D-44)**: «رصيد TRY في الدرج لا يكفي: المتاح 0.00، المطلوب 50.00 — سجّل تحويل عملة أولاً (D-44)». Supplier still owes 10 |
| T1.3 | `مورد1` → pay **10 USD** cash | Accepted; supplier 0; drawer USD −10 |
| T1.4 | `شريك1` → profit withdrawal **30 TRY** cash (= 3 USD; his balance is 5) | **Refused (D-44)** (TRY 0). Partner still 5 |
| T1.5 | «تحويل عملة»: first box **USD**, «المبلغ الخارج» **10**; second box **TRY**, «المبلغ الداخل» **100**. Screenshot both boxes before confirming | Drawer USD −10, TRY **100** |
| T1.6 | Repeat T1.4 (30 TRY) | Accepted; partner **5 → 2**; drawer TRY 100 → **70** |

### T2 — Partner share changed after the sale (D-46, the step round 1 could not do)

| ID | Step | Expected change of `شريك1` |
|---|---|---|
| T2.1 | Cash sale **2 × منتج_رابح** (profit 20). Write the invoice number | **+10** |
| T2.2 | Edit `شريك1` share → clear the field (rule 4) → **80** → dump shows `80` → save → reopen | Shows 80% |
| T2.3 | Partial refund **1 × منتج_رابح** of the T2.1 invoice | **−5** (his 50% at the sale, NOT −8) |
| T2.4 | Edit the share back to **50** → save → reopen | Shows 50% |
| T2.5 | Round 2: cash sale **3 × منتج_خاسر + 1 × منتج_رابح** (profit 1) → partial refund 1 خاسر → partial refund the رابح → refund the remaining 2 خاسر | **+0.5**, **+1.5**, **−5**, **+3** (ends at 0 for this invoice) |

### T3 — Credit sale with a down payment (KD-12)

| ID | Step | Expected |
|---|---|---|
| T3.1 | POS → `منتج_آجل` ×1 (100) → credit/«آجل» → customer `عميل1` (rule 5) → down payment **20 USD** cash → confirm. Write the invoice number | Debt **80**; drawer USD **+20**, ONE movement «دفعة أولى على بيع آجل»; `شريك1` profit balance **+4**, pending **+16** |
| T3.2 | «الديون» → `عميل1` → pay **30 USD** cash | Debt 50; drawer +30; partner **+6**, pending 10 |
| T3.3 | Write off the remaining **50** | Debt 0; partner pending 0 and his balance changes by **−15** (his result for this invoice −5) |

If the customer box will not open with A, B or C: screenshot it, write which you tried, and go on.

### T4 — Cash needs a drawer; maintenance (D-42, D-40, D-41) — needs the cashier passwords

| ID | Step | Expected |
|---|---|---|
| T4.1 | Log in as `z1` (shift required), no shift open. Cash sale 1 × منتج_مخزون | **Refused** (asks for a shift); no invoice |
| T4.2 | `z1`, no shift: maintenance invoice cash 15, parts cost 5 | **Refused** |
| T4.3 | `z1` opens a shift (opening USD 20). Maintenance cash **15**, parts **5** | Saved once; shift USD +15; `شريك1` **+5** |
| T4.4 | `z1` maintenance on credit to `عميل1` 25, parts 10 | Debt +25; no drawer movement; partner pending **+7.5** |
| T4.5 | `z1` closes the shift with a perfect count. Log out | Shift in «سجل الورديات» |
| T4.6 | Log in as `x1` (no shift required). Cash sale 1 × منتج_مخزون | Accepted; general drawer USD **+3** |
| T4.7 | `x1` tries to change a product price | Refused / not possible (write which) |

If you do not have the passwords: «متوقف عند: لا توجد كلمة سر» for T4 only.

### T5 — Stock (W-3)

| ID | Step | Expected |
|---|---|---|
| T5.1 | Edit `منتج_مخزون` quantity → clear → **-3** → save | Refused or the field keeps no minus; after kill+reopen the stock is still ≥ 0. Write what the screen did |
| T5.2 | Set quantity to **20** → save → kill+reopen | 20 |
| T5.3 | Airplane ON → cash sale **1 × منتج_مخزون** → write the time → airplane OFF → wait 60 s → sync log → kill+reopen → «الفواتير» | The sale is in «الفواتير» **with an invoice number**, stock **19**. If it is not there after 2 minutes: ❌ + screenshots of the sync log (this is what we suspect from round 1) |
| T5.4 | Restock: open `منتج_مخزون` (its card or its edit screen; look for «تزويد» / «إعادة التزويد» / «إضافة كمية») +5 | 24. If not found: list the buttons you saw on the card and in the edit screen |

### T6 — Partners and prices through the server (W-6)

| ID | Step | Expected |
|---|---|---|
| T6.1 | New partner `شريك2`, share **10**, capital 0 → save; edit its phone → save; kill+reopen | `شريك2` once, phone saved |
| T6.2 | Delete `شريك2` | Deleted |
| T6.3 | Try to delete `شريك1` | **Refused** (has a balance); write the message |
| T6.4 | Airplane ON → new partner `شريك3` share 5 → airplane OFF → wait → kill+reopen | `شريك3` exactly once; sync log clean |
| T6.5 | `منتج_مخزون` cost 2 → **2.5**, price 3 → **3.75** → save → kill+reopen | 2.5 / 3.75 |

### T7 — Partner capital in TRY (D-39/D-40) — redo, it never reached the server

| ID | Step | Expected |
|---|---|---|
| T7.1 | `شريك1` → capital deposit **1000 TRY** (choose TRY with rule 5) → kill+reopen | Capital **100 USD** equivalent; drawer TRY **+1000** (shown in the drawer's details) |
| T7.2 | Capital withdrawal **500 TRY** | Valued **50 USD**; drawer TRY −500 |
| T7.3 | Capital withdrawal **TRY = drawer TRY + 100** | **Refused (D-44)** |

### T8 — Refund rule + reports (D-38, ACC-08, ACC-09)

| ID | Step | Expected |
|---|---|---|
| T8.1 | Cash sale **3 × منتج_مخزون**; partial refund **1**; then «استرداد كامل» | Message «هذه الفاتورة مُسترجعة جزئياً سابقاً؛ سيتم استرجاع العناصر المتبقية فيها فقط»; only 2 refunded |
| T8.2 | Purchase `مورد1` **10 × منتج_مخزون at cost 4** (credit) → then return **5** to the supplier | Reports → profits / daily closing: an inventory valuation adjustment line — write its value |
| T8.3 | Dashboard → a recent invoice → «حذف» | Opens the full-refund screen; press «إلغاء» |

### T9 — Tax (W-17)

| ID | Step | Expected |
|---|---|---|
| T9.1 | Settings → currencies and tax → tax switch ON (rule 6), **10%**, **prices include tax** → save → reopen | Stays ON, 10%, inclusive |
| T9.2 | New product `منتج_ضريبة` cost 5 price **11** stock 10 | Saved |
| T9.3 | Cash sale **2 × منتج_ضريبة** → partial refund **1** → Reports → sales/profits of today, this invoice | Revenue **10** (net of tax), profit **5** |
| T9.4 | Tax OFF → save → reopen | OFF |
| T9.5 | Cash sale **2 × منتج_خاسر** → partial refund **1** | Profit of this invoice **−3** |

### T10 — Offline adds + zeroing done the right way

| ID | Step | Expected |
|---|---|---|
| T10.1 | Airplane ON: add supplier `مورد2`; a recurring expense; a purchase invoice `مورد2` 2 × منتج_رابح at 10 credit. Airplane OFF, wait, kill+reopen | All three once; stock `منتج_رابح` +2 |
| T10.2 | «الصندوق العام» → «عدّ الصندوق» → press «تعبئة بالمبالغ المتوقعة» (counts = expected, **no** shortage) → save. Then «تصفير الصندوق» → «تصفير الآن» | Count: «مطابقة تامّة ✓». Zero: «صُفّر الصندوق», every currency 0, and **no new shortage row** in the details |

### T11 — Offline batch: everything syncs, oldest first (the queue sends oldest → newest)

The steps below depend on each other, so a wrong order shows up as a refusal: the expense needs the exchange first (D-44),
the refund needs the sale first. Owner, **no shift open** (general drawer). Write the device time of **every** step.

| ID | Step (all with airplane ON) | Expected on the device |
|---|---|---|
| T11.0 | Write the general drawer per currency (start). Airplane ON | — |
| T11.1 | «تحويل عملة» USD **10** → TRY **100** | «سُجّل التحويل وسيُرفع عند عودة الاتصال» |
| T11.2 | Cash expense **80 TRY** | Accepted locally |
| T11.3 | Cash sale **1 × منتج_رابح** (20 USD) | Accepted locally (write the invoice number if shown) |
| T11.4 | Partial refund of that sale (1 unit) — if the app does not allow refunding an unsynced sale offline, write the exact message and skip | Accepted locally, or the message |
| T11.5 | Cash expense **5 USD** | Accepted locally |
| T11.6 | Sync log: screenshot the pending list **before** going online (`T11_pending.png`) — it must list all the steps above | 4–5 pending items |
| T11.7 | Airplane OFF. Screenshot the sync log every 10 s for 1 minute (`T11_sync_1.png`, `_2`…) | Items leave the list **in the order they were made** (exchange first). None parked, none failed |
| T11.8 | Kill + reopen. Drawer details, expenses, invoices | Drawer TRY **+20** (100 − 80), USD **−10 −5 +20 −20** (−15 if T11.4 ran, +5 if it was skipped); the sale (and refund) in «الفواتير»; both expenses in «المصاريف»; each exactly once |

Claude then checks on the server that the times are in the same order as your steps. Round 2 of T11: the same with
exchange USD 3 → TRY 30 and expense **30 TRY** (exactly the exchanged amount).

### R — Re-confirm once (round 1 could not)

| ID | Step | Expected |
|---|---|---|
| R1 | «إيداع» 100 USD → cash sale 1 × منتج_رابح (USD) | Drawer +100, +20; invoice in the list |
| R2 | POS currency → **TRY** (rule 5) → cash sale 1 × منتج_رابح | Drawer TRY **+200**; invoice 20 USD |
| R3 | Full refund of the R2 invoice | Drawer TRY −200; stock back |
| R4 | Expense **5 USD** → reverse it («تأكيد الاسترداد والتراجع») | Drawer −5 then +5 |
| R5 | Kill+reopen; sync log | Clean |

### L — Language (round 1 could not switch)

| ID | Step | Expected |
|---|---|---|
| L0 | Find the language control: «الإعدادات» (top of the page or «عام») — also try the login screen's language box (log out → login screen → language → English → log in) | Write where you found it and which method (rule 5) worked |
| L1 | In English, screenshot every page: dashboard, POS, products, invoices, customers, debts, expenses, purchases, suppliers, partners, cash shifts (3 tabs + general drawer + «تحويل عملة»), reports (each tab), settings (each section), sync log | Layout **LTR**: menu on the left, text left-aligned |
| L2 | List every text still in Arabic (exact text + page) | List (some new cashbox texts are expected to be Arabic) |
| L3 | List overlaps: buttons on top of each other, cut text, horizontal scroll, numbers reversed, dialog footer off screen | List + screenshots |
| L4 | One cash sale in English | Same amounts as in Arabic |
| L5 | Back to العربية | Whole layout **RTL** again |

---

## Report (Arabic) — what Claude needs back

1. `REPORT2_2026-12-07.md` with: E1–E10 findings first (what the device has that the server should have), then one table per
   section `ID | ما فعلته | قيمة الحقل قبل التأكيد | المتوقع | الظاهر بعد إعادة الفتح | النتيجة | الصورة`.
2. Messages word for word.
3. **All invoice numbers + device times.**
4. `ledger2.csv` (only steps with proof) and `E3_queue.json`.
5. The `shots2/` folder: every `_choice`, `_before`, `_proof` screenshot, all E screenshots, all L screenshots.
6. A list «ما لم يُنفَّذ ولماذا» with the method tried (A/B/C) for every dropdown that failed.
