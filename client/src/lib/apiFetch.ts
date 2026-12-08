const RETRY_DELAY_MS = 180;
const REQUEST_TIMEOUT_MS = 12_000;

function isHtmlResponse(response: Response): boolean {
  return (response.headers.get("content-type") || "")
    .split(";", 1)[0].trim().toLowerCase() === "text/html";
}

function networkStatus(status: "online" | "slow") {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("sky:network-status", { detail: status })
    );
  }
}

/** Only GET reads may be replayed: a failed POST may already have committed. */
export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const requestObject =
    typeof Request !== "undefined" && input instanceof Request
      ? input
      : undefined;
  const method = (init?.method || requestObject?.method || "GET").toUpperCase();
  const callerSignal = init?.signal ?? requestObject?.signal;
  const attempts = method === "GET" ? 2 : 1;
  const abortError = () =>
    callerSignal?.reason ?? new DOMException("Request aborted", "AbortError");

  const waitForRetry = () =>
    new Promise<void>((resolve, reject) => {
      if (callerSignal?.aborted) {
        reject(abortError());
        return;
      }
      const onAbort = () => {
        globalThis.clearTimeout(delayId);
        reject(abortError());
      };
      const delayId = globalThis.setTimeout(() => {
        callerSignal?.removeEventListener("abort", onAbort);
        resolve();
      }, RETRY_DELAY_MS);
      callerSignal?.addEventListener("abort", onAbort, { once: true });
    });

  const request = async (retryHtml: boolean) => {
    if (callerSignal?.aborted) throw abortError();
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(callerSignal?.reason);
    callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
    // Race the operations as well as aborting the transport: a stream that
    // fails to react to its signal must not keep this request pending forever.
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        "abort",
        () => reject(controller.signal.reason),
        { once: true }
      );
    });
    // fetch can throw synchronously before it is passed to Promise.race.
    void aborted.catch(() => {});
    let timedOut = false;
    const timeoutId = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      const response = await Promise.race([
        globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: "include",
          signal: controller.signal,
        }),
        aborted,
      ]);
      // The response is discarded when a transient HTML fallback is retried.
      if (
        retryHtml &&
        isHtmlResponse(response)
      ) {
        controller.abort();
        void response.body?.cancel().catch(() => {});
        return response;
      }

      // Drain a clone before returning so the deadline covers the complete
      // body, while callers still receive the original, unread Response (and
      // its URL, status, headers, and other fetch metadata).
      const reader = response.clone().body?.getReader();
      if (reader) {
        const drain = async () => {
          while (!(await reader.read()).done) {
            // Discard the clone's chunks; the original branch retains them.
          }
        };
        try {
          await Promise.race([drain(), aborted]);
        } catch (error) {
          controller.abort();
          // A tee's cancellation can wait on the other branch, so never await
          // either cancellation while handling a timeout or abort.
          void reader.cancel().catch(() => {});
          void response.body?.cancel().catch(() => {});
          throw error;
        }
        reader.releaseLock();
      }
      networkStatus("online");
      return response;
    } catch (error) {
      controller.abort();
      if (callerSignal?.aborted) throw abortError();
      if (timedOut) {
        networkStatus("slow");
        throw new Error("SKY_NETWORK_TIMEOUT");
      }
      throw error;
    } finally {
      globalThis.clearTimeout(timeoutId);
      callerSignal?.removeEventListener("abort", abortFromCaller);
    }
  };

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await request(attempt + 1 < attempts);
      // A transient Preview restart may return HTML for a GET API request.
      if (
        attempt + 1 < attempts &&
        isHtmlResponse(response)
      ) {
        await waitForRetry();
        continue;
      }
      return response;
    } catch (error) {
      if (callerSignal?.aborted || attempt + 1 === attempts) throw error;
      await waitForRetry();
    }
  }
  throw new Error("SKY API request failed before receiving a response");
}
