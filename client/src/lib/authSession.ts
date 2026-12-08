import type { QueryClient, QueryKey } from "@tanstack/react-query";

const PREVIEW_TOKEN_KEY = "manus-cookie";
const AUTH_EVENT_KEY = "sky.auth-event";
const AUTH_CHANNEL_NAME = "sky-auth";
const CHECKOUT_ATTEMPT_PREFIX = "sky_checkout_attempt_";
const CHECKOUT_NAVIGATION_KEY = "sky_checkout_navigation";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CheckoutAttempt = { id: string; createdAt: number; sessionIds?: string[] };
export type CheckoutAttemptScope = { userId?: number; amountCents?: number };
type CheckoutNavigation = {
  productId: string;
  userId: number;
  amountCents?: number;
  attemptId: string;
  sessionId: string;
};
const memoryAttempts = new Map<string, CheckoutAttempt>();
let memoryNavigation: CheckoutNavigation | null = null;

export function clearPreviewSessionToken() {
  try {
    sessionStorage.removeItem(PREVIEW_TOKEN_KEY);
  } catch {
    /* Storage can be denied. */
  }
}

export function broadcastLogout() {
  clearPreviewSessionToken();
  // Storage events do not fire in their originating tab.
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("sky:logout"));
  try {
    localStorage.setItem(AUTH_EVENT_KEY, String(Date.now()));
  } catch {
    /* Channel fallback. */
  }
  try {
    const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    channel.postMessage("logout");
    channel.close();
  } catch {
    /* BroadcastChannel is optional. */
  }
}

export function listenForLogout(onLogout: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === AUTH_EVENT_KEY) onLogout();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("sky:logout", onLogout);
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    channel.addEventListener("message", (event) => {
      if (event.data === "logout") onLogout();
    });
  } catch {
    /* Storage events remain available. */
  }
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("sky:logout", onLogout);
    channel?.close();
  };
}

function storageKey(productId: string, scope?: CheckoutAttemptScope) {
  const owner = scope?.userId == null ? "" : `${scope.userId}:`;
  const amount = scope?.amountCents == null ? "" : `:${scope.amountCents}`;
  return `${CHECKOUT_ATTEMPT_PREFIX}${owner}${productId}${amount}`;
}
function stores(): Storage[] {
  const result: Storage[] = [];
  try {
    result.push(localStorage);
  } catch {
    /* Optional. */
  }
  try {
    result.push(sessionStorage);
  } catch {
    /* Optional. */
  }
  return result;
}
function readAttempt(key: string): CheckoutAttempt | null {
  const memory = memoryAttempts.get(key);
  if (memory) return memory;
  for (const storage of stores()) {
    try {
      const parsed = JSON.parse(
        storage.getItem(key) || "null",
      ) as CheckoutAttempt | null;
      if (
        !parsed ||
        !UUID.test(parsed.id) ||
        !Number.isFinite(parsed.createdAt) ||
        parsed.createdAt < 0 ||
        parsed.createdAt > Date.now()
      )
        continue;
      return {
        id: parsed.id,
        createdAt: parsed.createdAt,
        sessionIds: Array.isArray(parsed.sessionIds)
          ? parsed.sessionIds.filter(validSessionId)
          : [],
      };
    } catch {
      /* Try the next storage or memory. */
    }
  }
  return null;
}
function writeAttempt(key: string, attempt: CheckoutAttempt) {
  memoryAttempts.set(key, attempt);
  for (const storage of stores()) {
    try {
      storage.setItem(key, JSON.stringify(attempt));
    } catch {
      /* Memory remains authoritative in this tab. */
    }
  }
}
function validSessionId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(value);
}
function attemptKeys(userId?: number) {
  const prefix = `${CHECKOUT_ATTEMPT_PREFIX}${userId == null ? "" : `${userId}:`}`;
  const keys = new Set(
    [...memoryAttempts.keys()].filter((key) => key.startsWith(prefix)),
  );
  for (const storage of stores()) {
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key?.startsWith(prefix)) keys.add(key);
      }
    } catch {
      /* Memory fallback. */
    }
  }
  return keys;
}
function clearKey(key: string, expectedId?: string) {
  if (expectedId && readAttempt(key)?.id !== expectedId) return false;
  memoryAttempts.delete(key);
  for (const storage of stores()) {
    try {
      storage.removeItem(key);
    } catch {
      /* Optional. */
    }
  }
  return true;
}
export function getCheckoutAttemptId(
  productId: string,
  scope?: CheckoutAttemptScope,
) {
  const key = storageKey(productId, scope);
  // An elapsed browser timer cannot prove an external operation failed.
  const attempt = readAttempt(key) ?? {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
  };
  writeAttempt(key, attempt);
  return attempt.id;
}
export function clearCheckoutAttempt(
  productId: string,
  scope?: CheckoutAttemptScope,
) {
  clearKey(storageKey(productId, scope));
}
export function clearCheckoutAttempts(scope?: CheckoutAttemptScope) {
  for (const key of attemptKeys(scope?.userId)) clearKey(key);
}

