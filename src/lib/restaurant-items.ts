/**
 * Restaurant item kinds (owner 2026-12-10, docs/HANDOFF.md R-2 / R-3; server rule in migration 20261210100000).
 *
 * In a restaurant:
 *   - 'product'    ready item bought and sold as is (cola, juice): counted, keeps its real cost.
 *   - 'dish'       made item (shawarma sandwich): sold without a count; cost 0 in the invoice because its ingredients are
 *                  counted as expenses when bought (R-3) — never both, or the cost would be counted twice.
 *   - 'ingredient' raw material (meat, corn, ketchup): bought and counted, never sold (hidden from the sale screen).
 *   - no kind      an item saved before the kinds existed: behaves as before (not counted, cost 0).
 * Other store types ignore the kind: a general store always counts; bakery and repair never count.
 */
import { isNoInventoryMode } from './store-type-config';

export type ItemKind = 'product' | 'dish' | 'ingredient';
export const ITEM_KINDS: readonly ItemKind[] = ['product', 'dish', 'ingredient'];

export interface KindedItem { itemKind?: string | null; barcode?: string | null }

export const RESTAURANT_SYSTEM_BARCODES = {
  service: 'POSFLOW-RESTAURANT-SERVICE', delivery: 'POSFLOW-RESTAURANT-DELIVERY', tip: 'POSFLOW-RESTAURANT-TIP',
};
const reserved = new Set(Object.values(RESTAURANT_SYSTEM_BARCODES));
export function isCatalogProduct(item: {barcode?: string | null}) {
  return !reserved.has(item.barcode?.trim() ?? '');
}

/** The same fee on two offline devices must replay with the same product primary key. */
export async function restaurantFeeId(owner: string, barcode: string) {
  if (!owner || !reserved.has(barcode)) throw new Error('Invalid restaurant fee identity');
  const input = new TextEncoder().encode(owner + '/' + barcode);
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input)).slice(0, 16);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (b, i) => ([4,6,8,10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0')).join('');
}

/** A valid kind, or undefined (unknown text, empty, null). */
export function normalizeItemKind(value: unknown): ItemKind | undefined {
  return typeof value === 'string' && (ITEM_KINDS as readonly string[]).includes(value) ? (value as ItemKind) : undefined;
}

/** Whether the item's stock is counted (checked and deducted at the sale) in this store type. Mirrors the server rule. */
export function isItemCounted(item: KindedItem | null | undefined, storeType: string): boolean {
  if (!isNoInventoryMode(storeType)) return true;
  if (storeType !== 'restaurant') return false;
  const kind = normalizeItemKind(item?.itemKind);
  return kind === 'product' || kind === 'ingredient';
}

/** Whether the item can be sold (an ingredient in a restaurant cannot; the server refuses it too). */
export function isItemSellable(item: KindedItem | null | undefined, storeType: string): boolean {
  if (item && !isCatalogProduct(item)) return false;
  return !(storeType === 'restaurant' && normalizeItemKind(item?.itemKind) === 'ingredient');
}

/**
 * Whether the product form keeps the entered cost. Bakery/restaurant items without a count are saved at cost 0 (as before);
 * repair keeps its cost; a restaurant 'product' or 'ingredient' keeps its real cost (a counted item needs it for profit and stock value).
 */
export function itemKeepsCost(item: KindedItem | null | undefined, storeType: string): boolean {
  if (!isNoInventoryMode(storeType) || storeType === 'repair') return true;
  return storeType === 'restaurant' && isItemCounted(item, storeType);
}
