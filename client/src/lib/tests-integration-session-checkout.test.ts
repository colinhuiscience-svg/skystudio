import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MutationCache, QueryClient } from "@tanstack/react-query";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  };
}
let api: typeof import("./authSession");
let stop: (() => void) | undefined;
let client: QueryClient | undefined;
beforeEach(async () => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.resetModules();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      addEventListener() {}
      postMessage() {}
      close() {}
    },
  );
  vi.stubGlobal("fetch", () => {
    throw new Error("UNMOCKED_SERVICES_FORBIDDEN");
  });
  api = await import("./authSession");
});
afterEach(() => {
  stop?.();
  stop = undefined;
  client?.clear();
  client = undefined;
  vi.unstubAllGlobals();
  expect(process.env.DATABASE_URL).toBe("");
});
const uuid = /^[0-9a-f-]{36}$/;
const queryKey = (path: string) => [path.split(".")];

describe("integrated scoped checkout helper", () => {
  it("account, product and donation amount scopes isolate durable retry identities", () => {
    const same = api.getCheckoutAttemptId("donation", {
      userId: 1,
      amountCents: 550,
    });
    expect(same).toMatch(uuid);
    expect(
      api.getCheckoutAttemptId("donation", { userId: 1, amountCents: 550 }),
    ).toBe(same);
    expect(
      api.getCheckoutAttemptId("donation", { userId: 1, amountCents: 600 }),
    ).not.toBe(same);
    expect(
      api.getCheckoutAttemptId("donation", { userId: 2, amountCents: 550 }),
    ).not.toBe(same);
    expect(api.getCheckoutAttemptId("coin10", { userId: 1 })).not.toBe(same);
  });
  it("remount and elapsed time never silently rotate an uncertain attempt", async () => {
    const initial = api.getCheckoutAttemptId("coin10", { userId: 1 });
    vi.resetModules();
    const remounted = await import("./authSession");
    expect(remounted.getCheckoutAttemptId("coin10", { userId: 1 })).toBe(
      initial,
    );
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 86400000 * 30);
    expect(remounted.getCheckoutAttemptId("coin10", { userId: 1 })).toBe(
      initial,
    );
    vi.restoreAllMocks();
  });
  it("fully denied storage keeps genuine per-account memory fallback", () => {
    const denied = {
      get length() {
        throw new Error("denied");
      },
      key() {
        throw new Error("denied");
      },
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
      removeItem() {
        throw new Error("denied");
      },
    };
    vi.stubGlobal("localStorage", denied);
    vi.stubGlobal("sessionStorage", denied);
    const initial = api.getCheckoutAttemptId("nebula", { userId: 1 });
    expect(api.getCheckoutAttemptId("nebula", { userId: 1 })).toBe(initial);
    const other = api.getCheckoutAttemptId("nebula", { userId: 2 });
    expect(other).not.toBe(initial);
    api.clearCheckoutAttempts({ userId: 1 });
    expect(api.getCheckoutAttemptId("nebula", { userId: 2 })).toBe(other);
    expect(api.getCheckoutAttemptId("nebula", { userId: 1 })).not.toBe(initial);
  });
  it.each(["success", "cancelled"])(
    "%s clears only exactly identified account/operation, retaining unrelated uncertain work",
    (state) => {
      const current = api.getCheckoutAttemptId("coin10", { userId: 1 });
      const otherProduct = api.getCheckoutAttemptId("nebula", { userId: 1 });
      const otherAccount = api.getCheckoutAttemptId("coin10", { userId: 2 });
      api.rememberCheckoutSession(
        "coin10",
        { userId: 1 },
        current,
        "cs_current",
      );
      expect(
        api.acknowledgeCheckoutReturn(
          `?billing=${state}&session_id=cs_current`,
          2,
        ),
      ).toBe(false);
      expect(api.getCheckoutAttemptId("coin10", { userId: 1 })).toBe(current);
      expect(
        api.acknowledgeCheckoutReturn(
          `?billing=${state}&session_id=cs_current`,
          1,
        ),
      ).toBe(true);
      expect(api.getCheckoutAttemptId("coin10", { userId: 1 })).not.toBe(
        current,
      );
      expect(api.getCheckoutAttemptId("nebula", { userId: 1 })).toBe(
        otherProduct,
      );
      expect(api.getCheckoutAttemptId("coin10", { userId: 2 })).toBe(
        otherAccount,
      );
    },
  );
  it("portal/unrecognized/unmatched returns never clear attempts or prove payment", () => {
    const current = api.getCheckoutAttemptId("nebula", { userId: 1 });
    api.rememberCheckoutSession("nebula", { userId: 1 }, current, "cs_known");
    for (const search of [
      "?billing=returned",
      "?billing=unknown",
      "?billing=success",
      "?billing=success&session_id=cs_other",
    ])
      expect(api.acknowledgeCheckoutReturn(search, 1)).toBe(false);
    expect(api.getCheckoutAttemptId("nebula", { userId: 1 })).toBe(current);
    expect(api.readCheckoutReturn("?payment=success")).toBe("success");
    expect(api.readCheckoutReturn("?billing=returned")).toBe("returned");
  });
  it("ID-less donation cancellation retains identity even with matching hints", () => {
    const current = api.getCheckoutAttemptId("donation", {
      userId: 1,
      amountCents: 550,
    });
    api.rememberCheckoutSession(
      "donation",
      { userId: 1, amountCents: 550 },
      current,
      "cs_donation",
    );
    expect(
      api.acknowledgeCheckoutReturn(
        "?billing=cancelled&product=donation&amount_cents=600",
        1,
      ),
    ).toBe(false);
    expect(
      api.acknowledgeCheckoutReturn(
        "?billing=cancelled&product=donation&amount_cents=550",
        2,
      ),
    ).toBe(false);
    expect(
      api.getCheckoutAttemptId("donation", { userId: 1, amountCents: 550 }),
    ).toBe(current);
    expect(
      api.acknowledgeCheckoutReturn(
        "?billing=cancelled&product=donation&amount_cents=550",
        1,
      ),
    ).toBe(false);
    expect(
      api.getCheckoutAttemptId("donation", { userId: 1, amountCents: 550 }),
    ).toBe(current);
    expect(
      api.acknowledgeCheckoutReturn(
        "?billing=cancelled&session_id=cs_donation",
        1,
      ),
    ).toBe(true);
  });
});

