export const writes: string[] = [];

export const supabase = {
  auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
  from: (table: string) => ({
    upsert: async () => {
      writes.push(table);
      return { error: table === 'suppliers' ? { message: 'permission denied for table suppliers' } : null };
    },
  }),
  storage: {
    from: () => ({
      upload: async () => { writes.push('images'); return { error: null }; },
    }),
  },
};

export const loadCategoriesLocally = () => [];
