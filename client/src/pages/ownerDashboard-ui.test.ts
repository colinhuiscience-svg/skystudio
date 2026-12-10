import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import OwnerDashboard, {
  OwnerDecision,
  canConfirmOwnerPhase,
  isOwnerAccessError,
  ownerActionError,
  ownerEventLabel,
  ownerReasonError,
} from "./OwnerDashboard";

const fixtures = vi.hoisted(() => ({
  owner: true,
  phase: "beta",
  queue: "focuses",
  phaseTarget: null as string | null,
  loading: "",
  error: "",
  errorMessage: "temporary transport failure",
  empty: false,
  queries: [] as { name: string; enabled: boolean | undefined }[],
  mutations: [] as string[],
  payloads: [] as { name: string; input: unknown }[],
  refetches: [] as string[],
  decisions: [] as {
    itemKey: string;
    options: { value: string; label: string; maxLength?: number }[];
    onDecision: (value: string, reason: string) => Promise<void>;
  }[],
}));

// Select the desired initial queue or confirmation state for SSR only. No DOM/browser.
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    createElement: (...args: Parameters<typeof actual.createElement>) => {
      const [type, props] = args;
      if (typeof type === "function" && type.name === "OwnerDecision") {
        fixtures.decisions.push(
          props as unknown as (typeof fixtures.decisions)[number]
        );
      }
      return actual.createElement(...args);
    },
    useState: (initial: unknown) =>
      actual.useState(
        initial === "focuses"
          ? fixtures.queue
          : initial === null
            ? fixtures.phaseTarget
            : initial
      ),
  };
});

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    cancelQueries: vi.fn(async () => undefined),
    removeQueries: vi.fn(),
  }),
}));
vi.mock("@trpc/react-query", () => ({ getQueryKey: () => [["owner"]] }));

