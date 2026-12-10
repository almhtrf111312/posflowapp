# HANDOFF — Restaurant mode (وضع المطعم)

> Read this FIRST after any context reset. It says where the work is and what comes next.
> Owner-facing language: Arabic. Code/commits: English. Bound by `AGENTS.md` + `docs/FINANCE_LAW.md` (money parts).
> Branch: `ccr-314e44c1-2l3j3i` (side branch). Main only when the owner says so. SQL: show it, apply live only with explicit approval.

## 0. Current position (update this block at every step)
- **Phase:** 1 — foundations (no new money behaviour).
- **Step in progress:** 1.1 item kinds (product / dish / ingredient).
- **Last commit of this work:** (none yet)
- **SQL waiting for owner approval:** `supabase/migrations/20261210100000_restaurant_item_kinds.sql` (NOT applied; golden `RK` 17/17 incl. red proof; rollback `supabase/live-snapshots/ROLLBACK_20261210100000_restaurant_item_kinds.sql`). Before applying: check live md5 of the 3 functions = repo W-19 bodies.
- **Next action:** 1.1 client part (product form kind, POS hides ingredients, per-item stock checks, dish cost 0), then gates.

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

## 4. Plan and progress
### Phase 1 — foundations (no new money rule)
- [ ] 1.1 Item kinds: migration (column + per-line counted rule in sale / refund / partial refund; ingredient never sold), golden test,
      client (product form kind field in restaurant, POS hides ingredients, stock checks per item, dish cost 0 per R-3). SQL → owner approval.
- [ ] 1.2 Tables and orders storage: migration (3 tables, RLS = store members, realtime), golden test for RLS/isolation. SQL → owner approval.
- [ ] 1.3 Tables screen (tablet/desktop): add/rename tables, grid busy/free, side panel, open table, add/cancel items, waiter name.
- [ ] 1.4 Pay a table on the main device: load into the POS cart → existing checkout → order marked paid with its invoice (idempotent).
- [ ] 1.5 External orders: create, send with driver, cancel, pay on return (same checkout path).
- [ ] 1.6 Gates, docs (law D-58.., tracker, maps), owner test on real devices.
### Phase 2 — money rules (each needs a law decision + SQL approval)
- [ ] 2.1 Tips with waiter (R-10), per-waiter tip report.
- [ ] 2.2 Service charge.
- [ ] 2.3 Delivery fee + driver pay options (R-11).
- [ ] 2.4 Ingredient purchase = expense (R-3) without a second drawer movement; purchases of dishes refused.
### Phase 3 — local network without internet (R-12)
- [ ] 3.1 Protocol + pairing (QR, signed messages). 3.2 Electron hub. 3.3 Android hub/client plugin. 3.4 Real-device test by the owner.

## 5. Log (newest first)
- 2026-12-10 — 1.1 SQL done: migration 20261210100000 (patches sale/full refund/partial refund in place, column products.item_kind + check), golden `supabase/tests/golden/restaurant-kinds.mjs` registered in `scripts/finance-sql-check.mjs`, 17/17 alone. Purchases left unchanged (they already count stock in a restaurant).
- 2026-12-10 — Handoff created; decisions R-1..R-13 recorded; facts §2 verified; plan §4.