describe("integrated authorization and private query cache boundaries", () => {
  const install = () => {
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    client.setQueryData(queryKey("auth.me"), { id: 1 });
    stop = api.installAuthorizationBoundary(client);
    return client;
  };
  it("identity switch evicts user-input-free tester status, owner/team histories and viewer-specific feed", () => {
    const queryClient = install();
    const paths = [
      "testers.status",
      "owner.reportsPage",
      "owner.status",
      "teams.messages",
      "teams.consent",
      "concierge.history",
      "articles.listPage",
    ];
    for (const path of paths)
      queryClient.setQueryData(queryKey(path), { privateAccount: 1 });
    queryClient.setQueryData(queryKey("auth.me"), { id: 2 });
    for (const path of paths)
      expect(queryClient.getQueryData(queryKey(path)), path).toBeUndefined();
    expect(queryClient.getQueryData(queryKey("auth.me"))).toEqual({ id: 2 });
    expect(api.getClientAuthorization()).toMatchObject({
      userId: 2,
      blocked: false,
    });
  });
  it("successful null suspends rather than silently permitting mutations or discarding registered unsaved work", () => {
    const queryClient = install();
    const token = {};
    const unregister = api.registerUnsavedWork(token, () => true);
    queryClient.setQueryData(queryKey("auth.me"), null);
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: true,
      reason: "session-expired",
    });
    expect(api.hasUnsavedWork()).toBe(true);
    unregister();
    expect(api.hasUnsavedWork()).toBe(false);
  });
  it("dirty account switch remains held until fresh exact identity is explicitly accepted", () => {
    const queryClient = install();
    const unregister = api.registerUnsavedWork({}, () => true);
    queryClient.setQueryData(queryKey("auth.me"), { id: 2 });
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: true,
      reason: "account-changed",
      userId: 2,
    });
    expect(api.acceptAccountChange(3)).toBe(false);
    expect(api.hasUnsavedWork()).toBe(true);
    expect(api.acceptAccountChange(2)).toBe(true);
    expect(api.getClientAuthorization().blocked).toBe(false);
    unregister();
  });
  it("recoverable auth lookup error is unavailable and later same-account success restores authority", async () => {
    const queryClient = install();
    await queryClient
      .fetchQuery({
        queryKey: queryKey("auth.me"),
        queryFn: async () => {
          throw new Error("offline");
        },
        retry: false,
      })
      .catch(() => undefined);
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: true,
      reason: "service-unavailable",
      userId: 1,
    });
    queryClient.setQueryData(queryKey("auth.me"), { id: 1 });
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: false,
      reason: null,
      userId: 1,
    });
  });
  it("authorization generation cannot let a queued mutation dispatch after suspension", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = vi.fn();
    client = new QueryClient({
      mutationCache: new MutationCache({
        onMutate: async () => {
          entered();
          await gate;
        },
      }),
    });
    client.setQueryData(queryKey("auth.me"), { id: 1 });
    stop = api.installAuthorizationBoundary(client);
    const dispatch = vi.fn(async () => "must not dispatch");
    const mutation = client
      .getMutationCache()
      .build(client, {
        mutationKey: queryKey("profile.update"),
        mutationFn: dispatch,
      });
    const outcome = mutation.execute({}).catch((error) => error);
    await vi.waitFor(() => expect(entered).toHaveBeenCalled());
    api.blockClientAuthorization("session-expired");
    release();
    expect((await outcome).message).toBe("SESSION_AUTHORIZATION_REQUIRED");
    expect(dispatch).not.toHaveBeenCalled();
  });
});
