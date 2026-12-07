# PosFlow — Emulator test round, week of 2026-12-01 → 2026-12-07

> **For the testing agent (Antigravity / Gemini).** Same emulator and tools as the earlier rounds
> (`FULL_EMULATOR_TEST_PLAN.md`, `ROUND5_FINAL_PLAN.md`). Report in **Arabic**; keep IDs, numbers, file names and invoice
> numbers exactly as they are. UI labels are quoted «…»; if a label on screen differs, use the closest one and write the
> exact label you saw. You test on the **live database** with the owner's **TEST** accounts only (owner + cashier A `z1`
> + cashier B `x1`). Never type a password into this file or the report.
>
> **ملخص للمالك:** هذا الملف يختبر كل تعديلات الأسبوع. الجديد الذي لم يُختبر على جهاز (القسم N) يُنفَّذ 3 جولات بأرقام
> مختلفة، والقديم المختبَر سابقاً (القسم R) جولة واحدة للتأكيد. بعده اختبار اللغة الإنجليزية (RTL/LTR). كل خطوة فيها
> «المتوقع» برقم محدد حتى يظهر من التقرير إن كان الفحص صحيحاً.

---

## 0. Rules (read twice, they decide whether your result is valid)

1. **Real touch only:** `adb shell input tap/text/swipe/keyevent`. JavaScript/CDP may only READ. Find things by **visible
   text**: `adb shell uiautomator dump /sdcard/ui.xml && adb pull /sdcard/ui.xml`, take the node's `bounds`, tap its centre.
2. **Before every «حفظ» / «تأكيد»:** dump the UI and check every field shows what you typed (amount, **currency**, name,
   chosen item, switches). Screenshot `shots/<ID>_before.png`. After: `shots/<ID>_after.png`.
3. **Tap once, wait 3 s.** Never tap a confirm button twice (an earlier round created a duplicate this way).
4. **Every money step:** device time (`adb shell date +%H:%M:%S`) + one row in `ledger.csv`:
   `time,ID,actor,operation,amount,currency,drawer(general|shift-of-X),invoice_no,result(ok|refused)`.
5. **Copy every error/refusal message word for word** (dump the UI right after the tap; a toast lasts ~4 s). A message you
   did not capture = «لم تُلتقط الرسالة» — never ✅ and never ❌ — and describe what the screen did instead.
6. **Each row ends with exactly one of:** ✅ / ❌ / «متوقف عند: …». A ❌ must show **expected vs. shown** numbers. Before
   writing ❌, re-check you did every sub-step (currency chooser, the right drawer, the right account); if unsure, repeat
   once and say «أُعيد مرة».
7. **Time box 10 minutes per row.** Stuck = write the exact screen and the label you could not find, screenshot, move on.
8. Never edit code, settings files or the database to make a test pass. Never use «تصفير» except in step A2.
9. **Offline** = `adb shell cmd connectivity airplane-mode enable` (back: `disable`). After going online wait 30 s, then
   open the sync log (sync icon in the header) and screenshot it.
10. Numbers: USD shows with `$`; TRY with its symbol or «TRY». 1 USD = **10 TRY** for this whole round (set in A4).

---

## A. Fresh install + reset (mandatory, in this order)

