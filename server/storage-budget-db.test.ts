import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { storageHarness, type Row } from "./storage-budget-mock";
const forbiddenEnv =
  /^(DATABASE_URL|DRIZZLE_DATABASE_URL|.*(?:API_KEY|SECRET_KEY|ACCESS_TOKEN)|AWS_.*|ANTHROPIC_.*|GEMINI_.*|LLM_.*|RESEND_.*|QWEN_.*|STRIPE_.*|OPENAI_.*|OLLAMA_.*|BUILT_IN_FORGE_.*)$/;
let h: ReturnType<typeof storageHarness>;
const paper = {
  source: "arxiv",
  externalId: "new-paper",
  title: "Research",
  authors: "Student",
  abstract: "Evidence",
  year: 2026,
  url: "https://arxiv.org/abs/1234",
  pdfUrl: null,
};
beforeEach(() => {
  for (const key of Object.keys(process.env))
    if (forbiddenEnv.test(key)) vi.stubEnv(key, "");
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("DRIZZLE_DATABASE_URL", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("STORAGE_TEST_NETWORK_FORBIDDEN");
    })
  );
  h = storageHarness();
  h.state.rows.users.push(
    {
      id: 1,
      email: "offline@example.invalid",
      coins: 10,
      focus: "Astronomy",
      aiProcessingConsent: true,
      betaMetricsConsent: true,
    },
    {
      id: 2,
      email: "peer@example.invalid",
      coins: 10,
      focus: "Astronomy",
      aiProcessingConsent: true,
    }
  );
});
afterEach(() => {
  expect(process.env.DATABASE_URL).toBe("");
  expect(process.env.DRIZZLE_DATABASE_URL).toBe("");
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function fill(table: string, count: number, row: Row) {
  h.state.rows[table] = Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    createdAt: new Date("2020-01-01"),
    updatedAt: new Date("2020-01-01"),
    ...row,
  }));
}
describe("transactional account storage growth", () => {
  it("rejects new paper identities at the account record cap without any persistence", async () => {
    fill("savedPapers", 2_000, { userId: 1, ...paper, externalId: "retained" });
    const before = structuredClone(h.state.rows);
    await expect(h.actual.savePaper(1, paper)).rejects.toThrow(
      "STORAGE_LIMIT_REACHED"
    );
    expect(h.state.rows).toEqual(before);
  });
});

const draft = {
  title: "Research",
  abstract: "",
  body: "Evidence",
  focus: "Astronomy",
  tags: ["evidence"],
};
const annotation = {
  operationId: "123e4567-e89b-42d3-a456-426614174000",
  quote: "evidence",
  color: "yellow",
};
const future = () => new Date(Date.now() + 86_400_000);
function ownedPaper() {
  h.state.rows.savedPapers.push({ id: 42, userId: 1, ...paper });
}
function publishedPeer() {
  h.state.rows.articles.push({
    id: 77,
    authorId: 2,
    status: "published",
    moderationHidden: false,
    ...draft,
  });
}
async function noChange(
  run: () => Promise<any>,
  code = "STORAGE_LIMIT_REACHED"
) {
  const before = structuredClone(h.state.rows);
  await expect(run()).rejects.toThrow(code);
  expect(h.state.rows).toEqual(before);
}