vi.mock("@/lib/trpc", () => {
  const feedback = {
    feedback: {
      id: 12,
      articleId: 40,
      authorId: 2,
      body: "The methods section needs a clearer control group.",
      aiReason:
        "Appeal pending manual review. Previous decision: Rejected by model",
      createdAt: new Date("2026-12-01T09:00:00Z"),
    },
    author: { name: "Peer reviewer" },
    article: { id: 40, title: "A study of small clouds", authorId: 3 },
  };
  const query = (
    name: string,
    data: unknown,
    options?: { enabled?: boolean }
  ) => {
    fixtures.queries.push({ name, enabled: options?.enabled });
    return {
      data,
      isLoading:
        fixtures.loading === name ||
        (fixtures.loading === "queues" &&
          ["feedbackPage", "focusPage", "blockersPage"].includes(name)),
      isFetching:
        fixtures.loading === name ||
        (fixtures.loading === "queues" &&
          ["feedbackPage", "focusPage", "blockersPage"].includes(name)),
      isError:
        fixtures.error === name ||
        (fixtures.error === "queues" &&
          ["feedbackPage", "focusPage", "blockersPage"].includes(name)),
      error:
        fixtures.error === name ||
        (fixtures.error === "queues" &&
          ["feedbackPage", "focusPage", "blockersPage"].includes(name))
          ? { message: fixtures.errorMessage }
          : null,
      refetch: vi.fn(async () => {
        fixtures.refetches.push(name);
        return { data, isError: false };
      }),
    };
  };
  const mutation = (name: string) => ({
    mutate: vi.fn(() => fixtures.mutations.push(name)),
    mutateAsync: vi.fn(async (input: unknown) => {
      fixtures.mutations.push(name);
      fixtures.payloads.push({ name, input });
      return { changed: true };
    }),
    isPending: false,
    isError: false,
    error: null,
    reset: vi.fn(),
  });
  const queueData = () => ({
    feedback: fixtures.empty ? [] : [feedback],
    focuses: fixtures.empty
      ? []
      : [
          {
            id: 2,
            name: "Focus student",
            focus: "Atmospheric physics",
            focusValidated: false,
            focusValidationNote:
              "Provider unavailable; manual validation required",
            updatedAt: "2026-12-01T09:00:00Z",
          },
        ],
    reports: fixtures.empty
      ? []
      : [
          {
            id: 6,
            reporterId: 2,
            targetType: "feedback_appeal",
            targetId: 12,
            reason: "feedback_appeal",
            details: "Please reconsider the specific control-group suggestion.",
            evidence: null,
            status: "open",
            reviewerNote: null,
            createdAt: new Date("2026-12-01T09:00:00Z"),
          },
          {
            id: 7,
            reporterId: 5,
            targetType: "article",
            targetId: 40,
            reason: "Attribution concern",
            details: "Reported article details",
            evidence: "Evidence supplied by student",
            status: "reviewing",
            reviewerNote: "Initial recorded review note",
            createdAt: new Date("2026-12-01T09:00:00Z"),
          },
          {
            id: 8,
            reporterId: 5,
            targetType: "user",
            targetId: 3,
            reason: "Closed report fixture",
            details: "This should not be displayed by default",
            evidence: null,
            status: "resolved",
            reviewerNote: null,
            createdAt: new Date("2026-12-01T09:00:00Z"),
          },
        ],
    blockers: fixtures.empty
      ? []
      : [
          {
            id: 9,
            userId: 5,
            task: "Save an annotation",
            blocker: "The save button did not complete",
            severity: "high",
            details: "Open a paper and save a note",
            status: "open",
            followUp: false,
            createdAt: new Date("2026-12-01T09:00:00Z"),
          },
          {
            id: 10,
            userId: 6,
            task: "Restore a draft",
            blocker: "The revision list did not load",
            severity: "medium",
            details: null,
            status: "triaged",
            followUp: true,
            createdAt: new Date("2026-12-01T09:00:00Z"),
          },
        ],
  });
  const historyQuery = (name: string, items: unknown[], options: any) => ({
    ...query(
      name,
      { pages: [{ items, nextCursor: null }], pageParams: [0] },
      options
    ),
    hasNextPage: false,
    fetchNextPage: vi.fn(),
  });
  return {
    trpc: {
      owner: {
        status: {
          useQuery: (_input: unknown, options: { enabled?: boolean }) =>
            query(
              "status",
              { owner: fixtures.owner, phase: fixtures.phase },
              options
            ),
        },
        unlock: { useMutation: () => mutation("unlock") },
        lock: { useMutation: () => mutation("lock") },
        reportsPage: {
          useQuery: (input: any, options: any) =>
            query(
              "reportsPage",
              {
                items:
                  fixtures.empty || input.status === "closed"
                    ? []
                    : [
                        {
                          id: 6,
                          reporterId: 2,
                          targetType: "feedback_appeal",
                          targetId: 12,
                          reason: "feedback_appeal",
                          details:
                            "Please reconsider the specific control-group suggestion.",
                          evidence: null,
                          status: "open",
                          reviewerNote: null,
                          createdAt: new Date("2026-12-01T09:00:00Z"),
                        },
                        {
                          id: 7,
                          reporterId: 5,
                          targetType: "article",
                          targetId: 40,
                          reason: "Attribution concern",
                          details: "Reported article details",
                          evidence: "Evidence supplied by student",
                          status: "reviewing",
                          reviewerNote: "Initial recorded review note",
                          createdAt: new Date("2026-12-01T09:00:00Z"),
                        },
                      ],
                nextOffset: null,
              },
              options
            ),
        },
        analytics: {
          useQuery: (_input: unknown, options: { enabled?: boolean }) =>
            query(
              "analytics",
              {
                users: 8,
                articles: 3,
                feedback: 2,
                donationCents: 1250,
                donations: 2,
                publishedArticles: 2,
                timeframeDays: 30,
                recentArticles: fixtures.empty
                  ? []
                  : [{ date: "2026-12-01", count: 3 }],
              },
              options
            ),
        },
        activation: {
          useQuery: (_input: unknown, options: { enabled?: boolean }) =>
            query(
              "activation",
              {
                timeframeDays: 30,
                since: "2026-11-07T09:00:00Z",
                events: [
                  {
                    name: "studio_opened",
                    count: fixtures.empty ? 0 : 4,
                    users: fixtures.empty ? 0 : 2,
                  },
                  { name: "draft_saved", count: 0, users: 0 },
                ],
              },
              options
            ),
        },
        pendingFeedbackPage: {
          useInfiniteQuery: (_input: unknown, options: any) =>
            historyQuery("feedbackPage", queueData().feedback, options),
        },
        pendingFocusPage: {
          useInfiniteQuery: (_input: unknown, options: any) =>
            historyQuery("focusPage", queueData().focuses, options),
        },
        blockersPage: {
          useInfiniteQuery: (_input: unknown, options: any) =>
            historyQuery("blockersPage", queueData().blockers, options),
        },
        reviewFeedback: { useMutation: () => mutation("reviewFeedback") },
        reviewFocus: { useMutation: () => mutation("reviewFocus") },
        resolveReport: { useMutation: () => mutation("resolveReport") },
        articleVisibility: { useMutation: () => mutation("articleVisibility") },
        triageBlocker: { useMutation: () => mutation("triageBlocker") },
        setPhase: { useMutation: () => mutation("setPhase") },
      },
    },
  };
});