| ID | Step | Expected |
|---|---|---|
| A1 | `adb uninstall com.posflow.app`. Install the newest APK: **`PosFlow-v1.5.303.apk`** (Telegram channel «Posflowapp», or GitHub Actions artifact `PosFlow-v1.5.303` of `main`). If you build it yourself: `git pull` on `main`, commit **`acd58a55`** or newer, and write `git log -1 --oneline`. `adb install PosFlow-v1.5.303.apk` | Installs; app opens on the login screen |
| A1b | Log in as owner. «الإعدادات» → «تحديث التطبيق» → «تشخيص» (screenshot) | Shows installed `v1.5.303`; the web part (الواجهة) is `1.5.302-w46` **or** the built-in `1.5.303` — both are the same code (`d305de31`). Anything older than `w46` = ❌ |
| A2 | «الإعدادات» → data management → «تصفير البيانات» → reason (mandatory) `اختبار 2026-12-07` → password → «تأكيد التصفير». Write the device time | «تم تصفير جميع البيانات بنجاح». If the app signs you out, log in again |
| A3 | Kill + reopen (`adb shell am force-stop com.posflow.app`). Check: products, customers, invoices, debts, expenses, partners, suppliers lists; «الورديات» → «الصندوق العام»; the sync log | **All empty**; general drawer 0, no currency lines; no open shift; sync log has **no** failed/stuck item. Anything left = ❌ (list what) |
| A4 | Settings → currencies: enable **TRY**, rate **10** (1 USD = 10 TRY) → save. Keep tax **OFF** for now | Saved |
| A5 | Products (all USD): `منتج_خاسر` cost 8 price 5 stock 20 category `فئة1`; `منتج_رابح` cost 10 price 20 stock 20 category `فئة1`; `منتج_آجل` cost 60 price 100 stock 10; `منتج_مخزون` cost 2 price 3 stock 10 | 4 products saved with exactly these values (open each and check) |
| A6 | Customer `عميل1` (credit limit 500 if asked); supplier `مورد1` | Saved |
| A7 | Partners → new partner `شريك1`, share **50%** of the **whole store / all categories** (general), starting capital 0 | Saved; balance 0 |
| A8 | Users: cashier A `z1` → «إلزام فتح وردية» ON, expenses ON, refund ON → «حفظ»; cashier B `x1` → «إلزام فتح وردية» OFF → «حفظ». Reopen both dialogs | Switches persisted |
| A9 | «الصندوق العام» → «إيداع» **200 USD**; «إيداع» again, currency chooser → **TRY** (screenshot the chooser), **1000** → save | General drawer: USD 200, TRY 1000 |

Ledger checkpoint after A: general USD 200 / TRY 1000.

---

## N. New this week, NOT tested on a device yet — 3 rounds each

Run **round 1** of every N block in order, then round 2, then round 3 (the round tables give the numbers). Keep the
ledger running; after each N block write the general drawer per currency **expected (from ledger) vs shown**.

### N1 — A currency in the drawer can never go below zero (D-44, migration `20261207120000`) — owner, NO shift open

Message expected on every refusal (server or app; number format may be `1000.00` or `1,000.00`):
`رصيد TRY في الدرج لا يكفي: المتاح <available>، المطلوب <requested> — سجّل تحويل عملة أولاً (D-44)`

| ID | Step (round 1) | Expected |
|---|---|---|
| N1.1 | Expenses → new cash expense **1500 TRY** (currency chooser on TRY) paid from the general drawer | **Refused**, message with available 1000, requested 1500. Drawer unchanged (USD 200 / TRY 1000). Expense list: nothing new |
| N1.2 | «الصندوق العام» → «تحويل عملة» → first row USD **50** («المبلغ الخارج»), second row TRY **500** («المبلغ الداخل») → «تأكيد التحويل» | «تم تسجيل التحويل». Drawer USD 150 / TRY 1500 |
| N1.3 | Repeat N1.1 (1500 TRY expense) | **Accepted**. Drawer USD 150 / TRY 0 |
| N1.4 | Cash expense **1 TRY** | **Refused**, available 0, requested 1 |
| N1.5 | «تحويل عملة» TRY **10** → USD **1** | **Refused** with the same (D-44) message (TRY 0) |
| N1.6 | Supplier `مورد1` → pay **200 TRY** cash from the drawer | **Refused** (D-44). Supplier balance unchanged |
| N1.7 | Partner `شريك1` → withdrawal **100 TRY** cash | **Refused** (D-44) (if it is refused for another reason, e.g. «لا رصيد للشريك», write that exact message — that is also valid, say which) |
| N1.8 | «عدّ الصندوق» → USD counted **140** (expected 150), TRY 0 → save | **Accepted** (a count is never blocked): shortage 10 USD recorded; drawer USD 140 / TRY 0 |
| N1.9 | **Offline queue parking:** airplane ON. Cash expense **300 TRY** from the general drawer | App accepts it locally (the general drawer is checked by the server only — known limit) |
| N1.10 | Airplane OFF, wait 30 s, open the sync log | The expense is **parked**, label «بانتظار المطابقة اليدوية (رصيد العملة في الدرج لا يكفي — سجّل تحويل عملة ثم أعد المحاولة)». It is NOT retried in a loop and NOT deleted. Drawer still TRY 0 |
| N1.11 | «تحويل عملة» USD **40** → TRY **400**. Then in the sync log retry the parked expense | Exchange: USD 100 / TRY 400. Retried expense **posted**: TRY 100. Sync log clean. Expense appears **once** |

