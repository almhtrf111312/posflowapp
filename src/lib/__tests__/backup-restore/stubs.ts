/* eslint-disable @typescript-eslint/no-explicit-any */
export const writes: string[] = [];
export const reads: string[] = [];
export const failRead = new Set<string>();

export const supabase = {
  auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
  from: (table: string) => ({
    // Backup reads (W-15 follow-up): one row per table unless the table is in failRead.
    select: () => {
      reads.push(table);
      const result = failRead.has(table)
        ? { data: null, error: { message: `permission denied for table ${table}` } }
        : { data: [{ id: `${table}-1`, user_id: 'owner' }], count: 1, error: null };
      const q: any = {
        eq: () => q, in: () => q, order: () => q, range: () => q,
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(result).then(ok, ko),
      };
      return q;
    },
    upsert: async () => {
      writes.push(table);
      return { error: table === 'suppliers' ? { message: 'permission denied for table suppliers' } : null };
    },
  }),
  storage: {
    from: () => ({
      download: async () => ({ data: null, error: { message: 'none' } }),
      upload: async () => { writes.push('images'); return { error: null }; },
    }),
  },
};

export const loadCategoriesLocally = () => [];
