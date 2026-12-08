import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import * as session from "./lib/authSession";
import { formatAiError } from "./lib/aiErrors";
import { canAttemptAiCredit } from "../../shared/aiAllowance";

// Actual owned source is evaluated with synthetic React hooks and RPC surfaces.
// No main entrypoint, server module, browser, provider or DB is imported.
class MemoryStorage {
  data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
  key(index: number) {
    return [...this.data.keys()][index] ?? null;
  }
}
class ElementFixture {
  isConnected = true;
  focus = vi.fn(() => {
    doc.activeElement = this;
  });
  contains(value: unknown) {
    return value === this;
  }
}
let doc: any;
let win: any;
let current: Hooks;
class Hooks {
  cells: any[] = [];
  cursor = 0;
  pending: (() => void)[] = [];
  render(fn: any, props: any = {}) {
    current = this;
    this.cursor = 0;
    return fn(props);
  }
  flush() {
    const effects = this.pending.splice(0);
    effects.forEach((fn) => fn());
  }
  cleanup() {
    this.cells.forEach((cell) => cell?.cleanup?.());
  }
}
const react = {
  useState(initial: any) {
    const h = current,
      i = h.cursor++;
    if (!(i in h.cells))
      h.cells[i] = {
        value: typeof initial === "function" ? initial() : initial,
      };
    return [
      h.cells[i].value,
      (value: any) => {
        h.cells[i].value =
          typeof value === "function" ? value(h.cells[i].value) : value;
      },
    ];
  },
  useRef(initial: any) {
    const h = current,
      i = h.cursor++;
    if (!(i in h.cells)) h.cells[i] = { current: initial };
    return h.cells[i];
  },
  useMemo(fn: any) {
    current.cursor++;
    return fn();
  },
  useEffect(fn: any, deps?: any[]) {
    const h = current,
      i = h.cursor++,
      old = h.cells[i];
    if (
      !old ||
      !deps ||
      deps.some((value, j) => !Object.is(value, old.deps?.[j]))
    ) {
      h.pending.push(() => {
        old?.cleanup?.();
        h.cells[i].cleanup = fn();
      });
      h.cells[i] = { deps };
    }
  },
};
const jsx = {
  jsx: (type: any, props: any, key: any) => ({ type, props, key }),
  jsxs: (type: any, props: any, key: any) => ({ type, props, key }),
  Fragment: "fragment",
};
const queries = new Map<string, any>();
const mutations = new Map<string, any>();
const invalidations: string[] = [];
function query(data: any, extra: any = {}) {
  return {
    data,
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(async () => ({ data })),
    ...extra,
  };
}
const rpc = (parts: string[] = []): any =>
  new Proxy(() => {}, {
    get(_target, key) {
      const path = parts.join(".");
      if (key === "useUtils") return () => rpc();
      if (key === "useQuery")
        return () =>
          queries.get(path) ??
          query(path.includes("Page") ? { items: [], nextOffset: null } : []);
      if (key === "useMutation")
        return (options: any) => {
          if (!mutations.has(path))
            mutations.set(path, {
              calls: [] as any[],
              isPending: false,
              options,
              mutate(input: any, callbacks: any) {
                this.calls.push({ input, callbacks });
              },
              reset: vi.fn(),
            });
          mutations.get(path).options = options;
          return mutations.get(path);
        };
      if (["invalidate", "reset", "fetch"].includes(String(key)))
        return async () => {
          invalidations.push(path);
          if (key === "fetch") return queries.get(path)?.data;
        };
      return rpc([...parts, String(key)]);
    },
  });
const placeholder = (name: string) =>
  Object.assign(() => null, { displayName: name });
const research = placeholder("ResearchDesk"),
  composer = placeholder("ComposerWorkspace");