Rounds 2 and 3 (same steps, these numbers; start from the drawer you have, write the start balance first):

| Round | N1.1 refused amount | N1.2 exchange | N1.3 accepted | N1.9 offline expense | N1.11 exchange |
|---|---|---|---|---|---|
| 2 | TRY = current TRY + 250 | USD 30 → TRY 300 | exactly the current TRY (drawer → TRY 0) | 120 TRY | USD 15 → TRY 150 (→ TRY 30) |
| 3 | TRY = current TRY + 1 | USD 5 → TRY 50 | current TRY − 0.5 (→ TRY 0.5) | 75.5 TRY | USD 10 → TRY 100 (→ TRY 25) |

**N1-S — the same inside a shift (owner opens his own shift)**

| ID | Step | Expected |
|---|---|---|
| N1.S1 | «الورديات» → open a shift for the owner, opening **USD 50**, TRY 0 | Shift open with USD 50 (if the app takes the opening from the general drawer, the general drawer shows USD −50 — write which) |
| N1.S2 | Airplane ON. Cash expense **100 TRY** (from the shift) | **Refused immediately on the device** with the (D-44) message, available 0 — nothing queued |
| N1.S3 | Still offline: shift screen → «تحويل عملة» USD **20** → TRY **200** | «سُجّل التحويل وسيُرفع عند عودة الاتصال»; shift shows USD 30 / TRY 200 |
| N1.S4 | Still offline: cash expense **150 TRY** | Accepted locally; shift TRY 50 |
| N1.S5 | Airplane OFF, wait 30 s, sync log | Both items synced, nothing parked. Shift USD 30 / TRY 50 |
| N1.S6 | Close the shift, count USD 30, TRY 50 | **Perfect match** in both currencies (no fake TRY surplus, no USD shortage) |

Rounds 2/3 of N1-S: opening USD 80 / USD 35; exchange 40→400 / 10→100; offline expense 399.99 / 100; close count must match.

### N2 — A partner's share follows the invoice's FINAL profit after refunds (D-46, Q-10, migration `20261207110000`)

Open `شريك1` before each step and write his **profit balance** (confirmed) and total profit. Only the **change** matters.
Have a shift or the general drawer with enough USD (cash refunds need USD in the drawer — D-44).

