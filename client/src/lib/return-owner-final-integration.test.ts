import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MutationCache,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";

// Real helpers and QueryClient boundaries; service functions are local fixtures only.
function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => {
      values.clear();
    },
  };
}
const key = (path: string) => [path.split(".")];
let api: typeof import("./authSession");
let client: QueryClient | undefined;
let stop: (() => void) | undefined;
let unregister: (() => void) | undefined;
let stopObserver: (() => void) | undefined;
let outbound: ReturnType<typeof vi.fn>;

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
  outbound = vi.fn(() => {
    throw new Error("OUTBOUND_SERVICES_FORBIDDEN");
  });
  vi.stubGlobal("fetch", outbound);
  api = await import("./authSession");
});
afterEach(() => {
  stopObserver?.();
  stopObserver = undefined;
  stop?.();
  stop = undefined;
  unregister?.();
  unregister = undefined;
  client?.clear();
  client = undefined;
  expect(outbound).not.toHaveBeenCalled();
  expect(process.env.DATABASE_URL).toBe("");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function install(
  initial: { id: number } | null = null,
  mutationCache?: MutationCache,
) {
  client = new QueryClient({
    mutationCache,
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(key("auth.me"), initial);
  stop = api.installAuthorizationBoundary(client);
  return client;
}
async function authFailure(queryClient: QueryClient) {
  await expect(
    queryClient.fetchQuery({
      queryKey: key("auth.me"),
      queryFn: async () => {
        throw new Error("AUTH_LOOKUP_UNAVAILABLE");
      },
      retry: false,
    }),
  ).rejects.toThrow("AUTH_LOOKUP_UNAVAILABLE");
}
async function authNull(queryClient: QueryClient) {
  await queryClient.fetchQuery({
    queryKey: key("auth.me"),
    queryFn: async () => null,
    staleTime: 0,
  });
}
function mutation(
  queryClient: QueryClient,
  path: string,
  dispatch: ReturnType<typeof vi.fn>,
) {
  return queryClient.getMutationCache().build(queryClient, {
    mutationKey: key(path),
    mutationFn: dispatch,
  });
}

describe("R2 exact checkout return correlation", () => {
  it.each(["coin75", "donation"])(
    "old ID-less cancellation cannot clear fully acknowledged replacement %s at identical account/product/amount",
    (product) => {
      const scope = { userId: 91, amountCents: 1000 };
      const a = api.getCheckoutAttemptId(product, scope);
      api.rememberCheckoutSession(product, scope, a, "cs_attempt_a");
      const oldUrl = `?billing=cancelled&product_id=${product}&amount_cents=1000`;
      api.clearCheckoutAttempt(product, scope);
      const b = api.getCheckoutAttemptId(product, scope);
      expect(b).not.toBe(a);
      api.rememberCheckoutSession(product, scope, b, "cs_attempt_b");
      const acknowledged = JSON.parse(
        localStorage.getItem(`sky_checkout_attempt_91:${product}:1000`)!,
      );
      expect(acknowledged.sessionIds).toEqual(["cs_attempt_b"]);
      expect(api.acknowledgeCheckoutReturn(oldUrl, 91)).toBe(false);
      expect(api.getCheckoutAttemptId(product, scope)).toBe(b);
      expect(
        api.acknowledgeCheckoutReturn(
          "?billing=success&session_id=cs_attempt_a",
          91,
        ),
      ).toBe(false);
      expect(api.getCheckoutAttemptId(product, scope)).toBe(b);
    },
  );
  it.each([
    "?billing=success&product_id=donation&amount_cents=500",
    "?billing=cancelled&product_id=donation&amount_cents=500",
    "?payment=success&product=donation&amountCents=500",
    "?billing=success&productId=donation&amount_cents=500&session_id=bad%20id",
    "?billing=cancelled&product=donation&amount_cents=500&session_id=",
    "?billing=cancelled&product_id=donation&amount_cents=500&session_id=bad%2Fid",
  ])(
    "retains acknowledged attempts for ID-less or invalid-session hints: %s",
    (url) => {
      const scope = { userId: 91, amountCents: 500 };
      const attempt = api.getCheckoutAttemptId("donation", scope);
      api.rememberCheckoutSession("donation", scope, attempt, "cs_recorded");
      expect(api.acknowledgeCheckoutReturn(url, 91)).toBe(false);
      expect(api.getCheckoutAttemptId("donation", scope)).toBe(attempt);
    },
  );
  it.each(["success", "cancelled"])(
    "%s only clears one uniquely recorded current-account session",
    (state) => {
      const scope = { userId: 91, amountCents: 500 };
      const own = api.getCheckoutAttemptId("donation", scope);
      const otherAmount = api.getCheckoutAttemptId("donation", {
        userId: 91,
        amountCents: 600,
      });
      const otherAccount = api.getCheckoutAttemptId("donation", {
        userId: 92,
        amountCents: 500,
      });
      const uncertain = api.getCheckoutAttemptId("coin75", { userId: 91 });
      api.rememberCheckoutSession("donation", scope, own, "cs_exact");
      expect(
        api.acknowledgeCheckoutReturn(
          `?billing=${state}&session_id=cs_exact`,
          92,
        ),
      ).toBe(false);
      expect(
        api.acknowledgeCheckoutReturn(
          `?billing=${state}&session_id=cs_exact`,
          91,
        ),
      ).toBe(true);
      expect(api.getCheckoutAttemptId("donation", scope)).not.toBe(own);
      expect(
        api.getCheckoutAttemptId("donation", { userId: 91, amountCents: 600 }),
      ).toBe(otherAmount);
      expect(
        api.getCheckoutAttemptId("donation", { userId: 92, amountCents: 500 }),
      ).toBe(otherAccount);
      expect(api.getCheckoutAttemptId("coin75", { userId: 91 })).toBe(
        uncertain,
      );
      expect(
        api.acknowledgeCheckoutReturn(
          `?billing=${state}&session_id=cs_exact`,
          91,
        ),
      ).toBe(false);
    },
  );
  it("retains both operations when a recorded session is ambiguous within one account", () => {
    const a = api.getCheckoutAttemptId("coin75", { userId: 91 });
    const b = api.getCheckoutAttemptId("donation", {
      userId: 91,
      amountCents: 500,
    });
    api.rememberCheckoutSession("coin75", { userId: 91 }, a, "cs_duplicate");
    api.rememberCheckoutSession(
      "donation",
      { userId: 91, amountCents: 500 },
      b,
      "cs_duplicate",
    );
    for (const state of ["success", "cancelled"]) {
      expect(
        api.acknowledgeCheckoutReturn(
          `?billing=${state}&session_id=cs_duplicate`,
          91,
        ),
      ).toBe(false);
    }
    expect(api.getCheckoutAttemptId("coin75", { userId: 91 })).toBe(a);
    expect(
      api.getCheckoutAttemptId("donation", { userId: 91, amountCents: 500 }),
    ).toBe(b);
  });
  it.each([
    "?billing=returned&session_id=cs_recorded",
    "?billing=unknown&session_id=cs_recorded",
    "?payment=success",
    "?billing=cancelled",
    "?billing=success&session_id=cs_unmatched&product_id=coin75",
    "?billing=cancelled&session_id=cs_unmatched&product_id=coin75",
  ])(
    "portal, unmatched and legacy returns retain uncertain attempts: %s",
    (url) => {
      const scope = { userId: 91 };
      const own = api.getCheckoutAttemptId("coin75", scope);
      api.rememberCheckoutSession("coin75", scope, own, "cs_recorded");
      expect(api.acknowledgeCheckoutReturn(url, 91)).toBe(false);
      expect(api.getCheckoutAttemptId("coin75", scope)).toBe(own);
    },
  );
  it("ignores late old callbacks after replacement acknowledgement", () => {
    const scope = { userId: 91 };
    const old = api.getCheckoutAttemptId("coin75", scope);
    api.rememberCheckoutSession("coin75", scope, old, "cs_old");
    api.clearCheckoutAttempt("coin75", scope);
    const current = api.getCheckoutAttemptId("coin75", scope);
    api.rememberCheckoutSession("coin75", scope, current, "cs_new");
    api.rememberCheckoutSession("coin75", scope, old, "cs_late");
    expect(
      api.acknowledgeCheckoutReturn("?billing=success&session_id=cs_late", 91),
    ).toBe(false);
    expect(api.getCheckoutAttemptId("coin75", scope)).toBe(current);
  });
  it("retains no-ID attempts with denied storage and elapsed time, but exact memory-session cleanup works", () => {
    const denied = {
      get length() {
        throw new Error("DENIED");
      },
      key() {
        throw new Error("DENIED");
      },
      getItem() {
        throw new Error("DENIED");
      },
      setItem() {
        throw new Error("DENIED");
      },
      removeItem() {
        throw new Error("DENIED");
      },
    };
    vi.stubGlobal("localStorage", denied);
    vi.stubGlobal("sessionStorage", denied);
    const scope = { userId: 91, amountCents: 500 };
    const own = api.getCheckoutAttemptId("donation", scope);
    api.rememberCheckoutSession("donation", scope, own, "cs_memory");
    const later = Date.now() + 30 * 86400000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    expect(
      api.acknowledgeCheckoutReturn(
        "?billing=cancelled&product_id=donation&amount_cents=500",
        91,
      ),
    ).toBe(false);
    expect(api.getCheckoutAttemptId("donation", scope)).toBe(own);
    expect(
      api.acknowledgeCheckoutReturn(
        "?billing=success&session_id=cs_memory",
        91,
      ),
    ).toBe(true);
    expect(api.getCheckoutAttemptId("donation", scope)).not.toBe(own);
  });
});

describe("R3 anonymous outage recovery and real mutation pre-dispatch", () => {
  it("successful initial anonymous auth is not an expired app account", async () => {
    const c = install();
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: false,
      reason: null,
      userId: null,
    });
    c.setQueryData(key("owner.status"), { owner: true });
    const dispatch = vi.fn(async () => ({ changed: true }));
    await expect(
      mutation(c, "owner.reviewFocus", dispatch).execute({ id: 1 }),
    ).resolves.toEqual({ changed: true });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(api.getClientAuthorization().userId).toBeNull();
  });
  it("code-only owner recovers after auth.me error then successful null, with fresh owner checks and no local-work loss", async () => {
    const c = install();
    unregister = api.registerUnsavedWork({}, () => true);
    c.setQueryData(key("owner.status"), { owner: true });
    c.setQueryData(key("owner.reviewQueue"), { fixture: "old" });
    const cachedMutation = mutation(
      c,
      "owner.reviewFocus",
      vi.fn(async () => ({ privateFixture: true })),
    );
    await cachedMutation.execute({});
    await authFailure(c);
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: true,
      reason: "service-unavailable",
      userId: null,
    });
    expect(c.getQueryData(key("owner.status"))).toBeUndefined();
    expect(c.getQueryData(key("owner.reviewQueue"))).toBeUndefined();
    expect(c.getMutationCache().getAll()).toHaveLength(0);
    const paused = vi.fn(async () => ({ changed: true }));
    await expect(
      mutation(c, "owner.reviewFocus", paused).execute({}),
    ).rejects.toThrow("SESSION_AUTHORIZATION_REQUIRED");
    expect(paused).not.toHaveBeenCalled();
    const outageGeneration = api.getClientAuthorization().generation;
    c.setQueryData(key("owner.status"), { owner: true });
    c.setQueryData(key("owner.reviewQueue"), { fixture: "outage" });
    await authNull(c);
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: false,
      reason: null,
      userId: null,
    });
    expect(api.getClientAuthorization().generation).toBeGreaterThan(
      outageGeneration,
    );
    expect(c.getQueryData(key("owner.status"))).toBeUndefined();
    expect(c.getQueryData(key("owner.reviewQueue"))).toBeUndefined();
    expect(c.getMutationCache().getAll()).toHaveLength(0);
    const freshOwnerCheck = vi.fn(async () => ({ owner: true }));
    await c.fetchQuery({
      queryKey: key("owner.status"),
      queryFn: freshOwnerCheck,
    });
    const freshQueue = vi.fn(async () => ({ fixture: "fresh" }));
    await c.fetchQuery({
      queryKey: key("owner.reviewQueue"),
      queryFn: freshQueue,
    });
    const review = vi.fn(async () => ({ changed: true }));
    await expect(
      mutation(c, "owner.reviewFocus", review).execute({
        id: 1,
        expectedStatus: "open",
      }),
    ).resolves.toEqual({ changed: true });
    expect(freshOwnerCheck).toHaveBeenCalledTimes(1);
    expect(freshQueue).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledTimes(1);
    expect(api.hasUnsavedWork()).toBe(true);
  });
  it("never-authenticated lookup error without an initial auth result also recovers on successful null", async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    stop = api.installAuthorizationBoundary(client);
    await authFailure(client);
    await authNull(client);
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: false,
      reason: null,
      userId: null,
    });
    const dispatch = vi.fn(async () => true);
    await expect(
      mutation(client, "owner.setPhase", dispatch).execute({
        phase: "preview",
      }),
    ).resolves.toBe(true);
  });
  it("repeated anonymous lookup errors retain suspension only until fresh null", async () => {
    const c = install();
    await authFailure(c);
    await authFailure(c);
    await authNull(c);
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: false,
      reason: null,
      userId: null,
    });
  });
  it.each([{ owner: true }, { id: "91" }, { id: 0 }])(
    "malformed auth success %j cannot release anonymous outage suspension",
    async (data) => {
      const c = install();
      await authFailure(c);
      c.setQueryData(key("auth.me"), data);
      expect(api.getClientAuthorization()).toMatchObject({
        blocked: true,
        userId: null,
      });
      const dispatch = vi.fn(async () => true);
      await expect(
        mutation(c, "articles.saveDraft", dispatch).execute({}),
      ).rejects.toThrow("SESSION_AUTHORIZATION_REQUIRED");
      expect(dispatch).not.toHaveBeenCalled();
    },
  );
  it("owner.status alone does not recover an outage or establish app-account authority", async () => {
    const c = install();
    await authFailure(c);
    await c.fetchQuery({
      queryKey: key("owner.status"),
      queryFn: async () => ({ owner: true }),
    });
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: true,
      reason: "service-unavailable",
      userId: null,
    });
    const dispatch = vi.fn(async () => true);
    await expect(
      mutation(c, "articles.saveDraft", dispatch).execute({}),
    ).rejects.toThrow("SESSION_AUTHORIZATION_REQUIRED");
    expect(dispatch).not.toHaveBeenCalled();
  });
  it.each(["direct-null", "error-then-null"])(
    "established account %s remains blocked, even with fresh owner.status, preserving dirty work",
    async (mode) => {
      const c = install({ id: 91 });
      unregister = api.registerUnsavedWork({}, () => true);
      c.setQueryData(key("profile.me"), { id: 91 });
      c.setQueryData(key("teams.messages"), { privateFixture: true });
      if (mode === "error-then-null") await authFailure(c);
      await authNull(c);
      expect(api.getClientAuthorization()).toMatchObject({
        blocked: true,
        reason: "session-expired",
        userId: 91,
      });
      expect(c.getQueryData(key("profile.me"))).toBeUndefined();
      expect(c.getQueryData(key("teams.messages"))).toBeUndefined();
      await c.fetchQuery({
        queryKey: key("owner.status"),
        queryFn: async () => ({ owner: true }),
      });
      for (const path of ["owner.reviewFocus", "articles.saveDraft"]) {
        const dispatch = vi.fn(async () => true);
        await expect(mutation(c, path, dispatch).execute({})).rejects.toThrow(
          "SESSION_AUTHORIZATION_REQUIRED",
        );
        expect(dispatch).not.toHaveBeenCalled();
      }
      expect(api.hasUnsavedWork()).toBe(true);
    },
  );
  it("fresh same app-account recovery still releases an established lookup outage", async () => {
    const c = install({ id: 91 });
    await authFailure(c);
    c.setQueryData(key("auth.me"), { id: 91 });
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: false,
      userId: 91,
    });
    const dispatch = vi.fn(async () => true);
    await expect(
      mutation(c, "articles.saveDraft", dispatch).execute({}),
    ).resolves.toBe(true);
  });
  it("explicit anonymous authorization denial is not released by a later lookup outage/null", async () => {
    const c = install();
    window.dispatchEvent(new Event("sky:auth-required"));
    await authFailure(c);
    await authNull(c);
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: true,
      reason: "session-expired",
      userId: null,
    });
    const dispatch = vi.fn(async () => true);
    await expect(
      mutation(c, "owner.resolveReport", dispatch).execute({}),
    ).rejects.toThrow("SESSION_AUTHORIZATION_REQUIRED");
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("server owner denial still blocks after anonymous outage recovery; no owner-cookie authority is fabricated", async () => {
    const c = install();
    await authFailure(c);
    await authNull(c);
    const denied = vi.fn(async () => {
      throw Object.assign(new Error("OWNER_ACCESS_REQUIRED"), {
        data: { code: "UNAUTHORIZED" },
      });
    });
    await expect(
      mutation(c, "owner.resolveReport", denied).execute({}),
    ).rejects.toThrow("OWNER_ACCESS_REQUIRED");
    expect(denied).toHaveBeenCalledTimes(1);
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: true,
      reason: "session-expired",
      userId: null,
    });
    await authNull(c);
    expect(api.getClientAuthorization().blocked).toBe(true);
  });
  it("old queued owner mutation cannot dispatch across anonymous outage/recovery generations", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = vi.fn();
    const c = install(
      null,
      new MutationCache({
        onMutate: async () => {
          entered();
          await gate;
        },
      }),
    );
    const dispatch = vi.fn(async () => true);
    const pending = mutation(c, "owner.reviewFocus", dispatch)
      .execute({})
      .catch((error) => error);
    await vi.waitFor(() => expect(entered).toHaveBeenCalledTimes(1));
    await authFailure(c);
    await authNull(c);
    expect(api.getClientAuthorization().blocked).toBe(false);
    release();
    expect((await pending).message).toBe("SESSION_AUTHORIZATION_REQUIRED");
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("mutation-local async onMutate cannot dispatch across anonymous outage/recovery even after boundary onMutate completes", async () => {
    const c = install();
    const dispatch = vi.fn(async () => true);
    const pending = c.getMutationCache().build(c, {
      mutationKey: key("owner.setPhase"),
      mutationFn: dispatch,
      onMutate: async () => {
        await authFailure(c);
        await authNull(c);
        expect(api.getClientAuthorization().blocked).toBe(false);
      },
    });
    await expect(pending.execute({})).rejects.toThrow(
      "SESSION_AUTHORIZATION_REQUIRED",
    );
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("dirty app-account switching remains held until exact accepted identity", () => {
    const c = install({ id: 91 });
    unregister = api.registerUnsavedWork({}, () => true);
    c.setQueryData(key("auth.me"), { id: 92 });
    expect(api.getClientAuthorization()).toMatchObject({
      blocked: true,
      reason: "account-changed",
      userId: 92,
    });
    expect(api.acceptAccountChange(93)).toBe(false);
    expect(api.hasUnsavedWork()).toBe(true);
    expect(api.acceptAccountChange(92)).toBe(true);
    expect(api.hasUnsavedWork()).toBe(true);
  });
  it("mounted private observers reset and mutation cache clears during anonymous outage", async () => {
    const c = install();
    c.setQueryData(key("owner.reviewQueue"), { privateFixture: true });
    const seen: unknown[] = [];
    const observer = new QueryObserver(c, {
      queryKey: key("owner.reviewQueue"),
      enabled: false,
    });
    stopObserver = observer.subscribe((result) => {
      seen.push(result.data);
    });
    await mutation(
      c,
      "owner.reviewFocus",
      vi.fn(async () => true),
    ).execute({});
    await authFailure(c);
    expect(observer.getCurrentResult().data).toBeUndefined();
    expect(seen).toContain(undefined);
    expect(c.getMutationCache().getAll()).toHaveLength(0);
  });
  it.each(["auth.login", "owner.unlock", "owner.lock"])(
    "explicit recovery operation %s remains available while blocked",
    async (path) => {
      const c = install({ id: 91 });
      await authNull(c);
      const dispatch = vi.fn(async () => ({ success: true }));
      await expect(mutation(c, path, dispatch).execute({})).resolves.toEqual({
        success: true,
      });
      expect(api.getClientAuthorization().blocked).toBe(true);
    },
  );
});
