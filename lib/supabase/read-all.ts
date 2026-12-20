/**
 * Supabase's API (PostgREST) answers at most 1,000 rows per request ("max-rows"), whatever
 * .limit() asks, and says nothing when it cuts. A list that must be whole (the sitemap's job
 * offers, the "already open on another board" check, badge counts) is read page by page here,
 * the way large APIs page their results, so it never stops at 1,000 without anyone noticing.
 *
 * `page(from, to)` runs the query with .range(from, to). Give it an order that is unique
 * (end with .order("id")), or rows can repeat or be skipped between pages.
 */
export const PAGE_ROWS = 1000;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

export async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
  { max = 50_000, size = PAGE_ROWS }: { max?: number; size?: number } = {},
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  while (rows.length < max) {
    const want = Math.min(size, max - rows.length);
    const { data, error } = await page(rows.length, rows.length + want - 1);
    if (error) return { data: rows, error };
    const got = data ?? [];
    rows.push(...got);
    if (got.length < want) break;
  }
  return { data: rows, error: null };
}