| ID | Step (round 1) | Expected change of `شريك1` |
|---|---|---|
| N2.1 | Cash sale: **2 × منتج_خاسر + 1 × منتج_رابح** = 30 USD (profit 2×(5−8) + (20−10) = **4**). Write the invoice number | **+2** |
| N2.2 | Invoices → this invoice → partial refund **1 × منتج_خاسر** (profit becomes 7) | **+1.5** (partner now 3.5 for this invoice) |
| N2.3 | Partial refund **1 × منتج_رابح** (profit becomes −3) | **−5** (partner now **−1.5** for this invoice; before the fix he stopped at 0 = ❌ if you see −3.5 change) |
| N2.4 | Refund the last **1 × منتج_خاسر** (or «استرداد كامل»; if the app says «هذه الفاتورة مُسترجعة جزئياً سابقاً؛ سيتم استرجاع العناصر المتبقية فيها فقط», copy it) | **+1.5** → partner back to exactly **0** for this invoice. Drawer: +30 −5 −20 −5 = 0 net |
| N2.5 | **Share changed after the sale:** cash sale **2 × منتج_رابح** (profit 20) | **+10** |
| N2.6 | Edit `شريك1` share to **80%** → save | Saved |
| N2.7 | Partial refund **1 × منتج_رابح** of the N2.5 invoice | **−5** (his sale-time 50%, NOT −8) |
| N2.8 | Edit share back to **50%** | Saved |

Round 2: N2.1 with **3 × منتج_خاسر + 1 × منتج_رابح** (profit 1, partner +0.5); refund 1 خاسر (profit 4, +1.5); refund the رابح
(profit −6, **−5**, partner −3); refund 2 خاسر (profit 0, **+3**, back to 0). Round 3: **1 × منتج_خاسر + 2 × منتج_رابح**
(profit 17, +8.5); refund 1 رابح (profit 7, −5); refund 1 رابح (profit −3, −5, partner −1.5); refund the خاسر (0, +1.5).

### N3 — Down payment of a credit sale confirms its share of partner profit (KD-12, migration `20261207090000`)

| ID | Step (round 1) | Expected |
|---|---|---|
| N3.1 | Credit sale **1 × منتج_آجل** (100, profit 40) to `عميل1` with **down payment 20 USD cash**. Write invoice no. | Debt 80. Drawer USD +20, **one** movement (note «دفعة أولى على بيع آجل»). `شريك1`: confirmed **+4**, pending **+16** |
| N3.2 | Debts → `عميل1` → pay **30 USD** cash | Debt 50; drawer +30; partner confirmed **+6** (10 for this invoice), pending 10 |
| N3.3 | Write off the rest (50) of this debt | Debt 0, invoice written off. Partner: pending 0; result for this invoice **−5** = 50% × (50 collected − 60 cost); i.e. confirmed changes by **−15** in this step |

Round 2: down payment **0** (pure credit) → confirmed +0, pending +20; pay 100 → confirmed +20, pending 0 (no write-off).
Round 3: down payment **50** → confirmed +10, pending +10; pay 10 → +2; write off 40 → partner for the invoice = 50% × (60 − 60) = **0** (step change −12).

### N4 — Cash needs a drawer; maintenance invoice is one server operation (D-42, D-40(2), D-41)

| ID | Step | Expected |
|---|---|---|
| N4.1 | Log in as cashier A `z1` (shift required), **no shift open**. Try a cash sale of 1 × منتج_مخزون | **Refused** (asks to open a shift). Write the message. No invoice |
| N4.2 | Same, try a **maintenance** invoice, cash 15 (parts cost 5) | **Refused** the same way |
| N4.3 | `z1` opens a shift (opening USD 20). Maintenance invoice cash **15**, parts cost **5** | Invoice saved once (type maintenance); shift USD +15 (one movement); `شريك1` **+5** (50% of 10) |
| N4.4 | `z1` maintenance invoice on **credit** to `عميل1` 25, parts 10 | Debt +25; no drawer movement; partner pending +7.5 |
| N4.5 | Log in as cashier B `x1` (no shift required), no shift. Cash sale 1 × منتج_مخزون | **Accepted**, money goes to the **general drawer** (USD +3) |
| N4.6 | `x1` digital/card sale 1 × منتج_مخزون (if a digital method exists) | Accepted; **no** drawer movement |

Rounds 2/3: repeat N4.3/N4.4 with (cash 40, parts 12 → partner +14; credit 9, parts 9 → partner +0) and (cash 7.5, parts 7.5 → partner +0; credit 60, parts 20 → pending +20).