// Only operation identifiers are stored here: no credentials, profile or research text.
export function rememberCheckoutSession(
  productId: string,
  scope: CheckoutAttemptScope & { userId: number },
  attemptId: string,
  sessionId: string,
) {
  const key = storageKey(productId, scope);
  const attempt = readAttempt(key);
  if (!attempt || attempt.id !== attemptId || !validSessionId(sessionId))
    return;
  writeAttempt(key, {
    ...attempt,
    sessionIds: [...new Set([...(attempt.sessionIds || []), sessionId])],
  });
  memoryNavigation = {
    productId,
    userId: scope.userId,
    amountCents: scope.amountCents,
    attemptId,
    sessionId,
  };
  try {
    sessionStorage.setItem(
      CHECKOUT_NAVIGATION_KEY,
      JSON.stringify(memoryNavigation),
    );
  } catch {
    /* Tab memory fallback. */
  }
}
function readNavigation(): CheckoutNavigation | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(CHECKOUT_NAVIGATION_KEY) || "null",
    ) as CheckoutNavigation | null;
    if (
      value &&
      Number.isSafeInteger(value.userId) &&
      value.userId > 0 &&
      UUID.test(value.attemptId) &&
      validSessionId(value.sessionId) &&
      typeof value.productId === "string"
    )
      return value;
  } catch {
    /* Tab memory fallback. */
  }
  return memoryNavigation;
}
// Navigation hints only: never evidence that payment settled.
export function readCheckoutReturn(
  search: string,
): "success" | "cancelled" | "returned" | null {
  const params = new URLSearchParams(search);
  const value = params.get("billing") || params.get("payment");
  return value === "success" || value === "cancelled" || value === "returned"
    ? value
    : null;
}
export function acknowledgeCheckoutReturn(
  search: string,
  userId: number,
): boolean {
  const state = readCheckoutReturn(search);
  if (state !== "success" && state !== "cancelled") return false;
  const params = new URLSearchParams(search);
  const sessionId = params.get("session_id");
  // Reusable product/amount hints and the latest tab navigation cannot identify
  // a return's attempt. Keep all ID-less/invalid-session attempts for safe retry.
  if (!validSessionId(sessionId)) return false;
  const matches = [...attemptKeys(userId)].filter((key) =>
    readAttempt(key)?.sessionIds?.includes(sessionId),
  );
  if (matches.length !== 1) return false;
  const owningKey = matches[0];
  const owningId = readAttempt(owningKey)?.id;
  if (!owningId || !clearKey(owningKey, owningId)) return false;
  const nav = readNavigation();
  if (nav?.userId === userId && nav.attemptId === owningId) {
    memoryNavigation = null;
    try {
      sessionStorage.removeItem(CHECKOUT_NAVIGATION_KEY);
    } catch {
      /* Optional. */
    }
  }
  return true;
}

