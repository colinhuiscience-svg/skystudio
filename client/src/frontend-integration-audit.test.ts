import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import * as session from "./lib/authSession";
import { formatAiError } from "./lib/aiErrors";
import { canAttemptAiCredit } from "../../shared/aiAllowance";
import * as pagination from "./lib/pagination";
import { storageErrorMessage } from "./lib/storageErrors";
import * as validation from "../../shared/validation";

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
    effects.forEach(fn => fn());
  }
  cleanup() {
    this.cells.forEach(cell => cell?.cleanup?.());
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
function infiniteQuery(items: any[], extra: any = {}) {
  return query(
    { pages: [{ items, nextCursor: null }], pageParams: [0] },
    {
      hasNextPage: false,
      fetchNextPage: vi.fn(async () => undefined),
      ...extra,
    }
  );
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
      if (key === "useInfiniteQuery")
        return () => queries.get(path) ?? infiniteQuery([]);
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
  modules: Record<string, any> = {}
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
    if (name === "@/lib/pagination") return pagination;
    if (name === "@/lib/storageErrors") return { storageErrorMessage };
    if (name === "@shared/aiAllowance") return { canAttemptAiCredit };
    if (name === "@shared/validation") return validation;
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
      }
    );
  };
  new Function("require", "exports", "module", code)(require, exports, {
    exports,
  });
  return exports;
}
const dialogs = evaluate(
  "./components/BetaDialog.tsx",
  "\nexport { BetaDialogContent };\n",
  {
    "@radix-ui/react-dialog": { Content: "DialogContent" },
    "@/components/ui/dialog": {
      Dialog: "Dialog",
      DialogClose: "DialogClose",
      DialogOverlay: "DialogOverlay",
      DialogPortal: "DialogPortal",
      DialogTitle: "DialogTitle",
      useDialogComposition: () => ({ isComposing: () => false }),
    },
  }
);
const reviews = evaluate("./components/FeedbackReviewPanel.tsx", "", {
  "@/components/BetaDialog": dialogs,
});
const teams = evaluate("./pages/Teams.tsx", "\nexport { TeamRoom };\n", {
  "@/components/BetaDialog": dialogs,
  "@/components/FeedbackReviewPanel": reviews,
});
const home = evaluate(
  "./pages/Home.tsx",
  "\nexport { ShopView, Topbar, ComposerView, SettingsPanel, HelpPanel, ProfileView, FocusModal, CheckoutReturnBanner, ArticleView, ConciergeView, Modal };\n",
  {
    "./Teams": teams,
    "./ResearchDesk": { __esModule: true, default: research },
    "@/components/ComposerWorkspace": { __esModule: true, default: composer },
    "@/components/BetaDialog": dialogs,
    "@/components/FeedbackReviewPanel": reviews,
  }
);
const authForm = evaluate("./pages/Auth.tsx");
const app = evaluate(
  "./App.tsx",
  "\nexport { RootRoute, AuthRecoveryBanner };\n"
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
    n => n.type === "button" && text(n).includes(label)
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
    }
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("OUTBOUND_SERVICE_FORBIDDEN");
    })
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
  hooks.splice(0).forEach(h => h.cleanup());
  stops.splice(0).forEach(stop => stop());
  clients.splice(0).forEach(c => c.clear());
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("frontend-integration checkout ownership and strict return hints", () => {
  it("uses structured account/product scopes at the actual Home checkout call and retains uncertain retry identity", () => {
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, x => x.type === home.Topbar).props.setView("shop");
    n = h.render(home.default);
    const shop = find(n, x => x.type === home.ShopView);
    shop.props.checkout("coin10");
    const first = mutations.get("payments.checkout").calls[0];
    expect(first.input.attemptId).toBe(
      session.getCheckoutAttemptId("coin10", { userId: 91 })
    );
    first.callbacks.onError(new Error("ambiguous"));
    shop.props.checkout("coin10");
    expect(mutations.get("payments.checkout").calls[1].input.attemptId).toBe(
      first.input.attemptId
    );
    first.callbacks.onSuccess({
      url: "https://fixture.invalid/checkout",
      sessionId: "cs_own",
    });
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=success&session_id=cs_own",
        91
      )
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
      })
    );
    const remount = hook();
    button(
      remount.render(home.ShopView, props),
      "Donate securely"
    ).props.onClick();
    expect(mutations.get("payments.donation").calls[1].input.attemptId).toBe(
      first.input.attemptId
    );
  });
  it("does not navigate on a late checkout success under expiry, and recovery can reuse that same attempt", () => {
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, x => x.type === home.Topbar).props.setView("shop");
    n = h.render(home.default);
    const checkout = find(n, x => x.type === home.ShopView).props.checkout;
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
      first.input.attemptId
    );
  });
  it("retains a stored old uncertain attempt without a TTL-based rotation", () => {
    const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    localStorage.setItem(
      "sky_checkout_attempt_94:coin10",
      JSON.stringify({ id, createdAt: Date.parse("2020-01-01") })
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
      "cs_terminal"
    );
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=success&session_id=cs_terminal",
        92
      )
    ).toBe(false);
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=success&session_id=cs_terminal",
        91
      )
    ).toBe(true);
    expect(session.getCheckoutAttemptId("coin10", { userId: 91 })).not.toBe(
      own
    );
    expect(
      session.getCheckoutAttemptId("donation", {
        userId: 91,
        amountCents: 500,
      })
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
      "cs_cancel"
    );
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=cancelled&product_id=donation&amount_cents=900",
        91
      )
    ).toBe(false);
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=cancelled&product_id=donation&amount_cents=500",
        91
      )
    ).toBe(false);
    expect(
      session.getCheckoutAttemptId("donation", {
        userId: 91,
        amountCents: 500,
      })
    ).toBe(attempt);
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=cancelled&session_id=cs_cancel",
        91
      )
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
      attempt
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
      "cs_newer"
    );
    session.rememberCheckoutSession("coin75", { userId: 91 }, old, "cs_late");
    expect(
      session.acknowledgeCheckoutReturn("?billing=cancelled&product=coin75", 91)
    ).toBe(false);
    expect(
      session.acknowledgeCheckoutReturn(
        "?billing=success&session_id=cs_late",
        91
      )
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
    search => {
      win.location.search = search + "&product=coin10";
      const h = hook();
      expect(text(h.render(app.RootRoute))).toContain(
        "Returning to your studio"
      );
      h.flush();
      expect(win.location.replace).toHaveBeenCalledWith(
        "/dashboard" + win.location.search
      );
    }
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
      find(n, x => x.type === home.CheckoutReturnBanner)?.props.state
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
  ])("Teams consumes shared exact safe token %s", token => {
    const message = `CONCIERGE_PROVIDER_ERROR:${token}`;
    expect(teams.formatTeamError(message)).toContain(
      formatAiError(message, "Shared Concierge")
    );
  });
  it.each([
    "CONCIERGE_PROVIDER_ERROR:CREDIT_REFUND_RETURNED",
    "raw CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED detail",
    "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED extra",
    "CONCIERGE_PROVIDER_ERROR:Your AI credit was returned.",
  ])("embedded/prose/legacy token is never return evidence: %s", message => {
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
      "teams.messagesPage",
      "profile.export",
      "owner.reviewQueue",
      "owner.pendingFeedbackPage",
      "owner.pendingFocusPage",
      "owner.blockersPage",
      "articles.draftsPage",
      "feedback.minePage",
      "concierge.historyPage",
      "research.libraryPage",
      "research.annotationsPage",
      "profile.purchasesPage",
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
        .map(q => q.queryKey)
    ).toEqual([[["auth", "me"]]]);
  });
  it("blocks actual QueryClient mutationFn before service dispatch after expiry", async () => {
    const c = clients[0],
      dispatch = vi.fn(async () => ({ saved: true }));
    win.dispatchEvent(
      new CustomEvent("sky:auth-required", {
        detail: { reason: "session-expired", unsavedWork: true },
      })
    );
    const mutation = c.getMutationCache().build(c, {
      mutationKey: [["articles", "saveDraft"]],
      mutationFn: dispatch,
    });
    await expect(mutation.execute({})).rejects.toThrow(
      "SESSION_AUTHORIZATION_REQUIRED"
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
      "SESSION_AUTHORIZATION_REQUIRED"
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
    mode => {
      const h = hook();
      let n = h.render(home.default);
      h.flush();
      n = h.render(home.default);
      find(n, x => x.type === home.Topbar).props.setView("write");
      n = h.render(home.default);
      const editor = find(n, x => x.type === home.ComposerView);
      editor.props.onDirtyChange(true);
      n = h.render(home.default);
      queries.set(
        "auth.me",
        mode === "null" ? query(null) : query(undefined, { isError: true })
      );
      queries.set("profile.me", query(undefined));
      n = h.render(home.default);
      h.flush();
      n = h.render(home.default);
      const kept = find(n, x => x.type === home.ComposerView);
      expect(kept?.key).toBe(editor.key);
      expect(kept?.props.user.id).toBe(91);
      expect(text(n)).toContain("Keep this page open");
      const before = new Event("sky:before-auth-navigation", {
        cancelable: true,
      });
      win.dispatchEvent(before);
      expect(before.defaultPrevented).toBe(true);
    }
  );
  it("keeps the mounted Paper Desk during error and null refresh", () => {
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, x => x.type === home.Topbar).props.setView("research");
    n = h.render(home.default);
    const desk = find(n, x => x.type === research);
    desk.props.onDirtyChange(true);
    for (const auth of [query(undefined, { isError: true }), query(null)]) {
      queries.set("auth.me", auth);
      queries.set("profile.me", query(undefined));
      n = h.render(home.default);
      expect(find(n, x => x.type === research)?.props.user.id).toBe(91);
    }
  });
  it("dirty account switch is held without remount, cancellation is nonmutating, and original-account recovery is allowed", () => {
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, x => x.type === home.Topbar).props.setView("write");
    n = h.render(home.default);
    const editor = find(n, x => x.type === home.ComposerView);
    editor.props.onDirtyChange(true);
    h.render(home.default);
    clients[0].setQueryData([["auth", "me"]], { id: 92 });
    queries.set("auth.me", query({ id: 92 }));
    queries.set("profile.me", query({ ...user, id: 92 }));
    n = h.render(home.default);
    expect(session.getClientAuthorization().reason).toBe("account-changed");
    expect(find(n, x => x.type === home.ComposerView)?.key).toBe(editor.key);
    button(n, "Continue with the signed-in account").props.onClick();
    expect(
      find(h.render(home.default), x => x.type === home.ComposerView)?.props
        .user.id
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
        props
      );
      h.flush();
      const input = find(n, x => x.type === "input");
      input.props.onChange({
        target: { checked: false, value: "unsaved task" },
      });
      h.render(
        kind === "settings" ? home.SettingsPanel : home.HelpPanel,
        props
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
      ])
    );
    queries.set("partnerships.incoming", query([]));
    queries.set("partnerships.sent", query([]));
    queries.set(
      "partnerships.usage",
      query({ active: 1, pending: 0, limit: 3 })
    );
    queries.set(
      "teams.consent",
      query({ allConsented: true, memberCount: 2, consentingCount: 2 })
    );
    queries.set("teams.messagesPage", infiniteQuery([]));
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
    const room = find(n, x => x.type === teams.TeamRoom);
    let content = rh.render(teams.TeamRoom, room.props);
    find(content, x => x.type === "textarea").props.onChange({
      target: { value: "unsent account-scoped joint question" },
    });
    expect(teams.hasTeamDrafts(10001)).toBe(true);
    expect(teams.hasTeamDrafts(10002)).toBe(false);
    queries.set("teams.list", query(undefined));
    props.authorizationBlocked = true;
    const kept = find(
      h.render(teams.default, props),
      x => x.type === teams.TeamRoom
    );
    expect(kept.key).toBe(room.key);
    content = rh.render(teams.TeamRoom, kept.props);
    expect(find(content, x => x.type === "textarea").props.value).toContain(
      "unsent account-scoped"
    );
    expect(text(content)).toContain("History is hidden");
    find(content, x => x.type === "form").props.onSubmit({
      preventDefault() {},
    });
    expect(mutations.get("teams.send").calls).toHaveLength(0);
    find(content, x => x.type === "textarea").props.onChange({
      target: { value: "" },
    });
  });
  it("Home respects Teams tab-memory drafts during global navigation and new-draft cancellation", () => {
    queries.set(
      "teams.consent",
      query({ allConsented: true, memberCount: 2, consentingCount: 2 })
    );
    queries.set("teams.messagesPage", infiniteQuery([]));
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
      query({ active: 1, pending: 0, limit: 3 })
    );
    const th = hook();
    const actualRoom = find(
      th.render(teams.default, { user, showToast: vi.fn() }),
      x => x.type === teams.TeamRoom
    );
    let r = roomHooks.render(teams.TeamRoom, actualRoom.props);
    find(r, x => x.type === "textarea").props.onChange({
      target: { value: "keep Teams tab draft" },
    });
    const h = hook();
    let n = h.render(home.default);
    h.flush();
    n = h.render(home.default);
    find(n, x => x.type === home.Topbar).props.setView("teams");
    n = h.render(home.default);
    const top = find(n, x => x.type === home.Topbar);
    expect(top.props.setView("write")).toBe(false);
    expect(top.props.setView("feed")).toBe(false);
    expect(
      find(h.render(home.default), x => x.type === teams.default)
    ).toBeTruthy();
    const before = new Event("sky:before-auth-navigation", {
      cancelable: true,
    });
    win.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(true);
    r = roomHooks.render(teams.TeamRoom, actualRoom.props);
    find(r, x => x.type === "textarea").props.onChange({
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
    find(n, x => x.type === home.Topbar).props.onNotify();
    n = h.render(home.default);
    const trigger = new ElementFixture();
    find(n, x => x.type === home.Topbar).props.notificationTrigger.current =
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
        "profile.purchasesPage",
        infiniteQuery([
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
        ])
      );
      const output = text(
        hook().render(home.ShopView, {
          user,
          checkout: vi.fn(),
          showToast: vi.fn(),
        })
      );
      expect(output).toContain(String(label));
      expect(output).toContain("USD $12.00");
      if (hasRefund) {
        expect(output).toContain(
          `Refunded USD $${(Number(refundAmountCents) / 100).toFixed(2)}`
        );
        expect(output).not.toContain(`${status} ·`);
      } else {
        expect(output).not.toContain("Refunded USD $");
      }
      expect(mutations.get("payments.donation")?.calls).toEqual([]);
    }
  );
});

