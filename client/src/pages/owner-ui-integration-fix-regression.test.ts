import { beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
const fixtures = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  calls: [] as any[],
  queries: [] as any[],
  refetches: [] as string[],
  cache: [] as string[],
  owner: true,
  ownerError: "",
  adminError: "",
  adminCode: "",
  adminFetching: false,
  lockSuccess: true,
  cancelNeverSettles: false,
  result: { changed: true, status: "resolved" } as any,
  focus: "Reviewed safe physics question",
  note: "Manual review required",
  open: [
    {
      id: 17,
      reporterId: 424242,
      targetType: "article",
      targetId: 8,
      reason: "Evidence concern",
      status: "open",
      createdAt: new Date("2026-12-01"),
    },
  ] as any[],
  closed: [
    {
      id: 2,
      reporterId: 1,
      targetType: "user",
      targetId: 2,
      reason: "Old closed report",
      status: "resolved",
      createdAt: new Date("2026-11-01"),
    },
  ] as any[],
  nextOpen: 100 as number | null,
  nextClosed: 100 as number | null,
  reportError: "",
}));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState(initial: any) {
      const index = fixtures.cursor++;
      if (!(index in fixtures.slots))
        fixtures.slots[index] =
          typeof initial === "function" ? initial() : initial;
      return [
        fixtures.slots[index],
        (next: any) => {
          fixtures.slots[index] =
            typeof next === "function" ? next(fixtures.slots[index]) : next;
        },
      ];
    },
  };
});
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    cancelQueries: vi.fn(() => {
      fixtures.cache.push("cancel owner");
      return fixtures.cancelNeverSettles
        ? new Promise<void>(() => undefined)
        : Promise.resolve();
    }),
    removeQueries: vi.fn(() => {
      fixtures.cache.push("remove owner");
    }),
  }),
}));
vi.mock("@trpc/react-query", () => ({ getQueryKey: () => [["owner"]] }));
vi.mock("@/lib/trpc", () => {
  const query = (name: string, data: any, input?: any, options?: any) => {
    fixtures.queries.push({ name, input, options });
    const error =
      name === "admin"
        ? fixtures.adminError
        : name === "status"
          ? fixtures.ownerError
          : name === "open" || name === "closed"
            ? fixtures.reportError
            : "";
    return {
      data,
      isLoading: false,
      isFetching: name === "admin" && fixtures.adminFetching,
      isError: Boolean(error),
      error: error
        ? { message: error, data: { code: fixtures.adminCode } }
        : null,
      refetch: vi.fn(async () => {
        fixtures.refetches.push(name);
        return { data, isError: false };
      }),
    };
  };
  const mutation = (name: string, options?: any) => ({
    isPending: false,
    isError: false,
    error: null,
    reset: vi.fn(),
    mutate: vi.fn(),
    mutateAsync: vi.fn(async (input: any) => {
      fixtures.calls.push({ name, input });
      const result =
        name === "lock" ? { success: fixtures.lockSuccess } : fixtures.result;
      if (result instanceof Error) throw result;
      await options?.onSuccess?.(result);
      return result;
    }),
  });
  return {
    trpc: {
      owner: {
        status: {
          useQuery: (input: any, options: any) =>
            query(
              "status",
              { owner: fixtures.owner, phase: "beta" },
              input,
              options
            ),
        },
        analytics: {
          useQuery: (input: any, options: any) =>
            query(
              "analytics",
              {
                users: 3,
                articles: 2,
                feedback: 0,
                donationCents: 0,
                donations: 0,
                publishedArticles: 1,
                recentArticles: [],
                timeframeDays: input.days,
              },
              input,
              options
            ),
        },
        activation: {
          useQuery: (input: any, options: any) =>
            query(
              "activation",
              { timeframeDays: input.days, since: "2026-11-01", events: [] },
              input,
              options
            ),
        },
        pendingFeedbackPage: {
          useInfiniteQuery: (input: any, options: any) => ({
            ...query(
              "feedbackPage",
              { pages: [{ items: [], nextCursor: null }], pageParams: [0] },
              input,
              options
            ),
            hasNextPage: false,
            fetchNextPage: vi.fn(),
          }),
        },
        pendingFocusPage: {
          useInfiniteQuery: (input: any, options: any) => ({
            ...query(
              "focusPage",
              {
                pages: [
                  {
                    items: [
                      {
                        id: 1,
                        name: "Focus student",
                        focus: fixtures.focus,
                        focusValidated: false,
                        focusValidationNote: fixtures.note,
                      },
                    ],
                    nextCursor: null,
                  },
                ],
                pageParams: [0],
              },
              input,
              options
            ),
            hasNextPage: false,
            fetchNextPage: vi.fn(),
          }),
        },
        blockersPage: {
          useInfiniteQuery: (input: any, options: any) => ({
            ...query(
              "blockersPage",
              {
                pages: [
                  {
                    items: [
                      {
                        id: 9,
                        task: "Save work",
                        userId: 1,
                        blocker: "Save failed",
                        severity: "high",
                        status: "open",
                        followUp: false,
                      },
                    ],
                    nextCursor: null,
                  },
                ],
                pageParams: [0],
              },
              input,
              options
            ),
            hasNextPage: false,
            fetchNextPage: vi.fn(),
          }),
        },
        reportsPage: {
          useQuery: (input: any, options: any) =>
            query(
              input.status,
              {
                items:
                  input.status === "open" ? fixtures.open : fixtures.closed,
                nextOffset:
                  input.status === "open"
                    ? fixtures.nextOpen
                    : fixtures.nextClosed,
              },
              input,
              options
            ),
        },
        lock: { useMutation: (options: any) => mutation("lock", options) },
        unlock: { useMutation: (options: any) => mutation("unlock", options) },
        reviewFeedback: { useMutation: () => mutation("reviewFeedback") },
        reviewFocus: { useMutation: () => mutation("reviewFocus") },
        resolveReport: { useMutation: () => mutation("resolveReport") },
        articleVisibility: { useMutation: () => mutation("articleVisibility") },
        triageBlocker: { useMutation: () => mutation("triageBlocker") },
        setPhase: { useMutation: () => mutation("setPhase") },
      },
      payments: {
        adminEvents: {
          useQuery: (input: any, options: any) =>
            query(
              "admin",
              [
                {
                  id: "private-event",
                  type: "private.cached.event",
                  createdAt: new Date(),
                },
              ],
              input,
              options
            ),
        },
      },
    },
  };
});
vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: any) =>
    React.createElement("a", { href, ...props }, children),
}));
import OwnerDashboard, { OwnerDecision } from "./OwnerDashboard";
import AdminPayments from "./AdminPayments";
const walk = (node: any): any[] =>
  node == null || typeof node !== "object"
    ? []
    : Array.isArray(node)
      ? node.flatMap(walk)
      : [node, ...walk(node.props?.children)];
