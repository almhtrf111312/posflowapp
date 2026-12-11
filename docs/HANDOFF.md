## Android LAN implementation — 2026-12-11

Owner explicitly requested completion and publishing to main/stable (not beta). Android implementation merged into main at c70d6c14; native compilation passed (48748781093). APK 1.5.318 / Build 706 published from 55a08cdd (48749215220), sent to Telegram message 54 (48749649965). Live 1.5.318-w82 is active on stable (48749513439; verified by SELECT on production app_bundles). See docs/RESTAURANT_LAN.md for pairing, acceptance and limits. Native APK required on both devices. Waiters have a separate order-only screen and never upload their LAN outbox to Supabase. Main native journals precede acknowledgements and feed the existing restaurant queue. No SQL/migration or financial formula changed. Windows hosting, ingredient-expense accounting and physical-device acceptance remain open.

# HANDOFF — Restaurant mode (وضع المطعم)

> Read this FIRST after any context reset. It says where the work is and what comes next.
> Owner-facing language: Arabic. Code/commits: English. Bound by `AGENTS.md` + `docs/FINANCE_LAW.md` (money parts).
> Branch: `ccr-314e44c1-2l3j3i` (side branch). Main only when the owner says so. SQL: show it, apply live only with explicit approval.

## 0. Current position (update this block at every step)

**2026-12-11 implementation checkpoint.** Work branch ai/restaurant-implementation starts at main 68b75979 and includes the existing driver-pay commits through 946c9dba. Live migration 20261211020000 driver_atomic_settlement applied with owner authorization. Existing D-60 expense-on-payment rule retained, rather than adding a parallel accrual ledger. Added stable driver ids, editable delivery wage terms, same-currency balances, locked partial/full payout RPC, no direct payout INSERT, queue replay time and local expense/drawer mirror. UI is an owner Driver accounts dialog on the tables page. Wages are configured before checkout and settled explicitly on return or later. No automatic driver payment on selecting a mode.

Remaining scope is substantial: ingredient purchase expenses and reversals, Android/Windows LAN service and real-device acceptance. No main merge, live bundle or APK has been launched by this checkpoint. The earlier high-level phase flags below describe the older handoff, and must not be read as completion of the new plan.

- **Phase:** 1 — foundations (no new money behaviour).
- **Step in progress:** phase 1 code done (1.6 docs done; owner device test pending). phase 2 in progress (owner answers in §3a). 1.1 and 1.2 applied live, 1.3 + 1.4 + 1.5 done (client, side branch); all client work stays on the side branch until phase 1 is done (owner 2026-12-10: ship to main + APK only after the last phase).
- **Last commit of this work:** `b08af04f` (1.1 SQL + handoff); the 1.1 client commit follows it on the same branch (`git log`).
- **Applied live:** `20261210100000` (owner approved 2026-12-10; md5 before = W-19 repo, after = PGlite: sale `48eed2b0…`, full refund `6aee6845…`, partial `1b018974…`). Rollback `supabase/live-snapshots/ROLLBACK_20261210100000_restaurant_item_kinds.sql`.
- **SHIP ORDER (critical):** the 1.1 client writes `products.item_kind` for restaurant items. It must NOT reach main/live before migration
  `20261210100000` is applied live, or saving a restaurant item fails (unknown column). Other store types never send the column.
  → the migration IS applied now, so the 1.1 client may go to main when the owner says so (not asked yet).
- **Applied live:** `20261210110000` (owner approved 2026-12-10). Before: reset md5 `096eae99…`, no tables. After = PGlite: reset `8bf8e26c…`,
  guards tables `f3911545…` / orders `bdb57831…` / items `7be0a86f…`; 9 policies, RLS on, realtime 3, app has no DELETE, anon nothing.
  Rollback `supabase/live-snapshots/ROLLBACK_20261210110000_restaurant_tables_orders.sql` (drops the tables WITH rows).
