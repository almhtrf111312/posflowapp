// Supabase stub for serials-weak-network.test.ts: every query either never answers (a weak/fake network that the phone
// still reports as "online") or answers at once, switched by globalThis.__serialNet.
type Mode = 'hang' | 'ok';
const g = globalThis as unknown as { __serialNet: Mode; __serialRows: Array<Record<string, unknown>> };
g.__serialNet = 'hang';
g.__serialRows = [];
const query = () => {
  const q: Record<string, unknown> = {};
  const self = () => q;
  for (const m of ['select', 'in', 'eq', 'order', 'limit', 'range']) q[m] = self;
  q.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
    if (g.__serialNet === 'hang') return new Promise(() => {}).then(res, rej);
    return Promise.resolve({ data: g.__serialRows, error: null }).then(res, rej);
  };
  return q;
};
export const supabase = { from: () => query() };
