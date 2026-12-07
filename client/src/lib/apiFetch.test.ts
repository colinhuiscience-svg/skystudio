import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "./apiFetch";

function stalledJsonResponse(signal: AbortSignal): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"unfinished":'));
        signal.addEventListener(
          "abort",
          () => controller.error(signal.reason),
          {
            once: true,
          }
        );
      },
    }),
    { headers: { "content-type": "application/json" } }
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("API transport retry safety", () => {
  it("never replays a mutation after a lost response", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new TypeError("connection dropped"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      apiFetch("https://example.invalid/api/trpc/research.annotateOnce", {
        method: "POST",
      })
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never replays a mutation after an HTML fallback", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("<!doctype html>", {
        headers: { "content-type": "text/html" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const response = await apiFetch(
      "https://example.invalid/api/trpc/research.annotateOnce",
      { method: "POST" }
    );
    expect(response.headers.get("content-type")).toBe("text/html");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never replays a timed-out mutation batch", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true }
          );
        })
    );
    vi.stubGlobal("fetch", fetchMock);
    const pending = apiFetch(
      "https://example.invalid/api/trpc/research.annotateOnce,research.removeAnnotation?batch=1",
      { method: "POST" }
    );
    const result = expect(pending).rejects.toThrow("SKY_NETWORK_TIMEOUT");
    await vi.advanceTimersByTimeAsync(12_000);
    await result;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["HTTP error", 503, "application/json", "{}"],
    ["malformed JSON", 200, "application/json", "{"],
  ])(
    "does not replay a mutation for %s",
    async (_label, status, contentType, body) => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(body, {
          status,
          headers: { "content-type": contentType },
        })
      );
      vi.stubGlobal("fetch", fetchMock);
      const response = await apiFetch("https://example.invalid/mutation", {
        method: "POST",
      });
      if (_label === "malformed JSON") {
        await expect(response.json()).rejects.toThrow(SyntaxError);
      }
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("retries a transient GET once", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(
        new Response("{}", { headers: { "content-type": "application/json" } })
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      apiFetch("https://example.invalid/api/trpc/research.library")
    ).resolves.toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a caller-aborted request", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn().mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true }
          );
        })
    );
    vi.stubGlobal("fetch", fetchMock);
    const pending = apiFetch("https://example.invalid/query", {
      method: "GET",
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("honors the method of a Request when init does not override it", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new TypeError("connection dropped"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      apiFetch(
        new Request("https://example.invalid/mutation", { method: "POST" })
      )
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("aborts a stalled mutation body at the deadline without replaying it", async () => {
    vi.useFakeTimers();
    let requestSignal!: AbortSignal;
    const fetchMock = vi
      .fn()
      .mockImplementation((_input, init: RequestInit) => {
        requestSignal = init.signal!;
        return Promise.resolve(stalledJsonResponse(requestSignal));
      });
    vi.stubGlobal("fetch", fetchMock);
    const outcome = apiFetch("https://example.invalid/mutation", {
      method: "POST",
    }).then(
      () => "resolved",
      error => error.message
    );

    await vi.advanceTimersByTimeAsync(12_000);
    expect(await outcome).toBe("SKY_NETWORK_TIMEOUT");
    expect(requestSignal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a GET when its first response body stalls", async () => {
    vi.useFakeTimers();
    let firstSignal!: AbortSignal;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce((_input, init: RequestInit) => {
        firstSignal = init.signal!;
        return Promise.resolve(stalledJsonResponse(firstSignal));
      })
      .mockResolvedValueOnce(
        new Response('{"ok":true}', {
          headers: { "content-type": "application/json" },
        })
      );
    vi.stubGlobal("fetch", fetchMock);
    const pending = apiFetch("https://example.invalid/query");

    await vi.advanceTimersByTimeAsync(12_180);
    const response = await pending;
    expect(firstSignal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("propagates a caller abort after headers without retrying", async () => {
    const caller = new AbortController();
    const reason = new DOMException("Stopped by caller", "AbortError");
    let requestSignal!: AbortSignal;
    const fetchMock = vi
      .fn()
      .mockImplementation((_input, init: RequestInit) => {
        requestSignal = init.signal!;
        return Promise.resolve(stalledJsonResponse(requestSignal));
      });
    vi.stubGlobal("fetch", fetchMock);
    const outcome = apiFetch("https://example.invalid/query", {
      signal: caller.signal,
    }).then(
      () => "resolved",
      error => error
    );

    await Promise.resolve();
    await Promise.resolve();
    caller.abort(reason);
    expect(await outcome).toBe(reason);
    expect(requestSignal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("propagates the signal from a Request while its body is pending", async () => {
    const caller = new AbortController();
    const reason = new DOMException("Request aborted", "AbortError");
    let requestSignal!: AbortSignal;
    const fetchMock = vi
      .fn()
      .mockImplementation((_input, init: RequestInit) => {
        requestSignal = init.signal!;
        return Promise.resolve(stalledJsonResponse(requestSignal));
      });
    vi.stubGlobal("fetch", fetchMock);
    const request = new Request("https://example.invalid/query", {
      signal: caller.signal,
    });
    const outcome = apiFetch(request).then(
      () => "resolved",
      error => error
    );

    await Promise.resolve();
    await Promise.resolve();
    caller.abort(reason);
    expect(await outcome).toBe(reason);
    expect(requestSignal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("aborts both GET attempts if both response bodies stall", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementation((_input, init: RequestInit) => {
        signals.push(init.signal!);
        return Promise.resolve(stalledJsonResponse(init.signal!));
      });
    vi.stubGlobal("fetch", fetchMock);
    const outcome = apiFetch("https://example.invalid/query").then(
      () => "resolved",
      error => error.message
    );

    await vi.advanceTimersByTimeAsync(24_180);
    expect(await outcome).toBe("SKY_NETWORK_TIMEOUT");
    expect(signals).toHaveLength(2);
    expect(signals.every(signal => signal.aborted)).toBe(true);
  });

  it("bounds a fetch implementation that ignores its abort signal", async () => {
    vi.useFakeTimers();
    let requestSignal!: AbortSignal;
    const fetchMock = vi
      .fn()
      .mockImplementation((_input, init: RequestInit) => {
        requestSignal = init.signal!;
        return new Promise(() => {});
      });
    vi.stubGlobal("fetch", fetchMock);
    const outcome = apiFetch("https://example.invalid/mutation", {
      method: "POST",
    }).then(
      () => "resolved",
      error => error.message
    );

    await vi.advanceTimersByTimeAsync(12_000);
    expect(await outcome).toBe("SKY_NETWORK_TIMEOUT");
    expect(requestSignal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("uses one deadline for both headers and body", async () => {
    vi.useFakeTimers();
    let requestSignal!: AbortSignal;
    const fetchMock = vi
      .fn()
      .mockImplementation((_input, init: RequestInit) => {
        requestSignal = init.signal!;
        return new Promise(resolve => {
          setTimeout(() => resolve(stalledJsonResponse(requestSignal)), 11_000);
        });
      });
    vi.stubGlobal("fetch", fetchMock);
    let settled = false;
    const outcome = apiFetch("https://example.invalid/mutation", {
      method: "POST",
    }).then(
      () => {
        settled = true;
        return "resolved";
      },
      error => {
        settled = true;
        return error.message;
      }
    );

    await vi.advanceTimersByTimeAsync(11_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBe("SKY_NETWORK_TIMEOUT");
    expect(requestSignal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("bounds and cancels a body stream that ignores its abort signal", async () => {
    vi.useFakeTimers();
    let requestSignal!: AbortSignal;
    let cancelBody!: ReturnType<typeof vi.spyOn>;
    const fetchMock = vi
      .fn()
      .mockImplementation((_input, init: RequestInit) => {
        requestSignal = init.signal!;
        const response = new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("{"));
            },
          })
        );
        const clone = response.clone.bind(response);
        vi.spyOn(response, "clone").mockImplementation(() => {
          const copy = clone();
          cancelBody = vi.spyOn(response.body!, "cancel");
          return copy;
        });
        return Promise.resolve(response);
      });
    vi.stubGlobal("fetch", fetchMock);
    const outcome = apiFetch("https://example.invalid/mutation", {
      method: "POST",
    }).then(
      () => "resolved",
      error => error.message
    );

    await vi.advanceTimersByTimeAsync(12_000);
    expect(await outcome).toBe("SKY_NETWORK_TIMEOUT");
    expect(requestSignal.aborted).toBe(true);
    expect(cancelBody).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["GET", "POST"])(
    "%s handles a broken body without replaying a mutation",
    async method => {
      let firstSignal!: AbortSignal;
      const fetchMock = vi
        .fn()
        .mockImplementationOnce((_input, init: RequestInit) => {
          firstSignal = init.signal!;
          return Promise.resolve(
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.error(new Error("broken body"));
                },
              })
            )
          );
        })
        .mockResolvedValueOnce(new Response("recovered"));
      vi.stubGlobal("fetch", fetchMock);

      const pending = apiFetch("https://example.invalid/resource", { method });
      if (method === "GET") {
        expect(await (await pending).text()).toBe("recovered");
        expect(fetchMock).toHaveBeenCalledTimes(2);
      } else {
        await expect(pending).rejects.toThrow("broken body");
        expect(fetchMock).toHaveBeenCalledTimes(1);
      }
      expect(firstSignal.aborted).toBe(true);
    }
  );

  it("cancels a discarded HTML fallback before retrying the GET", async () => {
    vi.useFakeTimers();
    let firstSignal!: AbortSignal;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce((_input, init: RequestInit) => {
        firstSignal = init.signal!;
        return Promise.resolve(
          new Response(new ReadableStream(), {
            headers: { "content-type": "text/html" },
          })
        );
      })
      .mockResolvedValueOnce(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    const pending = apiFetch("https://example.invalid/query");

    await vi.advanceTimersByTimeAsync(180);
    expect(await (await pending).text()).toBe("ok");
    expect(firstSignal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("cancels the retry delay promptly when the caller aborts", async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const reason = new DOMException("Stopped during retry", "AbortError");
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const outcome = apiFetch("https://example.invalid/query", {
      signal: caller.signal,
    }).then(
      () => "resolved",
      error => error
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    caller.abort(reason);
    expect(await outcome).toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the original response unread and removes cancellation after receipt", async () => {
    vi.useFakeTimers();
    const caller = new AbortController();
    const original = new Response('{"ok":true}', {
      status: 201,
      headers: { "content-type": "application/json", "x-test": "present" },
    });
    let requestSignal!: AbortSignal;
    const fetchMock = vi
      .fn()
      .mockImplementation((_input, init: RequestInit) => {
        requestSignal = init.signal!;
        return Promise.resolve(original);
      });
    vi.stubGlobal("fetch", fetchMock);

    const response = await apiFetch("https://example.invalid/resource", {
      method: "POST",
      signal: caller.signal,
    });
    expect(response).toBe(original);
    expect(response.bodyUsed).toBe(false);
    expect(response.status).toBe(201);
    expect(response.headers.get("x-test")).toBe("present");
    expect(await response.json()).toEqual({ ok: true });
    expect(vi.getTimerCount()).toBe(0);
    caller.abort();
    expect(requestSignal.aborted).toBe(false);
  });
});
