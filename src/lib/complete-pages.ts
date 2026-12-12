// A PostgREST response can be shorter than the requested range even before the last page.
// Callers use a stable unique order and count: 'exact'. Never publish an incomplete result.
export async function completePages<T extends { id?: unknown }>(
  read: (from: number, to: number) => PromiseLike<{
    data: T[] | null; count: number | null; error: { message: string } | null;
  }>,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<unknown>();
  let expected: number | undefined;
  do {
    const { data, count, error } = await read(rows.length, rows.length + 999);
    if (error) throw new Error(error.message);
    if (!Array.isArray(data) || count == null || !Number.isSafeInteger(count) || count < 0 ||
        (expected !== undefined && count !== expected) || rows.length + data.length > count ||
        (!data.length && rows.length < count)) {
      throw new Error('تعذّرت قراءة السجل كاملاً. أعد المحاولة.');
    }
    expected = count;
    for (const row of data) {
      if (row.id != null) {
        if (seen.has(row.id)) throw new Error('تغيّر السجل أثناء القراءة. أعد المحاولة.');
        seen.add(row.id);
      }
      rows.push(row);
    }
  } while (rows.length < expected);
  return rows;
}
