import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  current: [] as any[],
  cursor: 0,
  effects: [] as any[],
  stores: new Map<string, any[]>(),
  teams: [
    { id: 1, name: "Room A", createdAt: new Date("2026-01-01") },
    { id: 2, name: "Room B", createdAt: new Date("2026-01-01") },
  ],
  sent: [
    {
      request: { id: 10, status: "pending" },
      recipient: { id: 2, name: "Teammate" },
    },
  ] as any[],
  incoming: [] as any[],
  usage: { active: 0, pending: 3, limit: 3 },
  consent: { allConsented: true, memberCount: 2, consentingCount: 2 },
  consentError: "",
  messagesError: "",
  sendError: "",
  messages: [
    {
      message: { id: 1, userId: 2, role: "user", content: "saved question" },
      user: { id: 2, name: "Teammate" },
    },
  ] as any[],
  consentFetching: false,
  queryRefs: {} as Record<string, any>,
  queryOptions: {} as Record<string, any>,
  mutations: {} as Record<string, any>,
  utils: {} as any,
  calls: [] as any[],
  pending: false,
}));
vi.mock("react", async importOriginal => {
  const real = await importOriginal<any>();
  return {
    ...real,
    useState(initial: any) {
      const state = h.current,
        i = h.cursor++;
      if (!(i in state))
        state[i] = typeof initial === "function" ? initial() : initial;
      return [
        state[i],
        (value: any) => {
          state[i] = typeof value === "function" ? value(state[i]) : value;
        },
      ];
    },
    useRef(initial: any) {
      const state = h.current,
        i = h.cursor++;
      if (!(i in state)) state[i] = { current: initial };
      return state[i];
    },
    useEffect(fn: any, deps: any[]) {
      const state = h.current,
        i = h.cursor++;
      if (!(i in state) || deps.some((x, j) => !Object.is(x, state[i]?.[j]))) {
        state[i] = deps;
        h.effects.push(fn);
      }
    },
  };
});
vi.mock("@/lib/trpc", () => {
  const query = (data: any, error = "", name = "", opts: any = {}) => {
    h.queryOptions[name] = opts;
    const refetch = vi.fn(async () => ({
      data,
      error: error ? { message: error } : null,
    }));
    h.queryRefs[name] = refetch;
    return {
      data,
      error: error ? { message: error } : null,
      isError: Boolean(error),
      isLoading: false,
      isFetching: name === "consent" && h.consentFetching,
      refetch,
    };
  };
  const mutation = (name: string, opts: any) => {
    h.mutations[name] = opts;
    return {
      mutate: vi.fn((input: any) => h.calls.push({ name, input })),
      isPending: h.pending,
      error: name === "send" && h.sendError ? { message: h.sendError } : null,
      reset: vi.fn(),
    };
  };
  return {
    trpc: {
      partnerships: {
        sent: { useQuery: () => query(h.sent, "", "sent") },
        cancel: { useMutation: (o: any) => mutation("cancel", o) },
        incoming: { useQuery: () => query(h.incoming, "", "incoming") },
        usage: { useQuery: () => query(h.usage, "", "usage") },
        accept: { useMutation: (o: any) => mutation("accept", o) },
        reject: { useMutation: (o: any) => mutation("reject", o) },
      },
      teams: {
        leave: { useMutation: (o: any) => mutation("leave", o) },
        list: { useQuery: () => query(h.teams, "", "list") },
        consent: {
          useQuery: (_i: any, o: any) =>
            query(h.consent, h.consentError, "consent", o),
        },
        messagesPage: {
          useInfiniteQuery: (_i: any, o: any) => ({
            ...query(
              {
                pages: [{ items: h.messages, nextCursor: null }],
                pageParams: [0],
              },
              h.messagesError,
              "messages",
              o
            ),
            hasNextPage: false,
            fetchNextPage: vi.fn(),
          }),
        },
        send: { useMutation: (o: any) => mutation("send", o) },
      },
      useUtils: () => h.utils,
    },
  };
});
vi.mock("@shared/aiAllowance", () => ({
  canAttemptAiCredit(u: any, now = new Date()) {
    return (
      (Number.isFinite(u.aiCredits) && u.aiCredits > 0) ||
      (Boolean(u.premium) &&
        ["nebula", "supernova"].includes(u.planTier) &&
        u.aiCredits === 0 &&
        u.aiCreditsResetAt != null &&
        Number.isFinite(new Date(u.aiCreditsResetAt).getTime()) &&
        new Date(u.aiCreditsResetAt).getTime() <= now.getTime())
    );
  },
}));
import * as React from "react";
import TeamsView, { getTeamSendGate, formatTeamError } from "./Teams";
const user = {
  id: 1,
  premium: true,
  planTier: "nebula",
  aiCredits: 5,
  aiProcessingConsent: true,
};
let activeRoom: string | undefined;
function render(fn: any, props: any, key: string) {
  if (!h.stores.has(key)) h.stores.set(key, []);
  h.current = h.stores.get(key)!;
  h.cursor = 0;
  h.effects = [];
  const node = fn(props);
  const effects = h.effects.slice();
  effects.forEach(fn => fn());
  return node;
}
function nodes(node: any): any[] {
  if (node == null || typeof node === "boolean") return [];
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (typeof node !== "object") return [node];
  return [node, ...nodes(node.props?.children)];
}
function view() {
  return render(TeamsView, { user, showToast: vi.fn() }, "view");
}
function room(v = view(), u: any = user) {
  const element = nodes(v).find(
    x => typeof x.type === "function" && x.type.name === "TeamRoom"
  );
  if (!element) throw new Error("NO_ROOM");
  const key = `room:${element.key}`;
  if (activeRoom && activeRoom !== key) h.stores.delete(activeRoom);
  activeRoom = key;
  return render(element.type, { ...element.props, user: u }, key);
}
function textarea(r: any) {
  return nodes(r).find(x => x.type === "textarea");
}
function text(r: any) {
  return nodes(r)
    .filter(x => typeof x === "string" || typeof x === "number")
    .join(" ");
}
let accountId = 100;
beforeEach(() => {
  user.id = ++accountId;
  expect(process.env.DATABASE_URL).toBe("");
  vi.stubGlobal("React", React);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("AUDIT_FORBIDS_FETCH");
    })
  );
  h.stores.clear();
  activeRoom = undefined;
  h.consentFetching = false;
  h.queryRefs = {};
  h.calls = [];
  h.mutations = {};
  h.queryOptions = {};
  h.pending = false;
  h.teams = [
    { id: 1, name: "Room A", createdAt: new Date("2026-01-01") },
    { id: 2, name: "Room B", createdAt: new Date("2026-01-01") },
  ];
  h.sent = [{ id: 10, status: "pending", recipientName: "Teammate" }];
  h.incoming = [];
  h.usage = { active: 0, pending: 3, limit: 3 };
  h.consent = { allConsented: true, memberCount: 2, consentingCount: 2 };
  h.consentError = "";
  h.messagesError = "";
  h.sendError = "";
  h.utils = {
    teams: {
      list: { invalidate: vi.fn() },
      messages: { reset: vi.fn() },
      messagesPage: { reset: vi.fn() },
      consent: { reset: vi.fn() },
    },
    partnerships: {
      incoming: { invalidate: vi.fn() },
      usage: { invalidate: vi.fn() },
      sent: { invalidate: vi.fn() },
    },
    auth: {
      me: { invalidate: vi.fn(), fetch: vi.fn(async () => ({ ...user })) },
    },
    profile: { me: { invalidate: vi.fn() } },
  };
});
afterEach(() => vi.unstubAllGlobals());
describe("teams-ui-fix original safe real-component controls", () => {
  it("blocked status hides cached message, preserves failed prompt and disables composer", () => {
    let r = room();
    textarea(r).props.onChange({
      target: { value: "keep my failed question" },
    });
    h.sendError = "CONCIERGE_PROVIDER_ERROR";
    r = room();
    expect(textarea(r).props.value).toBe("keep my failed question");
    h.consentError = "NO_CONTACT_RESTRICTED";
    r = room();
    expect(text(r)).not.toContain("saved question");
    expect(textarea(r).props.disabled).toBe(true);
  });
  it("pending send disables composer and submit, blank prompt cannot send", () => {
    let r = room();
    nodes(r)
      .find(x => x.type === "form")
      .props.onSubmit({ preventDefault: vi.fn() });
    expect(h.calls).toHaveLength(0);
    h.pending = true;
    r = room();
    expect(textarea(r).props.disabled).toBe(true);
    expect(
      nodes(r).find(x => x.type === "button" && x.props.type === "submit").props
        .disabled
    ).toBe(true);
  });
  it("successful send clears original room prompt and refreshes sender balances/history", () => {
    let r = room();
    textarea(r).props.onChange({ target: { value: "  joint question  " } });
    r = room();
    nodes(r)
      .find(x => x.type === "form")
      .props.onSubmit({ preventDefault: vi.fn() });
    expect(h.calls[0]).toEqual({
      name: "send",
      input: { teamId: 1, prompt: "joint question" },
    });
    h.mutations.send.onSuccess({ creditsRemaining: 4 });
    r = room();
    expect(textarea(r).props.value).toBe("");
    expect(text(r)).toContain("4");
    expect(h.utils.auth.me.invalidate).toHaveBeenCalled();
  });
});
describe("teams-ui-fix original red-capable team UI gaps", () => {
  it("DRAFT-SWITCH: switching A to B and back preserves the unsent A draft", () => {
    let v = view();
    let r = room(v);
    textarea(r).props.onChange({ target: { value: "unsent room A question" } });
    nodes(v)
      .find(
        x =>
          x.type === "button" &&
          x.props.className?.includes("sky-team-item") &&
          x.props["aria-pressed"] === false
      )
      .props.onClick();
    v = view();
    r = room(v);
    expect(textarea(r).props.value).toBe("");
    nodes(v)
      .find(
        x =>
          x.type === "button" &&
          x.props.className?.includes("sky-team-item") &&
          x.props["aria-pressed"] === false
      )
      .props.onClick();
    r = room(view());
    expect(textarea(r).props.value).toBe("unsent room A question");
  });
  it("DEFAULT-SWITCH: a background list reorder does not change the open default room", () => {
    let v = view();
    let r = room(v);
    textarea(r).props.onChange({ target: { value: "working in room A" } });
    h.teams = [h.teams[1], h.teams[0]];
    v = view();
    r = room(v);
    expect(text(r)).toContain("Room A");
    expect(textarea(r).props.value).toBe("working in room A");
  });
  it("OUTGOING-CANCEL: reserved outgoing requests have an accessible cancellation control", () => {
    const v = view();
    expect(
      nodes(v).some(
        x =>
          x.type === "button" && /cancel.*(request|invitation)/i.test(text(x))
      )
    ).toBe(true);
  });
  it("CAPACITY: usage shows reserved pending slots instead of misleading 0/3", () => {
    const v = view();
    expect(text(v)).not.toContain("0 / 3");
    expect(text(v)).toMatch(/3.*(reserved|pending)|3\/3/);
  });
  it("DECLINE-CACHE: declining invalidates reserved partnership usage", () => {
    view();
    h.mutations.reject.onSuccess({ changed: true });
    expect(h.utils.partnerships.usage.invalidate).toHaveBeenCalled();
  });
  it("MONTHLY-RESET: an eligible sender with an expired reset can reach server rollover", () => {
    const gate = getTeamSendGate({
      user: { ...user, aiCredits: 0, aiCreditsResetAt: new Date("2026-01-01") },
      credits: 0,
      consent: h.consent,
    });
    expect(gate.canSend).toBe(true);
  });
  it("LIVE-ROOM: an idle room refreshes teammate messages or offers refresh without an error", () => {
    const r = room();
    const opts = h.queryOptions.messages;
    expect(
      Boolean(opts.refetchInterval) ||
        nodes(r).some(
          x =>
            x.type === "button" &&
            /refresh|retry history|load new/i.test(text(x))
        )
    ).toBe(true);
  });
  it("SESSION-REVOKED: stale session auth hides cached shared history", () => {
    h.sendError = "SESSION_REVOKED";
    const r = room();
    expect(text(r)).not.toContain("saved question");
    expect(textarea(r).props.disabled).toBe(true);
  });
  it("ERROR-MAPPING: recipient-at-limit is not reported as the sender at limit", () => {
    expect(formatTeamError("PARTNERSHIP_LIMIT_REACHED")).toMatch(
      /limit|capacity/
    );
  });
});