const render = () => renderToStaticMarkup(createElement(OwnerDashboard));
const source = () =>
  readFileSync(new URL("./OwnerDashboard.tsx", import.meta.url), "utf8");

beforeEach(() => {
  vi.stubGlobal("React", React);
  fixtures.owner = true;
  fixtures.phase = "beta";
  fixtures.queue = "focuses";
  fixtures.phaseTarget = null;
  fixtures.loading = "";
  fixtures.error = "";
  fixtures.errorMessage = "temporary transport failure";
  fixtures.empty = false;
  fixtures.queries = [];
  fixtures.mutations = [];
  fixtures.payloads = [];
  fixtures.refetches = [];
  fixtures.decisions = [];
});
afterEach(() => vi.unstubAllGlobals());

describe("owner-only operations SSR", () => {
  it("fails closed while checking access and never performs a mutation during render", () => {
    fixtures.loading = "status";
    const html = render();
    expect(html).toContain("Checking owner access");
    expect(html).not.toContain("Atmospheric physics");
    expect(fixtures.mutations).toEqual([]);
  });

  it("disables all owner data queries when the separate owner gate is locked", () => {
    fixtures.owner = false;
    const html = render();
    expect(html).toContain("Owner access code");
    expect(html).toMatch(/type="password"/);
    expect(html).toMatch(/maxlength="128"/i);
    expect(html).not.toContain("Focus student");
    expect(
      fixtures.queries
        .filter(item => item.name !== "status")
        .every(item => item.enabled === false)
    ).toBe(true);
  });

  it("hides cached private data on owner status error", () => {
    fixtures.error = "status";
    const html = render();
    expect(html).toContain("Private data remains hidden");
    expect(html).toContain("Retry access check");
    expect(html).not.toContain("Atmospheric physics");
    expect(
      fixtures.queries
        .filter(item => item.name !== "status")
        .every(item => item.enabled === false)
    ).toBe(true);
  });

  it.each([
    "analytics",
    "activation",
    "feedbackPage",
    "focusPage",
    "blockersPage",
  ])("hides every queue and metric after an owner denial from %s", name => {
    fixtures.error = name;
    fixtures.errorMessage = "OWNER_ACCESS_REQUIRED";
    const html = render();
    expect(html).toContain("Cached private data is hidden");
    expect(html).not.toContain("Atmospheric physics");
    expect(html).not.toContain("Opt-in events");
  });

  it("keeps independent review queues usable when operational analytics fails", () => {
    fixtures.error = "analytics";
    const html = render();
    expect(html).toContain("Retry loading");
    expect(html).toContain("Atmospheric physics");
    expect(html).toContain("Opt-in activation metrics");
  });

  it("keeps metrics visible when queues fail and does not show cached queue content", () => {
    fixtures.error = "queues";
    const html = render();
    expect(html).toContain("Retry loading");
    expect(html).toContain("Opt-in activation metrics");
    expect(html).not.toContain("Atmospheric physics");
    expect(html).toContain("Focus (—)");
  });

  it("renders focus evidence and two manual decision choices", () => {
    const html = render();
    expect(html).toContain("Atmospheric physics");
    expect(html).toContain("Provider unavailable; manual validation required");
    expect(html).toContain("Approve focus");
    expect(html).toContain("Reject focus");
    expect(html).toContain("Focus (1 loaded)");
    expect(html).toContain("Appeals (1 loaded)");
    expect(html).toContain("Reports (1 loaded)");
    expect(fixtures.mutations).toEqual([]);
  });

  it("renders the exact nested feedback projection and links open appeals", () => {
    fixtures.queue = "feedback";
    const html = render();
    expect(html).toContain("Peer reviewer");
    expect(html).toContain("A study of small clouds");
    expect(html).toContain(
      "The methods section needs a clearer control group."
    );
    expect(html).toContain("This feedback has an open appeal");
    expect(html).toContain("Approve feedback");
    expect(html).toContain("Reject feedback");
  });

  it("shows appeal evidence and the pending feedback decision rather than a fake separate reward", () => {
    fixtures.queue = "appeals";
    const html = render();
    expect(html).toContain("Feedback appeal #6");
    expect(html).toContain("Please reconsider");
    expect(html).toContain("Previous decision: Rejected by model");
    expect(html).toContain("Approve feedback");
    expect(html).toContain("Reject feedback");
    expect(html).not.toContain("Hide article (reversible)");
  });

  it("limits reversible article actions to applicable article reports and shows report evidence", () => {
    fixtures.queue = "reports";
    const html = render();
    expect(html).toContain("Report #7");
    expect(html).toContain("Evidence supplied by student");
    expect(html).toContain("Initial recorded review note");
    expect(html).toContain("Start review");
    expect(html).toContain("Resolve report");
    expect(html).toContain("Dismiss report");
    expect(html).toContain("Hide article (reversible)");
    expect(html).toContain("Restore article visibility");
    expect(html).toContain("does not delete the article");
    expect(html).not.toContain("Closed report fixture");
  });

  it("shows blocker severity, consent and honest status-only rationale limitations", () => {
    fixtures.queue = "blockers";
    const html = render();
    expect(html).toContain("high severity");
    expect(html).toContain("Open a paper and save a note");
    expect(html).toContain("not opted in; do not contact");
    expect(html).toContain("Follow-up contact: opted in");
    expect(html.match(/Mark triaged/g)).toHaveLength(1);
    expect(html.match(/Close blocker/g)).toHaveLength(2);
    expect(html).toContain("does not delete the submission or certify a fix");
    expect(source()).toContain("Blocker status API stores only the status");
  });

  it.each(["focuses", "feedback", "appeals", "reports", "blockers"])(
    "shows an honest empty %s queue",
    name => {
      fixtures.queue = name;
      fixtures.empty = true;
      const html = render();
      expect(html).toMatch(
        /No (focuses|feedback|open items|open or triaged blockers)/
      );
      expect(html).toContain("No opt-in activation events observed");
      expect(fixtures.mutations).toEqual([]);
    }
  );

  it("shows independent loading states and maintains the cloud utility classes", () => {
    fixtures.loading = "queues";
    const html = render();
    expect(html).toContain("Loading this data");
    expect(html).toContain("utility-screen utility-owner owner-shell");
    expect(html).toContain("Opt-in activation metrics");
    expect(html).not.toContain("Atmospheric physics");
  });

  it("labels opt-in counts without claiming a full-population funnel", () => {
    const html = render();
    expect(html).toContain("Opt-in events");
    expect(html).toContain("Distinct opt-in users");
    expect(html).toContain("not full-population counts or conversion rates");
    expect(html).toContain("do not add rows");
    expect(html).toContain("$12.50");
    expect(html).toContain(
      "Operational totals are not opt-in activation metrics"
    );
  });

  it("requires opening the phase confirmation and does not mutate the phase during SSR", () => {
    const html = render();
    expect(html).toContain("Review public admission change");
    expect(html).not.toContain('id="owner-phase-confirm"');
    expect(html).toContain("not publication or hosting");
    expect(html).toContain("single-use invite bindings");
    expect(fixtures.mutations).toEqual([]);
  });

  it("renders a typed and acknowledged phase confirmation with the mutation disabled by default", () => {
    fixtures.phaseTarget = "public";
    const html = render();
    expect(html).toContain("Confirm BETA → PUBLIC admission");
    expect(html).toContain("Type PUBLIC to confirm");
    expect(html).toContain('id="owner-phase-confirm"');
    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*>Confirm public admission/
    );
    expect(html).toContain("does not publish or deploy");
    expect(fixtures.mutations).toEqual([]);
  });

  it("makes reopening beta explicitly non-restorative and retains current links", () => {
    fixtures.phase = "public";
    const html = render();
    expect(html).toContain("Review reopening beta");
    expect(html).toContain("does not automatically restore expired benefits");
    expect(html).toContain('href="/dashboard"');
    expect(html).toContain('href="/status"');
  });
});