describe("frontend readiness scoped exits", () => {
  it("profile sidebar and new draft cancellation retain the exact unsaved fields and native reload warns", () => {
    const workspace = hook();
    let tree = workspace.render(home.default);
    workspace.flush();
    tree = workspace.render(home.default);
    find(tree, n => n.type === home.Topbar).props.setView("profile");
    tree = workspace.render(home.default);
    const profile = find(tree, n => n.type === home.ProfileView);
    const editor = hook();
    let form = editor.render(home.ProfileView, profile.props);
    editor.flush();
    find(form, n => n.props?.id === "profile-name").props.onChange({
      target: { value: "Exact unsaved name" },
    });
    editor.render(home.ProfileView, profile.props);
    find(tree, n => n.type === home.Topbar).props.setView("feed");
    expect(
      find(workspace.render(home.default), n => n.type === home.ProfileView)
    ).toBeTruthy();
    find(tree, n => n.type === home.Topbar).props.setView("write");
    expect(
      find(workspace.render(home.default), n => n.type === home.ProfileView)
    ).toBeTruthy();
    expect(
      find(
        editor.render(home.ProfileView, profile.props),
        n => n.props?.id === "profile-name"
      ).props.value
    ).toBe("Exact unsaved name");
    const reload = new Event("beforeunload", { cancelable: true });
    win.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(true);
  });

  it("Focus snapshot cannot be edited or dismissed while pending; cancellation retains focus", () => {
    const h = hook();
    const props = {
      currentFocus: "",
      close: vi.fn(),
      onSaved: vi.fn(),
      showToast: vi.fn(),
    };
    let tree = h.render(home.FocusModal, props);
    h.flush();
    find(tree, n => n.props?.id === "custom-focus").props.onChange({
      target: { value: "Focus A" },
    });
    tree = h.render(home.FocusModal, props);
    button(tree, "Later").props.onClick();
    expect(props.close).not.toHaveBeenCalled();
    button(tree, "Save focus").props.onClick();
    mutations.get("focus.validate").isPending = true;
    tree = h.render(home.FocusModal, props);
    expect(find(tree, n => n.props?.id === "custom-focus").props.disabled).toBe(
      true
    );
    expect(
      find(tree, n => n.type === "input" && n.props?.type === "checkbox").props
        .disabled
    ).toBe(true);
    button(tree, "Later").props.onClick();
    expect(props.close).not.toHaveBeenCalled();
    mutations
      .get("focus.validate")
      .calls[0].callbacks.onError(new Error("offline"));
    mutations.get("focus.validate").isPending = false;
    tree = h.render(home.FocusModal, props);
    expect(find(tree, n => n.props?.id === "custom-focus").props.value).toBe(
      "Focus A"
    );
  });
});

