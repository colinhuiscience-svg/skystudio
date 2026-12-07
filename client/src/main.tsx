import { trpc } from "@/lib/trpc";
import { COOKIE_NAME, UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import { startLogin } from "./const";
import { clearPreviewSessionToken, listenForLogout } from "./lib/authSession";
import { IS_STATIC_PREVIEW } from "./lib/staticPreview";
import "./index.css";
import "./styles/sky-foundation.css";
import "./styles/business-upgrade.css";
import "./styles/studio-upgrade.css";
import "./styles/utility-upgrade.css";

const queryClient = new QueryClient();

const runtimeApiBase = typeof window !== "undefined"
  ? (window as Window & { __SKY_API_BASE_URL__?: string }).__SKY_API_BASE_URL__
  : undefined;
const apiBase = (import.meta.env.VITE_API_BASE_URL || runtimeApiBase || "").replace(/\/$/, "");

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;

  const isUnauthorized = error.message === UNAUTHED_ERR_MSG;

  if (!isUnauthorized) return;

  clearPreviewSessionToken();

  startLogin();
};

if (typeof window !== "undefined" && !IS_STATIC_PREVIEW) {
  listenForLogout(() => {
    clearPreviewSessionToken();
    if (window.location.pathname !== "/auth") window.location.assign("/auth");
  });
}

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Mutation Error]", error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: `${apiBase}/api/trpc`,
      transformer: superjson,
      headers() {
        // Preview auto-login fallback: when the browser blocks iframe cookies
        // (Safari ITP / private browsing / WebView), the runtime mirrors the
        // session into sessionStorage so we can forward it as a Bearer token.
        // The regular OAuth cookie flow keeps working and takes priority server-side.
        try {
          const raw = sessionStorage.getItem("manus-cookie");
          if (raw) {
            const prefix = `${COOKIE_NAME}=`;
            const pair = raw.split(";").find(s => s.trim().startsWith(prefix));
            const token = pair?.trim().slice(prefix.length);
            if (token) {
              return { Authorization: `Bearer ${token}` };
            }
          }
        } catch {
          // sessionStorage unavailable
        }
        return {};
      },
      fetch(input, init) {
        const request = async () => {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 12000);
          try {
            const response = await globalThis.fetch(input, { ...(init ?? {}), credentials: "include", signal: controller.signal });
            window.dispatchEvent(new CustomEvent("sky:network-status", { detail: "online" }));
            return response;
          } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") {
              window.dispatchEvent(new CustomEvent("sky:network-status", { detail: "slow" }));
              throw new Error("SKY_NETWORK_TIMEOUT");
            }
            throw error;
          } finally {
            window.clearTimeout(timeoutId);
          }
        };

        return (async () => {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              const response = await request();
              const contentType = response.headers.get("content-type") || "";
              const looksLikeHtmlFallback = contentType.includes("text/html");

              // During a Preview restart, Vite can briefly answer an API request
              // with the SPA document. Retry that transient response once so the
              // tRPC client never tries to parse <!doctype html> as JSON.
              if (looksLikeHtmlFallback && attempt === 0) {
                await new Promise(resolve => window.setTimeout(resolve, 180));
                continue;
              }
              return response;
            } catch (error) {
              if (attempt === 1) throw error;
              await new Promise(resolve => window.setTimeout(resolve, 180));
            }
          }
          throw new Error("SKY API request failed before receiving a response");
        })();
      },
    }),
  ],
});

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </trpc.Provider>
);
