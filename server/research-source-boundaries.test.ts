import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Exercise the real adapters and protected search/save contracts, never a DB,
// external provider, AI service or auth/payment implementation.
const mocks = vi.hoisted(() => ({
  savePaper: vi.fn(),
  recordActivationEvent: vi.fn(),
}));
vi.mock("./db", () => ({ ...mocks, ACTIVATION_EVENT_SOURCES: ["studio"] }));
vi.mock("./ai", () => ({}));
vi.mock("./beta", () => ({}));
vi.mock("./emailAuth", () => ({}));
vi.mock("./stripe", () => ({ PRODUCTS: {} }));
import { appRouter } from "./routers";
import { searchResearch } from "./research";

const caller = () =>
  appRouter.createCaller({
    user: { id: 1, role: "user" } as never,
    req: { headers: {} } as never,
    res: {} as never,
  });
const atom = (names = ["Writer"]) =>
  `<feed><entry><id>http://arxiv.org/abs/2601.12345v1</id><title>Source study</title><summary>Water H&lt;sub&gt;2&lt;/sub&gt;O &#x3A3; &#x1F600;</summary><published>2026-01-01</published>${names.map(name => `<author><name>${name}</name></author>`).join("")}<link href="http://arxiv.org/pdf/2601.12345v1" title="pdf" /></entry></feed>`;
const searchJson = { esearchresult: { idlist: ["123"] } };
const summaryJson = (names = ["Writer"]) => ({
  result: {
    "123": {
      title: "Source study",
      pubdate: "2026",
      authors: names.map(name => ({ name })),
    },
  },
});
const abstractXml =
  "<PubmedArticle><PMID>123</PMID><AbstractText>Water</AbstractText></PubmedArticle>";
type Endpoint = "arxiv" | "esearch" | "esummary" | "efetch";
const endpoint = (url: string): Endpoint => {
  if (url.includes("arxiv")) return "arxiv";
  if (url.includes("esearch")) return "esearch";
  if (url.includes("esummary")) return "esummary";
  return "efetch";
};
const response = (part: Endpoint, names?: string[]) =>
  new Response(
    part === "arxiv"
      ? atom(names)
      : part === "esearch"
        ? JSON.stringify(searchJson)
        : part === "esummary"
          ? JSON.stringify(summaryJson(names))
          : abstractXml
  );
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const requests: { part: Endpoint; signal: AbortSignal | undefined | null }[] =
  [];
const installFetch = (handler: (part: Endpoint) => Promise<Response>) => {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const part = endpoint(url);
      requests.push({ part, signal: init?.signal });
      return handler(part);
    })
  );
};

beforeEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.resetAllMocks();
  vi.useFakeTimers();
  requests.length = 0;
  mocks.savePaper.mockImplementation(async (userId, input) => ({
    id: 1,
    userId,
    ...input,
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("OFFLINE_NETWORK_FORBIDDEN");
    })
  );
});
afterEach(() => {
  const remainingTimers = vi.getTimerCount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(
    remainingTimers,
    "every completed source must clean up its deadline"
  ).toBe(0);
});