describe("owner decision safety helpers", () => {
  it("requires specific trimmed reasons and respects each API maximum", () => {
    expect(ownerReasonError("")).toMatch(/at least 10/);
    expect(ownerReasonError("             ")).toMatch(/at least 10/);
    expect(ownerReasonError("short")).toMatch(/at least 10/);
    expect(ownerReasonError("  abcdefghij  ")).toBe("");
    expect(ownerReasonError("a".repeat(1000))).toBe("");
    expect(ownerReasonError("a".repeat(1001))).toMatch(/1000/);
    expect(ownerReasonError("a".repeat(4000), 4000)).toBe("");
    expect(ownerReasonError("a".repeat(4001), 4000)).toMatch(/4000/);
  });

  it("requires exact typed phase, acknowledgement, a real change and non-pending state", () => {
    expect(canConfirmOwnerPhase("beta", "public", "PUBLIC", true)).toBe(true);
    expect(canConfirmOwnerPhase("beta", "public", " PUBLIC ", true)).toBe(true);
    expect(canConfirmOwnerPhase("beta", "public", "public", true)).toBe(false);
    expect(canConfirmOwnerPhase("beta", "public", "PUBLIC", false)).toBe(false);
    expect(canConfirmOwnerPhase("beta", "public", "PUBLIC", true, true)).toBe(
      false
    );
    expect(canConfirmOwnerPhase("beta", "beta", "BETA", true)).toBe(false);
    expect(canConfirmOwnerPhase("public", "beta", "BETA", true)).toBe(true);
  });

  it("keeps manual decision buttons staged, never a one-click mutation", () => {
    const html = renderToStaticMarkup(
      createElement(OwnerDecision, {
        itemKey: "fixture",
        options: [{ value: "approved", label: "Approve feedback" }],
        onDecision: vi.fn(async () => undefined),
      })
    );
    expect(html).toMatch(/type="button"/);
    expect(html).not.toContain("Confirm:");
    expect(source()).toContain("await queues.refetch()");
    expect(source()).toContain("reason.trim()");
    expect(source()).not.toContain("localStorage");
    expect(source()).not.toContain("window.confirm");
  });

  it("provides bounded action errors without exposing raw server details", () => {
    expect(isOwnerAccessError("OWNER_ACCESS_REQUIRED")).toBe(true);
    expect(isOwnerAccessError("temporary transport failure")).toBe(false);
    expect(ownerActionError("OWNER_ACCESS_REQUIRED")).toContain("expired");
    expect(ownerActionError("FEEDBACK_REVIEW_CONFLICT")).toContain("Refresh");
    expect(ownerActionError("ARTICLE_NOT_FOUND")).toContain("Refresh");
    expect(ownerActionError("AUTH_RATE_LIMITED")).toContain("Wait");
    expect(
      ownerActionError("stack with secret database/provider details")
    ).not.toContain("secret");
  });

  it("labels observed activation event names without fabricating metrics", () => {
    expect(ownerEventLabel("article_published")).toBe("Article published");
    expect(ownerEventLabel("future_event")).toBe("future event");
  });
});