function evaluate(
  relative: string,
  extraExports = "",
  modules: Record<string, any> = {},
) {
  const path = fileURLToPath(new URL(relative, import.meta.url));
  const source =
    readFileSync(path, "utf8").replace(/import\.meta\.env\.BASE_URL/g, '"/"') +
    extraExports;
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: any = {};
  const require = (name: string) => {
    if (name === "react") return react;
    if (name === "react/jsx-runtime") return jsx;
    if (name === "@/lib/authSession" || name === "./lib/authSession")
      return session;
    if (name === "@/lib/aiErrors") return { formatAiError };
    if (name === "@shared/aiAllowance") return { canAttemptAiCredit };
    if (name === "@shared/validation")
      return { SKY_LIMITS: { conciergePrompt: 16000 } };
    if (name === "@/lib/trpc") return { trpc: rpc() };
    if (name === "./lib/staticPreview") return { IS_STATIC_PREVIEW: false };
    if (name === "@/contexts/ThemeContext")
      return { useTheme: () => ({ theme: "light", toggleTheme: vi.fn() }) };
    if (name === "@/const") return { startEmailLogin: vi.fn() };
    if (name in modules) return modules[name];
    return new Proxy(
      { __esModule: true, default: placeholder(name) },
      {
        get(target: any, key) {
          return key in target
            ? target[key]
            : placeholder(`${name}.${String(key)}`);
        },
      },
    );
  };
  new Function("require", "exports", "module", code)(require, exports, {
    exports,
  });
  return exports;
}
const teams = evaluate("./pages/Teams.tsx", "\nexport { TeamRoom };\n");
const home = evaluate(
  "./pages/Home.tsx",
  "\nexport { ShopView, Topbar, ComposerView, SettingsPanel, HelpPanel, ProfileView, FocusModal, CheckoutReturnBanner };\n",
  {
    "./Teams": teams,
    "./ResearchDesk": { __esModule: true, default: research },
    "@/components/ComposerWorkspace": { __esModule: true, default: composer },
  },
);
const app = evaluate(
  "./App.tsx",
  "\nexport { RootRoute, AuthRecoveryBanner };\n",
);
function nodes(node: any): any[] {
  return !node || typeof node !== "object"
    ? []
    : Array.isArray(node)
      ? node.flatMap(nodes)
      : [node, ...nodes(node.props?.children)];
}
function text(node: any): string {
  return node == null
    ? ""
    : typeof node !== "object"
      ? String(node)
      : Array.isArray(node)
        ? node.map(text).join("")
        : text(node.props?.children);
}
function find(node: any, test: (node: any) => boolean) {
  return nodes(node).find(test);
}
function button(node: any, label: string) {
  const result = find(
    node,
    (n) => n.type === "button" && text(n).includes(label),
  );
  expect(result, `button ${label}`).toBeTruthy();
  return result;
}
const hooks: Hooks[] = [];
const clients: QueryClient[] = [];
const stops: (() => void)[] = [];
function hook() {
  const value = new Hooks();
  hooks.push(value);
  return value;
}
function client() {
  const value = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(value);
  stops.push(session.installAuthorizationBoundary(value));
  value.setQueryData([["auth", "me"]], { id: 91 });
  return value;
}
const user = {
  id: 91,
  name: "Fixture",
  planTier: "nebula",
  premium: true,
  aiCredits: 5,
  aiProcessingConsent: true,
  notificationsEnabled: true,
  onboardingCompletedAt: new Date("2026-01-01"),
};
beforeEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  doc = { body: new ElementFixture(), activeElement: null };
  doc.activeElement = doc.body;
  win = Object.assign(new EventTarget(), {
    location: {
      search: "",
      hash: "",
      pathname: "/dashboard",
      href: "https://fixture.invalid/dashboard",
      origin: "https://fixture.invalid",
      assign: vi.fn(),
      replace: vi.fn(),
    },
    history: { replaceState: vi.fn() },
    confirm: vi.fn(() => false),
    setTimeout: vi.fn(() => 1),
    clearTimeout: vi.fn(),
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("HTMLElement", ElementFixture);
  vi.stubGlobal("localStorage", new MemoryStorage());
  vi.stubGlobal("sessionStorage", new MemoryStorage());
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      postMessage() {}
      close() {}
      addEventListener() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("OUTBOUND_SERVICE_FORBIDDEN");
    }),
  );
  session.clearCheckoutAttempts();
  queries.clear();
  mutations.clear();
  invalidations.length = 0;
  queries.set("auth.me", query({ id: 91 }));
  queries.set("profile.me", query(user));
  queries.set("notifications.list", query([]));
  client();
});
afterEach(() => {
  hooks.splice(0).forEach((h) => h.cleanup());
  stops.splice(0).forEach((stop) => stop());
  clients.splice(0).forEach((c) => c.clear());
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("frontend-integration checkout ownership and strict return hints", () => {
  it("uses structured account/product scopes at the actual Home checkout call and retains uncertain retry identity", () => {
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, (x) => x.type === home.Topbar).props.setView("shop");
    n = h.render(home.default);
    const shop = find(n, (x) => x.type === home.ShopView);
    shop.props.checkout("coin10");
    const first = mutations.get("payments.checkout").calls[0];
    expect(first.input.attemptId).toBe(
      session.getCheckoutAttemptId("coin10", { userId: 91 }),
    );
    first.callbacks.onError(new Error("ambiguous"));
    shop.props.checkout("coin10");
    expect(mutations.get("payments.checkout").calls[1].input.attemptId).toBe(
      first.input.attemptId,
    );
    first.callbacks.onSuccess({
      url: "https://fixture.invalid/checkout",
      sessionId: "cs_own",
    });
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=success&session_id=cs_own",
        91,
      ),
    ).toBe(true);
  });
  it("uses account and amount donation scopes and reuses them across Shop remount", () => {
    const h = hook();
    const props = { user, checkout: vi.fn(), showToast: vi.fn() };
    button(h.render(home.ShopView, props), "Donate securely").props.onClick();
    const first = mutations.get("payments.donation").calls[0];
    first.callbacks.onError(new Error("lost acknowledgement"));
    expect(first.input.attemptId).toBe(
      session.getCheckoutAttemptId("donation", {
        userId: 91,
        amountCents: 500,
      }),
    );
    const remount = hook();
    button(
      remount.render(home.ShopView, props),
      "Donate securely",
    ).props.onClick();
    expect(mutations.get("payments.donation").calls[1].input.attemptId).toBe(
      first.input.attemptId,
    );
  });
  it("does not navigate on a late checkout success under expiry, and recovery can reuse that same attempt", () => {
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, (x) => x.type === home.Topbar).props.setView("shop");
    n = h.render(home.default);
    const checkout = find(n, (x) => x.type === home.ShopView).props.checkout;
    checkout("coin30");
    const first = mutations.get("payments.checkout").calls[0];
    session.broadcastLogout();
    first.callbacks.onSuccess({
      url: "https://fixture.invalid/checkout",
      sessionId: "cs_paused",
    });
    expect(win.location.assign).not.toHaveBeenCalled();
    clients[0].setQueryData([["auth", "me"]], { id: 91 });
    checkout("coin30");
    expect(mutations.get("payments.checkout").calls[1].input.attemptId).toBe(
      first.input.attemptId,
    );
  });
  it("retains a stored old uncertain attempt without a TTL-based rotation", () => {
    const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    localStorage.setItem(
      "sky_checkout_attempt_94:coin10",
      JSON.stringify({ id, createdAt: Date.parse("2020-01-01") }),
    );
    expect(session.getCheckoutAttemptId("coin10", { userId: 94 })).toBe(id);
  });
  it("clears only a known terminal owning session, leaving other operations and accounts intact", () => {
    const own = session.getCheckoutAttemptId("coin10", { userId: 91 });
    const uncertain = session.getCheckoutAttemptId("donation", {
      userId: 91,
      amountCents: 500,
    });
    const other = session.getCheckoutAttemptId("coin10", { userId: 92 });
    session.rememberCheckoutSession(
      "coin10",
      { userId: 91 },
      own,
      "cs_terminal",
    );
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=success&session_id=cs_terminal",
        92,
      ),
    ).toBe(false);
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=success&session_id=cs_terminal",
        91,
      ),
    ).toBe(true);
    expect(session.getCheckoutAttemptId("coin10", { userId: 91 })).not.toBe(
      own,
    );
    expect(
      session.getCheckoutAttemptId("donation", {
        userId: 91,
        amountCents: 500,
      }),
    ).toBe(uncertain);
    expect(session.getCheckoutAttemptId("coin10", { userId: 92 })).toBe(other);
  });
  it("retains ID-less cancellation despite matching product/amount hints", () => {
    const attempt = session.getCheckoutAttemptId("donation", {
      userId: 91,
      amountCents: 500,
    });
    session.rememberCheckoutSession(
      "donation",
      { userId: 91, amountCents: 500 },
      attempt,
      "cs_cancel",
    );
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=cancelled&product_id=donation&amount_cents=900",
        91,
      ),
    ).toBe(false);
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=cancelled&product_id=donation&amount_cents=500",
        91,
      ),
    ).toBe(false);
    expect(
      session.getCheckoutAttemptId("donation", {
        userId: 91,
        amountCents: 500,
      }),
    ).toBe(attempt);
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=cancelled&session_id=cs_cancel",
        91,
      ),
    ).toBe(true);
  });
  it("does not clear on portal, unidentifiable legacy flags, or unknown session", () => {
    const attempt = session.getCheckoutAttemptId("coin30", { userId: 91 });
    for (const search of [
      "?billing=returned",
      "?payment=success",
      "?billing=success&session_id=unknown",
    ])
      expect(session.acknowledgeCheckoutReturn(search, 91)).toBe(false);
    expect(session.getCheckoutAttemptId("coin30", { userId: 91 })).toBe(
      attempt,
    );
  });
  it("does not let a late session callback or an old terminal return clear a newer attempt", () => {
    const old = session.getCheckoutAttemptId("coin75", { userId: 91 });
    session.rememberCheckoutSession("coin75", { userId: 91 }, old, "cs_old");
    session.clearCheckoutAttempt("coin75", { userId: 91 });
    const newer = session.getCheckoutAttemptId("coin75", { userId: 91 });
    session.rememberCheckoutSession(
      "coin75",
      { userId: 91 },
      newer,
      "cs_newer",
    );
    session.rememberCheckoutSession("coin75", { userId: 91 }, old, "cs_late");
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=cancelled&product=coin75",
        91,
      ),
    ).toBe(false);
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=success&session_id=cs_late",
        91,
      ),
    ).toBe(false);
    expect(session.getCheckoutAttemptId("coin75", { userId: 91 })).toBe(newer);
  });
  it("keeps identity when storage is denied and no elapsed timer rotates it", () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw Error("denied");
      },
      setItem() {
        throw Error("denied");
      },
    });
    vi.stubGlobal("sessionStorage", {
      getItem() {
        throw Error("denied");
      },
      setItem() {
        throw Error("denied");
      },
    });
    const id = session.getCheckoutAttemptId("coin10", { userId: 93 });
    expect(session.getCheckoutAttemptId("coin10", { userId: 93 })).toBe(id);
  });
  it.each(["?billing=success", "?payment=success", "?billing=returned"])(
    "root handoff preserves safe hints for Home: %s",
    (search) => {
      win.location.search = search + "&product=coin10";
      const h = hook();
      expect(text(h.render(app.RootRoute))).toContain(
        "Returning to your studio",
      );
      h.flush();
      expect(win.location.replace).toHaveBeenCalledWith(
        "/dashboard" + win.location.search,
      );
    },
  );
  it("actual Home recognizes billing success and defers acknowledgment until auth is known", () => {
    const id = session.getCheckoutAttemptId("coin10", { userId: 91 });
    session.rememberCheckoutSession("coin10", { userId: 91 }, id, "cs_home");
    win.location.search = "?billing=success&session_id=cs_home";
    win.location.href += win.location.search;
    queries.set("auth.me", query(undefined, { isLoading: true }));
    const h = hook();
    h.render(home.default);
    h.flush();
    expect(win.history.replaceState).not.toHaveBeenCalled();
    queries.set("auth.me", query({ id: 91 }));
    h.render(home.default);
    h.flush();
    const n = h.render(home.default);
    expect(
      find(n, (x) => x.type === home.CheckoutReturnBanner)?.props.state,
    ).toBe("returned");
    expect(win.history.replaceState).toHaveBeenCalled();
    expect(session.getCheckoutAttemptId("coin10", { userId: 91 })).not.toBe(id);
  });
});