- **Next action:** SHOW the SQL for 2.3b «weekly» driver balance and 2.4 ingredient purchase = expense
  (apply only with the owner's approval). 2.1–2.3a (tip, service charge, delivery fee = sale lines, D-59) done on the side branch.
  Owner (2026-12-10, twice): ship to main + APK + Telegram only after the LAST phase.

## 1. Owner decisions (2026-12-10, binding)
| # | Decision |
|---|---|
| R-1 | Store type «مطعم» works on tablets and PCs first (phone is secondary). |
| R-2 | Three item kinds: **product** (ready, counted: cola, juice — bought and sold as is, stock deducted), **dish** (made, NOT counted: shawarma sandwich — sold without limit), **ingredient** (meat, corn, ketchup — bought, counted, never sold). |
| R-3 | Ingredients are stock (quantity kept) and their purchase is counted as an EXPENSE when bought (owner: «خليها مخزون تحسب مصروف عند شراءه»). So a dish's cost is 0 in the invoice; its ingredients reach profit through expenses. Never count both (double cost). |
| R-4 | Several devices per restaurant: the MAIN device (owner account, has the printer; a PC or tablet used only for the app, always in front) + waiters' Android tablets. |
| R-5 | Only the MAIN device collects money. Waiters only take orders. |
| R-6 | A waiter's order appears on the main device's screen (no automatic kitchen print). |
| R-7 | Cancelling an item after it was sent is allowed for everyone (it is a table order, not an invoice). |
| R-8 | Tables: the owner adds as many as he wants; each table shows its orders; a table is BUSY while it has an unpaid order. A small panel beside the tables lists busy and free tables. |
| R-9 | External (delivery) orders: the order is sent with the driver; payment is collected when the driver returns; the order can be cancelled. |
| R-10 | Service charge and tips are recorded. A tip counts as PROFIT and records WHICH waiter brought it (to know each waiter's tips when wages are paid). |
| R-11 | Delivery fee: free or charged. The driver's pay is chosen per case: paid to the driver at once, paid weekly, or taken by the store as an expense. |
| R-12 | Devices on the same Wi-Fi must see each other and sync WITHOUT internet (a 1–3 s delay is fine; the owner's main device manages the data). |
| R-13 | Work in phases, carefully. Keep this file current. |

## 2. Facts verified in the code / live DB (do not re-check unless the code changed)
- A `restaurant` store type exists: terminology (dish/menu) + `isNoInventoryMode()` (client) and the server's store-wide switch:
  `process_pos_sale_atomic`, `refund_invoice_atomic`, `refund_invoice_partial_atomic` treat restaurant as NO stock (migration `20261124080700`).
  The purchase functions (`finalize/edit/cancel_purchase_invoice_atomic`, `purchase_return_atomic`) still treat restaurant as stock (list = bakery, repair).
- No per-product "counted / not counted" field exists (live `products` columns checked 2026-12-10).
- Live: 1 restaurant store with 5 products (2026-12-10). Default for existing items must keep today's behaviour (not counted).
- Held carts (`POS.tsx`, `posflow_held_carts_v1`) live ONLY on one device (localStorage). Not usable as shared tables.
- Realtime sync exists (`src/hooks/use-realtime-sync.tsx`, `SYNC_TABLES`, filter `user_id=eq.<owner>`).
- Direct product writes are allowed except prices/costs (`guard_products_direct_prices`, W-6).
- No iOS project: iPads can only use the web app, which cannot reach a local device without internet. Waiters use Android tablets (R-4).

## 3. Design
- **Open table / delivery order = NOT an invoice.** No money effect until paid. Paying = the existing POS checkout (atomic sale RPC), so
  partners, debts, drawer, profit, reports are unchanged. The order stores the sale operation id before checkout (retry = same sale, never two).
- **Shared orders:** cloud tables `restaurant_tables`, `restaurant_orders`, `restaurant_order_items` (one row per item, append + status, so two
  devices never overwrite each other's items). Realtime for live screens; offline = local queue, replayed in order.
- **Item kind:** `products.item_kind` ('product' | 'dish' | 'ingredient', NULL = old behaviour). In a restaurant: counted = product, ingredient;
  not counted = dish and NULL. Other store types: unchanged (column ignored).
- **LAN without internet (R-12):** phase 3. Main device runs a local hub (Electron: Node server; Android: native plugin + foreground service);
  waiters discover it (mDNS/NSD) and pair once by QR (signed messages). Only orders travel on the LAN; money stays on the main device.
  Needs a staff Wi-Fi without client isolation.

## 3a. Owner answers for phase 2 (2026-12-10, binding)
- **R-10a Tip:** an amount on top of the bill at payment, cash into the drawer, credited to the waiter who opened the order; it is
  profit (R-10). Handing it to the waiter later = an expense (wages), through the normal expense path.
- **R-14 Service charge:** one percentage set in settings; switched on or off in settings for ALL table orders (not per invoice);
  store revenue (profit).
- **R-11a Delivery:** fee typed per order by the cashier (free = 0). Driver pay: «now» = cash out of the drawer as an expense when
  the driver returns; «weekly» = a balance owed to the driver until paid; «store» = the fee stays store revenue. Confirmed.
- **R-3a Ingredient purchase:** its cost is an expense at purchase time; the ingredient enters stock for counting only (its cost never
  enters a sale's cost); a purchase return / cancel reverses that expense. Confirmed.
- Design chosen (client, no SQL for 2.1–2.3a): tip, service charge and delivery fee are extra lines of the SAME atomic sale on
  system items (kind dish: not counted, cost 0) → revenue, profit, drawer, partners and refunds follow the existing sale rules.
  Known limits to tell the owner: the invoice discount and tax (if the store uses tax) also apply to these lines.
  2.3b «weekly» driver balance and 2.4 ingredient expense need SQL → SHOW before applying.

## 4. Plan and progress
### Phase 1 — foundations (no new money rule)
- [~] 1.1 Item kinds: migration (column + per-line counted rule in sale / refund / partial refund; ingredient never sold), golden test,
      client (product form kind field in restaurant, POS hides ingredients, stock checks per item, dish cost 0 per R-3). SQL → owner approval.
      Code + gates done; applied live 2026-12-10 (md5 checked); law D-58 + tracker row done; open: ship client to main (owner), device test.
      Follow-ups (not done, store-wide still): Dashboard low-stock alerts, Reports stock value and Sidebar inventory entries hide all
      restaurant stock; quantity shows per item only in the Products list and the form.
- [x] 1.2 Tables and orders storage: migration (3 tables, RLS = store members, realtime), golden test for RLS/isolation. SQL → owner approval.
      Done: migration + golden RO 51/51 + rollback; applied live 2026-12-10 (md5 checked before/after).
      Design taken: several open orders may share a table (no offline conflict); items append-only (cancel by status, R-7);
      only the owner manages tables; 'paid' needs an invoice of the store with operation_id = sale_operation_id (set by the
      server with the invoice number); paid/cancelled final; delivery open -> sent -> paid, nothing added once sent;
      orders move no money/stock; store reset clears them; no DELETE grant. Times are server times (an order synced late shows
      the sync time) — accepted for now, no money effect.
- [x] 1.3 Tables screen (tablet/desktop): add/rename tables, grid busy/free, side panel, open table, add/cancel items, waiter name.
      Done (client, side branch): pure rules `src/lib/restaurant-orders.ts` (one op → one server write, used online AND by the queue
      replay; optimistic apply = same rules as the server guards) + production test 32/32; `src/lib/cloud/restaurant-cloud.ts` (load +
      device copy in localStorage, runRestaurantOp, replayRestaurantOp); queue type `restaurant_op` (labels AR/EN, processor case);
      a server refusal on replay is marked «طلب مطعم مرفوض» = terminal in the queue (shown as refused, never blocks money operations);
      replay tests in offline-adds (3 new). Page `/tables` (`src/pages/RestaurantTables.tsx`), sidebar entry for restaurant only,
      realtime for the 3 tables (event RESTAURANT_UPDATED) + 30 s poll fallback.
      Behaviour: first item on a free table opens its order; each tap adds one line (same product twice = two lines); anyone cancels
      an item; move/cancel order; only the owner (not a cashier) adds/renames/removes tables; a busy table cannot be removed.
      Offline, or while ANY operation waits in the queue, actions are queued and shown at once.
      NOT done: no browser/device run of the page yet (only build/types/tests); open takeaway/delivery orders = 1.5; payment = 1.4.
- [x] 1.4 Pay a table on the main device: load into the POS cart → existing checkout → order marked paid with its invoice (idempotent).
      Done (client, side branch): owner marks the main device on the tables screen (this device only, localStorage
      `posflow_restaurant_main_device`; R-5); «دفع على نقطة البيع» sends the order's active lines to the POS (sessionStorage hand-off),
      the POS opens them in a cart named after the table (a new cart if the current one is not empty), one line per product, price =
      what the order showed (manualPrice, USD; weighted if one product had two prices), each line tagged `restaurantOrderId`; the same
      order never opens in two carts. Checkout (cash, digital, debt, split: CartPanel after the sale is queued) → `order_pay` op for every
      tagged order, queued behind the sale (server marks paid only if the invoice with that operation id exists; if the sale is refused
      for good the order stays open). Items added to the order after it went to the POS are NOT charged: the checkout shows a warning
      listing them (sell them in a new sale). Tests: restaurant-orders 41/41 (+9), red proof done.
      Decision taken (conservative, tell owner): the customer pays the order-time price, not a newer product price.
- [x] 1.5 External orders: create, send with driver, cancel, pay on return (same checkout path).
      Done (client, side branch): side panel «سفري» / «توصيل» (customer name, phone, address for delivery, notes) → the order dialog
      (same item picker); delivery «خرج مع السائق» (driver name) = op `order_send` (only an open delivery; server sets sent_at); after
      it leaves nothing is added (picker hidden; server guard), items can still be cancelled; pay on return = the same POS hand-off
      (order_pay accepts open or sent); cancel while open or sent. Tests: restaurant-orders 49/49 (+8), red proof done.
- [~] 1.6 Gates, docs (law D-58.., tracker, maps), owner test on real devices. Docs done (D-58a, tracker row); owner device test pending.
### Phase 2 — money rules (each needs a law decision + SQL approval)
- [x] 2.1 Tips with waiter (R-10a): [x] tip line at payment (D-59); [x] 2.1b per-waiter tip report (tables screen, owner; online read).
- [x] 2.2 Service charge (R-14): one % for all table orders, set by the owner on the main device (localStorage), line of the sale (D-59).
- [~] 2.3 Delivery (R-11a): [x] 2.3a fee typed per delivery order, line of the sale (D-59); [~] 2.3b driver pay: SQL applied live 2026-12-11 (`20261211000000`); client (pay dialog + driver account close) not done.
- [ ] 2.4 Ingredient purchase = expense (R-3) without a second drawer movement; purchases of dishes refused.
### Phase 3 — local network without internet (R-12)
- [~] 3.1 Pairing QR + pinned authenticated TLS and durable same-id events DONE for Android; 3.3 Android hub/client DONE (main c70d6c14, APK 1.5.318 / stable w82). 3.2 Electron hub remains OPEN. 3.4 Physical two-device acceptance remains OPEN; keep main app visible. See docs/RESTAURANT_LAN.md.

## 5. Log (newest first)
- 2026-12-11 — Owner approved («جدول دفعات السائقين تمام طبقه»); `20261211000000` applied live. Before: reset md5 `8bf8e26c…`, no table/columns.
  After: reset md5 `c7dee7e5…` and guard md5 `0c0af2fc…` = PGlite result; guard not executable by the app; no UPDATE/DELETE for the app; anon
  no SELECT; RLS on; realtime on; 2 order columns. Golden DRV 36/36, finance:sql 882/882. Owner: «weekly» = an open account the owner
  closes ANY day (pays the balance) and it starts again from zero → the payout row is the close; period = from the previous payout.
  Owner on 2.4: do not invent a new path, make the restaurant like the bakery (counted+sold = product; sold not counted; raw material
  bought in Purchases and spent as an expense); fractions only for kilo/bulk, never for pieces. Verified: the bakery today does NOT turn
  raw-material purchases into an expense (profit engine has no purchases; finalize creates a 99999 product) — told the owner, waiting.
- 2026-12-10 — Owner test: «منتج جاهز» items showed no stock count. Live check: «كولا 2 لتر» saved at 16:48 with quantity 100 but item_kind NULL. Cause: `item_kind` missing from the products column list in `supabase-store.ts` (filterTablePayload), so every insert/update/replay dropped the kind since 1.1 → all restaurant items stayed «no kind» (not counted on the server). Fixed + test `product-payload.test.ts` (red proof: 3 FAIL). Items saved before the fix must be re-saved with their kind.
- 2026-12-10 — Owner shipped phase 1 + 2.1–2.3a to main for testing (APK 1.5.316 + live w77). Owner test: product form fix (barcode shown in a restaurant; serial/IMEI/warranty hidden whatever the saved fields say) → main + live w78. 2.1b tip report: waiter = who opened the order; fully refunded invoices excluded; a partial refund of the tip line is NOT taken off (known limit).
- 2026-12-10 — 2.1–2.3a done on the side branch (D-59): system items by barcode (created once from the owner's device), pay step on the tables screen (service %, delivery fee, tip → lines of the same sale), owner service-% setting. Live sale function checked read-only: it refuses only negative line prices and keeps the sent price. Gates in the commit message. Not tested on a real device.
- 2026-12-10 — 1.6 docs: FINANCE_LAW D-58a (orders are not money; payment = normal sale; order-time price; uncovered items warned), tracker row. finance:check GREEN. Phase 2 blocked on owner answers (§3a).
- 2026-12-10 — 1.5 done on the side branch. Gates: tsc 0, lint clean, finance:check GREEN (restaurant-orders 49), build 0, maps ok. Red proof: send allowed for any open order → 2 FAIL. Owner repeated: main/APK only after the last phase.
- 2026-12-10 — 1.4 done on the side branch (see §4). Gates: tsc 0, lint clean, finance:check GREEN (restaurant-orders 41), build 0, maps ok. Red proof: orders-paid-by-cart emptied → FAIL; uncovered check disabled → 2 FAIL.
- 2026-12-10 — 1.3 done on the side branch (see §4). Gates: tsc 0, lint clean on changed files, finance:check GREEN (restaurant-orders 32, offline-adds 34), build 0, maps ok. Red proof: cancelled lines counted → 2 FAIL; busy-table archive allowed → FAIL; network failure not queued → exit 1; queue marker removed → FAIL.
- 2026-12-10 — Owner approved 1.2 and said: continue the phases; ship to main + APK + Telegram only after the LAST phase. `20261210110000` applied live, verified (md5 = PGlite for 4 functions, policies/RLS/realtime/grants).
- 2026-12-10 — 1.2 written: migration `20261210110000` (3 tables + guards + RLS + realtime + reset patch), golden `restaurant-orders.mjs` 51/51 alone and in finance:sql (848/848), rollback tested (restores reset md5 `096eae99…`). Live reset body + patch = PGlite body (`8bf8e26c…`), checked by a read-only query.
- 2026-12-10 — Owner approved; `20261210100000` applied live. Before: 3 bodies md5 = W-19 repo, 1 overload each, no column. After: md5 = PGlite result, column + check present, 0 products with a kind, grants unchanged.
- 2026-12-10 — 1.1 client done: `src/lib/restaurant-items.ts` (+ production test 16/16 in finance:check); `products-cloud.ts` maps
  `item_kind` (sent only when set); POS/ProductGrid hide ingredients and check stock per item; CartPanel deducts locally only counted lines
  (the full list still goes to the server, which decides); Products form: kind selector (restaurant, new item = dish), quantity field for
  counted kinds, cost kept for product/ingredient and 0 for dish (R-3), ingredient needs no sale price, switching a 99999 placeholder item
  to a counted kind starts at 0; Products list shows quantity per item. AR/EN keys added. Gates: tsc 0, finance:check GREEN (854), finance:sql GREEN 797/797, build 0, maps ok, lint clean on changed files.
- 2026-12-10 — 1.1 SQL done: migration 20261210100000 (patches sale/full refund/partial refund in place, column products.item_kind + check), golden `supabase/tests/golden/restaurant-kinds.mjs` registered in `scripts/finance-sql-check.mjs`, 17/17 alone. Purchases left unchanged (they already count stock in a restaurant).
- 2026-12-10 — Handoff created; decisions R-1..R-13 recorded; facts §2 verified; plan §4.