describe("frontend readiness retained drafts and truthful controls", () => {
  const article = {
    id: 201,
    authorId: 92,
    author: "Peer",
    title: "Fixture article",
    body: "Shared contribution",
    excerpt: "Abstract",
    focus: "Robotics",
    initials: "P",
    time: "2026-01-01",
    feedback: [],
  };
  const openWorkspace = (view: string) => {
    const h = hook();
    let tree = h.render(home.default);
    h.flush();
    tree = h.render(home.default);
    find(tree, n => n.type === home.Topbar).props.setView(view);
    return { h, tree: h.render(home.default) };
  };

  it("article Back and ordinary exits retain exact failed feedback text when cancelled", () => {
    queries.set("articles.byId", query(article));
    const workspace = openWorkspace("library");
    find(workspace.tree, n => n.props?.openArticle).props.openArticle(201);
    let tree = workspace.h.render(home.default);
    const page = find(tree, n => n.type === home.ArticleView);
    const h = hook();
    let detail = h.render(home.ArticleView, page.props);
    h.flush();
    find(detail, n => n.type === "textarea").props.onChange({
      target: { value: "Exact feedback retained after a failed save" },
    });
    detail = h.render(home.ArticleView, page.props);
    button(detail, "Send feedback").props.onClick();
    mutations
      .get("feedback.submit")
      .calls[0].callbacks.onError(new Error("offline"));
    h.render(home.ArticleView, page.props);
    button(detail, "Back").props.onClick();
    expect(
      find(workspace.h.render(home.default), n => n.type === home.ArticleView)
    ).toBeTruthy();
    find(tree, n => n.type === home.Topbar).props.setView("feed");
    expect(
      find(workspace.h.render(home.default), n => n.type === home.ArticleView)
    ).toBeTruthy();
    expect(
      find(h.render(home.ArticleView, page.props), n => n.type === "textarea")
        .props.value
    ).toBe("Exact feedback retained after a failed save");
  });

  it("appeal explanations in another selected response remain dirty; successful save clears only its revision", () => {
    queries.set(
      "feedback.minePage",
      infiniteQuery([
        {
          id: 10,
          status: "rejected",
          body: "Peer response",
          aiReason: "Review reason",
        },
      ])
    );
    const workspace = openWorkspace("profile");
    const h = hook();
    const props = { showToast: vi.fn() };
    let tree = h.render(reviews.default, props);
    h.flush();
    button(tree, "Request human reconsideration").props.onClick();
    tree = h.render(reviews.default, props);
    find(tree, n => n.type === "textarea").props.onChange({
      target: { value: "Explanation A retained" },
    });
    tree = h.render(reviews.default, props);
    button(tree, "Send appeal").props.onClick();
    const call = mutations.get("feedback.appeal").calls[0];
    find(tree, n => n.type === "textarea").props.onChange({
      target: { value: "Explanation B newer" },
    });
    h.render(reviews.default, props);
    call.callbacks.onSuccess();
    tree = h.render(reviews.default, props);
    expect(find(tree, n => n.type === "textarea").props.value).toBe(
      "Explanation B newer"
    );
    find(workspace.tree, n => n.type === home.Topbar).props.setView("feed");
    expect(
      find(workspace.h.render(home.default), n => n.type === home.ProfileView)
    ).toBeTruthy();
    button(tree, "Send appeal").props.onClick();
    mutations.get("feedback.appeal").calls[1].callbacks.onSuccess();
    h.render(reviews.default, props);
    expect(dialogs.hasWorkspaceDirtyWork()).toBe(false);
  });

  it.each(["settings", "help"])(
    "%s dismissal uses only its own draft and Cancel preserves local fields",
    kind => {
      const h = hook();
      const props = {
        user,
        close: vi.fn(),
        onUpdated: vi.fn(),
        showToast: vi.fn(),
        openFocus: vi.fn(),
        openGuide: vi.fn(),
      };
      const component =
        kind === "settings" ? home.SettingsPanel : home.HelpPanel;
      let tree = h.render(component, props);
      h.flush();
      find(tree, n => n.type === "input").props.onChange({
        target: { checked: false, value: "Exact unsaved task" },
      });
      tree = h.render(component, props);
      find(tree, n => n.type === home.Modal).props.close();
      expect(props.close).not.toHaveBeenCalled();
      if (kind === "help") button(tree, "Set my custom focus").props.onClick();
      expect(props.openFocus).not.toHaveBeenCalled();
      const modal = find(tree, n => n.type === home.Modal);
      const dialogHook = hook();
      const dialogTree = dialogHook.render(dialogs.default, {
        title: modal.props.title,
        onClose: modal.props.close,
        children: "fixture",
      });
      find(dialogTree, n => n.type === "Dialog").props.onOpenChange(false);
      expect(props.close).not.toHaveBeenCalled();
      const field = find(h.render(component, props), n => n.type === "input");
      expect(
        kind === "settings" ? field.props.checked : field.props.value
      ).toBe(kind === "settings" ? false : "Exact unsaved task");
      const reload = new Event("beforeunload", { cancelable: true });
      win.dispatchEvent(reload);
      expect(reload.defaultPrevented).toBe(true);
    }
  );

  it("clean dialog dismissal does not prompt for a dirty underlying profile; pending Escape/outside/close are blocked", () => {
    const profile = hook();
    const props = {
      user,
      openFocus: vi.fn(),
      showToast: vi.fn(),
      onUpdated: vi.fn(),
    };
    let tree = profile.render(home.ProfileView, props);
    profile.flush();
    find(tree, n => n.props?.id === "profile-name").props.onChange({
      target: { value: "Unsaved profile" },
    });
    profile.render(home.ProfileView, props);
    const settings = hook();
    const close = vi.fn();
    tree = settings.render(home.SettingsPanel, {
      user,
      close,
      onUpdated: vi.fn(),
      showToast: vi.fn(),
    });
    settings.flush();
    find(tree, n => n.type === home.Modal).props.close();
    expect(close).toHaveBeenCalledOnce();
    expect(win.confirm).not.toHaveBeenCalled();
    const content = hook().render(dialogs.BetaDialogContent, {
      title: "Pending",
      contentRef: { current: null },
      dismissDisabled: true,
    });
    const escape = { preventDefault: vi.fn(), isComposing: false };
    content.props.onEscapeKeyDown(escape);
    expect(escape.preventDefault).toHaveBeenCalledOnce();
    const outside = { preventDefault: vi.fn() };
    content.props.onInteractOutside(outside);
    expect(outside.preventDefault).toHaveBeenCalledOnce();
    expect(button(content, "").props.disabled).toBe(true);
  });

  it("history outage is not empty-success and an accepted send recovers only through a read", async () => {
    const history = infiniteQuery([], { isError: true });
    history.refetch.mockResolvedValue({
      isError: true,
      error: new Error("offline"),
    });
    queries.set("concierge.historyPage", history);
    const h = hook();
    const props = { user, showToast: vi.fn(), setView: vi.fn() };
    let tree = h.render(home.ConciergeView, props);
    h.flush();
    expect(text(tree)).toContain("Conversation history could not be loaded");
    expect(text(tree)).not.toContain("Bring a half-formed idea");
    const input = find(
      tree,
      n => n.props?.["aria-label"] === "Ask the Concierge"
    );
    expect(input.props.maxLength).toBe(4000);
    input.props.onChange({ target: { value: "Fixture research question" } });
    tree = h.render(home.ConciergeView, props);
    find(tree, n => n.props?.["aria-label"] === "Send message").props.onClick();
    const send = mutations.get("concierge.send");
    send.calls[0].callbacks.onSuccess({
      creditsRemaining: 4,
      reply: "Saved answer",
    });
    await Promise.resolve();
    tree = h.render(home.ConciergeView, props);
    expect(text(tree)).toContain("Your turn was accepted");
    expect(
      find(tree, n => n.props?.["aria-label"] === "Send message").props.disabled
    ).toBe(true);
    history.refetch.mockResolvedValue({
      data: { pages: [{ items: [], nextCursor: null }] },
      isError: false,
    });
    await button(tree, "Retry saved history").props.onClick();
    await Promise.resolve();
    tree = h.render(home.ConciergeView, props);
    expect(send.calls).toHaveLength(1);
    expect(text(tree)).not.toContain("Your turn was accepted");
  });

  it("report drafts stay bounded and cancellable, message references identify the team, and reporting never deletes content", () => {
    const h = hook();
    const props = {
      targetType: "team",
      targetId: 7,
      label: "team message",
      reference: "Team 7; message 18",
      userId: 92,
      selfId: 91,
      showToast: vi.fn(),
    };
    let tree = h.render(reviews.SafetyControls, props);
    h.flush();
    button(tree, "Report team message").props.onClick();
    tree = h.render(reviews.SafetyControls, props);
    const inputs = nodes(tree).filter(
      n => n.type === "input" || n.type === "textarea"
    );
    expect(inputs[0].props.maxLength).toBe(64);
    expect(inputs[1].props.maxLength).toBe(2000);
    inputs[0].props.onChange({ target: { value: "Unsafe conduct" } });
    inputs[1].props.onChange({
      target: { value: "Minimal bounded description" },
    });
    tree = h.render(reviews.SafetyControls, props);
    button(tree, "Cancel report").props.onClick();
    expect(
      find(h.render(reviews.SafetyControls, props), n => n.type === "textarea")
        .props.value
    ).toBe("Minimal bounded description");
    button(tree, "Save report").props.onClick();
    const report = mutations.get("moderation.report");
    expect(report.calls[0].input).toEqual({
      targetType: "team",
      targetId: 7,
      reason: "Unsafe conduct",
      details: "Team 7; message 18\nMinimal bounded description",
    });
    expect(mutations.get("moderation.block").calls).toHaveLength(0);
    report.calls[0].callbacks.onError(new Error("offline"));
    expect(
      find(h.render(reviews.SafetyControls, props), n => n.type === "textarea")
        .props.value
    ).toBe("Minimal bounded description");
    expect(invalidations).toEqual([]);
    button(
      h.render(reviews.SafetyControls, props),
      "Save report"
    ).props.onClick();
    report.calls[1].callbacks.onSuccess();
    expect(props.showToast).toHaveBeenLastCalledWith("Report saved for review");
    expect(dialogs.hasWorkspaceDirtyWork()).toBe(false);
  });

  it("moderation reason renders only to the article author and uses ordinary support without an invented article appeal", () => {
    queries.set(
      "articles.byId",
      query({
        ...article,
        moderationHidden: true,
        moderationReason: "Author-only reason",
      })
    );
    const props = { articleId: 201, back: vi.fn(), showToast: vi.fn() };
    expect(text(hook().render(home.ArticleView, props))).not.toContain(
      "Author-only reason"
    );
    queries.set("auth.me", query({ id: 92 }));
    const tree = hook().render(home.ArticleView, props);
    expect(text(tree)).toContain("Author-only reason");
    expect(text(tree)).toContain("ordinary support");
    expect(text(tree)).not.toContain("reconsideration options");
  });

  it("closure sends the exact untrimmed current password, locks pending edits, and clears credentials on Cancel and success", () => {
    const h = hook();
    const props = {
      user,
      openFocus: vi.fn(),
      showToast: vi.fn(),
      onUpdated: vi.fn(),
    };
    let tree = h.render(home.ProfileView, props);
    h.flush();
    const fill = () => {
      tree = h.render(home.ProfileView, props);
      find(tree, n => n.props?.id === "delete-confirmation").props.onChange({
        target: { value: "DELETE MY ACCOUNT" },
      });
      find(
        tree,
        n => n.props?.id === "closure-current-password"
      ).props.onChange({ target: { value: " exact fixture password " } });
      tree = h.render(home.ProfileView, props);
    };
    fill();
    button(tree, "Cancel account closure").props.onClick();
    expect(
      find(
        h.render(home.ProfileView, props),
        n => n.props?.id === "closure-current-password"
      ).props.value
    ).toBe("");
    fill();
    button(tree, "Close account").props.onClick();
    expect(mutations.get("profile.delete").calls).toHaveLength(0);
    expect(
      find(
        h.render(home.ProfileView, props),
        n => n.props?.id === "closure-current-password"
      ).props.value
    ).toBe("");
    fill();
    win.confirm.mockReturnValue(true);
    button(tree, "Close account").props.onClick();
    const closure = mutations.get("profile.delete");
    expect(closure.options.retry).toBe(false);
    expect(closure.calls[0].input).toEqual({
      confirmation: "DELETE MY ACCOUNT",
      currentPassword: " exact fixture password ",
    });
    closure.isPending = true;
    tree = h.render(home.ProfileView, props);
    expect(find(tree, n => n.type === "fieldset").props.disabled).toBe(true);
    expect(
      find(tree, n => n.props?.id === "closure-current-password").props.disabled
    ).toBe(true);
    closure.isPending = false;
    closure.calls[0].callbacks.onError(new Error("INVALID_CREDENTIALS"));
    expect(text(h.render(home.ProfileView, props))).toContain(
      "current password is not correct"
    );
    expect(closure.calls).toHaveLength(1);
    button(h.render(home.ProfileView, props), "Close account").props.onClick();
    closure.calls[1].callbacks.onSuccess();
    tree = h.render(home.ProfileView, props);
    expect(
      find(tree, n => n.props?.id === "closure-current-password").props.value
    ).toBe("");
    expect([...localStorage.data.values()].join(" ")).not.toContain(
      "exact fixture password"
    );
    expect([...sessionStorage.data.values()].join(" ")).not.toContain(
      "exact fixture password"
    );
  });

  it("reset-link capture survives replayed mounts, strips only the token and retries from memory without persisting credentials", () => {
    win.location.search = "?reset=fixture-token&keep=1";
    win.location.href =
      "https://fixture.invalid/auth?reset=fixture-token&keep=1#login";
    win.location.pathname = "/auth";
    const h = hook();
    const replay = hook();
    let tree = h.render(authForm.default);
    replay.render(authForm.default); // Strict-mode initializer replay precedes effects.
    h.flush();
    replay.flush();
    expect(win.history.replaceState).toHaveBeenCalledWith(
      undefined,
      "",
      "/auth?keep=1#login"
    );
    win.location.search = "?keep=1";
    win.location.href = "https://fixture.invalid/auth?keep=1#login";
    tree = h.render(authForm.default);
    expect(
      find(tree, n => n.type === "meta" && n.props?.name === "referrer").props
        .content
    ).toBe("no-referrer");
    find(tree, n => n.props?.id === "login-password").props.onChange({
      target: { value: "fixture password" },
    });
    find(tree, n => n.props?.id === "confirm-password").props.onChange({
      target: { value: "fixture password" },
    });
    tree = h.render(authForm.default);
    find(tree, n => n.type === "form").props.onSubmit({
      preventDefault: vi.fn(),
    });
    const reset = mutations.get("auth.resetPassword");
    expect(reset.calls[0].input.token).toBe("fixture-token");
    reset.calls[0].callbacks.onError(new Error("SERVICE_UNAVAILABLE"));
    tree = h.render(authForm.default);
    find(tree, n => n.type === "form").props.onSubmit({
      preventDefault: vi.fn(),
    });
    expect(reset.calls[1].input.token).toBe("fixture-token");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});

describe("frontend readiness announcement and blocking boundaries", () => {
  it("keeps completion announcements small and cancellation timing in the provider portal", () => {
    const paper = readFileSync(
      new URL("./pages/ResearchDesk.tsx", import.meta.url),
      "utf8"
    );
    const status = readFileSync(
      new URL("./pages/Status.tsx", import.meta.url),
      "utf8"
    );
    const homeSource = readFileSync(
      new URL("./pages/Home.tsx", import.meta.url),
      "utf8"
    ).replace(/\s+/g, " ");
    expect(paper).toMatch(
      /role="status"\s+aria-live="polite"\s+aria-atomic="true"/
    );
    expect(paper).toContain("Search complete: no papers found");
    expect(paper).toContain("papers found");
    expect(status).toMatch(
      /role="status"\s+aria-live="polite"\s+aria-atomic="true"/
    );
    expect(status).toContain("checks passed");
    expect(homeSource).toContain(
      "the portal shows when cancellation and access changes take effect."
    );
    expect(homeSource).not.toContain(
      "access continues through the current paid period"
    );
    expect(paper).not.toContain("localStorage.setItem");
  });

  it("contextual blocking is explicit, does not delete shared content and cannot dispatch under no-contact/session denial", () => {
    const h = hook();
    const props = {
      targetType: "team",
      targetId: 7,
      label: "team message",
      reference: "Team 7; message 18",
      userId: 92,
      selfId: 91,
      showToast: vi.fn(),
      onBlocked: vi.fn(),
    };
    let tree = h.render(reviews.SafetyControls, props);
    h.flush();
    button(tree, "Block user").props.onClick();
    expect(mutations.get("moderation.block").calls).toHaveLength(0);
    win.confirm.mockReturnValue(true);
    button(tree, "Block user").props.onClick();
    const block = mutations.get("moderation.block");
    expect(block.calls[0].input).toEqual({ userId: 92 });
    block.calls[0].callbacks.onSuccess();
    expect(props.onBlocked).toHaveBeenCalledWith(92);
    expect(props.showToast).toHaveBeenLastCalledWith(
      expect.stringContaining("shared contributions are preserved")
    );
    expect(invalidations).not.toContain("teams.leave");
    session.blockClientAuthorization("session-expired");
    button(
      h.render(reviews.SafetyControls, props),
      "Block user"
    ).props.onClick();
    expect(block.calls).toHaveLength(1);
    tree = h.render(reviews.SafetyControls, { ...props, disabled: true });
    expect(button(tree, "Report team message").props.disabled).toBe(true);
    expect(button(tree, "Block user").props.disabled).toBe(true);
  });
});

describe("verification link privacy", () => {
  it("captures the verification token before URL stripping and retains it only in memory for explicit retry", () => {
    const page = evaluate("./pages/VerifyEmail.tsx");
    win.location.search = "?token=fixture-verification&keep=1";
    win.location.href =
      "https://fixture.invalid/verify-email?token=fixture-verification&keep=1#result";
    const h = hook();
    let tree = h.render(page.default);
    expect(
      find(tree, n => n.type === "meta" && n.props.name === "referrer").props
        .content
    ).toBe("no-referrer");
    h.flush();
    expect(win.history.replaceState).toHaveBeenCalledWith(
      undefined,
      "",
      "/verify-email?keep=1#result"
    );
    const verify = mutations.get("auth.verifyEmail");
    expect(verify.calls).toHaveLength(1);
    expect(verify.calls[0].input).toEqual({ token: "fixture-verification" });
    win.location.search = "?keep=1";
    win.location.href = "https://fixture.invalid/verify-email?keep=1#result";
    verify.calls[0].callbacks.onError(new Error("SERVICE_UNAVAILABLE"));
    tree = h.render(page.default);
    button(tree, "Try verification again").props.onClick();
    expect(verify.calls[1].input).toEqual({ token: "fixture-verification" });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
  it("does not promise unimplemented article reconsideration controls", () => {
    const source = readFileSync(
      new URL("../../server/betaModeration.ts", import.meta.url),
      "utf8"
    );
    expect(source).not.toContain("reconsideration options");
    expect(source).toContain("Contact support if you need help.");
  });
});
