import { OAUTH_STATE_COOKIE, encodeOAuthState } from "@shared/const";

export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

/** Application sessions use email auth. OAuth remains a separate explicit flow. */
export const startEmailLogin = (): boolean => {
  if (typeof window === "undefined") return false;
  if (window.location.pathname.replace(/\/+$/, "") === "/auth") return true;

  // Existing Composer/Paper Desk guards expose dirty work through beforeunload.
  // A synthetic dispatch checks them without opening a browser unload prompt.
  // Other owners may join the cancellable local event for unsaved dialog work.
  const navigation = new Event("sky:before-auth-navigation", { cancelable: true });
  const unload = new Event("beforeunload", { cancelable: true });
  const localAllowed = window.dispatchEvent(navigation);
  const unloadAllowed = window.dispatchEvent(unload);
  if (!localAllowed || !unloadAllowed || navigation.defaultPrevented || unload.defaultPrevented) {
    window.dispatchEvent(new CustomEvent("sky:auth-required", { detail: { reason: "session-expired", unsavedWork: true } }));
    return false; // retain in-memory work; save/download before explicit sign-in
  }
  window.location.assign("/auth");
  return true;
};

// Start the Manus OAuth login. Call this from an event handler or effect at the
// moment you want to navigate, e.g. `onClick={() => startLogin()}`.
//
// It has SIDE EFFECTS — it mints a one-time nonce, writes the __Host- state
// cookie, and navigates immediately — so the cookie nonce always matches the
// `state` it sends. Do NOT call it during render (no `href={startLogin()}` /
// `loginUrl={...}`): each call overwrites the cookie, so a stray render-phase
// call would desync it from an in-flight login and the callback would reject it
// with "invalid oauth state". It returns void by design, so there is no URL to
// stash across renders.
export const startLogin = () => {
  const oauthPortalUrl = window.__MANUS_CONFIG__?.oauthPortalUrl;
  const appId = window.__MANUS_CONFIG__?.projectId;
  if (!oauthPortalUrl || !appId) throw new Error("Manus login is not configured");
  const redirectUri = `${window.location.origin}/api/oauth/callback`;

  const nonce = crypto.randomUUID();
  document.cookie = `${OAUTH_STATE_COOKIE}=${nonce}; Path=/; Max-Age=600; SameSite=None; Secure`;
  const state = encodeOAuthState({ redirectUri, nonce });

  const url = new URL(`${oauthPortalUrl}/app-auth`);
  url.searchParams.set("appId", appId);
  url.searchParams.set("redirectUri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("responseType", "code");

  window.location.href = url.toString();
};