export type AuthorizationState = {
  blocked: boolean;
  reason: "session-expired" | "service-unavailable" | "account-changed" | null;
  userId: number | null;
  generation: number;
};
let authorization: AuthorizationState = {
  blocked: false,
  reason: null,
  userId: null,
  generation: 0,
};
let heldAccount: number | null = null;
let heldWorkspaceAccount: number | null = null;
export function getClientAuthorization() {
  return authorization;
}
function announceAuthorization() {
  if (typeof window !== "undefined")
    window.dispatchEvent(
      new CustomEvent("sky:session-state", { detail: authorization }),
    );
}
const unsavedWork = new Map<object, () => boolean>();
export function registerUnsavedWork(token: object, check: () => boolean) {
  unsavedWork.set(token, check);
  return () => {
    unsavedWork.delete(token);
  };
}
export function hasUnsavedWork() {
  return [...unsavedWork.values()].some((check) => check());
}
export function blockClientAuthorization(
  reason: NonNullable<AuthorizationState["reason"]>,
) {
  if (authorization.blocked && authorization.reason === reason) return;
  authorization = {
    ...authorization,
    blocked: true,
    reason,
    generation: authorization.generation + 1,
  };
  announceAuthorization();
}
export function holdAccountChange(userId: number) {
  heldWorkspaceAccount = authorization.userId;
  heldAccount = userId;
  blockClientAuthorization("account-changed");
}
export function acceptAccountChange(userId: number) {
  if (heldAccount !== userId || authorization.userId !== userId) return false;
  heldAccount = null;
  heldWorkspaceAccount = null;
  authorization = {
    ...authorization,
    blocked: false,
    reason: null,
    generation: authorization.generation + 1,
  };
  announceAuthorization();
  return true;
}
function rpcPath(key?: QueryKey): string {
  const path = key?.[0];
  return Array.isArray(path)
    ? path.join(".")
    : typeof path === "string"
      ? path
      : "";
}
export function clearPrivateQueryCache(client: QueryClient) {
  // Even public article responses can be viewer/block-specific. Invalidate all
  // RPC read caches except the auth observation driving this boundary.
  const queries = client
    .getQueryCache()
    .getAll()
    .filter((query) => rpcPath(query.queryKey) !== "auth.me");
  for (const query of queries) {
    void query.cancel({ silent: true });
    query.reset(); // notify mounted observers to hide old private data immediately
    client.getQueryCache().remove(query);
  }
  client.getMutationCache().clear();
}
export function installAuthorizationBoundary(client: QueryClient) {
  const cache = client.getMutationCache();
  const original = cache.config.onMutate;
  const guard: NonNullable<typeof original> = async (
    variables,
    mutation,
    context,
  ) => {
    const path = rpcPath(mutation.options.mutationKey);
    const recovery =
      path.startsWith("auth.") ||
      path === "owner.unlock" ||
      path === "owner.lock";
    const generation = authorization.generation;
    const check = () => {
      if (
        !recovery &&
        (authorization.blocked || generation !== authorization.generation)
      )
        throw new Error("SESSION_AUTHORIZATION_REQUIRED");
    };
    check();
    const mutationFn = mutation.options.mutationFn;
    if (mutationFn)
      mutation.options.mutationFn = (input, fnContext) => {
        check();
        return mutationFn(input, fnContext);
      };
    await original?.(variables, mutation, context);
    check();
  };
  cache.config.onMutate = guard;
  let recoverAnonymousLookup = false;
  const suspend = (reason: NonNullable<AuthorizationState["reason"]>) => {
    if (reason !== "service-unavailable") recoverAnonymousLookup = false;
    blockClientAuthorization(reason);
    clearPrivateQueryCache(client);
  };
  const observeAuth = (data: unknown) => {
    const id =
      data && typeof data === "object" && "id" in data
        ? (data as { id?: unknown }).id
        : null;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
      // First anonymous observation is not an expired identity. Code-only
      // owners use their separately authorized cookie, checked by the server.
      if (
        data === null &&
        authorization.userId === null &&
        authorization.reason === "service-unavailable" &&
        recoverAnonymousLookup
      ) {
        // A fresh null resolves only an anonymous app-auth lookup outage, not
        // an established account's expiry or a separate authorization denial.
        // Drop data fetched during the outage so owner access/data recheck.
        clearPrivateQueryCache(client);
        authorization = {
          ...authorization,
          blocked: false,
          reason: null,
          generation: authorization.generation + 1,
        };
        announceAuthorization();
      } else if (authorization.userId !== null || authorization.blocked)
        suspend("session-expired");
      recoverAnonymousLookup = false;
      return;
    }
    recoverAnonymousLookup = false;
    const switched =
      authorization.userId !== null && authorization.userId !== id;
    if (heldWorkspaceAccount === id) {
      heldAccount = null;
      heldWorkspaceAccount = null;
    } else if (switched && hasUnsavedWork()) {
      if (heldWorkspaceAccount === null)
        heldWorkspaceAccount = authorization.userId;
      heldAccount = id;
    }
    if (switched) clearPrivateQueryCache(client);
    authorization = {
      blocked: heldAccount !== null,
      reason: heldAccount !== null ? "account-changed" : null,
      userId: id,
      generation:
        authorization.generation + (switched || authorization.blocked ? 1 : 0),
    };
    announceAuthorization();
  };
  const stopQueries = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const path = rpcPath(event.query.queryKey);
    if (path === "auth.me") {
      if (event.action.type === "success") observeAuth(event.query.state.data);
      if (event.action.type === "error") {
        recoverAnonymousLookup =
          authorization.userId === null &&
          (!authorization.blocked ||
            (authorization.reason === "service-unavailable" &&
              recoverAnonymousLookup));
        suspend("service-unavailable");
      }
    } else if (event.action.type === "error") {
      const error = event.query.state.error as {
        data?: { code?: string };
      } | null;
      if (error?.data?.code === "UNAUTHORIZED") suspend("session-expired");
    }
  });
  const stopMutations = cache.subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "error") return;
    const error = event.mutation.state.error as {
      data?: { code?: string };
    } | null;
    if (error?.data?.code === "UNAUTHORIZED") suspend("session-expired");
  });
  const authRequired = () => suspend("session-expired");
  window.addEventListener("sky:auth-required", authRequired);
  const stopLogout = listenForLogout(authRequired);
  const existing = client
    .getQueryCache()
    .getAll()
    .find((query) => rpcPath(query.queryKey) === "auth.me");
  if (existing?.state.status === "success") observeAuth(existing.state.data);
  return () => {
    if (cache.config.onMutate === guard) cache.config.onMutate = original;
    window.removeEventListener("sky:auth-required", authRequired);
    stopLogout();
    stopQueries();
    stopMutations();
  };
}
