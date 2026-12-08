export type ResearchSource = "arxiv" | "pubmed";

export type ResearchPaper = {
  source: ResearchSource;
  externalId: string;
  title: string;
  authors: string;
  abstract: string;
  year: number | null;
  url: string;
  pdfUrl: string | null;
  // Keep the existing array RPC. Custom properties on arrays would be lost
  // during serialization, so partial-search metadata travels on each result.
  unavailableSources?: ResearchSource[];
};

const decodeXmlEntities = (value: string) =>
  value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, entity => {
    const named: Record<string, string> = {
      "&amp;": "&",
      "&lt;": "<",
      "&gt;": ">",
      "&quot;": '"',
      "&apos;": "'",
    };
    if (entity in named) return named[entity];
    if (!entity.startsWith("&#")) return entity;
    const hex = /^&#x/i.test(entity);
    const point = Number.parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
    // Only valid XML Unicode scalar values; never introduce lone surrogates.
    const valid =
      point === 9 ||
      point === 10 ||
      point === 13 ||
      (point >= 0x20 && point <= 0xd7ff) ||
      (point >= 0xe000 && point <= 0xfffd) ||
      (point >= 0x10000 && point <= 0x10ffff);
    return valid ? String.fromCodePoint(point) : entity;
  });

// A bounded XML-fragment text reader, not HTML rendering or a DTD resolver.
// Strip actual markup before decoding entities; encoded angle brackets and
// CDATA are literal text, and entity references are decoded exactly once.
const xmlText = (value: string) => {
  const parts: string[] = [];
  const tokens =
    value.match(
      /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+|</g
    ) || [];
  for (const token of tokens) {
    if (token.startsWith("<![CDATA[")) parts.push(token.slice(9, -3));
    else if (token.startsWith("<!--")) continue;
    else if (token.startsWith("<") && token.endsWith(">")) {
      // Inline scientific notation joins naturally (x<sup>2</sup> -> x2).
      // Explicit block/line separators must not join adjacent words.
      if (/^<\/?(?:br|p|div)\b/i.test(token)) parts.push(" ");
    } else parts.push(decodeXmlEntities(token));
  }
  return parts.join("").replace(/\s+/g, " ").trim();
};

const tag = (block: string, name: string) => {
  const match = block.match(
    new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i")
  );
  return match ? xmlText(match[1]) : "";
};
const tags = (block: string, name: string) =>
  Array.from(
    block.matchAll(
      new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "gi")
    )
  ).map(match => xmlText(match[1]));

const canonicalArxivUrl = (value: string) => {
  try {
    const url = new URL(value);
    if (
      !url.username &&
      !url.password &&
      !url.port &&
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "arxiv.org" || url.hostname === "www.arxiv.org") &&
      /^\/(?:abs|pdf)\/(?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?(?:\.pdf)?$/i.test(
        url.pathname
      )
    ) {
      url.protocol = "https:";
      url.hostname = "arxiv.org";
      return url.href;
    }
  } catch {
    /* The display helper still rejects malformed/insecure URLs. */
  }
  return value;
};
const attribute = (element: string, name: string) =>
  decodeXmlEntities(
    element.match(
      new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i")
    )?.[1] || ""
  );

async function fetchText(url: string) {
  const response = await fetch(url, {
    headers: { accept: "application/xml, application/json" },
  });
  if (!response.ok) throw new Error("RESEARCH_SOURCE_UNAVAILABLE");
  return response.text();
}

async function searchArxiv(query: string): Promise<ResearchPaper[]> {
  const xml = await fetchText(
    `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=12&sortBy=relevance`
  );
  return Array.from(xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi))
    .map(match => {
      const block = match[1];
      const idUrl = canonicalArxivUrl(tag(block, "id"));
      const externalId = idUrl.split("/abs/").pop() || idUrl;
      const pdfElement = Array.from(
        block.matchAll(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)
      )
        .map(item => item[0])
        .find(element => attribute(element, "title") === "pdf");
      const pdfLink = pdfElement ? attribute(pdfElement, "href") : "";
      const published = tag(block, "published");
      return {
        source: "arxiv" as const,
        externalId,
        title: tag(block, "title"),
        authors: tags(block, "name").join(", "),
        abstract: tag(block, "summary"),
        year: published ? Number(published.slice(0, 4)) || null : null,
        url: idUrl,
        pdfUrl: pdfLink ? canonicalArxivUrl(pdfLink) : null,
      };
    })
    .filter(paper => paper.externalId && paper.title);
}

async function searchPubmed(query: string): Promise<ResearchPaper[]> {
  const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmode=json&retmax=12&sort=relevance`;
  const searchResponse = await fetch(searchUrl, {
    headers: { accept: "application/json" },
  });
  if (!searchResponse.ok) throw new Error("RESEARCH_SOURCE_UNAVAILABLE");
  const searchJson = (await searchResponse.json()) as {
    esearchresult?: { idlist?: string[] };
  };
  const ids = searchJson.esearchresult?.idlist || [];
  if (!ids.length) return [];
  const summaryUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${ids.join(",")}&retmode=json`;
  const summaryResponse = await fetch(summaryUrl, {
    headers: { accept: "application/json" },
  });
  if (!summaryResponse.ok) throw new Error("RESEARCH_SOURCE_UNAVAILABLE");
  const summaryJson = (await summaryResponse.json()) as {
    result?: Record<string, any>;
  };
  const abstractResponse = await fetchText(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${ids.join(",")}&retmode=xml`
  );
  const abstractById = new Map<string, string>();
  for (const match of abstractResponse.matchAll(
    /<PubmedArticle(?:\s[^>]*)?>([\s\S]*?)<\/PubmedArticle>/gi
  )) {
    const block = match[1];
    const id = tag(block, "PMID");
    const abstract = tags(block, "AbstractText").join(" ").trim();
    if (id) abstractById.set(id, abstract);
  }
  return ids.map(id => {
    const item = summaryJson.result?.[id] || {};
    const year = Number(String(item.pubdate || "").slice(0, 4)) || null;
    return {
      source: "pubmed" as const,
      externalId: id,
      title: xmlText(String(item.title || "Untitled PubMed paper")),
      authors: Array.isArray(item.authors)
        ? item.authors
            .map((author: any) => author.name)
            .filter(Boolean)
            .join(", ")
        : "",
      abstract:
        abstractById.get(id) ||
        "Abstract unavailable in the PubMed response. Open the source record for the full abstract and full-text availability.",
      year,
      url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
      pdfUrl: null,
    };
  });
}

export async function searchResearch(
  query: string,
  source: "all" | ResearchSource = "all"
): Promise<ResearchPaper[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];
  const requested: ResearchSource[] =
    source === "all" ? ["arxiv", "pubmed"] : [source];
  const results = await Promise.allSettled(
    requested.map(item =>
      item === "arxiv" ? searchArxiv(clean) : searchPubmed(clean)
    )
  );
  const papers = results.flatMap(result =>
    result.status === "fulfilled" ? result.value : []
  );
  const unavailableSources = requested.filter(
    (_, index) => results[index].status === "rejected"
  );
  // A partial zero is not an authoritative no-match result. Do not expose
  // raw provider/driver errors; the reader offers a recoverable retry.
  if (!papers.length && unavailableSources.length)
    throw new Error("RESEARCH_SOURCES_UNAVAILABLE");
  return unavailableSources.length
    ? papers.map(paper => ({ ...paper, unavailableSources }))
    : papers;
}
