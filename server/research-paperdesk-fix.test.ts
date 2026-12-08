import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchResearch } from "./research";

const atom = (
  id = "http://arxiv.org/abs/2601.12345v1",
  pdf = "http://arxiv.org/pdf/2601.12345v1"
) =>
  `<feed><entry><id>${id}</id><title>Source paper</title><summary>Summary</summary><published>2026-01-01</published><author><name>Author</name></author><link href='${pdf}' type='application/pdf' title='pdf' /></entry></feed>`;
const pubmed = (abstract: string, title = "Study") => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ esearchresult: { idlist: ["123"] } }))
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            result: { "123": { title, pubdate: "2026", authors: [] } },
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(
          `<PubmedArticle><PMID>123</PMID><Abstract>${abstract}</Abstract></PubmedArticle>`
        )
      )
  );
};
beforeEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("PAPERDESK_FIX_UNMOCKED_NETWORK");
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("paperdesk-fix real source adapter boundaries (mocked fetch, no services)", () => {
  it("D10 interprets inline XML as text without injecting whitespace into scientific notation", async () => {
    pubmed(
      '<AbstractText Label="RESULTS">Water <i>in vitro</i> increased <sup>2</sup> times. H<sub>2</sub>O x<sup>2</sup></AbstractText><AbstractText><p>Next</p><p>section</p></AbstractText>'
    );
    const papers = await searchResearch("water", "pubmed");
    expect(papers[0].abstract).toBe(
      "Water in vitro increased 2 times. H2O x2 Next section"
    );
  });
  it("decodes named and numeric scalar entities exactly once, preserving encoded literal markup", async () => {
    pubmed(
      "<AbstractText>&#x3A3; &#963; &#x1F600; &apos; &quot; &lt;i&gt;literal&lt;/i&gt; &amp;lt; &#38;lt; &unknown;</AbstractText>"
    );
    expect((await searchResearch("water", "pubmed"))[0].abstract).toBe(
      "Σ σ 😀 ' \" <i>literal</i> &lt; &lt; &unknown;"
    );
  });
  it("treats CDATA as literal text, ignores comments and never creates invalid Unicode from numeric entities", async () => {
    pubmed(
      "<AbstractText><![CDATA[<i>literal</i> &amp;]]> <!-- ignore --> &#xD800; &#1114112; &#0; &#39; <br/>tail</AbstractText>"
    );
    const abstract = (await searchResearch("water", "pubmed"))[0].abstract;
    expect(abstract).toBe(
      "<i>literal</i> &amp; &#xD800; &#1114112; &#0; ' tail"
    );
    expect(new TextDecoder().decode(new TextEncoder().encode(abstract))).toBe(
      abstract
    );
  });
  it("does not resolve declared/external entities or execute provider markup", async () => {
    pubmed(
      "<AbstractText>&external; &lt;script&gt;literal&lt;/script&gt;</AbstractText>"
    );
    const papers = await searchResearch("water", "pubmed");
    expect(papers[0].abstract).toBe("&external; <script>literal</script>");
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("D12 canonicalizes trusted HTTP arXiv links with arbitrary link-attribute ordering", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(atom())));
    const papers = await searchResearch("robotics", "arxiv");
    expect(papers[0]).toMatchObject({
      externalId: "2601.12345v1",
      url: "https://arxiv.org/abs/2601.12345v1",
      pdfUrl: "https://arxiv.org/pdf/2601.12345v1",
    });
  });
  it("canonicalizes legacy category IDs and www to the trusted HTTPS host", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            atom(
              "http://www.arxiv.org/abs/hep-th/9901001v2",
              "http://www.arxiv.org/pdf/hep-th/9901001v2.pdf"
            )
          )
        )
    );
    expect((await searchResearch("physics", "arxiv"))[0]).toMatchObject({
      url: "https://arxiv.org/abs/hep-th/9901001v2",
      pdfUrl: "https://arxiv.org/pdf/hep-th/9901001v2.pdf",
    });
  });
  it.each([
    "http://arxiv.org.evil.invalid/abs/2601.12345v1",
    "http://user:password@arxiv.org/abs/2601.12345v1",
    "http://arxiv.org:8080/abs/2601.12345v1",
    "http://arxiv.org/login",
    "javascript:alert(1)",
  ])("never upgrades untrusted or non-paper provider URL %s", async url => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(atom(url, url)))
    );
    const paper = (await searchResearch("robotics", "arxiv"))[0];
    expect(paper.url).toBe(url);
    expect(paper.pdfUrl).toBe(url);
  });
  it("D13 rejects partial empty searches with a safe recoverable code", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation((url: string) =>
          url.includes("arxiv")
            ? Promise.reject(new Error("SECRET_PROVIDER_DETAILS"))
            : Promise.resolve(
                new Response(JSON.stringify({ esearchresult: { idlist: [] } }))
              )
        )
    );
    await expect(searchResearch("robotics", "all")).rejects.toThrow(
      "RESEARCH_SOURCES_UNAVAILABLE"
    );
  });
  it("keeps nonempty surviving results with explicit serializable failed-source metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation((url: string) =>
          url.includes("arxiv")
            ? Promise.resolve(new Response(atom()))
            : Promise.reject(new Error("SECRET_PROVIDER_DETAILS"))
        )
    );
    const papers = await searchResearch("robotics", "all");
    expect(Array.isArray(papers)).toBe(true);
    expect(papers).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(papers))[0].unavailableSources).toEqual([
      "pubmed",
    ]);
    expect(JSON.stringify(papers)).not.toContain("SECRET_PROVIDER_DETAILS");
  });
  it("identifies arXiv failure when PubMed survives with results", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.includes("arxiv"))
          return Promise.reject(new Error("fixture timeout"));
        if (url.includes("esearch"))
          return Promise.resolve(
            new Response(JSON.stringify({ esearchresult: { idlist: ["123"] } }))
          );
        if (url.includes("esummary"))
          return Promise.resolve(
            new Response(
              JSON.stringify({
                result: { "123": { title: "Study", authors: [] } },
              })
            )
          );
        return Promise.resolve(
          new Response(
            "<PubmedArticle><PMID>123</PMID><AbstractText>Abstract</AbstractText></PubmedArticle>"
          )
        );
      })
    );
    expect((await searchResearch("robotics", "all"))[0]).toMatchObject({
      source: "pubmed",
      unavailableSources: ["arxiv"],
    });
  });
  it("reports single-source and all-source failures safely without raw provider messages", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("SECRET_PROVIDER_DETAILS"))
    );
    await expect(searchResearch("robotics", "arxiv")).rejects.toThrow(
      "RESEARCH_SOURCES_UNAVAILABLE"
    );
    await expect(searchResearch("robotics", "pubmed")).rejects.toThrow(
      "RESEARCH_SOURCES_UNAVAILABLE"
    );
    await expect(searchResearch("robotics", "all")).rejects.toThrow(
      "RESEARCH_SOURCES_UNAVAILABLE"
    );
  });
  it("successful empty searches remain genuine empty arrays and short queries do not dispatch", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation((url: string) =>
          Promise.resolve(
            url.includes("arxiv")
              ? new Response("<feed></feed>")
              : new Response(JSON.stringify({ esearchresult: { idlist: [] } }))
          )
        )
    );
    expect(await searchResearch("robotics", "all")).toEqual([]);
    (fetch as any).mockClear();
    expect(await searchResearch(" ", "all")).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