describe("PD-S1 total ten-second requested-source budgets", () => {
  it.each([
    ["arxiv", "fetch"],
    ["arxiv", "text"],
    ["esearch", "fetch"],
    ["esearch", "json"],
    ["esummary", "fetch"],
    ["esummary", "json"],
    ["efetch", "fetch"],
    ["efetch", "text"],
  ] as const)(
    "returns healthy-source results when %s %s ignores abort",
    async (stalled, stage) => {
      installFetch(async part => {
        if (part !== stalled) return response(part);
        if (stage === "fetch") return new Promise<Response>(() => {});
        return { ok: true, [stage]: () => new Promise(() => {}) } as Response;
      });
      let completed = false;
      const work = searchResearch("water", "all").then(papers => {
        completed = true;
        return papers;
      });
      await vi.advanceTimersByTimeAsync(9_999);
      expect(completed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(
        completed,
        "the source budget is ten seconds, not a transport-only timeout"
      ).toBe(true);
      const failedSource = stalled === "arxiv" ? "arxiv" : "pubmed";
      const papers = await work;
      expect(papers).toHaveLength(1);
      expect(JSON.parse(JSON.stringify(papers))[0]).toMatchObject({
        source: failedSource === "arxiv" ? "pubmed" : "arxiv",
        unavailableSources: [failedSource],
      });
      for (const request of requests) {
        expect(request.signal).toBeInstanceOf(AbortSignal);
        expect(request.signal?.aborted).toBe(
          (request.part === "arxiv") === (failedSource === "arxiv")
        );
      }
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it.each(["all", "arxiv", "pubmed"] as const)(
    "reports recoverable safe failure when all requested %s fetches time out",
    async source => {
      installFetch(() => new Promise<Response>(() => {}));
      const outcome = searchResearch("water", source).catch(error => error);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await outcome).toMatchObject({
        message: "RESEARCH_SOURCES_UNAVAILABLE",
      });
      expect(requests).toHaveLength(source === "all" ? 2 : 1);
      expect(requests.every(request => request.signal?.aborted)).toBe(true);
    }
  );

  it("reports recoverable failure when both requested text and JSON body reads ignore abort", async () => {
    installFetch(
      async part =>
        ({
          ok: true,
          [part === "arxiv" ? "text" : "json"]: () => new Promise(() => {}),
        }) as Response
    );
    const outcome = searchResearch("water", "all").catch(error => error);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await outcome).toMatchObject({
      message: "RESEARCH_SOURCES_UNAVAILABLE",
    });
    expect(requests).toHaveLength(2);
    expect(requests.every(request => request.signal?.aborted)).toBe(true);
  });

  it("rejects a successful empty sibling plus a timeout rather than claiming no matches", async () => {
    installFetch(part =>
      part === "arxiv"
        ? Promise.resolve(new Response("<feed></feed>"))
        : new Promise<Response>(() => {})
    );
    const outcome = searchResearch("water", "all").catch(error => error);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await outcome).toMatchObject({
      message: "RESEARCH_SOURCES_UNAVAILABLE",
    });
  });

  it("uses one total PubMed budget across sequential fetches and JSON/text body reads", async () => {
    const firstBody = deferred<typeof searchJson>();
    const secondHeaders = deferred<Response>();
    const finalBody = deferred<string>();
    installFetch(async part => {
      if (part === "arxiv") return response(part);
      if (part === "esearch")
        return { ok: true, json: () => firstBody.promise } as Response;
      if (part === "esummary") return secondHeaders.promise;
      return { ok: true, text: () => finalBody.promise } as Response;
    });
    let completed = false;
    const work = searchResearch("water", "all").then(papers => {
      completed = true;
      return papers;
    });
    await vi.advanceTimersByTimeAsync(4_000);
    firstBody.resolve(searchJson);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(4_000);
    secondHeaders.resolve(response("esummary"));
    await vi.advanceTimersByTimeAsync(0);
    expect(requests.map(request => request.part)).toEqual([
      "arxiv",
      "esearch",
      "esummary",
      "efetch",
    ]);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(completed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(completed).toBe(true);
    expect((await work)[0].unavailableSources).toEqual(["pubmed"]);
    const signals = requests
      .filter(request => request.part !== "arxiv")
      .map(request => request.signal);
    expect(new Set(signals).size).toBe(1);
    expect(signals[0]?.aborted).toBe(true);
    finalBody.resolve(abstractXml);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toHaveLength(4);
  });

  it.each(["fetch", "json"] as const)(
    "does not dispatch later PubMed stages after timed-out %s eventually resolves",
    async stage => {
      const late = deferred<any>();
      installFetch(async part => {
        if (part === "arxiv") return response(part);
        return stage === "fetch"
          ? late.promise
          : ({ ok: true, json: () => late.promise } as Response);
      });
      const work = searchResearch("water", "all");
      await vi.advanceTimersByTimeAsync(10_000);
      const papers = await work;
      late.resolve(stage === "fetch" ? response("esearch") : searchJson);
      await vi.advanceTimersByTimeAsync(0);
      expect(requests.map(request => request.part)).toEqual([
        "arxiv",
        "esearch",
      ]);
      expect(papers[0].unavailableSources).toEqual(["pubmed"]);
    }
  );

  it.each(["fetch", "json", "text"] as const)(
    "consumes late %s rejection after the deadline has settled",
    async stage => {
      const late = deferred<any>();
      installFetch(async part => {
        if (stage === "text") {
          if (part === "arxiv")
            return { ok: true, text: () => late.promise } as Response;
          return response(part);
        }
        if (part === "arxiv") return response(part);
        return stage === "fetch"
          ? late.promise
          : ({ ok: true, json: () => late.promise } as Response);
      });
      const work = searchResearch("water", "all");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await work).toHaveLength(1);
      late.reject(new Error("LATE_PRIVATE_PROVIDER_FAILURE"));
      // Vitest also fails the run on any unhandled rejection from the losing work.
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it("preserves normal results, shares only each source's signal and clears deadlines without aborting", async () => {
    installFetch(async part => response(part));
    const papers = await searchResearch("water", "all");
    expect(papers.map(paper => paper.source)).toEqual(["arxiv", "pubmed"]);
    expect(papers.every(paper => paper.unavailableSources === undefined)).toBe(
      true
    );
    expect(requests).toHaveLength(4);
    expect(
      requests.every(
        request =>
          request.signal instanceof AbortSignal && !request.signal.aborted
      )
    ).toBe(true);
    const pubmedSignal = requests[1].signal;
    expect(
      requests.slice(1).every(request => request.signal === pubmedSignal)
    ).toBe(true);
    expect(requests[0].signal).not.toBe(pubmedSignal);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(requests.every(request => !request.signal?.aborted)).toBe(true);
  });

  it("preserves genuine empty searches and avoids dispatching short queries", async () => {
    installFetch(
      async part =>
        new Response(
          part === "arxiv"
            ? "<feed></feed>"
            : JSON.stringify({ esearchresult: { idlist: [] } })
        )
    );
    expect(await searchResearch("water", "all")).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    requests.length = 0;
    expect(await searchResearch(" ", "all")).toEqual([]);
    expect(requests).toHaveLength(0);
  });

  it("cleans deadlines for immediate HTTP and body failures without exposing details", async () => {
    installFetch(async part =>
      part === "arxiv"
        ? new Response("PRIVATE", { status: 503 })
        : ({
            ok: true,
            json: async () => {
              throw new Error("PRIVATE_BODY_FAILURE");
            },
          } as Response)
    );
    await expect(searchResearch("water", "all")).rejects.toThrow(
      "RESEARCH_SOURCES_UNAVAILABLE"
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("PD-S2 source author citation to real save boundary", () => {
  it("saves a valid 160-author arXiv source record without changing the save payload or provenance", async () => {
    const names = Array.from(
      { length: 160 },
      (_, index) => `Researcher ${String(index).padStart(3, "0")} Familyname`
    );
    expect(names).toHaveLength(160);
    expect(names.join(", ").length).toBe(4_318);
    installFetch(async part => response(part, names));
    const [paper] = await caller().research.search({
      query: "water",
      source: "arxiv",
    });
    expect(paper.authors.length).toBeLessThanOrEqual(2_000);
    expect(paper.authors.endsWith("…")).toBe(true);
    expect(names.join(", ").startsWith(paper.authors.slice(0, -1))).toBe(true);
    expect(paper).toMatchObject({
      source: "arxiv",
      externalId: "2601.12345v1",
      url: "https://arxiv.org/abs/2601.12345v1",
      pdfUrl: "https://arxiv.org/pdf/2601.12345v1",
      abstract: "Water H<sub>2</sub>O Σ 😀",
    });
    await expect(caller().research.save(paper)).resolves.toMatchObject(paper);
    expect(mocks.savePaper).toHaveBeenCalledOnce();
    expect(mocks.savePaper).toHaveBeenCalledWith(1, paper);
  });

  it.each(["arxiv", "pubmed"] as const)(
    "shortens long %s Unicode citations only at grapheme boundaries with a visible ellipsis",
    async source => {
      // Prefix puts the 1,999-unit truncation point inside an emoji family;
      // combining accents and astral characters are also present in the suffix.
      const names = [
        "A".repeat(1_995) + "👩‍🔬e\u0301😀".repeat(40),
        ...Array.from({ length: 159 }, () => "研究者 Σ 😀"),
      ];
      const full = names.join(", ");
      expect(names).toHaveLength(160);
      expect(full.length).toBeGreaterThan(2_000);
      installFetch(async part => response(part, names));
      const [paper] = await caller().research.search({
        query: "water",
        source,
      });
      expect(paper.authors).toBe("A".repeat(1_995) + "…");
      expect(paper.authors.length).toBeLessThanOrEqual(2_000);
      expect(
        new TextDecoder().decode(new TextEncoder().encode(paper.authors))
      ).toBe(paper.authors);
      expect(paper.url).toBe(
        source === "arxiv"
          ? "https://arxiv.org/abs/2601.12345v1"
          : "https://pubmed.ncbi.nlm.nih.gov/123/"
      );
      await expect(caller().research.save(paper)).resolves.toMatchObject(paper);
      expect(mocks.savePaper).toHaveBeenCalledOnce();
      expect(mocks.savePaper).toHaveBeenCalledWith(1, paper);
    }
  );

  it.each(["😀", "e\u0301", "👩‍🔬"])(
    "does not split the boundary grapheme %s to fill the save limit",
    async grapheme => {
      const names = ["A".repeat(1_998) + grapheme + " suffix"];
      expect(names[0].length).toBeGreaterThan(2_000);
      installFetch(async part => response(part, names));
      const [paper] = await caller().research.search({
        query: "water",
        source: "arxiv",
      });
      expect(paper.authors).toBe("A".repeat(1_998) + "…");
      await expect(caller().research.save(paper)).resolves.toMatchObject(paper);
    }
  );

  it.each([0, 1_999, 2_000])(
    "preserves all metadata for an in-bound %i-unit citation",
    async length => {
      const names = ["Σ".repeat(length)];
      installFetch(async part => response(part, names));
      const [paper] = await caller().research.search({
        query: "water",
        source: "arxiv",
      });
      expect(paper.authors).toBe(names[0]);
      await expect(caller().research.save(paper)).resolves.toMatchObject(paper);
    }
  );

  it("retains the existing save security limit for arbitrary overlong direct submissions", async () => {
    await expect(
      caller().research.save({
        source: "arxiv",
        externalId: "2601.12345v1",
        title: "Study",
        authors: "A".repeat(2_001),
        abstract: "",
        year: 2026,
        url: "https://arxiv.org/abs/2601.12345v1",
        pdfUrl: null,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.savePaper).not.toHaveBeenCalled();
  });
});