### N5 — Stock changes only through the server (W-3, `adjust_stock_atomic`)

| ID | Step | Expected |
|---|---|---|
| N5.1 | Owner: edit `منتج_مخزون` quantity to **15** → save; reopen | 15 |
| N5.2 | Edit quantity to **−3** | Refused or field rejects it; stock stays ≥ 0 (write what happened) |
| N5.3 | Airplane ON: edit quantity to **12**; sell 1 × منتج_مخزون (cash); airplane OFF, wait, reopen product | Final **11**, no duplicate, sync log clean |
| N5.4 | Quick restock («تزويد») +5 | 16 |

Rounds 2/3: set 30 → offline set 25 + sell 2 → 23; set 0 (then it goes to the archive) → restore with restock 4 → 4.

### N6 — Partners and product prices only through server functions (W-6, D-43, D-41)

| ID | Step | Expected |
|---|---|---|
| N6.1 | New partner `شريك2`, share 10%, capital 0 → save. Edit its phone → save. Reopen | Both saved, no duplicate partner |
| N6.2 | Delete `شريك2` (no money) | Deleted |
| N6.3 | Try to delete `شريك1` (has profit balance) | **Refused** (write the message); partner still there |
| N6.4 | Airplane ON: new partner `شريك3` 5%; airplane OFF; wait; reopen partners | `شريك3` exists **once**; sync log clean |
| N6.5 | Edit `منتج_مخزون` cost **2 → 2.5**, price **3 → 3.75** → save; reopen | Saved exactly (2.5 / 3.75) |
| N6.6 | As cashier B `x1` (without product permission) try to change a price | Refused or not possible (write which) |

Rounds 2/3: different names; delete `شريك3` with no money (allowed); prices 2.5→2.12345678 (shows rounded, saved) and back to 2.

### N7 — Partner capital in a foreign currency (D-39, D-40)