describe("frontend-integration refund certainty", () => {
  it.each([
    "AI_CREDIT_RETURNED",
    "AI_CREDIT_NOT_RETURNED",
    "AI_CREDIT_RETURN_UNKNOWN",
  ])("Teams consumes shared exact safe token %s", (token) => {
    const message = `CONCIERGE_PROVIDER_ERROR:${token}`;
    expect(teams.formatTeamError(message)).toContain(
      formatAiError(message, "Shared Concierge"),
    );
  });
  it.each([
    "CONCIERGE_PROVIDER_ERROR:CREDIT_REFUND_RETURNED",
    "raw CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED detail",
    "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED extra",
    "CONCIERGE_PROVIDER_ERROR:Your AI credit was returned.",
  ])("embedded/prose/legacy token is never return evidence: %s", (message) => {
    expect(teams.formatTeamError(message)).toContain("could not confirm");
    expect(teams.formatTeamError(message)).not.toContain("credit was returned");
  });
});

describe("frontend-integration session/cache/navigation boundary", () => {
  it("evicts testers, teams, private/owner and viewer-specific caches synchronously on logout", () => {
    const c = clients[0];
    for (const path of [
      "testers.status",
      "teams.messages",
      "profile.export",
      "owner.reviewQueue",
      "articles.listPage",
      "partnerships.sent",
    ])
      c.setQueryData([path.split(".")], { privateFixture: path });
    session.broadcastLogout();
    expect(session.getClientAuthorization().blocked).toBe(true);
    expect(
      c
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey),
    ).toEqual([[["auth", "me"]]]);
  });
  it("blocks actual QueryClient mutationFn before service dispatch after expiry", async () => {
    const c = clients[0],
      dispatch = vi.fn(async () => ({ saved: true }));
    win.dispatchEvent(
      new CustomEvent("sky:auth-required", {
        detail: { reason: "session-expired", unsavedWork: true },
      }),
    );
    const mutation = c.getMutationCache().build(c, {
      mutationKey: [["articles", "saveDraft"]],
      mutationFn: dispatch,
    });
    await expect(mutation.execute({})).rejects.toThrow(
      "SESSION_AUTHORIZATION_REQUIRED",
    );
    expect(dispatch).not.toHaveBeenCalled();
    c.setQueryData([["auth", "me"]], { id: 91 });
    const recovered = c.getMutationCache().build(c, {
      mutationKey: [["articles", "saveDraft"]],
      mutationFn: dispatch,
    });
    await expect(recovered.execute({})).resolves.toEqual({ saved: true });
  });
  it("checks expiry again after an async local onMutate and before actual mutationFn", async () => {
    const c = clients[0],
      dispatch = vi.fn(async () => true);
    const mutation = c.getMutationCache().build(c, {
      mutationKey: [["payments", "checkout"]],
      mutationFn: dispatch,
      onMutate: async () => {
        session.broadcastLogout();
      },
    });
    await expect(mutation.execute({})).rejects.toThrow(
      "SESSION_AUTHORIZATION_REQUIRED",
    );
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("allows explicit email-auth recovery mutations while authorization is suspended", async () => {
    const c = clients[0];
    session.broadcastLogout();
    const dispatch = vi.fn(async () => true);
    const mutation = c
      .getMutationCache()
      .build(c, { mutationKey: [["auth", "login"]], mutationFn: dispatch });
    await expect(mutation.execute({})).resolves.toBe(true);
  });
  it.each(["null", "error"])(
    "keeps the same mounted Composer identity and dirty navigation guard after auth %s",
    (mode) => {
      const h = hook();
      let n = h.render(home.default);
      h.flush();
      n = h.render(home.default);
      find(n, (x) => x.type === home.Topbar).props.setView("write");
      n = h.render(home.default);
      const editor = find(n, (x) => x.type === home.ComposerView);
      editor.props.onDirtyChange(true);
      n = h.render(home.default);
      queries.set(
        "auth.me",
        mode === "null" ? query(null) : query(undefined, { isError: true }),
      );
      queries.set("profile.me", query(undefined));
      n = h.render(home.default);
      h.flush();
      n = h.render(home.default);
      const kept = find(n, (x) => x.type === home.ComposerView);
      expect(kept?.key).toBe(editor.key);
      expect(kept?.props.user.id).toBe(91);
      expect(text(n)).toContain("Keep this page open");
      const before = new Event("sky:before-auth-navigation", {
        cancelable: true,
      });
      win.dispatchEvent(before);
      expect(before.defaultPrevented).toBe(true);
    },
  );
  it("keeps the mounted Paper Desk during error and null refresh", () => {
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, (x) => x.type === home.Topbar).props.setView("research");
    n = h.render(home.default);
    const desk = find(n, (x) => x.type === research);
    desk.props.onDirtyChange(true);
    for (const auth of [query(undefined, { isError: true }), query(null)]) {
      queries.set("auth.me", auth);
      queries.set("profile.me", query(undefined));
      n = h.render(home.default);
      expect(find(n, (x) => x.type === research)?.props.user.id).toBe(91);
    }
  });
  it("dirty account switch is held without remount, cancellation is nonmutating, and original-account recovery is allowed", () => {
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, (x) => x.type === home.Topbar).props.setView("write");
    n = h.render(home.default);
    const editor = find(n, (x) => x.type === home.ComposerView);
    editor.props.onDirtyChange(true);
    h.render(home.default);
    clients[0].setQueryData([["auth", "me"]], { id: 92 });
    queries.set("auth.me", query({ id: 92 }));
    queries.set("profile.me", query({ ...user, id: 92 }));
    n = h.render(home.default);
    expect(session.getClientAuthorization().reason).toBe("account-changed");
    expect(find(n, (x) => x.type === home.ComposerView)?.key).toBe(editor.key);
    button(n, "Continue with the signed-in account").props.onClick();
    expect(
      find(h.render(home.default), (x) => x.type === home.ComposerView)?.props
        .user.id,
    ).toBe(91);
    clients[0].setQueryData([["auth", "me"]], { id: 91 });
    expect(session.getClientAuthorization().blocked).toBe(false);
  });
  it("settings and help dirty forms cancel global auth navigation", () => {
    for (const kind of ["settings", "help"]) {
      const h = hook(),
        props = {
          user,
          close: vi.fn(),
          onUpdated: vi.fn(),
          showToast: vi.fn(),
          openFocus: vi.fn(),
          openGuide: vi.fn(),
        };
      let n = h.render(
        kind === "settings" ? home.SettingsPanel : home.HelpPanel,
        props,
      );
      h.flush();
      const input = find(n, (x) => x.type === "input");
      input.props.onChange({
        target: { checked: false, value: "unsaved task" },
      });
      h.render(
        kind === "settings" ? home.SettingsPanel : home.HelpPanel,
        props,
      );
      expect(session.hasUnsavedWork()).toBe(true);
      h.cleanup();
    }
  });
  it("eviction immediately clears an active private observer, not just the detached cache entry", () => {
    const c = clients[0];
    const observer = new QueryObserver(c, {
      queryKey: [["testers", "status"]],
      queryFn: async () => ({ private: "fresh" }),
      enabled: false,
    });
    const stop = observer.subscribe(() => {});
    c.setQueryData([["testers", "status"]], { private: "previous account" });
    expect(observer.getCurrentResult().data).toEqual({
      private: "previous account",
    });
    session.broadcastLogout();
    expect(observer.getCurrentResult().data).toBeUndefined();
    stop();
    observer.destroy();
  });
  it("auth refresh errors fail closed without inventing logout, then recover for the same identity", async () => {
    const c = clients[0];
    await c
      .fetchQuery({
        queryKey: [["auth", "me"]],
        queryFn: async () => {
          throw Error("intercepted lookup unavailable");
        },
        staleTime: 0,
      })
      .catch(() => {});
    expect(session.getClientAuthorization().reason).toBe("service-unavailable");
    c.setQueryData([["auth", "me"]], { id: 91 });
    expect(session.getClientAuthorization().blocked).toBe(false);
  });
  it("keeps the selected Teams room mounted with the same draft after auth cache eviction", () => {
    const teamUser = { ...user, id: 10001 };
    queries.set(
      "teams.list",
      query([
        { id: 301, name: "Fixture room", createdAt: new Date("2026-01-01") },
      ]),
    );
    queries.set("partnerships.incoming", query([]));
    queries.set("partnerships.sent", query([]));
    queries.set(
      "partnerships.usage",
      query({ active: 1, pending: 0, limit: 3 }),
    );
    queries.set(
      "teams.consent",
      query({ allConsented: true, memberCount: 2, consentingCount: 2 }),
    );
    queries.set("teams.messages", query([]));
    const h = hook(),
      rh = hook(),
      props = {
        user: teamUser,
        showToast: vi.fn(),
        authorizationBlocked: false,
      };
    let n = h.render(teams.default, props);
    h.flush();
    n = h.render(teams.default, props);
    const room = find(n, (x) => x.type === teams.TeamRoom);
    let content = rh.render(teams.TeamRoom, room.props);
    find(content, (x) => x.type === "textarea").props.onChange({
      target: { value: "unsent account-scoped joint question" },
    });
    expect(teams.hasTeamDrafts(10001)).toBe(true);
    expect(teams.hasTeamDrafts(10002)).toBe(false);
    queries.set("teams.list", query(undefined));
    props.authorizationBlocked = true;
    const kept = find(
      h.render(teams.default, props),
      (x) => x.type === teams.TeamRoom,
    );
    expect(kept.key).toBe(room.key);
    content = rh.render(teams.TeamRoom, kept.props);
    expect(find(content, (x) => x.type === "textarea").props.value).toContain(
      "unsent account-scoped",
    );
    expect(text(content)).toContain("History is hidden");
    find(content, (x) => x.type === "form").props.onSubmit({
      preventDefault() {},
    });
    expect(mutations.get("teams.send").calls).toHaveLength(0);
    find(content, (x) => x.type === "textarea").props.onChange({
      target: { value: "" },
    });
  });
  it("Home respects Teams tab-memory drafts during global navigation and new-draft cancellation", () => {
    queries.set(
      "teams.consent",
      query({ allConsented: true, memberCount: 2, consentingCount: 2 }),
    );
    queries.set("teams.messages", query([]));
    const roomHooks = hook();
    const roomProps = {
      team: { id: 302, name: "Draft room", createdAt: new Date() },
      user,
      showToast: vi.fn(),
      session: { drafts: new Map(), restrictedRooms: new Map() },
      onLeave: vi.fn(),
      leavePending: false,
    };
    // Get the real account session from the actual Teams view, not a stand-in map.
    queries.set("teams.list", query([roomProps.team]));
    queries.set("partnerships.incoming", query([]));
    queries.set("partnerships.sent", query([]));
    queries.set(
      "partnerships.usage",
      query({ active: 1, pending: 0, limit: 3 }),
    );
    const th = hook();
    const actualRoom = find(
      th.render(teams.default, { user, showToast: vi.fn() }),
      (x) => x.type === teams.TeamRoom,
    );
    let r = roomHooks.render(teams.TeamRoom, actualRoom.props);
    find(r, (x) => x.type === "textarea").props.onChange({
      target: { value: "keep Teams tab draft" },
    });
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, (x) => x.type === home.Topbar).props.setView("teams");
    n = h.render(home.default);
    const top = find(n, (x) => x.type === home.Topbar);
    expect(top.props.setView("write")).toBe(false);
    expect(top.props.setView("feed")).toBe(false);
    expect(
      find(h.render(home.default), (x) => x.type === teams.default),
    ).toBeTruthy();
    const before = new Event("sky:before-auth-navigation", {
      cancelable: true,
    });
    win.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(true);
    r = roomHooks.render(teams.TeamRoom, actualRoom.props);
    find(r, (x) => x.type === "textarea").props.onChange({
      target: { value: "" },
    });
  });
  it("notice is persistent and announced without forced auth navigation", () => {
    const h = hook();
    h.render(app.AuthRecoveryBanner);
    h.flush();
    session.broadcastLogout();
    const n = h.render(app.AuthRecoveryBanner);
    expect(n.props.role).toBe("alert");
    expect(text(n)).toContain("unsaved work remains");
    expect(win.location.assign).not.toHaveBeenCalled();
    clients[0].setQueryData([["auth", "me"]], { id: 91 });
    expect(h.render(app.AuthRecoveryBanner)).toBeNull();
  });
  it("closing notifications does not steal another dialog's acquired focus", () => {
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, (x) => x.type === home.Topbar).props.onNotify();
    n = h.render(home.default);
    const trigger = new ElementFixture();
    find(n, (x) => x.type === home.Topbar).props.notificationTrigger.current =
      trigger;
    doc.activeElement = new ElementFixture();
    button(n, "Close notifications").props.onClick();
    expect(trigger.focus).not.toHaveBeenCalled();
  });
});

