# PosFlow — Emulator round 5: check the round-4 fixes, then finish what round 4 left undone

> **For the testing agent (Antigravity).** Report in **Arabic**. Keep IDs, numbers, invoice numbers and times exactly as they are.
> Run everything on the emulator you are already using. Only the app is replaced (step zero).
> **Cashier passwords:** the cashiers `z1` and `x1` use the **same password as the owner's account**. The owner gives it to you.
> Never write a password into a file, a data file or the report.
>
> **ملخص للمالك:** هالجولة تكمّل الجولة 4، وفيها شي ثلاث أقسام:
> 1. **يتأكد من التصليحات الجديدة:**
>    - الأزرار ما عاد يغطيها البار السفلي.
>    - علامة `$` بالشركاء ما عاد تطلع مكررة.
>    - زر الرجوع ما عاد ينبلع بعد إغلاق السلة.
>    - «تطبيق الآن» بالتحديث المباشر ما عاد يختفي.
> 2. **يعيد كل البنود اللي ما انعملت أو انعملت غلط:**
>    - بالجولة 4 كان يعبّي الحقول بجافاسكربت، والتطبيق ما كان يستلم القيمة.
>    - هالمرة ممنوع منعاً باتاً، وكل قيمة لازم تنقرأ من الشاشة قبل التأكيد.
> 3. **يصحّح بندين كانت خطتي غلط فيهم:**
>    - التزويد السريع.
>    - الصيانة.
>
> **للمالك:** التصليحات منشورة كتحديث مباشر **`1.5.310-w66`** (قناة مستقر). ما في APK جديد: بيثبّت 1.5.310 وبياخد w66 من التحديث المباشر.
> آخر نسخة منشورة هلأ **`1.5.310-w67`** (فيها كمان تصليح عرض الصفحات). بند B4 (التحديث المباشر) بيحتاج نسخة أحدث من اللي عليها الجهاز (w68): انشرها لما يخلّص A وB1–B3.

---

## ⚠️ STEP ZERO — the build that carries the round-4 fixes, on a clean install

- **Get the APK:**
  - Download the **newest** `PosFlow-v*.apk` from GitHub → `almhtrf111312/posflowapp` → Releases → «latest», or from the Telegram channel «Posflowapp».
  - It must be **1.5.310 or newer**. Write its number.
- **Install from scratch:** run `adb uninstall com.posflow.app`, then `adb install <apk>`.
- **Boot:** cold boot with `emulator -avd <name> -no-snapshot-load`. Never load or save an emulator snapshot during the round.
- **A2 is a gate (see below).** If the version is not right, STOP and report.

## 1. Rules (read twice; rule 4 is the reason round 4 failed)

1. **Proof = the data after a restart.**
   - After every money step:
     1. Run `adb shell am force-stop com.posflow.app`.
     2. Reopen the app with the network ON and wait 20 s.
     3. Go to the place where the result must appear.
     4. Read the screen into `SCREENS_DATA.md` as `<ID>_proof`.
   - If the result is not there, mark ❌ or «متوقف عند: …». No proof means no ✅.
2. **Screens as TEXT, not pictures.**
   - **Dump the screen:** run `adb shell uiautomator dump /sdcard/ui.xml`, then `adb exec-out cat /sdcard/ui.xml`. If it says «could not get idle state», repeat after 1 s.
   - **What to copy, from top to bottom:**
     - every non-empty `text` and `content-desc`;
     - for an `EditText`, its value, or «فارغ» if empty;
     - for a switch, `checked=…`;
     - for a button with `enabled="false"`, write «معطّل».
   - **Never copy a password box.**
   - **When the dump shows no app text** (the WebView is not exposed): read `document.body.innerText` from `chrome://inspect`. This is for **reading only**.
   - **Long lists:** swipe up with `adb shell input swipe 540 1800 540 700 450`, dump again, and add only the new lines.
   - **Where it goes:**
     - Append everything to one file, `results/SCREENS_DATA.md`. Start each read with a header like `## <ID> · <device time> · <what was just done>`.
     - Keep the raw XML as `results/xml/<ID>.xml`.
   - **Pictures:** at most 10, in `results/shots/`, and only when text cannot show the point.
   - **Positions (new):** in section B you must also copy the `bounds="[x1,y1][x2,y2]"` of the nodes named there.
