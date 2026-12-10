import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import {
  flattenHistoryPages,
  HistoryPagination,
  nextHistoryPage,
  readCompleteHistory,
  type HistoryPage,
} from "./pagination";

type Row = { id: number; paperId: number; text: string };
const row = (id: number, paperId = 1): Row => ({
  id,
  paperId,
  text: `mark ${id}`,
});
const page = (items: Row[], nextCursor: number | null): HistoryPage<Row> => ({
  items,
  nextCursor,
});
afterEach(() => vi.unstubAllGlobals());

describe("fresh bounded client history snapshots", () => {
  it("deduplicates overlapping pages without replacing newer records or changing order", () => {
    const newest = { ...row(3), text: "current content" };
    expect(
      flattenHistoryPages({
        pages: [page([newest, row(2)], 2), page([row(3), row(1)], null)],
      })
    ).toEqual([newest, row(2), row(1)]);
  });

  it("supports the unchanged nested team/owner item shapes", () => {
    const first = { message: { id: 2 }, user: { id: 4, name: "Member" } };
    const second = { message: { id: 1 }, user: null };
    expect(
      flattenHistoryPages(
        {
          pages: [
            { items: [first], nextCursor: 1 },
            { items: [first, second], nextCursor: null },
          ],
        },
        item => item.message.id
      )
    ).toEqual([first, second]);
  });

  it("never accumulates removed rows across fresh query snapshots or another paper", () => {
    expect(
      flattenHistoryPages({
        pages: [page([row(3), row(2)], 2), page([row(1)], null)],
      })
    ).toHaveLength(3);
    expect(
      flattenHistoryPages({ pages: [page([row(3), row(1)], null)] })
    ).toEqual([row(3), row(1)]);
    expect(flattenHistoryPages({ pages: [page([row(9, 2)], null)] })).toEqual([
      row(9, 2),
    ]);
    expect(flattenHistoryPages<Row>(undefined)).toEqual([]);
  });

  it("uses a null cursor as the end, not as an automatic first-page retry", () => {
    expect(nextHistoryPage(page([], null))).toBeUndefined();
    expect(nextHistoryPage(page([row(1)], 30))).toBe(30);
  });

  it("an explicit legacy check reads every fresh page before claiming completeness", async () => {
    const fetchPage = vi.fn(async (cursor: number) =>
      cursor === 0 ? page([row(3)], 30) : page([row(2), row(1)], null)
    );
    const result = await readCompleteHistory(
      fetchPage,
      item => item.paperId === 1,
      () => true
    );
    expect(fetchPage.mock.calls).toEqual([[0], [30]]);
    expect(result.pageParams).toEqual([0, 30]);
    expect(flattenHistoryPages(result)).toEqual([row(3), row(2), row(1)]);
  });

  it.each([0, -1, 0.5, NaN, Infinity])(
    "fails closed on malformed or repeating next cursor %s",
    async cursor => {
      const fetchPage = vi.fn(async () => page([row(1)], cursor));
      await expect(
        readCompleteHistory(
          fetchPage,
          () => true,
          () => true
        )
      ).rejects.toThrow("HISTORY_CHECK_UNCONFIRMED");
      expect(fetchPage).toHaveBeenCalledTimes(1);
    }
  );

  it("does not authorize a legacy retry with another paper or a partial failed read", async () => {
    await expect(
      readCompleteHistory(
        async () => page([row(1, 2)], null),
        item => item.paperId === 1,
        () => true
      )
    ).rejects.toThrow();
    const fetchPage = vi.fn(async (cursor: number) => {
      if (cursor) throw new Error("LOCAL_FIXTURE_READ_FAILURE");
      return page([row(1)], 30);
    });
    await expect(
      readCompleteHistory(
        fetchPage,
        () => true,
        () => true
      )
    ).rejects.toThrow("LOCAL_FIXTURE_READ_FAILURE");
  });

  it("rejects a late page when the paper context changes and does not fetch further", async () => {
    let current = true;
    let resolve!: (value: HistoryPage<Row>) => void;
    const fetchPage = vi.fn(
      () =>
        new Promise<HistoryPage<Row>>(done => {
          resolve = done;
        })
    );
    const pending = readCompleteHistory(
      fetchPage,
      () => true,
      () => current
    );
    current = false;
    resolve(page([row(1)], 30));
    await expect(pending).rejects.toThrow("HISTORY_CHECK_UNCONFIRMED");
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("refetches all loaded pages through a real infinite observer so deleted marks cannot reappear", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    let rows = [row(4), row(3), row(2), row(1)];
    const calls: number[] = [];
    const observer = new InfiniteQueryObserver(client, {
      queryKey: [
        ["research", "annotationsPage"],
        { input: { paperId: 1, limit: 2 }, type: "infinite" },
      ],
      initialPageParam: 0,
      queryFn: async ({ pageParam }) => {
        calls.push(pageParam);
        return page(
          rows.slice(pageParam, pageParam + 2),
          pageParam + 2 < rows.length ? pageParam + 2 : null
        );
      },
      getNextPageParam: nextHistoryPage,
      enabled: false,
      retry: false,
    });
    const stop = observer.subscribe(() => undefined);
    try {
      await observer.refetch();
      expect(calls).toEqual([0]);
      await observer.fetchNextPage();
      expect(
        flattenHistoryPages(observer.getCurrentResult().data)
      ).toHaveLength(4);
      rows = [row(4), row(2), row(1)];
      calls.length = 0;
      await observer.refetch();
      expect(calls).toEqual([0, 2]);
      expect(flattenHistoryPages(observer.getCurrentResult().data)).toEqual(
        rows
      );
    } finally {
      stop();
      client.clear();
    }
  });

  it("renders honest loaded counts and a native accessible manual older-history button", () => {
    vi.stubGlobal("React", React);
    const more = vi.fn();
    const props = {
      count: 30,
      noun: "marks",
      hasNextPage: true,
      isFetching: false,
      loadMore: more,
    };
    const html = renderToStaticMarkup(
      React.createElement(HistoryPagination, props)
    );
    expect(html).toContain("30 marks loaded.");
    expect(html).toContain("Older history is not yet loaded.");
    expect(html).toContain('type="button"');
    expect(html).toContain("Load older marks");
    expect(more).not.toHaveBeenCalled();
    const tree = HistoryPagination(props);
    const button = tree.props.children[1];
    button.props.onClick();
    expect(more).toHaveBeenCalledTimes(1);
    const disabled = HistoryPagination({ ...props, disabled: true });
    disabled.props.children[1].props.onClick();
    expect(more).toHaveBeenCalledTimes(1);
    expect(
      renderToStaticMarkup(
        React.createElement(HistoryPagination, { ...props, hasNextPage: false })
      )
    ).not.toContain("Load older marks");
  });
});