| ID | Step | Expected |
|---|---|---|
| N7.1 | `شريك1` → capital deposit **1000 TRY** (rate 10) into the general drawer | Capital +100 USD equivalent; drawer TRY +1000 |
| N7.2 | Capital withdrawal **500 TRY** | Valued **50 USD** (the deposit's rate); drawer TRY −500 |
| N7.3 | Capital withdrawal **600 TRY** when the drawer holds less than 600 TRY (do an expense first if needed) | **Refused (D-44)** |

### N8 — Refund rules (D-38) and reports (ACC-08, ACC-09)

| ID | Step | Expected |
|---|---|---|
| N8.1 | Cash sale 3 × منتج_مخزون; partial refund 1; then press «استرداد كامل» | Message «هذه الفاتورة مُسترجعة جزئياً سابقاً؛ سيتم استرجاع العناصر المتبقية فيها فقط»; only the 2 remaining are refunded; drawer −(1+2) × price, never more |
| N8.2 | Reports → returns | The partial refund of N8.1 appears as its own row with its amount on today; no zero row |
| N8.3 | Purchase invoice `مورد1`: 10 × منتج_مخزون at cost **4** (credit). Then return 5 to the supplier | Reports → profits / daily closing show an «inventory valuation adjustment» line (write its value) |
| N8.4 | Dashboard → a recent invoice → «حذف» | Opens the full-refund screen of that invoice (not a silent delete). Cancel it |

### N9 — Tax-inclusive partial refund keeps revenue net of tax (W-17, migration `20261207100000`) — do this LAST in N

| ID | Step | Expected |
|---|---|---|
| N9.1 | Settings → tax **10%, prices include tax** → save. New product `منتج_ضريبة` cost 5 price **11** stock 10 | Saved |
| N9.2 | Cash sale **2 × منتج_ضريبة** (22 incl. tax; net revenue 20; profit 10). Then partial refund **1** | Reports → sales/profits for today, this invoice: revenue **10** (net), profit **5**. Revenue 9 or 11 = ❌ |
| N9.3 | Settings → tax **OFF** → save | Saved |
| N9.4 | (tax OFF) Cash sale **2 × منتج_خاسر**, partial refund **1** | Profit for this invoice **−3** (it was stuck at −6 before) |

Rounds 2/3 of N9: sell 3 refund 2 (revenue 10, profit 5); sell 5 refund 1 (revenue 40, profit 20).

### N10 — Offline adds and zeroing the general drawer

| ID | Step | Expected |
|---|---|---|
| N10.1 | Airplane ON: add supplier `مورد2`, a recurring expense, a purchase invoice (`مورد2`, 2 × منتج_رابح at 10, credit). Airplane OFF | All three exist **once**; stock of منتج_رابح +2; sync log clean |
| N10.2 | «الصندوق العام» → «عدّ الصندوق» (match) → «تصفير الصندوق» → «تصفير الآن» | «صُفّر الصندوق»; every currency 0; «السجل الكامل» still shows the old movements |

---

## R. Tested before — run ONCE to confirm nothing broke

| ID | Step | Expected |
|---|---|---|
| R1 | Deposit 100 USD to the general drawer; cash sale 1 × منتج_رابح in USD | Drawer +100, +20 |
| R2 | POS currency **TRY**, cash sale 1 × منتج_رابح paid in TRY | TRY +200 in the drawer; invoice 20 USD |
| R3 | Credit sale 1 × منتج_رابح to `عميل1`, then «تفاصيل الدين» and pay it | Amounts in `$`; debt 0 after payment; drawer +20 once |
| R4 | Purchase `مورد1` 5 × منتج_مخزون at 2 credit; pay 6 USD; return 1 | Stock +4; supplier balance 2 |
| R5 | Full refund of a cash sale | Stock back; drawer − total; partner share reverted |
| R6 | Expense 5 USD cash, then reverse it («تأكيد الاسترداد والتراجع») | Drawer −5 then +5 |
| R7 | Cashier A: reports hidden; cashier A opens/closes a shift with a perfect count | Correct; shift in «سجل الورديات» |
| R8 | Kill + reopen; sync log | Clean |

After R: write the **final** general drawer per currency expected (ledger) vs shown, and `شريك1` balance expected vs shown.

---

## L. Language and direction (after all accounting tests)

| ID | Step | Expected |
|---|---|---|
| L1 | Settings → language → **English**. Screenshot every page: dashboard, POS, products, invoices, customers, debts, expenses, purchases, suppliers, partners, cash shifts (all 3 tabs + general drawer screens and dialogs), reports (each tab), settings (each section), sync log, update screen | Whole layout **LTR**: menu on the **left**, text left-aligned, back arrows point left, icons beside text on the correct side |
| L2 | On each screen, list any text still in Arabic (exact text + screen) | Ideally none on the main labels. Known: a few new texts (e.g. some cashbox and D-44 messages) may still be Arabic — list them, do not mark the whole page ❌ |
| L3 | Look for overlap: buttons on top of each other, cut text, horizontal scrolling, numbers reversed (e.g. `$ 10.50` vs `10.50 $`), a dialog footer off screen | List each with a screenshot |
| L4 | Do one cash sale and one expense in English | Works; amounts identical to Arabic mode |
| L5 | Back to **العربية** | Whole layout **RTL** again: menu on the right; nothing stays LTR |

---

## Report (Arabic) — format

1. Header: APK version + web bundle (A1b), commit if built, emulator model + Android + WebView version, start/end time.
2. One table per section: `ID | الجولة | ما فعلته | المتوقع | الظاهر | النتيجة (✅/❌/متوقف عند)` + screenshot names.
3. All messages **verbatim**, with the step ID.
4. `ledger.csv` + the drawer checkpoints (expected vs shown per currency) and `شريك1` checkpoints.
5. **All invoice numbers and device times** of N1–N9 (Claude checks them against the server read-only).
6. A list «ما لم يُنفَّذ ولماذا».
