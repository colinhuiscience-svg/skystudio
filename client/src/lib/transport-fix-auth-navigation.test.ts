import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, it, expect, vi } from "vitest";

// Evaluate actual declarations only: never mount main/App or invoke a provider.
function sourceFunctions(file: URL, names: string[], dependencies: Record<string, unknown>) {
  const source = ts.createSourceFile(file.pathname, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.pathname.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const parts: string[] = [];
  const found = new Set<string>();
  for (const node of source.statements) {
    if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) {
      parts.push(node.getText(source).replace(/^export\s+/, "")); found.add(node.name.text);
    }
    if (ts.isVariableStatement(node)) for (const declaration of node.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && names.includes(declaration.name.text)) {
        parts.push(`const ${declaration.getText(source)};`); found.add(declaration.name.text);
      }
    }
  }
  for (const name of names) if (!found.has(name)) throw new Error(`Missing real declaration ${name}`);
  const code = ts.transpileModule(parts.join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  return new Function(...Object.keys(dependencies), `${code}\nreturn {${names.join(",")}};`)(...Object.values(dependencies));
}

class MockCustomEvent extends Event {
  detail: unknown;
  constructor(type: string, init: CustomEventInit) { super(type, init); this.detail = init.detail; }
}
class TRPCClientError extends Error {}
function fixture(pathname = "/dashboard", blockedEvent?: string) {
  const target = new EventTarget();
  if (blockedEvent) target.addEventListener(blockedEvent, event => {
    event.preventDefault();
    if (blockedEvent === "beforeunload") (event as BeforeUnloadEvent).returnValue = "";
  });
  const location = {
    origin: "https://sky.example", pathname, href: `https://sky.example${pathname}`,
    assign: vi.fn((path: string) => { location.pathname = path; location.href = `${location.origin}${path}`; }),
  };
  const window = { location, dispatchEvent: vi.fn((event: Event) => target.dispatchEvent(event)), __MANUS_CONFIG__: { oauthPortalUrl: "https://oauth.fixture.invalid", projectId: "fixture-app" } };
  const { startEmailLogin } = sourceFunctions(new URL("../const.ts", import.meta.url), ["startEmailLogin"], { window, Event, CustomEvent: MockCustomEvent });
  const clearPreviewSessionToken = vi.fn();
  const { redirectToLoginIfUnauthorized } = sourceFunctions(new URL("../main.tsx", import.meta.url), ["redirectToLoginIfUnauthorized"], { window, TRPCClientError, UNAUTHED_ERR_MSG: "Please login (10001)", clearPreviewSessionToken, startEmailLogin });
  return { window, location, startEmailLogin, clearPreviewSessionToken, redirectToLoginIfUnauthorized };
}

describe("transport-fix email expiry navigation", () => {
  it("expired application session navigates to email auth, never Manus OAuth", () => {
    const f = fixture();
    f.redirectToLoginIfUnauthorized(new TRPCClientError("Please login (10001)"));
    expect(new URL(f.location.href).pathname).toBe("/auth");
    expect(f.location.href).not.toContain("oauth.fixture.invalid");
    expect(f.clearPreviewSessionToken).toHaveBeenCalledOnce();
    expect(f.location.assign).toHaveBeenCalledWith("/auth");
    f.redirectToLoginIfUnauthorized(new TRPCClientError("Please login (10001)"));
    expect(f.location.assign).toHaveBeenCalledOnce();
  });
  it.each(["/auth", "/auth/"])("same-route %s never reloads the form", path => {
    const f = fixture(path);
    expect(f.startEmailLogin()).toBe(true);
    expect(f.location.assign).not.toHaveBeenCalled();
    expect(f.window.dispatchEvent).not.toHaveBeenCalled();
  });
  it.each(["beforeunload", "sky:before-auth-navigation"])("respects cancelled %s and preserves unsaved work in place", blocked => {
    const f = fixture("/dashboard", blocked);
    f.redirectToLoginIfUnauthorized(new TRPCClientError("Please login (10001)"));
    expect(f.location.assign).not.toHaveBeenCalled();
    expect(f.location.pathname).toBe("/dashboard");
    expect(f.clearPreviewSessionToken).toHaveBeenCalledOnce();
    const events = f.window.dispatchEvent.mock.calls.map(([event]) => event);
    expect(events.find(event => event.type === "sky:auth-required")).toMatchObject({ detail: { reason: "session-expired", unsavedWork: true } });
  });
  it.each([new TRPCClientError("AUTH_SERVICE_UNAVAILABLE"), new TRPCClientError("SERVICE_UNAVAILABLE"), new Error("Please login (10001)"), new TRPCClientError("FORBIDDEN")])("temporary failures and unrelated denials never clear identity or redirect: %s", error => {
    const f = fixture();
    f.redirectToLoginIfUnauthorized(error);
    expect(f.clearPreviewSessionToken).not.toHaveBeenCalled();
    expect(f.location.assign).not.toHaveBeenCalled();
  });
  it("client batch cap matches the real server constant without retrying mutations", () => {
    const captured: any[] = [];
    sourceFunctions(new URL("../main.tsx", import.meta.url), ["trpcClient"], {
      trpc: { createClient: (options: unknown) => options },
      httpBatchLink: (options: unknown) => { captured.push(options); return options; },
      apiBase: "", superjson: {}, apiFetch: vi.fn(),
    });
    const { API_MAX_BATCH_ITEMS } = sourceFunctions(new URL("../../../server/_core/index.ts", import.meta.url), ["API_MAX_BATCH_ITEMS"], {});
    expect(captured[0].maxItems).toBe(API_MAX_BATCH_ITEMS);
    const { queryClient } = sourceFunctions(new URL("../main.tsx", import.meta.url), ["queryClient"], { QueryClient: class { constructor(public options: any) {} } });
    expect(queryClient.options.defaultOptions.mutations.retry).toBe(false);
  });
  it("the explicit OAuth capability remains separate, without being called by expiry", () => {
    const f = fixture();
    const document = { cookie: "" };
    const { startLogin } = sourceFunctions(new URL("../const.ts", import.meta.url), ["startLogin"], { window: f.window, document, crypto: { randomUUID: () => "fixture-nonce" }, OAUTH_STATE_COOKIE: "__Host-oauth_state", encodeOAuthState: () => "fixture" });
    startLogin();
    expect(new URL(f.location.href).pathname).toBe("/app-auth");
    expect(document.cookie).toContain("fixture-nonce");
  });
});