3. **Ledger row only after the proof.** File: `results/ledger5.csv`. Columns: `device_time,ID,actor,operation,amount,currency,drawer,invoice_no,proof_section`.
4. **⛔ REAL INPUT ONLY — JavaScript must never type, set a value or click (round 4 lost about 15 tests to this).**
   - **What went wrong in round 4:**
     - Values set through JS, like `pInps[3].value = …` or `dispatchEvent`, are **not received by the app**.
     - The box can *look* filled while the app still holds the old value. That is why:
       - the down payment stayed 0 (T3.1);
       - the partner share stayed 50 (T2.2);
       - the expense said «يرجى إدخال مبلغ صحيح» (T7.3);
       - `شريك2` was not saved (T6.1).
   - **Allowed input:**
     - `adb shell input tap X Y` (coordinates come from the dump's `bounds`);
     - `adb shell input text '…'`;
     - `adb shell input keyevent …`.
   - **Arabic text:** `adb shell input text` cannot type Arabic.
     - Use the ADB keyboard (`adb shell am broadcast -a ADB_INPUT_TEXT --es msg 'نص'`) if it is installed.
     - Otherwise type a Latin text and say so. Example: a write-off reason `test write off`.
   - **Before every confirm button:**
     1. Dump the screen.
     2. Copy the real value of each box into the report (`field=80`).
     3. If a box does not show what you typed, the input was not taken. Clear it and type it again with adb.
     4. Never confirm until it shows the value.
   - **Any step where a value was set by JS is void.** It is not ✅ and not ❌: redo it.
5. **Clear a field before typing:**
   1. Tap the field.
   2. Send `KEYCODE_MOVE_END`.
   3. Send 12× `KEYCODE_DEL`.
   4. Type the value.
   5. Dump the screen to check it.
6. **Dropdowns.** Say which way worked.
   - **A, native select:** opens an Android dialog. Language, drawer currencies, «تحويل عملة» and «نوع المحل» are native.
   - **B, app list:** tap the box, wait 1 s, dump the screen, then tap the option by its text.
   - **C, keys:** focus the box, then `KEYCODE_DPAD_DOWN` + `KEYCODE_ENTER`.
7. **Switches:**
   1. Tap the switch itself.
   2. Dump the screen and check `checked="true"`.
   3. Press the section's «حفظ».
   4. Reopen to confirm.
8. **Confirm buttons:** tap a confirm button **once**, then wait 3 s. Write the device time (`adb shell date +%H:%M:%S`) of every money step.
9. **Messages:** copy every message **word for word**: toast, dialog, sync log line.
10. **Offline** means `adb shell cmd connectivity airplane-mode enable`. To go back: `disable`, then wait 60 s.
11. **Rates for the whole round:** 1 USD = **4 SAR**; 1 USD = **0.5 EUR**.
12. **A number that differs from «Expected»:** write the real number and mark ❌. Do not redo the step to make it match.
13. **Never:**
    - use the Boss app;
    - delete or ban an account;
    - close an accounting period (N5 only opens the dialog and cancels).
14. **Account:** use only the **test account** the owner gives you. A3 erases its data.

---

## A. Install, version gate, reset, setup

| ID | Step | Expected |
|---|---|---|
| A1 | Step zero | Installs |
| A2 | Owner logs in → «الإعدادات» → «تحديث التطبيق» → «تشخيص». Read the screen (`A2_diag`) | **Installed:** `v1.5.310` (build 698) or newer.<br>**الواجهة must be `1.5.310-w66` or newer** — the round-4 fixes are only in w66.<br>On a fresh install it shows `builtin`: press «تحقق الآن» → «تطبيق الآن» (or send the app to the background with `KEYCODE_HOME` for 5 s and reopen), then read «تشخيص» again.<br>**Still `builtin` or `w65` or lower → STOP** and report «النسخة لا تحتوي تصليحات الجولة 4» |
| A2b | In the same screen, read «قناة التحديث» (update channel) | If it is **beta** (تجريبي): switch it to **stable** (مستقر) → save → reopen → read it again. Round 4 left it on beta |
| A3 | Data management → «تصفير البيانات» → reason `round 5` → password → «تأكيد التصفير». Log in again if signed out | «تم تصفير جميع البيانات بنجاح» |
| A4 | Kill + reopen. Read: products (active **and** archive), customers, invoices, purchases, debts, expenses, partners, suppliers, «الصندوق العام», sync log | All empty; drawer 0. Any leftover item is a finding: list it (`A4_stale`) |
| A5 | **Store type (needed for maintenance, T4):** Settings → «إعدادات المتجر» → «نوع المحل» → **«هواتف وإلكترونيات»** → save → reopen | The field shows «هواتف وإلكترونيات», and a **«الصيانة»** page/section is reachable from the menu. Round 4 used «بقالة», which has no maintenance — that was my plan's mistake |
| A6 | Settings → currencies: turn OFF every currency except USD. Turn ON **SAR (rate 4)** and **EUR (rate 0.5)**. Save, then reopen | Only USD, SAR, EUR; rates 4 and 0.5. Tax OFF |
| A7 | Add these products (USD, category «عام»):<br>• `منتج_خاسر`: cost 8, price 5, stock 20<br>• `منتج_رابح`: cost 10, price 20, stock 20<br>• `منتج_آجل`: cost 60, price 100, stock 10<br>• `منتج_مخزون`: cost 2, price 3, stock 10<br>Reopen each one | Exact values, **one** of each |
| A8 | Add customer `عميل1` (phone `0500000001`; credit limit 500 if asked) and supplier `مورد1` | Saved |
| A9 | Add partner `شريك1`: **50%**, whole store, capital 0 | Saved |
| A10 | Users:<br>• `z1`: «إلزام فتح وردية» ON, expenses ON, refund ON<br>• `x1`: «إلزام فتح وردية» OFF<br>Press «حفظ», then reopen | Persisted |
| A11 | «الصندوق العام» → «إيداع» **200 USD** | USD 200 |
| A12 | Cash sale **1 × منتج_رابح** | Drawer USD **220**; `شريك1` profit **5** |

---

## B. ⭐ The round-4 fixes (new — never tested)

### B1 — Bottom buttons sit ABOVE the bottom bar (phone, «بار سفلي» mode)

**How to measure it:**
1. Find the bottom bar in the dump: the node row holding «المنتجات», «الفواتير», «نقطة البيع», «المصاريف».
2. Write the bar's **top Y**: the `y1` of its `bounds`. Call it `BAR_TOP`.
3. For each screen below, write the `bounds` of the named button(s).

A button passes when it is **fully visible and tappable**, which means one of these is true:
- its `y2 ≤ BAR_TOP`; or
- the bar is hidden on that screen (no bar nodes in the dump).

**Also tap the button** (or for confirm buttons, check that it responds, then cancel or back out where noted). A tap that hits the bar instead (the page changes to products/invoices…) is ❌.

| ID | Screen | Button(s) to measure | Expected |
|---|---|---|---|
| B1.1 | «الصندوق العام» → «إيداع» | «إيداع» / confirm, «إلغاء» | Above the bar, or bar hidden. Tap «إلغاء» |
| B1.2 | «الصندوق العام» → «عدّ الصندوق» | «حفظ» / «تعبئة بالمبالغ المتوقعة» | Above the bar. Back out without saving |
| B1.3 | «تحويل عملة» | «تأكيد التحويل» | Above the bar. Back out |
| B1.4 | «الورديات» → open-shift screen | The open button | Above the bar. Back out (do not open) |
| B1.5 | Purchases → new purchase invoice: go to the last step | «التالي» / finalize | Above the bar. Cancel |
| B1.6 | Products → «إضافة منتج» (the form with the save bar at the bottom) | «حفظ» / «إلغاء» | Above the bar. Cancel |
| B1.7 | Services («الخدمات», if shown) → add | «حفظ» | Above the bar, or «غير موجود» |
| B1.8 | Settings: change any harmless field so the floating save button appears (e.g. type one space in the store address and delete it again) | The floating «حفظ» | Above the bar. Leave without saving if asked |
| B1.8b | Reports → stock report («جرد المخزون») → start a count | «حفظ كمسودة» / the complete button | Above the bar. Do not save |
| B1.9 | Any of the screens above that has **no** bottom button: scroll to the very end | The last line / last field | It can be scrolled fully above the bar (its `y2 ≤ BAR_TOP` at the end of the scroll) |
| B1.10 | Settings → «المظهر» → «قائمة الوصول السريع» → «قائمة جانبية». Repeat B1.1 and B1.6 | The same buttons | They sit at the very bottom with **no empty gap** where the bar used to be. Then switch back to «بار سفلي» |

### B2 — Partners: one `$`, never `$$`

| ID | Step | Expected |
|---|---|---|
| B2.1 | Partners → `شريك1` card. Read it | Every amount has **one** symbol (e.g. `$5.00`). **Any `$$` = ❌**: copy the line |
| B2.2 | Open the withdrawal dialog («سحب») on `شريك1`. Read every line (available profit, capital, the summary). Cancel | One `$`; no `$$` |
| B2.3 | Open the capital deposit dialog. Read. Cancel | One `$`; no `$$` |
| B2.4 | After T2.1 or T1.8: Expenses → open an expense card that shows «توزيع على الشركاء». Read the partner line | The amount has **cents** (e.g. `$1.50`), not rounded to a whole dollar |
| B2.5 | After T4.3: maintenance (services) → open the delivered job | The received amount, cost and profit read like `$15.00` / `-$5.00` / `$10.00` |

### B3 — Back is never swallowed after the cart closes or after a sale

| ID | Step | Expected |
|---|---|---|
| B3.1 | POS: add 1 item, open the cart, press Back (`KEYCODE_BACK`) | The cart closes |
| B3.2 | **Within 1 second**, open the cart again and press Back at once | The cart closes again. In round 4 this Back was ignored for 2 s |
| B3.3 | Do a cash sale of `منتج_مخزون`. **Within 1 second** of the success message, open the cart and press Back | The cart closes |
| B3.4 | On POS with nothing open, press Back **twice within 1 second** right after B3.3 | The first press does not exit the app. If an exit question appears, copy it and answer «لا» |

### B5 — No page is wider than the screen (the owner's phone showed «المظهر» cut on the left)

First set Settings → «المظهر» → «الحجم والمقياس» to the **largest** size, then save. Read the screen width with `adb shell wm size`; that is `SCREEN_W`.

| ID | Screen | Expected |
|---|---|---|
| B5.1 | Settings → «المظهر» (all 4 tabs) | In the dump, no node has `x1 < 0` or `x2 > SCREEN_W`. The tab row scrolls sideways; the page does not. The color grid shows full cards |
| B5.2 | Dashboard, «المساعدة», «تواصل مع المطور», «تجديد الاشتراك» | The same: nothing is cut at either side |
| B5.3 | Set the size back to the default and save | — |

### B4 — Live update keeps «تطبيق الآن» and never downloads twice

This test needs the app to be **running w66 or newer** (from A2; normally w67) and the server to have a **newer** web part than that (normally **w68**), which the owner publishes after B1–B3. The fix lives in w66 and later, so testing it while the app still runs `builtin` proves nothing. Before starting, write the version shown in «تشخيص».

**Precondition:**
1. Go to «تحديث التطبيق» → «تحقق الآن».
2. If it says «محدّث» (up to date), mark **B4.2–B4.6** «غير مشمول — لا يوجد إصدار واجهة أحدث». Tell the owner.

| ID | Step | Expected |
|---|---|---|
| B4.1 | «تحديث التطبيق» → «تحقق الآن». Copy the message and the version offered | A newer `…-wNN` is downloaded. **«تطبيق الآن»** appears. **Never** an older version than A2 |
| B4.2 | Do **not** press it. Run `adb shell am force-stop com.posflow.app` and reopen. Go to «تحديث التطبيق» | **«تطبيق الآن» is still there**, with the same version. In round 4 it had disappeared |
| B4.3 | «تشخيص»: read the list of stored bundles | The new version appears **once**. Two copies of the same version = ❌ |
| B4.4 | «تحقق الآن» again | It does not download it again: «تطبيق الآن» shows at once, or the message says it is ready. Copy it |
| B4.5 | Press «تطبيق الآن». Wait for the reload. Open «تشخيص» | الواجهة = the new `-wNN` |
| B4.6 | **(Only if a second, even newer web part is published by the owner during the round.)** «تحقق الآن» → it downloads → press **Home** (`KEYCODE_HOME`) → wait 5 s → reopen from the launcher → «تشخيص» | Installed by going to the background: الواجهة = the newest. Otherwise «غير مشمول» |

---

## T. Accounting tests left undone or void in round 4

**Start of T:** drawer **USD 220 / SAR 0 / EUR 0**; `شريك1` profit **5**, capital 0. Each test lists the **change** expected.

### T1 — Drawer currency guard (D-44)

Run **T1.1–T1.9 in full**. Round 4 passed them, but the drawer numbers below depend on them.

| ID | Step | Expected |
|---|---|---|
| T1.1 | **Purchase on credit:**<br>1. Supplier `مورد1`, invoice `R5-001`, USD.<br>2. Add `منتج_مخزون`, qty 5, cost 2. The line must show **total 10**.<br>3. Choose «آجل» and finalize | `مورد1` owes **10**; stock **15** |
| T1.2 | Pay `مورد1` **50 SAR** cash | **Refused (D-44).** Copy the text |
| T1.3 | Pay `مورد1` **10 USD** cash | Supplier 0; USD **210** |
| T1.4 | `شريك1` withdrawal «من الأرباح فقط», **SAR 12** | **Refused (D-44)** |
| T1.5 | «تحويل عملة»: **USD 10 → SAR 40** | USD **200** / SAR **40** |
| T1.6 | Repeat T1.4 | Accepted. Partner **5 → 2**; SAR **28** |
| T1.7 | «تحويل عملة»: **EUR 1 → USD 2** | **Refused (D-44)** |
| T1.8 | «تحويل عملة» **USD 6 → EUR 3**, then a cash expense of **3 EUR** | USD 194; EUR 3, then **0** |
| T1.9 | Cash expense **0.01 EUR** | **Refused (D-44)** |

### T2 — Partner share changed after the sale (D-46). Round 4: T2.2 void (JS), so T2.3–T2.4 meaningless

| ID | Step | Expected change of `شريك1` |
|---|---|---|
| T2.1 | Cash sale **2 × منتج_رابح** (profit 20). Write the invoice number | **+10** |
| T2.2 | Edit `شريك1` share: clear the box (rule 5), type `80`, **dump and copy `share=80`**, save, then kill+reopen | Shows **80%**. Still 50 = ❌ (not «void») |
| T2.3 | Partial refund of **1 × منتج_رابح** from T2.1 | **−5**: the 50% share at the time of the sale, **not −8** |
| T2.4 | Change the share back to **50** (same way), then reopen | 50% |
| T2.5 | Cash sale **3 × منتج_خاسر + 1 × منتج_رابح** (profit 1). Then, in order:<br>1. partial refund of 1 خاسر;<br>2. partial refund of the رابح;<br>3. refund the remaining 2 خاسر | **+0.5**, then **+1.5**, **−5**, **+3** |
| T2.6 | Cash sale **1 × منتج_رابح in SAR** (80 SAR), then a partial refund of it | Partner **+5**, then **−5**. SAR **+80**, then **−80** |

### T3 — Credit sale with a down payment (KD-12, D-45). Round 4: down payment void (JS) and two credit invoices made

| ID | Step | Expected |
|---|---|---|
| T3.1 | POS (USD) → `منتج_آجل` ×1 (100) → «آجل» → choose `عميل1` (search by typing `0500`) → in the down-payment box type `20` with adb → **dump, copy `down=20`** → confirm **once** | **ONE** invoice; debt **80**; USD **+20** with ONE movement «دفعة أولى على بيع آجل»; partner profit **+4**, pending **+16**. If a second credit invoice appears, it is ❌ — write both numbers |
| T3.2 | «الديون» → `عميل1` → pay **120 SAR** cash | Debt **50**; SAR **+120**; partner **+6**; pending 10 |
| T3.3 | Write off the remaining **50**. In «سبب الشطب (إلزامي)», type **at least 3 characters** (e.g. `test write off`) before the button becomes active. Dump: the button must show without «معطّل» | Debt 0; pending 0; partner profit **−15**. Round 4's button was disabled because the reason was empty — that is not a bug |

### T4 — Cash needs a drawer; maintenance (D-42, D-40, D-41, Q-3). Needs A5

| ID | Step | Expected |
|---|---|---|
| T4.1 | `z1`, no shift: cash sale 1 × منتج_مخزون | **Refused** (asks for a shift); no invoice |
| T4.2 | `z1`, no shift: «الصيانة» → cash job 15, parts 5 | **Refused** |
| T4.3 | `z1` opens a shift (opening USD 20); maintenance cash **15**, parts **5** | Saved once; shift USD **+15**; partner **+5** |
| T4.4 | `z1` maintenance on credit to `عميل1`: 25, parts 10 | Debt **+25**; no drawer movement; partner pending **+7.5** |
| T4.5 | `z1` cash sale **1 × منتج_رابح**. Write its number and time | Shift USD **+20** |
| T4.6 | `z1` closes the shift with a perfect count and logs out. The owner logs in and, **within 10 s, without pressing sync**, opens «الفواتير» | The T4.5 invoice is there. Write how many seconds it took |
| T4.7 | `x1`: cash sale 1 × منتج_مخزون | Accepted; general drawer USD **+3** |
| T4.8 | `x1` tries to change a product's price | Not possible / refused |

### T5 — Stock (W-3, Q-2). Round 4: T5.4 searched in the wrong place (my mistake)

| ID | Step | Expected |
|---|---|---|
| T5.1 | `منتج_مخزون` quantity `-3` → save. Also try it in «إضافة منتج» | **Refused** «لا يمكن أن تكون الكمية سالبة» |
| T5.2 | Quantity **0** → save → kill+reopen | The product moves to the **Archive** tab («الأرشيف» / out of stock) |
| T5.3 | **Quick restock:**<br>1. Products → **Archive tab** → `منتج_مخزون` → the restock button («تزويد» / «إعادة التزويد»).<br>2. Dump **before typing**: the quantity box must be **empty** (Q-2).<br>3. Type `20` → confirm → kill+reopen | Box empty at first. Then stock **20**, back in the active tab |
| T5.4 | Airplane ON → cash sale 1 × منتج_مخزون (write the time and number) → airplane OFF → wait 60 s → kill+reopen → «الفواتير» | Invoice listed **with its number**; stock **19** |

### T6 — Partners through the server (W-6). Round 4: T6.1 void (JS)

| ID | Step | Expected |
|---|---|---|
| T6.1 | New partner `شريك2` with share **10**: type the share with adb and dump `share=10`. Save, edit its phone, then kill+reopen | Listed **once**; phone saved |
| T6.2 | Delete `شريك2` | Deleted |
| T6.3 | Try to delete `شريك1` | **Refused**. Copy the message |
| T6.4 | Airplane ON → new partner `شريك3`, share 5 → airplane OFF → wait → kill+reopen | `شريك3` exactly once |
| T6.5 | Set `منتج_مخزون` cost **2.5**, price **3.75** → kill+reopen | 2.5 / 3.75. POS in EUR shows **1.875 €** (or 1.88) |

### T7 — Partner capital in SAR (D-39/D-40) + D-44. Round 4: T7.3 void (JS), so T7.4–T7.5 meaningless

| ID | Step | Expected |
|---|---|---|
| T7.1 | `شريك1` capital deposit **400 SAR** → kill+reopen | Capital **100 USD**; SAR **+400** |
| T7.2 | Capital withdrawal («من رأس المال فقط») **200 SAR** | «من رأس المال $50 (≈ 200 SAR)»; SAR **−200** |
| T7.3 | Read the SAR balance (X). Cash expense of **(X − 40) SAR**: type it with adb, dump `amount=…`, confirm | SAR exactly **40** |
| T7.4 | Capital withdrawal **120 SAR** | **Refused (D-44)** «… المتاح 40.00، المطلوب 120.00 …» |
| T7.5 | Capital withdrawal **EUR 4** | **Refused (D-44)**. Copy the message |

### T8 — Refunds + reports (D-38, D-47, D-48, D-50). Round 4 did not do T8.2, T8.4, T8.6, T8.7

| ID | Step | Expected |
|---|---|---|
| T8.1 | Cash sale **3 × منتج_مخزون** → partial refund **1** → «استرداد كامل» | «هذه الفاتورة مُسترجعة جزئياً سابقاً؛ سيتم استرجاع العناصر المتبقية فيها فقط»; only 2 refunded |
| T8.2 | Purchase from `مورد1`, invoice `R5-002`: **10 × منتج_مخزون at cost 4**, on credit, with the line visible. Then return **5** to the supplier | Reports → profits / daily closing: an inventory valuation adjustment line. Write its value |
| T8.3 | Reports → returns | T8.1's partial refund, with its amount |
| T8.4 | Dashboard → a recent invoice → «حذف» | Opens the full-refund screen. Press «إلغاء» |
| T8.5 | Reports → today → «كشف الفواتير», then export **Excel** and **PDF**:<br>1. Find the files with `adb shell ls -t /sdcard/Download /sdcard/Documents`.<br>2. Pull both with `adb pull` into `results/exports/`.<br>3. Write their rows for the T8.1 invoice | **One row per movement**, each with its own time |
| T8.6 | Reports → payment filter: read the options. Choose «آجل», then «نقدي» | Options are cash / **digital** / credit. «آجل» shows T3.1; «نقدي» does not |
| T8.7 | Reports → status filter «مكتمل» | The report is **not empty** |
| T8.8 | Daily closing card vs its detail | Same invoice count and net |

### T9 — Tax (W-17). Not done in round 4

| ID | Step | Expected |
|---|---|---|
| T9.1 | Turn tax ON, **10%**, **prices include tax** → save → reopen | ON, 10%, inclusive |
| T9.2 | Product `منتج_ضريبة`: cost 5, price **11**, stock 10 | Saved |
| T9.3 | Cash sale **2 × منتج_ضريبة** → partial refund **1** → Reports today, this invoice | Revenue **10**, profit **5** |
| T9.4 | Turn tax OFF → save → reopen | OFF |
| T9.5 | Cash sale **2 × منتج_خاسر** → partial refund **1** | Invoice profit **−3** |

---

## N. Offline and sync (round 4 did N1 only in part; N3, N4 and N5 were incomplete)

### N1 — ⭐ Offline operations keep the time they were made (W-19 / D-54) — run ALL nine steps

The server side is already confirmed for a debt payment and a partner withdrawal. Now **all** types are needed.

**N1.0 (online):**
- Cash sale **2 × منتج_مخزون**. Write its number.
- Add a «دين يدوي» (manual debt) for `عميل1` of **10 USD**.
- Read the drawer.

**Then:**
- Turn **airplane ON**.
- Before each step, write the **device time with seconds**.
- Leave **at least 1 minute** between steps.

| ID | Step (offline) | Expected |
|---|---|---|
| N1.1 | Cash expense **2 USD**, «اختبار وقت 1» (or `time test 1` if Arabic cannot be typed) | Accepted locally |
| N1.2 | Reverse that expense («تأكيد الاسترداد والتراجع»). If it is not allowed offline, copy the message and skip | Accepted, or the message |
| N1.3 | «إيداع» **5 USD** | Accepted |
| N1.4 | Manual debt → pay **4 USD** cash | Accepted |
| N1.5 | Partial refund of **1 × منتج_مخزون** from N1.0 (or copy the message) | Accepted, or the message |
| N1.6 | `منتج_مخزون` quantity **+1** → save | Accepted |
| N1.7 | «تحويل عملة» **USD 2 → SAR 8** | «سُجّل التحويل وسيُرفع عند عودة الاتصال» |
| N1.8 | `شريك1` withdrawal «من الأرباح فقط» **1 USD** | Accepted |
| N1.9 | Write off the remaining **6**, with a reason of 3+ characters | Accepted |
| N1.10 | Read the sync log (`N1_pending`) | Every step listed, in order |

**Then:**
1. Wait **5 more minutes** with airplane ON. Write the time.
2. Turn airplane OFF.
3. Read the sync log every 15 s for 2 minutes.
4. Kill + reopen.

| ID | Check (online) | Expected |
|---|---|---|
| N1.11 | Expenses list | Times = the offline times of N1.1/N1.2, **not** the sync time |
| N1.12 | «الصندوق العام» → «التفاصيل» | Each line once, each at **its offline time** (± 1 min).<br>USD **+2.25** (= −2 +2 +5 +4 −3.75 −2 −1); SAR **+8** |
| N1.13 | `عميل1` debt detail | Debt 0. Payment 4 and write-off 6 at their offline times |
| N1.14 | The N1.0 invoice (refund line) and `شريك1` statement (the withdrawal) | At their offline times |
| N1.15 | Sync log | Uploaded oldest first; nothing «مرفوضة», nothing stuck |

**Required table:** `ID | وقت العمل | الوقت الظاهر بعد المزامنة | متطابق؟ (±1 min)`, covering all nine steps. A time equal to the **sync** time = ❌.

### N2 — A deposit made offline before a withdrawal (D-52)

| ID | Step | Expected |
|---|---|---|
| N2.1 | Online: bring SAR to **0** (a cash expense of the whole SAR balance). Turn airplane ON | — |
| N2.2 | Offline: «إيداع» **400 SAR**; 1 minute later, a cash expense of **300 SAR** | Both accepted locally |
| N2.3 | Airplane OFF → wait → kill+reopen | Both are there, in that order; SAR **+100**; nothing parked |

### N3 — A refusal shows its reason and can be hidden (D-52/D-53). Round 4 did not finish it

| ID | Step | Expected |
|---|---|---|
| N3.1 | Online: read SAR (X). Turn airplane ON. Cash expense of **(X + 100) SAR**, typed with adb (dump the value) | Either refused on the device (copy the message — that is fine and N3 ends here), or accepted locally |
| N3.2 | If it was accepted: airplane OFF, wait 60 s, open the sync log | The item says **«مرفوضة»** (not «خطأ في المزامنة») with a reason under it, plus a message at the top. Copy both |
| N3.3 | Press «إخفاء من السجل» → kill+reopen | It is gone from the log; the expense is not in the list; SAR is still X |
| N3.4 | A bar at the top («لم تُرفع بعد: …» / «تؤخر رفع …» / «محاولة تلقائية بعد …») | Copy it exactly, or write «لم يظهر» |

### N4 — Offline batch (D-52). Round 4 did not finish it

Owner, **no shift open**. Write the device time of every step.

| ID | Step (airplane ON) | Expected |
|---|---|---|
| N4.0 | Online: bring SAR to **0**. Then airplane ON | — |
| N4.1 | «تحويل عملة» USD **10** → SAR **40** | «سُجّل التحويل وسيُرفع عند عودة الاتصال» |
| N4.2 | Cash expense **32 SAR** | Accepted |
| N4.3 | Cash sale **1 × منتج_رابح** | Accepted |
| N4.4 | Partial refund of it (or copy the message) | Accepted, or the message |
| N4.5 | Cash expense **5 USD** | Accepted |
| N4.6 | Sync log | Every step listed |
| N4.7 | Airplane OFF; read the sync log every 10 s for 1 minute | Uploaded in the order made; none parked, none failed |
| N4.8 | Kill + reopen: drawer details, expenses, invoices | SAR **+8**.<br>USD **−15** (= −10 −5 +20 −20), or **+5** if N4.4 was skipped.<br>Each item once |

### N5 — Closing a period warns about devices that did not upload — DO NOT CLOSE. Round 4 did not capture the text

| ID | Step | Expected |
|---|---|---|
| N5.1 | Airplane ON → one cash expense of 1 USD. Then Reports → period closing → open the close confirmation. **Dump it** | Copy **word for word**:<br>• «تأكد أن كل الأجهزة رفعت عملياتها قبل الإقفال؛ أي عملية لم تُرفع بعد وتاريخها داخل هذه الفترة ستُسجَّل بوقت رفعها.»<br>• «على هذا الجهاز 1 عملية لم تُرفع بعد.»<br>Then **«إلغاء»** — never confirm |
| N5.2 | Airplane OFF, wait 60 s | The expense is uploaded once |

---

## O. Old items not finished in round 4

| ID | Item | Step | Expected |
|---|---|---|---|
| O1 | T-4 | The owner opens a shift (opening USD 50). Then: a cash sale (write its amount), «إيداع» 5, a partial cash refund of 2 | Each movement **once**; expected = 50 + sale + 5 − 2 |
| O2 | T-10 | With the O1 shift still open: kill+reopen and try to open a **second** shift for the owner | **Refused**; the device shows the open shift. Copy the message |
| O3 | T-5 | Credit sale of 13 to `عميل1`; pay 10. In «الفواتير», press «تحديد كمدفوع» **twice quickly** | ONE payment of 3; debt 0; drawer **+3** |
| O4 | T-5 | Close the O1 shift with a perfect count. Then repeat O3 with **no open shift** | A clear message. Copy it |
| O8 | T-19 | `z1` opens a shift → cash expense 1 USD → airplane ON → close the shift → airplane OFF → wait → the owner opens «سجل الورديات» | The shift is closed and listed; the expense is inside it once |
| O9 | T-21 | Settings → backup → first manual backup | Asks for a folder → «المستندات» → «استخدام هذا المجلد». The file is in `Documents/PosFlow App` (check with `adb shell ls /sdcard/Documents/"PosFlow App"`). The second backup asks nothing. Open «استعادة» and «مشاركة» from the menu, then **cancel** (no restore) |
| O10 | T-2 | Check: PDF/Excel (T8.5); the share sheet opens; Back (B3); the online indicator changes with airplane mode | All work. Write each one |

Not in this round (write «غير مشمول»):
- T-1 Google login
- T-8 and T-15 (Boss app)
- T-9 (warehouses)
- T-14 (new device)
- deleted-account notices

---

## R. Re-confirm, then zero the drawer

| ID | Step | Expected |
|---|---|---|
| R1 | «إيداع» 100 USD → cash sale 1 × منتج_رابح | +100, then +20 |
| R2 | POS **SAR** → cash sale 1 × منتج_رابح | SAR **+80**; invoice 20 USD |
| R3 | Full refund of R2 | SAR **−80**; stock back |
| R4 | POS **EUR** → cash sale 2 × منتج_مخزون | EUR **+3.75**; invoice 7.5 USD |
| R5 | Expense **5 USD** → reverse it | −5, then +5 |
| R6 | Airplane ON. Then:<br>• new supplier `مورد2`;<br>• a recurring expense;<br>• a purchase from `مورد2`: 2 × منتج_رابح at cost 10, on credit, line visible.<br>Airplane OFF → wait → kill+reopen. **Round 4 did not do this** | All three appear **once**; stock of `منتج_رابح` **+2** |
| R7 | **Final state** (`R7_final`): drawer per currency, every partner card, every debt, supplier balances, every product's stock | Claude compares these with the server |
| R8 | «عدّ الصندوق» → «تعبئة بالمبالغ المتوقعة» → save. Then «تصفير الصندوق» → «تصفير الآن» | «مطابقة تامّة ✓»; then all currencies 0 |

## L. Language (round 4 did not reach the language picker)

| ID | Step | Expected |
|---|---|---|
| L0 | Settings → «إعدادات المتجر» → **scroll down** inside it until «اللغة» → «English (English)» → «Save». If the picker is not found, dump every screen while scrolling and attach the dumps | App in English. The picker lists **only العربية and English** |
| L1 | Read in English: dashboard, POS, products, invoices, customers, debts, expenses, purchases, suppliers, partners, shifts (3 tabs + general drawer + exchange), reports (each tab), settings (each section), sync log, the bottom bar | **LTR**. List every text still in Arabic (exact text + page) |
| L2 | In English: the POS currency selector, «الصندوق العام», the `شريك1` card (also check B2: no `$$`), customers/debts | USD/SAR/EUR only; symbols on the correct side |
| L3 | Airplane ON → one cash expense of 1 USD → open the sync log and the top bar → airplane OFF | The operation type is in **English** |
| L4 | One cash sale in English | Same amounts as in Arabic |
| L5 | Switch back to العربية | **RTL** everywhere |

---

## FINAL REPORT (Arabic)

The folder `results/` must contain exactly these:

1. **`REPORT5.md`**, in this order:
   1. **Header:**
      - APK version, build and web part from A2;
      - update channel before and after A2b;
      - emulator and Android version;
      - start and end time;
      - screen-reading method used.
   2. **Summary table:** `القسم | عدد البنود | ✅ | ❌ | متوقف/لم يُنفَّذ | غير مشمول`.
   3. **❌ and findings first, most serious first:** `ID | ما فعلته | المتوقع | الظاهر فعلاً (نص حرفي) | قسم الدليل`.
   4. **B1 table:** `ID | BAR_TOP | الزر | bounds | فوق البار؟ | النقرة نجحت؟`.
   5. **One table per section:** `ID | ما فعلته | قيمة الحقل قبل التأكيد (من الـ dump) | المتوقع | الظاهر بعد إعادة الفتح | النتيجة | قسم الدليل`.
      **A row without «قيمة الحقل قبل التأكيد» for a typed amount is not accepted.**
   6. **The N1 time table**, covering all nine steps.
   7. **Reference lists:** all invoice numbers with device times, and every message word for word.
   8. **R7 final state** in one table.
   9. **«ما لم يُنفَّذ ولماذا»** and **«غير مشمول»**.
2. **`SCREENS_DATA.md`**: the data of every screen read, in order (rule 2).
3. **`ledger5.csv`**: only steps with proof.
4. **Folders:** `xml/` and `exports/`, plus `shots/` (at most 10 pictures).

**Hard rules for the report:**
- Never mark ✅ without its `_proof` section.
- Never mark ✅ for a step whose value was set by JavaScript (rule 4).
- A step you could not finish is «متوقف عند: …».