// Exercise the component's item callbacks against isolated RPC spies, never live routes.
describe("owner item action contracts with mocked RPCs", () => {
  const reason = "Evidence reviewed and decision explained.";
  const decision = (itemKey: string) => {
    render();
    const item = fixtures.decisions.find(item => item.itemKey === itemKey);
    expect(item, `Expected an item decision for ${itemKey}`).toBeDefined();
    return item!;
  };
  const expectRefresh = () => {
    expect(fixtures.refetches).toEqual(
      expect.arrayContaining(["feedbackPage", "focusPage", "blockersPage"])
    );
    expect(fixtures.refetches).toContain("analytics");
    expect(fixtures.mutations).not.toContain("setPhase");
  };

  it.each(["approved", "rejected"])(
    "sends a %s focus decision by user ID and refreshes queues",
    async status => {
      await decision("focus-2").onDecision(status, reason);
      expect(fixtures.payloads).toEqual([
        {
          name: "reviewFocus",
          input: {
            userId: 2,
            approved: status === "approved",
            reason,
            expectedFocus: "Atmospheric physics",
            expectedStatus: "Provider unavailable; manual validation required",
          },
        },
      ]);
      expectRefresh();
    }
  );

  it.each(["approved", "rejected"])(
    "sends a %s feedback decision using the nested feedback ID",
    async status => {
      fixtures.queue = "feedback";
      await decision("feedback-12").onDecision(status, reason);
      expect(fixtures.payloads).toEqual([
        { name: "reviewFeedback", input: { id: 12, status, reason } },
      ]);
      expectRefresh();
    }
  );

  it("resolves an appeal through the feedback decision, not a separate reward/report call", async () => {
    fixtures.queue = "appeals";
    await decision("report-6").onDecision("approved", reason);
    expect(fixtures.payloads).toEqual([
      { name: "reviewFeedback", input: { id: 12, status: "approved", reason } },
    ]);
    expectRefresh();
  });

  it.each(["reviewing", "resolved", "dismissed"])(
    "sends report state %s with a recorded reviewer note, without touching visibility",
    async status => {
      fixtures.queue = "reports";
      await decision("report-7").onDecision(status, reason);
      expect(fixtures.payloads).toEqual([
        {
          name: "resolveReport",
          input: { id: 7, status, reviewerNote: reason },
        },
      ]);
      expectRefresh();
    }
  );

  it.each(["hide", "restore"])(
    "makes %s an article-specific, reversible action with the correct reason bound",
    async action => {
      fixtures.queue = "reports";
      const item = decision("report-7");
      expect(
        item.options.find(option => option.value === action)?.maxLength
      ).toBe(1000);
      await item.onDecision(action, reason);
      expect(fixtures.payloads).toEqual([
        {
          name: "articleVisibility",
          input: { articleId: 40, hidden: action === "hide", reason },
        },
      ]);
      expectRefresh();
    }
  );

  it.each(["triaged", "closed"])(
    "sends blocker state %s using the exact status-only API contract",
    async status => {
      fixtures.queue = "blockers";
      await decision("blocker-9").onDecision(status, reason);
      expect(fixtures.payloads).toEqual([
        { name: "triageBlocker", input: { id: 9, status } },
      ]);
      expectRefresh();
    }
  );
});