function owner() {
  fixtures.cursor = 0;
  return OwnerDashboard();
}
function html(element: any) {
  return renderToStaticMarkup(element);
}
function button(element: any, label: string) {
  const found = walk(element).find(
    node => node.type === "button" && html(node).includes(label)
  );
  expect(found, label).toBeDefined();
  return found;
}
function queue(name: string) {
  button(owner(), name).props.onClick();
  return owner();
}
function decision(element: any, key: string) {
  const found = walk(element).find(
    node => node.type === OwnerDecision && node.props.itemKey === key
  );
  expect(found, key).toBeDefined();
  return found;
}
beforeEach(() => {
  fixtures.slots = [];
  fixtures.cursor = 0;
  fixtures.calls = [];
  fixtures.queries = [];
  fixtures.refetches = [];
  fixtures.cache = [];
  fixtures.owner = true;
  fixtures.ownerError = "";
  fixtures.adminError = "";
  fixtures.adminCode = "";
  fixtures.adminFetching = false;
  fixtures.lockSuccess = true;
  fixtures.cancelNeverSettles = false;
  fixtures.result = { changed: true, status: "resolved" };
  fixtures.focus = "Reviewed safe physics question";
  fixtures.note = "Manual review required";
  fixtures.nextOpen = 100;
  fixtures.nextClosed = 100;
  fixtures.reportError = "";
  vi.stubGlobal("React", React);
});
describe("owner-ui-fix distinctive integrated-source regressions", () => {
  it("owner-ui-fix lock confirms server success, removes owner cache and hides even stale owner:true", async () => {
    await button(owner(), "Lock owner dashboard").props.onClick();
    expect(fixtures.calls).toEqual([{ name: "lock", input: undefined }]);
    expect(fixtures.cache).toEqual(["cancel owner", "remove owner"]);
    expect(html(owner())).not.toContain("Reviewed safe physics question");
    expect(html(owner())).toContain("Owner access code");
    const latest = fixtures.queries
      .slice(-8)
      .filter(row =>
        [
          "analytics",
          "activation",
          "feedbackPage",
          "focusPage",
          "blockersPage",
          "open",
          "closed",
        ].includes(row.name)
      );
    expect(latest.every(row => row.options.enabled === false)).toBe(true);
  });
  it("owner-ui-fix confirmed locking removes caches without waiting for cancellation to settle", async () => {
    fixtures.cancelNeverSettles = true;
    await button(owner(), "Lock owner dashboard").props.onClick();
    expect(fixtures.cache).toEqual(["cancel owner", "remove owner"]);
    expect(html(owner())).toContain("Owner access code");
    expect(html(owner())).not.toContain("Reviewed safe physics question");
  });
  it("owner-ui-fix does not clear caches or claim lock when server result is unconfirmed", async () => {
    fixtures.lockSuccess = false;
    await button(owner(), "Lock owner dashboard").props.onClick();
    expect(fixtures.cache).toEqual([]);
    expect(html(owner())).toContain("could not be confirmed");
  });
  it("owner-ui-fix active report API filters before paging and retains Next when this type page has no matches", () => {
    let element = queue("Reports");
    expect(fixtures.queries.find(row => row.name === "open").input).toEqual({
      status: "open",
      limit: 100,
      offset: 0,
    });
    expect(
      fixtures.queries.find(row => row.name === "closed").options.enabled
    ).toBe(false);
    walk(element)
      .find(node => node.type === "input" && node.props.type === "search")
      .props.onChange({ target: { value: "no matching evidence" } });
    element = owner();
    expect(html(element)).toContain("No items match your search.");
    button(element, "Next active reports").props.onClick();
    owner();
    expect(
      fixtures.queries.filter(row => row.name === "open").at(-1).input.offset
    ).toBe(100);
  });
  it("owner-ui-fix independently pages closed history without replacing active reports", () => {
    let element = queue("Reports");
    const checkbox = walk(element).find(
      node => node.type === "input" && node.props.type === "checkbox"
    );
    checkbox.props.onChange({ target: { checked: true } });
    element = owner();
    expect(html(element)).toContain("Report #17");
    expect(html(element)).toContain("Old closed report");
    button(element, "Next closed history").props.onClick();
    owner();
    expect(
      fixtures.queries.filter(row => row.name === "open").at(-1).input.offset
    ).toBe(0);
    expect(
      fixtures.queries.filter(row => row.name === "closed").at(-1).input.offset
    ).toBe(100);
  });
  it("owner-ui-fix a report transport failure hides cached reports rather than claiming an empty queue", () => {
    fixtures.reportError = "NETWORK_ERROR";
    const element = queue("Reports");
    expect(html(element)).not.toContain("Report #17");
    expect(html(element)).toContain("Retry loading");
    expect(html(element)).not.toContain("No open items");
  });
  it("owner-ui-fix focus passes the displayed focus and existing routing-note snapshot", async () => {
    await decision(owner(), "focus-1").props.onDecision(
      "approved",
      "Reviewed original focus evidence."
    );
    expect(fixtures.calls).toEqual([
      {
        name: "reviewFocus",
        input: {
          userId: 1,
          approved: true,
          reason: "Reviewed original focus evidence.",
          expectedFocus: fixtures.focus,
          expectedStatus: fixtures.note,
        },
      },
    ]);
  });
  it("owner-ui-fix a focus conflict refreshes queues and never announces approval", async () => {
    fixtures.result = new Error("FOCUS_REVIEW_CONFLICT");
    await expect(
      decision(owner(), "focus-1").props.onDecision(
        "approved",
        "Reviewed original focus evidence."
      )
    ).rejects.toThrow("FOCUS_REVIEW_CONFLICT");
    expect(fixtures.refetches).toEqual(
      expect.arrayContaining(["feedbackPage", "focusPage", "blockersPage"])
    );
    expect(html(owner())).not.toContain("Focus for user #1 approved.");
  });
  it("owner-ui-fix explicit unchanged focus preserves staged intent and never announces approval", async () => {
    fixtures.result = { changed: false };
    const result = await decision(owner(), "focus-1").props.onDecision(
      "approved",
      "Reviewed original focus evidence."
    );
    expect(result).toBe(false);
    expect(fixtures.refetches).toEqual(
      expect.arrayContaining(["feedbackPage", "focusPage", "blockersPage"])
    );
    expect(html(owner())).not.toContain("Focus for user #1 approved.");
  });
  it.each(["report-17", "blocker-9"])(
    "owner-ui-fix unchanged %s returns false, refreshes and never claims requested status",
    async key => {
      fixtures.result = { changed: false, status: "closed" };
      const element = queue(key.startsWith("report") ? "Reports" : "Blockers");
      const result = await decision(element, key).props.onDecision(
        key.startsWith("report") ? "resolved" : "triaged",
        "Reviewed evidence carefully."
      );
      expect(result).toBe(false);
      expect(fixtures.refetches).toEqual(
        expect.arrayContaining(["feedbackPage", "focusPage", "blockersPage"])
      );
      expect(html(owner())).not.toContain(
        key.startsWith("report")
          ? "Report #17 marked resolved"
          : "Blocker #9 marked triaged"
      );
    }
  );
  it("owner-ui-fix report not found preserves a failed decision and refreshes instead of claiming success", async () => {
    fixtures.result = new Error("REPORT_NOT_FOUND");
    await expect(
      decision(queue("Reports"), "report-17").props.onDecision(
        "resolved",
        "Reviewed evidence carefully."
      )
    ).rejects.toThrow("REPORT_NOT_FOUND");
    expect(fixtures.refetches).toContain("open");
    expect(html(owner())).not.toContain("Report #17 marked resolved");
  });
  it("owner-ui-fix OwnerDecision keeps local choice and rationale on changed:false", async () => {
    const props = {
      itemKey: "retained",
      options: [{ value: "resolved", label: "Resolve report" }],
      onDecision: vi.fn(async () => false),
    };
    fixtures.slots = [];
    fixtures.cursor = 0;
    let element = OwnerDecision(props);
    button(element, "Resolve report").props.onClick();
    fixtures.cursor = 0;
    element = OwnerDecision(props);
    walk(element)
      .find(node => node.type === "textarea")
      .props.onChange({
        target: { value: "Do not discard this careful rationale." },
      });
    fixtures.cursor = 0;
    element = OwnerDecision(props);
    await walk(element)
      .find(node => node.type === "form")
      .props.onSubmit({ preventDefault() {} });
    fixtures.cursor = 0;
    element = OwnerDecision(props);
    expect(
      walk(element).find(node => node.type === "textarea").props.value
    ).toBe("Do not discard this careful rationale.");
    expect(html(element)).toContain("Confirm: Resolve report");
  });
  it("owner-ui-fix OwnerDecision submits the staged callback, not a replacement focus after refetch", async () => {
    const original = vi.fn(async () => false),
      replacement = vi.fn(async () => false);
    const props = {
      itemKey: "snapshot",
      options: [{ value: "approved", label: "Approve focus" }],
      onDecision: original,
    };
    fixtures.slots = [];
    fixtures.cursor = 0;
    let element = OwnerDecision(props);
    button(element, "Approve focus").props.onClick();
    fixtures.cursor = 0;
    element = OwnerDecision(props);
    walk(element)
      .find(node => node.type === "textarea")
      .props.onChange({
        target: { value: "Original focus evidence reviewed." },
      });
    fixtures.cursor = 0;
    element = OwnerDecision({ ...props, onDecision: replacement });
    await walk(element)
      .find(node => node.type === "form")
      .props.onSubmit({ preventDefault() {} });
    expect(original).toHaveBeenCalledTimes(1);
    expect(original).toHaveBeenCalledWith(
      "approved",
      "Original focus evidence reviewed."
    );
    expect(replacement).not.toHaveBeenCalled();
  });
  it.each(["FORBIDDEN", "UNAUTHORIZED"])(
    "owner-ui-fix typed admin %s denial hides private cache and retains access wording",
    code => {
      fixtures.adminError = "Request denied";
      fixtures.adminCode = code;
      const element = AdminPayments();
      expect(html(element)).toContain("restricted to SKY administrators");
      expect(html(element)).not.toContain("private.cached.event");
    }
  );
  it("owner-ui-fix transient admin failure offers disabled busy retry and hides private cache", () => {
    fixtures.adminError = "raw transport details secret";
    fixtures.adminFetching = true;
    const element = AdminPayments();
    expect(html(element)).not.toContain("restricted to SKY administrators");
    expect(html(element)).not.toContain("private.cached.event");
    expect(html(element)).not.toContain("secret");
    expect(button(element, "Retry").props.disabled).toBe(true);
  });
  it("owner-ui-fix retry calls only the mocked admin read", async () => {
    fixtures.adminError = "NETWORK_ERROR";
    await button(AdminPayments(), "Retry").props.onClick();
    expect(fixtures.refetches).toEqual(["admin"]);
    expect(fixtures.calls).toEqual([]);
  });
});