function button(r: any, label: RegExp) {
  return nodes(r).find(x => x.type === "button" && label.test(text(x)));
}
function submit(r: any) {
  nodes(r)
    .find(x => x.type === "form")
    .props.onSubmit({ preventDefault: vi.fn() });
}
function viewAs(u: any) {
  return render(TeamsView, { user: u, showToast: vi.fn() }, "view");
}
function expectUsageInvalidated() {
  for (const key of ["incoming", "sent", "usage"])
    expect(h.utils.partnerships[key].invalidate).toHaveBeenCalled();
}
describe("teams-ui-fix lifecycle and privacy regressions", () => {
  it("TEAMS-UI-FIX-CANCEL owns the exact request and invalidates every reservation cache", () => {
    const b = button(view(), /cancel invitation/i);
    expect(b).toBeDefined();
    b.props.onClick();
    expect(h.calls).toEqual([{ name: "cancel", input: { requestId: 10 } }]);
    h.mutations.cancel.onSuccess({ changed: true });
    expectUsageInvalidated();
  });
  it("TEAMS-UI-FIX-ACCEPT-DECLINE refresh all capacity caches without switching an existing room", () => {
    view();
    h.mutations.accept.onSuccess({ teamId: 3, partnershipId: 8 });
    expectUsageInvalidated();
    expect(text(room(view()))).toContain("Room A");
    h.mutations.reject.onSuccess({ changed: false });
    expectUsageInvalidated();
  });
  it("TEAMS-UI-FIX-CANCEL-PENDING disables reservation actions while busy", () => {
    h.pending = true;
    expect(button(view(), /cancel|cancelling/i).props.disabled).toBe(true);
  });
  it("TEAMS-UI-FIX-LEAVE-CANCEL never sends an unconfirmed leave", () => {
    const confirm = vi.fn((_message: string) => false);
    vi.stubGlobal("window", {
      confirm,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const b = button(room(), /leave team/i);
    expect(b).toBeDefined();
    b.props.onClick();
    expect(confirm).toHaveBeenCalled();
    expect(confirm.mock.calls[0][0]).toMatch(/permanent|cannot be undone/i);
    expect(confirm.mock.calls[0][0]).toMatch(/preserv/i);
    expect(h.calls).toHaveLength(0);
  });
  it("TEAMS-UI-FIX-LEAVE-SUCCESS hides stale former-room caches without switching rooms or deleting history", () => {
    vi.stubGlobal("window", {
      confirm: vi.fn(() => true),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    button(room(), /leave team/i).props.onClick();
    expect(h.calls).toEqual([{ name: "leave", input: { teamId: 1 } }]);
    h.mutations.leave.onSuccess({ left: true }, { teamId: 1 });
    const v = view();
    expect(
      nodes(v).some(
        x => typeof x.type === "function" && x.type.name === "TeamRoom"
      )
    ).toBe(false);
    expect(text(v)).toMatch(/no longer available|unavailable|choose another/i);
    expect(h.messages[0].message.content).toBe("saved question");
    expect(h.utils.teams.messages.reset).toHaveBeenCalledWith({ teamId: 1 });
    expect(h.utils.teams.messagesPage.reset).toHaveBeenCalledWith({
      teamId: 1,
    });
    expect(h.utils.teams.consent.reset).toHaveBeenCalledWith({ teamId: 1 });
    expectUsageInvalidated();
  });
  it("TEAMS-UI-FIX-LEAVE-FAILURE preserves access and drafts until confirmed server success", () => {
    let r = room();
    textarea(r).props.onChange({ target: { value: "leave failure draft" } });
    h.mutations.leave.onError({
      message: "PRIVATE_DRIVER_ERROR:mysql password",
    });
    r = room(view());
    expect(textarea(r).props.value).toBe("leave failure draft");
    expect(text(r)).toContain("saved question");
    expect(h.utils.teams.messages.reset).not.toHaveBeenCalled();
    expect(h.utils.teams.messagesPage.reset).not.toHaveBeenCalled();
  });
  it("TEAMS-UI-FIX-MISSING-SELECTION never substitutes a different room silently", () => {
    let r = room();
    textarea(r).props.onChange({ target: { value: "Room A only" } });
    h.teams = [h.teams[1]];
    const v = view();
    expect(
      nodes(v).some(
        x => typeof x.type === "function" && x.type.name === "TeamRoom"
      )
    ).toBe(false);
    expect(text(v)).toMatch(/unavailable|no longer available/i);
    nodes(v)
      .find(
        x => x.type === "button" && x.props.className?.includes("sky-team-item")
      )
      .props.onClick();
    r = room(view());
    expect(text(r)).toContain("Room B");
    expect(textarea(r).props.value).toBe("");
  });
  it("TEAMS-UI-FIX-ACCOUNT-DRAFTS isolate accounts and preserve account-local return", () => {
    const first = { ...user };
    let r = room(viewAs(first), first);
    textarea(r).props.onChange({ target: { value: "private first question" } });
    const second = { ...user, id: user.id + 10000 };
    const transition = viewAs(second);
    expect(text(transition)).not.toContain("private first question");
    r = room(viewAs(second), second);
    expect(textarea(r).props.value).toBe("");
    submit(r);
    expect(h.calls).toHaveLength(0);
    textarea(r).props.onChange({ target: { value: "second question" } });
    r = room(viewAs(first), first);
    expect(textarea(r).props.value).toBe("private first question");
  });
  it("TEAMS-UI-FIX-VIEW-REMOUNT retains unsent drafts in memory after navigation", () => {
    let r = room();
    textarea(r).props.onChange({ target: { value: "navigation draft" } });
    h.stores.clear();
    activeRoom = undefined;
    r = room();
    expect(textarea(r).props.value).toBe("navigation draft");
  });
  it("TEAMS-UI-FIX-RELOAD-GUARD warns for in-memory unsent work without using localStorage", () => {
    const handlers = new Map<string, any>();
    vi.stubGlobal("window", {
      addEventListener: vi.fn((name, fn) => handlers.set(name, fn)),
      removeEventListener: vi.fn(),
    });
    const storage = {
      getItem: vi.fn(() => {
        throw Error("NO_STORAGE");
      }),
      setItem: vi.fn(() => {
        throw Error("NO_STORAGE");
      }),
    };
    vi.stubGlobal("localStorage", storage);
    const r = room();
    textarea(r).props.onChange({ target: { value: "keep on reload" } });
    const event = { preventDefault: vi.fn(), returnValue: undefined };
    expect(handlers.get("beforeunload")).toBeDefined();
    handlers.get("beforeunload")(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
  });
  it("TEAMS-UI-FIX-LATE-SUCCESS clears only the submitted revision, not newer input", () => {
    let r = room();
    textarea(r).props.onChange({ target: { value: "first submission" } });
    r = room();
    submit(r);
    textarea(r).props.onChange({ target: { value: "new unsent input" } });
    h.mutations.send.onSuccess(
      { creditsRemaining: 4 },
      { teamId: 1, prompt: "first submission" }
    );
    r = room();
    expect(textarea(r).props.value).toBe("new unsent input");
  });
  it("TEAMS-UI-FIX-SAME-TICK prevents duplicate mutation before pending rerender", () => {
    let r = room();
    textarea(r).props.onChange({ target: { value: "one question" } });
    r = room();
    submit(r);
    submit(r);
    expect(h.calls).toHaveLength(1);
  });
  it("TEAMS-UI-FIX-REFRESH offers healthy history refresh without erasing drafts", async () => {
    let r = room();
    textarea(r).props.onChange({
      target: { value: "unsent while refreshing" },
    });
    r = room();
    const b = button(r, /refresh conversation/i);
    expect(b).toBeDefined();
    await b.props.onClick();
    expect(h.queryRefs.consent).toHaveBeenCalled();
    expect(h.queryRefs.messages).toHaveBeenCalled();
    expect(h.utils.auth.me.fetch).toHaveBeenCalled();
    r = room();
    expect(textarea(r).props.value).toBe("unsent while refreshing");
  });
  it.each([
    "SESSION_REVOKED",
    "USER_NOT_FOUND",
    "EMAIL_LOGIN_REQUIRED",
    "EMAIL_NOT_VERIFIED",
    "UNAUTHORIZED",
    "SESSION_EXPIRED",
  ])("TEAMS-UI-FIX-AUTH %s hides cached history and disables sends", code => {
    h.sendError = code;
    const r = room();
    expect(text(r)).not.toContain("saved question");
    expect(textarea(r).props.disabled).toBe(true);
    expect(formatTeamError(code)).toMatch(/sign in|verify|session|account/i);
  });
  it("TEAMS-UI-FIX-AUTH-LATCH refuses to redisplay revoked history when only the mutation error is cleared", () => {
    let r = room();
    h.mutations.send.onError({ message: "SESSION_REVOKED" });
    h.sendError = "";
    r = room();
    expect(text(r)).not.toContain("saved question");
    expect(textarea(r).props.disabled).toBe(true);
  });
  it("TEAMS-UI-FIX-ONE-MEMBER preserves authorized read-only archived history but never dispatches", () => {
    h.consent = { allConsented: true, memberCount: 1, consentingCount: 1 };
    const r = room();
    expect(textarea(r).props.disabled).toBe(true);
    expect(text(r)).toContain("saved question");
    submit(r);
    expect(h.calls).toHaveLength(0);
  });
});
describe("teams-ui-fix allowance and safe error contracts", () => {
  const consent = { allConsented: true, memberCount: 2, consentingCount: 2 };
  it.each(["free", "wisp"])(
    "TEAMS-UI-FIX-NO-NEW-CREDITS %s stays denied with expired zero credits",
    tier => {
      expect(
        getTeamSendGate({
          user: {
            ...user,
            premium: true,
            planTier: tier,
            aiCreditsResetAt: new Date(0),
          },
          credits: 0,
          consent,
        }).canSend
      ).toBe(false);
    }
  );
  it("TEAMS-UI-FIX-BALANCE unknown, future and malformed allowance dates stay denied; beta positive stays allowed", () => {
    for (const reset of [null, "bad-date", new Date("2100-01-01")])
      expect(
        getTeamSendGate({
          user: { ...user, aiCreditsResetAt: reset },
          credits: 0,
          consent,
        }).canSend
      ).toBe(false);
    expect(
      getTeamSendGate({
        user: { ...user, aiCreditsResetAt: new Date(0) },
        credits: null,
        consent,
      }).canSend
    ).toBe(false);
    expect(
      getTeamSendGate({
        user: { ...user, premium: false, planTier: "free", betaInviteId: 9 },
        credits: 2,
        consent,
      }).canSend
    ).toBe(true);
  });
  it("TEAMS-UI-FIX-RESET-COPY allows only server-authoritative attempt and invents no balance", () => {
    const u = { ...user, aiCredits: 0, aiCreditsResetAt: new Date(0) };
    const r = room(viewAs(u), u);
    expect(text(r)).toMatch(/credits:.*0/);
    expect(text(r)).toMatch(/server|check.*allowance/i);
    expect(textarea(r).props.disabled).toBe(false);
  });
  it("TEAMS-UI-FIX-REFUND legacy or absent outcomes never promise no charge or returned credits", () => {
    for (const code of [
      "CONCIERGE_PROVIDER_ERROR",
      "CONCIERGE_PROVIDER_ERROR:Your AI credit was returned.",
      "QWEN_TIMEOUT",
      "AI_BUSY",
    ]) {
      const m = formatTeamError(code);
      expect(m).not.toMatch(
        /does not use|not used|was returned|has been returned/i
      );
      expect(m).toMatch(/balance|confirm/i);
    }
  });
  it("TEAMS-UI-FIX-REFUND-OUTCOMES distinguishes explicit returned, not-returned and unknown safely", () => {
    expect(
      formatTeamError("CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED")
    ).toMatch(/returned/i);
    const m = formatTeamError(
      "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_NOT_RETURNED"
    );
    expect(m).toMatch(/could not be returned/i);
    expect(m).not.toMatch(/does not use|not used/i);
    expect(
      formatTeamError("CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURN_UNKNOWN")
    ).toMatch(/could not confirm|could not be confirmed|unconfirmed|unknown/i);
  });
  it("TEAMS-UI-FIX-CAPACITY uses participant-neutral actionable messages and never leaks unknown internals", () => {
    expect(formatTeamError("PARTNERSHIP_LIMIT_REACHED")).toMatch(
      /one of you|either participant/i
    );
    expect(formatTeamError("PARTNERSHIP_REQUEST_NOT_FOUND")).toMatch(
      /no longer pending|processed|refresh/i
    );
    expect(
      formatTeamError("PRIVATE_DRIVER_ERROR:password sql stack")
    ).not.toMatch(/password|sql|stack/);
  });
});

describe("teams-ui-fix fresh access regressions", () => {
  it("TEAMS-UI-FIX-CACHED-ACCESS hides cached shared history during a fresh consent/access check", () => {
    h.consentFetching = true;
    const r = room();
    expect(text(r)).not.toContain("saved question");
    expect(textarea(r).props.disabled).toBe(true);
    expect(h.queryOptions.consent.refetchOnMount).toBe("always");
    expect(h.queryOptions.messages.refetchOnMount).toBe("always");
  });
  it("TEAMS-UI-FIX-UNKNOWN-ACCESS hides cache when consent authorization cannot be checked", () => {
    h.consentError = "temporary transport failure";
    const r = room();
    expect(text(r)).not.toContain("saved question");
    expect(textarea(r).props.disabled).toBe(true);
  });
  it("TEAMS-UI-FIX-TRANSPORT retains previously authorized history for a messages-only refresh failure", () => {
    room();
    h.messagesError = "temporary transport failure";
    const r = room();
    expect(text(r)).toContain("saved question");
  });
  it("TEAMS-UI-FIX-STRUCTURED-AUTH treats structured UNAUTHORIZED as denial even with opaque text", () => {
    room();
    h.mutations.send.onError({
      message: "opaque",
      data: { code: "UNAUTHORIZED" },
    });
    const r = room();
    expect(text(r)).not.toContain("saved question");
    expect(textarea(r).props.disabled).toBe(true);
  });
  it("TEAMS-UI-FIX-STRUCTURED-CONSENT keeps authorized historical read access while blocking AI", () => {
    room();
    h.mutations.send.onError({
      message: "TEAM_AI_CONSENT_REQUIRED",
      data: { code: "FORBIDDEN" },
    });
    h.sendError = "TEAM_AI_CONSENT_REQUIRED";
    const r = room();
    expect(text(r)).toContain("saved question");
    expect(textarea(r).props.disabled).toBe(true);
  });
  it("TEAMS-UI-FIX-RECHECK-ACCOUNT refuses denial recovery when refreshed auth is another account", async () => {
    room();
    h.mutations.send.onError({ message: "SESSION_REVOKED" });
    let r = room();
    h.utils.auth.me.fetch.mockResolvedValue({ ...user, id: user.id + 1 });
    await button(r, /refresh conversation/i).props.onClick();
    r = room();
    expect(text(r)).not.toContain("saved question");
    expect(textarea(r).props.disabled).toBe(true);
  });
  it("TEAMS-UI-FIX-RECHECK-SUCCESS lifts latch only after same-account auth and both fresh room reads succeed", async () => {
    room();
    h.mutations.send.onError({ message: "SESSION_REVOKED" });
    let r = room();
    expect(text(r)).not.toContain("saved question");
    await button(r, /refresh conversation/i).props.onClick();
    r = room();
    expect(text(r)).toContain("saved question");
    expect(textarea(r).props.disabled).toBe(false);
  });
  it("TEAMS-UI-FIX-RECHECK-FAILURE keeps revoked history hidden and shows a safe refresh error", async () => {
    room();
    h.mutations.send.onError({ message: "SESSION_REVOKED" });
    let r = room();
    h.utils.auth.me.fetch.mockRejectedValue(Error("PRIVATE_DRIVER_PASSWORD"));
    await button(r, /refresh conversation/i).props.onClick();
    r = room();
    expect(text(r)).not.toContain("saved question");
    expect(text(r)).toMatch(/could not be refreshed/i);
    expect(text(r)).not.toContain("PRIVATE_DRIVER_PASSWORD");
  });
  it("TEAMS-UI-FIX-INVALID-BALANCE denies NaN, infinity and negative balances without inventing a credit policy", () => {
    for (const credits of [NaN, Infinity, -1])
      expect(
        getTeamSendGate({ user, credits, consent: h.consent }).canSend
      ).toBe(false);
  });
});