describe("final integration purchase refund presentation", () => {
  it.each([
    ["cancelled", "full", 1200, "Refunded", true],
    ["succeeded", "partial", 300, "Partially refunded", true],
    ["cancelled", "none", 0, "cancelled", false],
    ["succeeded", "none", 0, "succeeded", false],
  ])(
    "renders %s with %s refund without confusing checkout abandonment",
    (status, refundState, refundAmountCents, label, hasRefund) => {
      queries.set(
        "profile.purchases",
        query([
          {
            id: 1,
            kind: "coin_pack",
            planTier: null,
            status,
            refundState,
            refundAmountCents,
            amountCents: 1200,
            createdAt: "2026-12-01T00:00:00.000Z",
          },
        ]),
      );
      const output = text(
        hook().render(home.ShopView, {
          user,
          checkout: vi.fn(),
          showToast: vi.fn(),
        }),
      );
      expect(output).toContain(String(label));
      expect(output).toContain("USD $12.00");
      if (hasRefund) {
        expect(output).toContain(
          `Refunded USD $${(Number(refundAmountCents) / 100).toFixed(2)}`,
        );
        expect(output).not.toContain(`${status} ·`);
      } else {
        expect(output).not.toContain("Refunded USD $");
      }
      expect(mutations.get("payments.donation")?.calls).toEqual([]);
    },
  );
});