describe("all confirmed persistence paths", () => {
  it.each(["saveDraft", "publishArticle"])(
    "blocks new draft identities and publication before debit (%s)",
    async method => {
      fill("articles", 2_000, {
        authorId: 1,
        title: "retained",
        body: "retained",
        focus: "Astronomy",
        tags: "[]",
      });
      await noChange(() =>
        h.actual[method](1, { ...draft, clientDraftId: "new-draft" })
      );
      expect(
        h.state.trace.filter(t => t.kind === "insert" || t.kind === "update")
      ).toEqual([]);
    }
  );
  it.each(["saveDraft", "publishArticle"])(
    "caps every changed revision, not only new IDs (%s)",
    async method => {
      h.state.rows.articles.push({
        id: 7,
        authorId: 1,
        status: "draft",
        ...draft,
        abstract: null,
        tags: JSON.stringify(draft.tags),
      });
      fill("articleRevisions", 5_000, {
        authorId: 1,
        articleId: 7,
        ...draft,
        tags: JSON.stringify(draft.tags),
      });
      await noChange(() =>
        h.actual[method](1, { ...draft, id: 7, body: "Changed evidence" })
      );
      expect(h.state.rows.users[0].coins).toBe(10);
    }
  );
  it("acknowledges identical draft and published replay ahead of a full revision budget", async () => {
    h.state.rows.articles.push({
      id: 7,
      authorId: 1,
      status: "draft",
      ...draft,
      abstract: null,
      tags: JSON.stringify(draft.tags),
    });
    fill("articleRevisions", 5_000, {
      authorId: 1,
      articleId: 7,
      ...draft,
      tags: "[]",
    });
    expect(await h.actual.saveDraft(1, { ...draft, id: 7 })).toBe(7);
    h.state.rows.articles[0].status = "published";
    expect(await h.actual.publishArticle(1, { ...draft, id: 7 })).toEqual({
      articleId: 7,
      coins: 10,
    });
    expect(
      h.state.trace.filter(t => t.kind === "insert" || t.kind === "update")
    ).toEqual([]);
  });
  it("allows a smaller current draft at article cap when its retained revision fits", async () => {
    fill("articles", 2_000, {
      authorId: 1,
      status: "draft",
      ...draft,
      body: "large existing research",
      tags: JSON.stringify(draft.tags),
      abstract: null,
    });
    expect(
      await h.actual.saveDraft(1, { ...draft, id: 1, body: "small" })
    ).toBe(1);
    expect(h.state.rows.articleRevisions).toHaveLength(1);
  });
  it("rolls back publication debit and article writes if revision persistence fails", async () => {
    h.state.failInsert = "articleRevisions";
    await noChange(
      () => h.actual.publishArticle(1, draft),
      "STORAGE_TEST_INSERT_FAILURE"
    );
  });
  it("serializes competing drafts at the last account record slot", async () => {
    fill("articles", 1_999, { authorId: 1, status: "draft", body: "retained" });
    const result = await Promise.allSettled([
      h.actual.saveDraft(1, { ...draft, clientDraftId: "one" }),
      h.actual.saveDraft(1, { ...draft, clientDraftId: "two" }),
    ]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(h.state.rows.articles).toHaveLength(2_000);
  });
  it("counts UTF-8 rather than UTF-16 characters at the actual saved-paper seam", async () => {
    const cap = h.budget.STORAGE_POLICY.savedPapers.bytes;
    const overhead = h.budget.payloadBytes(
      paper.source,
      "retained",
      paper.authors,
      paper.abstract,
      paper.url
    );
    const incoming = { ...paper, title: "😀" };
    const incomingBytes = h.budget.payloadBytes(
      incoming.source,
      incoming.externalId,
      incoming.title,
      incoming.authors,
      incoming.abstract,
      incoming.url
    );
    fill("savedPapers", 1, {
      userId: 1,
      ...paper,
      externalId: "retained",
      title: "a".repeat(cap - overhead - incomingBytes + 1),
    });
    await noChange(() => h.actual.savePaper(1, incoming));
  });
  it("preserves saved-paper shrinking/no-op updates at cap", async () => {
    fill("savedPapers", 2_000, {
      userId: 1,
      ...paper,
      externalId: "new-paper",
      title: "large research title",
    });
    expect((await h.actual.savePaper(1, { ...paper, title: "tiny" })).id).toBe(
      1
    );
    expect(h.state.rows.savedPapers).toHaveLength(2_000);
  });
  it.each([undefined, null])(
    "guards new notes including conditional save (%s)",
    async expected => {
      ownedPaper();
      fill("researchNotes", 2_000, {
        userId: 1,
        paperId: 999,
        content: "retained",
      });
      await noChange(() =>
        h.actual.saveResearchNote(1, 42, "new research", expected)
      );
    }
  );
  it("permits note replay and shrinking despite retained bytes already over cap", async () => {
    ownedPaper();
    fill("researchNotes", 2_000, {
      userId: 1,
      paperId: 999,
      content: "retained",
    });
    h.state.rows.researchNotes[0].paperId = 42;
    h.state.rows.researchNotes[0].content = "old research";
    expect(
      (await h.actual.saveResearchNote(1, 42, "old research", "stale")).content
    ).toBe("old research");
    expect(
      (await h.actual.saveResearchNote(1, 42, "tiny", "old research")).content
    ).toBe("tiny");
    expect(h.state.rows.researchNotes).toHaveLength(2_000);
  });
  it("guards increasing content on an existing note, not only new note IDs", async () => {
    ownedPaper();
    fill("researchNotes", 1, {
      userId: 1,
      paperId: 42,
      content: "a".repeat(h.budget.STORAGE_POLICY.researchNotes.bytes),
    });
    await noChange(() =>
      h.actual.saveResearchNote(
        1,
        42,
        "a".repeat(h.budget.STORAGE_POLICY.researchNotes.bytes + 1)
      )
    );
  });
  it.each(["addPaperAnnotation", "addPaperAnnotationOnce"])(
    "caps both mark mechanisms globally (%s)",
    async method => {
      ownedPaper();
      fill("paperAnnotations", 20_000, {
        userId: 1,
        paperId: 42,
        quote: "retained",
        color: "yellow",
      });
      await noChange(() => h.actual[method](1, 42, annotation));
    }
  );
  it("does not bypass retained global ledger quota by using another paper", async () => {
    ownedPaper();
    fill("paperAnnotationOperations", 100_000, {
      userId: 1,
      paperId: 43,
      operationId: "retained",
      requestFingerprint: "retained",
      allocationNumber: 1,
    });
    await noChange(() => h.actual.addPaperAnnotationOnce(1, 42, annotation));
    expect(h.state.rows.paperAnnotations).toEqual([]);
  });
  it("replays a deleted mark at global ledger cap without allocating or resurrecting it", async () => {
    ownedPaper();
    const saved = await h.actual.addPaperAnnotationOnce(1, 42, annotation);
    await h.actual.removePaperAnnotation(1, saved.id);
    const retained = h.state.rows.paperAnnotationOperations[0];
    fill("paperAnnotationOperations", 100_000, {
      userId: 1,
      paperId: 43,
      operationId: "retained",
      requestFingerprint: "retained",
      allocationNumber: 1,
    });
    h.state.rows.paperAnnotationOperations[0] = retained;
    expect(await h.actual.addPaperAnnotationOnce(1, 42, annotation)).toEqual({
      status: "deleted",
      id: saved.id,
    });
    expect(h.state.rows.paperAnnotationOperations).toHaveLength(100_000);
    expect(h.state.rows.paperAnnotations).toEqual([]);
  });
  it("retains the unchanged 100k per-paper allocation ceiling", async () => {
    ownedPaper();
    h.state.rows.paperAnnotationOperations.push({
      userId: 1,
      paperId: 42,
      operationId: "retained",
      allocationNumber: 100_000,
    });
    expect(h.actual.PAPER_ANNOTATION_OPERATION_LIMIT).toBe(100_000);
    await noChange(
      () => h.actual.addPaperAnnotationOnce(1, 42, annotation),
      "ANNOTATION_OPERATION_LIMIT"
    );
  });
  it("rolls back both mark and ledger if ledger insertion fails", async () => {
    ownedPaper();
    h.state.failInsert = "paperAnnotationOperations";
    await noChange(
      () => h.actual.addPaperAnnotationOnce(1, 42, annotation),
      "STORAGE_TEST_INSERT_FAILURE"
    );
  });
  it.each(["addFeedback", "addPendingFeedback"])(
    "caps distinct reviewed/manual feedback before rewards (%s)",
    async method => {
      publishedPeer();
      fill("feedback", 2_000, {
        authorId: 1,
        articleId: 77,
        body: "retained",
        submissionHash: "retained",
      });
      await noChange(() =>
        h.actual[method](
          1,
          77,
          "new constructive feedback",
          method === "addFeedback"
            ? { approved: true, score: 90, reason: "useful" }
            : "pending review"
        )
      );
      expect(h.state.rows.coinTransactions).toEqual([]);
    }
  );
  it("preserves feedback replay at cap and returns replay from pre-provider preflight", async () => {
    publishedPeer();
    const saved = await h.actual.addPendingFeedback(
      1,
      77,
      "constructive feedback",
      "review"
    );
    const row = h.state.rows.feedback[0];
    fill("feedback", 2_000, {
      authorId: 1,
      articleId: 77,
      body: "retained",
      submissionHash: "retained",
    });
    h.state.rows.feedback[0] = row;
    expect(
      await h.actual.addFeedback(1, 77, "constructive feedback", {
        approved: true,
        score: 90,
        reason: "useful",
      })
    ).toEqual(saved);
    expect(
      await h.actual.preflightFeedbackStorage(1, 77, "constructive feedback")
    ).toEqual(saved);
    await noChange(() =>
      h.actual.preflightFeedbackStorage(1, 77, "new constructive feedback")
    );
  });
  it("guards feedback appeals before changing rejected status", async () => {
    h.state.rows.feedback.push({
      id: 7,
      authorId: 1,
      status: "rejected",
      aiReason: "review",
    });
    fill("moderationReports", 500, {
      reporterId: 1,
      targetType: "feedback",
      reason: "retained",
    });
    await noChange(() => h.actual.appealFeedback(1, 7, "Please review again"));
  });
  it("caps beta feedback and moderation reports transactionally", async () => {
    fill("betaFeedback", 500, {
      userId: 1,
      task: "retained",
      blocker: "retained",
    });
    await noChange(() =>
      h.actual.submitBetaFeedback(1, {
        task: "research",
        blocker: "issue",
        severity: "low",
        followUp: false,
      })
    );
    fill("moderationReports", 500, {
      reporterId: 1,
      targetType: "article",
      reason: "retained",
    });
    await noChange(() =>
      h.actual.createReport(1, {
        targetType: "article",
        targetId: 7,
        reason: "issue",
      })
    );
  });
  it("stops optional opt-in events and notifications at cap without failing primary work", async () => {
    fill("productEvents", 5_000, { userId: 1, name: "studio_opened" });
    fill("notifications", 5_000, {
      userId: 1,
      type: "review",
      title: "review",
      body: "review",
    });
    const before = structuredClone(h.state.rows);
    await h.actual.recordEvent(1, "studio_opened", { source: "studio" });
    await h.actual.notify(1, "feedback_review", "review", "review");
    expect(h.state.rows).toEqual(before);
  });
  it("requires opt-in consent even if the event budget has capacity", async () => {
    h.state.rows.users[0].betaMetricsConsent = false;
    await h.actual.recordEvent(1, "studio_opened");
    expect(h.state.rows.productEvents).toEqual([]);
  });
  it.each(["coin_pack", "coffee", "donation", "premium"])(
    "caps abandoned checkout attempts across kinds before provider (%s)",
    async kind => {
      h.state.rows.users[0].stripeCustomerId = "cus_established_synthetic";
      fill("purchases", 50, {
        userId: 1,
        kind: "coin_pack",
        status: "processing",
      });
      await noChange(() =>
        h.actual.reserveCheckoutAttempt(
          1,
          kind,
          500,
          0,
          "new-attempt",
          kind === "premium" ? "wisp" : undefined
        )
      );
    }
  );
  it("caps historical new checkout attempts while retaining successful financial rows", async () => {
    fill("purchases", 2_000, {
      userId: 1,
      kind: "coin_pack",
      status: "succeeded",
    });
    await noChange(() =>
      h.actual.reserveCheckoutAttempt(1, "donation", 500, 0, "new")
    );
  });
  it("preserves checkout replay and provider attachment at cap", async () => {
    const first = await h.actual.reserveCheckoutAttempt(
      1,
      "coin_pack",
      500,
      10,
      "retry"
    );
    const prior = h.state.rows.purchases[0];
    fill("purchases", 2_000, { userId: 1, kind: "donation", status: "failed" });
    h.state.rows.purchases[0] = prior;
    expect(
      await h.actual.reserveCheckoutAttempt(1, "coin_pack", 500, 10, "retry")
    ).toEqual(first);
    await h.actual.createPendingPurchase(
      1,
      "coin_pack",
      500,
      10,
      "cs_test_abcdefghijklmnopqrstuvwxyz0123456789",
      first.idempotencyKey,
      "https://checkout.stripe.com/test"
    );
    expect(h.state.rows.purchases).toHaveLength(2_000);
    expect(
      (await h.actual.reserveCheckoutAttempt(1, "coin_pack", 500, 10, "retry"))
        .sessionId
    ).toBe("cs_test_abcdefghijklmnopqrstuvwxyz0123456789");
  });
  it("guards independent new provider-attachment records but not existing reservation attachment", async () => {
    fill("purchases", 2_000, { userId: 1, kind: "donation", status: "failed" });
    await noChange(() =>
      h.actual.createPendingPurchase(
        1,
        "coin_pack",
        500,
        10,
        "cs_new",
        "new_key",
        "https://checkout.stripe.com/test"
      )
    );
  });
  it("does not let cancellation/rejection reclaim partnership-history allocations", async () => {
    fill("partnershipRequests", 2_000, {
      requesterId: 1,
      recipientId: 2,
      status: "rejected",
    });
    await noChange(() => h.actual.requestPartnership(1, 2));
  });
  it("caps incoming as well as outgoing retained requests", async () => {
    fill("partnershipRequests", 2_000, {
      requesterId: 2,
      recipientId: 1,
      status: "rejected",
    });
    await noChange(() => h.actual.requestPartnership(1, 2));
  });
  it("lets an authorized partnership request commit when optional recipient notification is full", async () => {
    fill("notifications", 5_000, {
      userId: 2,
      type: "review",
      title: "review",
      body: "review",
    });
    expect(await h.actual.requestPartnership(1, 2)).toEqual({ id: 1 });
    expect(h.state.rows.partnershipRequests).toHaveLength(1);
    expect(h.state.rows.notifications).toHaveLength(5_000);
  });
  it("caps personal and shared AI histories at the persistence and pre-debit seams", async () => {
    fill("conciergeMessages", 2_000, {
      userId: 1,
      content: "retained",
      role: "user",
    });
    await noChange(() => h.actual.addConciergeTurn(1, "research", "reply"));
    await noChange(() => h.actual.consumeAiCredit(1, { storage: "personal" }));
    h.state.rows.teamMembers.push(
      { id: 1, userId: 1, teamId: 7 },
      { id: 2, userId: 2, teamId: 7 }
    );
    fill("teamConciergeMessages", 2_000, {
      userId: 1,
      teamId: 7,
      content: "retained",
      role: "user",
    });
    await noChange(() =>
      h.actual.addTeamConciergeTurn(7, 1, "research", "reply")
    );
    await noChange(() => h.actual.consumeAiCredit(1, { storage: "team" }));
  });
  it("does not get a separate shared AI budget by changing teams", async () => {
    h.state.rows.teamMembers.push(
      { id: 1, userId: 1, teamId: 7 },
      { id: 2, userId: 2, teamId: 7 }
    );
    fill("teamConciergeMessages", 2_000, {
      userId: 1,
      teamId: 8,
      content: "retained",
      role: "user",
    });
    await noChange(() =>
      h.actual.addTeamConciergeTurn(7, 1, "research", "reply")
    );
  });
});

describe("durable current reads and recovery", () => {
  it("enforces durable recent-write rows after reloading the process", async () => {
    fill("betaFeedback", 20, {
      userId: 1,
      task: "retained",
      blocker: "retained",
      createdAt: new Date(),
    });
    const oldRows = h.state.rows;
    h = storageHarness();
    h.state.rows = oldRows;
    await noChange(
      () =>
        h.actual.submitBetaFeedback(1, {
          task: "research",
          blocker: "issue",
          severity: "low",
          followUp: false,
        }),
      "WRITE_RATE_LIMITED"
    );
  });
  it("all quota measures are bounded current scalar-only reads after the account lock", async () => {
    ownedPaper();
    await h.actual.addPaperAnnotationOnce(1, 42, annotation);
    const measures = h.state.trace.filter(
      t => t.kind === "select" && t.spec?.storageBytes
    );
    expect(measures.map(t => t.table)).toEqual([
      "paperAnnotations",
      "paperAnnotationOperations",
    ]);
    for (const query of measures) {
      expect(query.locked).toBe(true);
      expect(query.limit).toBeLessThanOrEqual(
        h.budget.STORAGE_POLICY[query.table].records + 1
      );
      expect(Object.keys(query.spec)).toEqual(["storageId", "storageBytes"]);
    }
    expect(h.state.trace[0]).toMatchObject({
      kind: "select",
      table: "users",
      locked: true,
      limit: 1,
    });
    expect(
      h.state.trace
        .filter(t => t.kind === "select" && t.spec?.storageId)
        .every(t => t.locked && Number.isSafeInteger(t.limit))
    ).toBe(true);
  });
  it.each([
    null,
    true,
    -1,
    1.5,
    "not-bytes",
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "9007199254740992",
  ])("fails closed on invalid scalar byte measure %s", async measure => {
    expect(() => h.budget.measuredStorageBytes(measure)).toThrow(
      "STORAGE_CHECK_UNAVAILABLE"
    );
  });
  it("rolls back instead of writing when the DB cannot measure bytes", async () => {
    fill("savedPapers", 1, { userId: 1, ...paper, externalId: "retained" });
    h.state.invalidBytes = true;
    await noChange(
      () => h.actual.savePaper(1, paper),
      "STORAGE_CHECK_UNAVAILABLE"
    );
  });
  it.each(["createPasswordResetToken", "createEmailVerificationToken"])(
    "recovers through bounded consumed/expired token cleanup without touching other history (%s)",
    async method => {
      const table =
        method === "createPasswordResetToken"
          ? "passwordResetTokens"
          : "emailVerificationTokens";
      fill(table, 500, {
        userId: 1,
        tokenHash: "old",
        consumedAt: new Date("2020-01-01"),
        expiresAt: new Date("2020-01-02"),
      });
      h.state.rows.savedPapers.push({ id: 7, userId: 1, ...paper });
      const research = structuredClone(h.state.rows.savedPapers);
      await h.actual[method](1, "newhash", future());
      expect(h.state.rows[table]).toHaveLength(401);
      expect(
        h.state.rows[table].filter(r => r.tokenHash === "newhash")
      ).toHaveLength(1);
      expect(h.state.rows.savedPapers).toEqual(research);
      expect(
        h.state.trace
          .filter(t => t.kind === "select" && t.table === table)
          .every(t => t.locked && t.limit <= 100)
      ).toBe(true);
    }
  );
  it.each(["createPasswordResetToken", "createEmailVerificationToken"])(
    "blocks token issuance before invalidating current active link at hourly cap (%s)",
    async method => {
      const table =
        method === "createPasswordResetToken"
          ? "passwordResetTokens"
          : "emailVerificationTokens";
      fill(table, 20, {
        userId: 1,
        tokenHash: "recent",
        createdAt: new Date(),
        consumedAt: null,
        expiresAt: future(),
      });
      await noChange(
        () => h.actual[method](1, "newhash", future()),
        "WRITE_RATE_LIMITED"
      );
    }
  );
  it("rolls back cleanup and invalidation when replacement token insert fails", async () => {
    fill("passwordResetTokens", 5, {
      userId: 1,
      tokenHash: "old",
      consumedAt: null,
      expiresAt: future(),
    });
    h.state.failInsert = "passwordResetTokens";
    await noChange(
      () => h.actual.createPasswordResetToken(1, "newhash", future()),
      "STORAGE_TEST_INSERT_FAILURE"
    );
  });
  it("preserves one-active-link invalidation, other accounts and one-use consumption", async () => {
    h.state.rows.passwordResetTokens.push(
      {
        id: 5,
        userId: 1,
        tokenHash: "old",
        createdAt: new Date(),
        consumedAt: null,
        expiresAt: future(),
      },
      {
        id: 6,
        userId: 2,
        tokenHash: "peer",
        createdAt: new Date(),
        consumedAt: null,
        expiresAt: future(),
      }
    );
    await h.actual.createPasswordResetToken(1, "newhash", future());
    expect(await h.actual.getActivePasswordResetToken("old")).toBeUndefined();
    expect((await h.actual.getActivePasswordResetToken("peer")).userId).toBe(2);
    const token = await h.actual.getActivePasswordResetToken("newhash");
    await h.actual.consumePasswordResetToken(token.id, 1, "new-password-hash");
    await noChange(
      () => h.actual.consumePasswordResetToken(token.id, 1, "changed-again"),
      "RESET_LINK_INVALID"
    );
  });
  it("paginates older rows as arrays and SQL-filters pending focus before bounding", async () => {
    fill("savedPapers", 105, { userId: 1, ...paper });
    expect(await h.actual.listSavedPapers(1)).toHaveLength(100);
    expect(
      (await h.actual.listSavedPapers(1, { limit: 5, offset: 100 })).map(
        (r: Row) => r.id
      )
    ).toEqual([5, 4, 3, 2, 1]);
    h.state.rows.users = Array.from({ length: 105 }, (_, i) => ({
      id: i + 1,
      focusValidated: false,
      focus: "Astronomy",
      focusValidationNote: i < 100 ? "Human review (rejected): old" : null,
      updatedAt: new Date(),
    }));
    expect(
      (await h.actual.listPendingFocus({ limit: 5, offset: 0 })).map(
        (r: Row) => r.id
      )
    ).toEqual([101, 102, 103, 104, 105]);
  });
});

describe("retention and trusted reconciliation boundaries", () => {
  it("legacy annotation deletion retains a durable operation and cannot reset hourly growth allowance", async () => {
    ownedPaper();
    const id = await h.actual.addPaperAnnotation(1, 42, {
      quote: "legacy quote",
      color: "yellow",
    });
    await h.actual.deletePaperAnnotation(1, id);
    expect(h.state.rows.paperAnnotations).toEqual([]);
    expect(h.state.rows.paperAnnotationOperations).toHaveLength(1);
    const retained = h.state.rows.paperAnnotationOperations[0];
    fill("paperAnnotationOperations", 240, {
      userId: 1,
      paperId: 43,
      operationId: "retained",
      requestFingerprint: "retained",
      allocationNumber: 1,
      createdAt: new Date(),
    });
    h.state.rows.paperAnnotationOperations[0] = retained;
    await noChange(
      () =>
        h.actual.addPaperAnnotation(1, 42, {
          quote: "another legacy quote",
          color: "yellow",
        }),
      "WRITE_RATE_LIMITED"
    );
  });
  it("pending human review cannot add reason bytes at feedback capacity or mint a reward on denial", async () => {
    publishedPeer();
    fill("feedback", 1, {
      id: 7,
      authorId: 1,
      articleId: 77,
      status: "pending",
      body: "a".repeat(h.budget.STORAGE_POLICY.feedback.bytes),
      aiReason: null,
    });
    await noChange(() =>
      h.actual.reviewPendingFeedback(
        7,
        "approved",
        "useful constructive review"
      )
    );
    expect(h.state.rows.coinTransactions).toEqual([]);
  });
  it("report resolution checks added review bytes under reporter lock and keeps terminal replay unchanged", async () => {
    fill("moderationReports", 1, {
      reporterId: 1,
      status: "open",
      details: "a".repeat(h.budget.STORAGE_POLICY.moderationReports.bytes),
    });
    await noChange(() =>
      h.actual.resolveReport(1, "resolved", "human decision")
    );
    h.state.rows.moderationReports[0].status = "resolved";
    expect(
      await h.actual.resolveReport(1, "reviewing", "later decision")
    ).toEqual({ changed: false, status: "resolved" });
  });
  it("notes use durable recently changed rows for growth admission even when none are new", async () => {
    ownedPaper();
    fill("researchNotes", 120, {
      userId: 1,
      paperId: 999,
      content: "old",
      updatedAt: new Date(),
    });
    h.state.rows.researchNotes[0].paperId = 42;
    await noChange(
      () => h.actual.saveResearchNote(1, 42, "larger changed note"),
      "WRITE_RATE_LIMITED"
    );
    expect((await h.actual.saveResearchNote(1, 42, "x")).content).toBe("x");
  });
  it("token cleanup never reuses the removed active-link ID", async () => {
    fill("passwordResetTokens", 50, {
      userId: 1,
      tokenHash: "old",
      consumedAt: null,
      expiresAt: future(),
    });
    await h.actual.createPasswordResetToken(1, "newhash", future());
    const token = await h.actual.getActivePasswordResetToken("newhash");
    // The real auto-increment identity is monotonic, including deletes/rollback.
    expect(token.id).toBeGreaterThan(50);
    await noChange(
      () =>
        h.actual.consumePasswordResetToken(
          1,
          1,
          "must not consume replacement"
        ),
      "RESET_LINK_INVALID"
    );
  });
  it("settled Stripe purchase/accounting evidence can reconcile at the user-issued checkout cap", async () => {
    fill("purchases", 2_000, {
      userId: 1,
      kind: "donation",
      status: "failed",
      amountCents: 100,
      coinAmount: 0,
      planTier: "free",
    });
    await h.actual.fulfillPurchase(
      "cs_settled",
      "evt_settled",
      "coin_pack",
      1,
      10,
      undefined,
      undefined,
      500
    );
    expect(h.state.rows.purchases).toHaveLength(2_001);
    expect(h.state.rows.coinTransactions).toHaveLength(1);
    expect(h.state.rows.users[0].coins).toBe(20);
    await h.actual.fulfillPurchase(
      "cs_settled",
      "evt_settled",
      "coin_pack",
      1,
      10,
      undefined,
      undefined,
      500
    );
    expect(h.state.rows.coinTransactions).toHaveLength(1);
  });
});

describe("first customer and generated-title privacy", () => {
  it.each(["donation", "coin_pack", "premium"])(
    "serializes a first %s checkout against every other kind",
    async kind => {
      const first = await h.actual.reserveCheckoutAttempt(
        1,
        kind,
        500,
        0,
        "first"
      );
      const before = structuredClone(h.state.rows);
      await expect(
        h.actual.reserveCheckoutAttempt(
          1,
          kind === "premium" ? "donation" : "premium",
          500,
          0,
          "second"
        )
      ).rejects.toThrow("BILLING_CHECKOUT_IN_PROGRESS");
      expect(h.state.rows).toEqual(before);
      await expect(
        h.actual.reserveCheckoutAttempt(1, kind, 500, 0, "first")
      ).resolves.toEqual(first);
    }
  );
  it("permits independent one-time attempts after an established customer binding", async () => {
    h.state.rows.users[0].stripeCustomerId = "cus_established_synthetic";
    await h.actual.reserveCheckoutAttempt(1, "donation", 500, 0, "first");
    await h.actual.reserveCheckoutAttempt(1, "coin_pack", 500, 0, "second");
    expect(h.state.rows.purchases).toHaveLength(2);
  });
  it("keeps team IDs and stored history without disclosing old generated display names", async () => {
    h.state.rows.teams.push({
      id: 9,
      name: "Retired student + Active student",
      createdAt: new Date(),
    });
    h.state.rows.teamMembers.push({ id: 11, teamId: 9, userId: 1 });
    const rows = await h.actual.listTeams(1);
    expect(rows).toMatchObject([{ id: 9, name: "Research team 9" }]);
    expect(h.state.rows.teams[0].name).toBe("Retired student + Active student");
  });
});

describe("locked account closure proof", () => {
  it("denies a revoked proof before any private/history retirement", async () => {
    h.state.rows.users[0].sessionVersion = 8;
    await noChange(() => h.actual.deleteAccount(1, 7), "SESSION_REVOKED");
  });
});

describe("locked checkout billing snapshot", () => {
  it("returns the current locked email and established customer on allocation and replay", async () => {
    h.state.rows.users[0].email = "current@example.invalid";
    h.state.rows.users[0].stripeCustomerId = "cus_locked";
    const expected = {
      email: "current@example.invalid",
      customerId: "cus_locked",
    };
    await expect(
      h.actual.reserveCheckoutAttempt(1, "donation", 500, 0, "snapshot")
    ).resolves.toMatchObject(expected);
    await expect(
      h.actual.reserveCheckoutAttempt(1, "donation", 500, 0, "snapshot")
    ).resolves.toMatchObject(expected);
  });
});
