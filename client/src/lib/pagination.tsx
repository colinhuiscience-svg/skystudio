export type HistoryPage<T> = { items: T[]; nextCursor: number | null };

export const nextHistoryPage = <T,>(last: HistoryPage<T>) =>
  last.nextCursor ?? undefined;

/** Derive the list from the current query snapshot, never accumulate deleted rows. */
export function flattenHistoryPages<T>(
  data: { pages: HistoryPage<T>[] } | undefined,
  identify: (item: T) => number = item => (item as { id: number }).id
): T[] {
  const rows = new Map<number, T>();
  for (const page of data?.pages ?? []) {
    for (const item of page.items) {
      // An overlapping older offset page must not replace a newer snapshot.
      const id = identify(item);
      if (!rows.has(id)) rows.set(id, item);
    }
  }
  return [...rows.values()];
}

/** Only called by an explicit complete-history check before an unprotected retry. */
export async function readCompleteHistory<T>(
  fetchPage: (cursor: number) => Promise<HistoryPage<T>>,
  accept: (item: T) => boolean,
  isCurrent: () => boolean
) {
  const pages: HistoryPage<T>[] = [];
  const pageParams: number[] = [];
  let cursor = 0;
  // Fail closed for malformed/unending responses, rather than claiming completion.
  for (let count = 0; count < 10_000; count++) {
    if (!isCurrent()) throw new Error("HISTORY_CONTEXT_CHANGED");
    const page = await fetchPage(cursor);
    if (
      !isCurrent() ||
      !page ||
      !Array.isArray(page.items) ||
      !page.items.every(accept) ||
      (page.nextCursor !== null &&
        (!Number.isSafeInteger(page.nextCursor) || page.nextCursor <= cursor))
    )
      throw new Error("HISTORY_CHECK_UNCONFIRMED");
    pages.push(page);
    pageParams.push(cursor);
    if (page.nextCursor === null) return { pages, pageParams };
    cursor = page.nextCursor;
  }
  throw new Error("HISTORY_CHECK_INCOMPLETE");
}

type PaginationProps = {
  count: number;
  noun: string;
  hasNextPage?: boolean;
  isFetching: boolean;
  loadMore: () => unknown;
  label?: string;
  disabled?: boolean;
};

export function HistoryPagination({
  count,
  noun,
  hasNextPage,
  isFetching,
  loadMore,
  label = `Load older ${noun}`,
  disabled = false,
}: PaginationProps) {
  return (
    <div className="sky-history-pagination">
      <p className="sky-muted" role="status">
        {count} {noun} loaded.
        {hasNextPage ? " Older history is not yet loaded." : ""}
      </p>
      {hasNextPage && (
        <button
          type="button"
          className="sky-quiet-btn"
          disabled={disabled || isFetching}
          onClick={() => {
            if (!disabled && !isFetching) void loadMore();
          }}
        >
          {isFetching ? "Loading older history…" : label}
        </button>
      )}
    </div>
  );
}
