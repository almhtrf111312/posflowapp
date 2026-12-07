import { supabase } from '@/integrations/supabase/client';
const sb = supabase;
import { logActivity } from '@/lib/activity-log';

export interface StockCountItem {
  id?: string;
  count_id?: string;
  product_id: string;
  product_name?: string;
  expected_qty: number;
  actual_qty: number;
  variance: number;
  unit_cost: number;
  variance_value: number;
  notes?: string;
}

export interface StockCount {
  id: string;
  user_id: string;
  warehouse_id?: string | null;
  count_date: string;
  status: 'draft' | 'completed' | 'cancelled';
  notes?: string | null;
  counted_by?: string | null;
  counted_by_name?: string | null;
  total_variance_value: number;
  items_count: number;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
}

const ownerId = async (): Promise<string | null> => {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await sb
    .from('user_roles').select('owner_id').eq('user_id', user.id).maybeSingle();
  return data?.owner_id || user.id;
};

export async function listStockCounts(): Promise<StockCount[]> {
  const { data, error } = await sb
    .from('stock_counts').select('*').order('created_at', { ascending: false }).limit(200);
  if (error) { console.error(error); return []; }
  return (data || []) as StockCount[];
}

export async function getStockCountWithItems(id: string): Promise<{ count: StockCount; items: StockCountItem[] } | null> {
  const { data: count } = await sb.from('stock_counts').select('*').eq('id', id).maybeSingle();
  if (!count) return null;
  const { data: items } = await sb.from('stock_count_items').select('*').eq('count_id', id);
  return { count: count as StockCount, items: (items || []) as StockCountItem[] };
}

export async function saveStockCount(params: {
  id?: string;
  warehouse_id?: string | null;
  notes?: string;
  status: 'draft' | 'completed';
  items: StockCountItem[];
  applyAdjustments?: boolean;
}): Promise<string | null> {
  const owner = await ownerId();
  if (!owner) return null;
  const { data: { user } } = await supabase.auth.getUser();

  const totalVariance = params.items.reduce((s, i) => s + (i.variance_value || 0), 0);

  let countId = params.id;
  if (!countId) {
    const { data, error } = await sb.from('stock_counts').insert({
      user_id: owner,
      warehouse_id: params.warehouse_id || null,
      status: params.status,
      notes: params.notes || null,
      counted_by: user?.id || null,
      counted_by_name: user?.email || null,
      total_variance_value: totalVariance,
      items_count: params.items.length,
      completed_at: params.status === 'completed' ? new Date().toISOString() : null,
    }).select('id').single();
    if (error) { console.error(error); return null; }
    countId = data.id;
  } else {
    await sb.from('stock_counts').update({
      status: params.status,
      notes: params.notes || null,
      total_variance_value: totalVariance,
      items_count: params.items.length,
      completed_at: params.status === 'completed' ? new Date().toISOString() : null,
    }).eq('id', countId);
    await sb.from('stock_count_items').delete().eq('count_id', countId);
  }

  if (params.items.length > 0) {
    await sb.from('stock_count_items').insert(
      params.items.map(i => ({
        count_id: countId,
        product_id: i.product_id,
        product_name: i.product_name || null,
        expected_qty: i.expected_qty,
        actual_qty: i.actual_qty,
        variance: i.variance,
        unit_cost: i.unit_cost,
        variance_value: i.variance_value,
        notes: i.notes || null,
      }))
    );
  }

  // Apply adjustments + create damage records for negative variance
  if (params.status === 'completed' && params.applyAdjustments) {
    for (const it of params.items) {
      if (it.variance === 0) continue;
      // W-3 (migration 20261207070000): the counted quantity goes through adjust_stock_atomic, one operation per count line
      // (a re-save never applies twice); the difference from the expected quantity is applied, so a sale made while the
      // count was open is kept.
      const { adjustStockCloud } = await import('./products-cloud');
      await adjustStockCloud(it.product_id, {
        operationId: `count:${countId}:${it.product_id}`,
        quantity: it.actual_qty,
        seen: it.expected_qty,
        source: 'stock_count',
      });

      if (it.variance < 0) {
        const lostQty = Math.abs(it.variance);
        await sb.rpc('record_stock_damage_atomic', {
          _product_id: it.product_id,
          _warehouse_id: params.warehouse_id || null,
          _quantity: lostQty,
          _unit_cost: it.unit_cost,
          _reason: 'نقص جرد',
          _notes: null,
          _apply_to_stock: false,
          _source: 'stock_count',
          _source_ref: String(countId),
        });
      }
    }
  }

  logActivity('settings_changed' as never, `جرد فعلي - ${params.items.length} صنف، فروقات: ${totalVariance.toFixed(2)}`, {
    entityType: 'stock_count', entityId: countId, totalVariance, status: params.status
  });

  return countId || null;
}

export async function deleteStockCount(id: string): Promise<boolean> {
  const { error } = await sb.from('stock_counts').delete().eq('id', id);
  return !error;
}
