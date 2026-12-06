// Column order for every cashbox currency matrix: USD first, then the store's enabled currencies in their settings order,
// then any other currency that only appears in the data (sorted). Pure, so the shift and general-drawer matrices agree.
export function orderCurrencyColumns(present: Iterable<string>, enabledOrder: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (c: string) => { const k = c.toUpperCase(); if (!seen.has(k)) { seen.add(k); out.push(k); } };
  const have = new Set(Array.from(present, c => c.toUpperCase()));
  add('USD');
  enabledOrder.forEach(c => { if (have.has(c.toUpperCase())) add(c); });
  Array.from(have).filter(c => !seen.has(c)).sort().forEach(add);
  return out;
}
