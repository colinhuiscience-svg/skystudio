import { trpc } from "@/lib/trpc";
import { COOKIE_NAME, UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import { startEmailLogin } from "./const";
import { clearPreviewSessionToken, listenForLogout } from "./lib/authSession";
import { IS_STATIC_PREVIEW } from "./lib/staticPreview";
import { apiFetch } from "./lib/apiFetch";
import "./index.css";
import "./styles/sky-foundation.css";
import "./styles/business-upgrade.css";
import "./styles/studio-upgrade.css";
import "./styles/utility-upgrade.css";
import "./pages/education.css";

const queryClient = new QueryClient({
  defaultOptions: { mutations: { retry: false } },
});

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

  startEmailLogin();
};

if (typeof window !== "undefined" && !IS_STATIC_PREVIEW) {
  listenForLogout(() => {
    clearPreviewSessionToken();
    startEmailLogin();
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
      // Match the server's API_MAX_BATCH_ITEMS. Never split/retry a failed POST.
      maxItems: 10,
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
      fetch: apiFetch,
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
