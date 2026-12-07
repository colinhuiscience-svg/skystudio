import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";

// Refuse every managed/external DSN before importing application database helpers.
const target = new URL(process.env.DATABASE_URL || "mysql://invalid");
if (target.protocol !== "mysql:" || target.hostname !== "127.0.0.1" || target.port !== "13307" || target.pathname !== "/sky_beta_isolated" || target.username !== "root" || target.password || target.search || target.hash) throw new Error("TEST_DATABASE_REQUIRED: only the disposable loopback test database is permitted");
const { createConnection } = await import("mysql2/promise");
const sql = await createConnection(process.env.DATABASE_URL!);
const databaseName = (await sql.query("SELECT DATABASE() AS name"))[0] as Array<{ name: string }>;
assert.equal(databaseName[0].name, "sky_beta_isolated");
const db = await import("../server/db");
const { setArticleVisibility } = await import("../server/betaModeration");
const prefix = `beta_${randomUUID().replaceAll("-", "")}`;
const future = new Date(Date.now() + 86_400_000);
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const outcomes: { name: string; passed: boolean; error?: string }[] = [];
function failureMessage(error: unknown) { const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error; return cause instanceof Error ? cause.message.split("\nparams:")[0].slice(0, 500) : "Unknown failure"; }
async function test(name: string, fn: () => Promise<void>) { try { await fn(); outcomes.push({ name, passed: true }); console.log(`PASS ${name}`); } catch (error) { const message = failureMessage(error); outcomes.push({ name, passed: false, error: message }); console.error(`FAIL ${name}: ${message}`); } }
async function fixture(label: string, overrides: { coins?: number; tier?: string; credits?: number } = {}) {
  const [result] = await sql.execute("INSERT INTO users (openId,email,passwordHash,name,loginMethod,emailVerifiedAt,ageConfirmedAt,termsAcceptedAt,coins,premium,planTier,aiCredits,aiCreditsResetAt,aiProcessingConsent) VALUES (?,?,?,?, 'email',NOW(),NOW(),NOW(),?,?,?,?,?,true)", [`email:${prefix}_${label}`, `${prefix}_${label}@example.invalid`, "synthetic-password-hash", `Fixture ${label}`, overrides.coins ?? 10, overrides.tier !== "free", overrides.tier || "supernova", overrides.credits ?? 300, future]);
  return (result as { insertId: number }).insertId;
}
const content = (key = randomUUID()) => ({ clientDraftId: key, title: "Synthetic beta research", abstract: "Synthetic evidence", body: "A synthetic observation, a proposed method, and limitations.", focus: "Source evaluation", tags: ["fixture"] });
const a = await fixture("author", { coins: 2 }); const b = await fixture("reviewer"); const c = await fixture("outsider");
let articleId = 0; let paperId = 0; let teamId = 0; let admitted = 0;
try {
  // Never change an owner phase, even in this disposable harness.
  const [phase] = await sql.execute("SELECT value FROM platformSettings WHERE `key`='release_phase'");
  assert.ok(!(phase as any[])[0] || (phase as any[])[0].value === "beta", "ISOLATED_BETA_PHASE_REQUIRED");
  await test("both SQL connections require strict truncation errors", async () => {
    const [direct] = await sql.query("SELECT @@sql_mode AS mode");
    const pool = (await db.getDb() as any).$client;
    const [pooled] = await pool.query("SELECT @@sql_mode AS mode");
    for (const rows of [direct, pooled]) assert.match((rows as any[])[0].mode, /STRICT_(TRANS|ALL)_TABLES/);
  });
  for (const [label, body] of [["ASCII", "A".repeat(100000)], ["multibyte", "界".repeat(100000)], ["four-byte UTF-8", "🛰".repeat(50000)]] as const) {
    await test(`100000-character ${label} article and revision round-trip through save and publish`, async () => {
      const owner = await fixture(`large_${label.slice(0, 4)}`, { coins: 1 });
      const input = { ...content(), body }; assert.equal(body.length, 100000);
      const id = await db.saveDraft(owner, input);
      let [rows] = await sql.execute("SELECT body FROM articles WHERE id=?", [id]); assert.equal((rows as any[])[0].body, body);
      assert.equal((await db.listArticleRevisions(owner, id))[0].body, body);
      await db.publishArticle(owner, { ...input, id });
      [rows] = await sql.execute("SELECT body FROM articleRevisions WHERE articleId=?", [id]); assert.equal((rows as any[]).length, 2); assert.ok((rows as any[]).every(row => row.body === body));
      await assert.rejects(db.saveDraft(owner, { ...input, id }), /ARTICLE_ALREADY_PUBLISHED/);
    });
  }
  for (const [label, note] of [["ASCII", "N".repeat(30000)], ["multibyte", "界".repeat(30000)], ["four-byte UTF-8", "🛰".repeat(15000)]] as const) {
    await test(`30000-character ${label} research note round-trip`, async () => {
      const owner = await fixture(`note_${label.replaceAll(/[^a-z]/gi, "_")}`);
      const paper = await db.savePaper(owner, { source: "arxiv", externalId: `${prefix}_note_${owner}`, title: "Large note fixture", authors: "Synthetic author", abstract: "Synthetic", year: 2026, url: "https://example.invalid", pdfUrl: null });
      assert.equal(note.length, 30000); await db.saveResearchNote(owner, paper.id, note);
      assert.equal((await db.getResearchNote(owner, paper.id))?.content, note);
    });
  }
  await test("concurrent invite signup binds exactly one email and remains unverified", async () => {
    const inviteHash = hash(`${prefix}_invite`); await sql.execute("INSERT INTO betaInvites (codeHash) VALUES (?)", [inviteHash]);
    const results = await Promise.allSettled(["first", "second"].map(label => db.createEmailUserWithInvite({ openId: `email:${prefix}_${label}`, email: `${prefix}_${label}@example.invalid`, passwordHash: "synthetic-hash", ageConfirmedAt: new Date(), termsAcceptedAt: new Date() }, inviteHash)));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1); admitted = (results.find(result => result.status === "fulfilled") as PromiseFulfilledResult<number>).value;
    const user = await db.getUserById(admitted); assert.equal(user?.emailVerifiedAt, null); assert.equal(user?.coins, 10); assert.equal(user?.planTier, "supernova");
    const [invites] = await sql.execute("SELECT usedBy,usedAt FROM betaInvites WHERE codeHash=?", [inviteHash]); assert.equal((invites as any[])[0].usedBy, admitted); assert.ok((invites as any[])[0].usedAt);
  });
  await test("verification token cannot be consumed by another account or twice", async () => {
    const id = await db.createEmailVerificationToken(admitted, hash(`${prefix}_verify`), future); await assert.rejects(db.markEmailVerified(c, id));
    const results = await Promise.allSettled([db.markEmailVerified(admitted, id), db.markEmailVerified(admitted, id)]); assert.equal(results.filter(result => result.status === "fulfilled").length, 1); assert.ok((await db.getUserById(admitted))?.emailVerifiedAt);
  });
  await test("password recovery is bound, single-use and invalidates old sessions", async () => {
    const before = (await db.getUserById(b))!.sessionVersion; await db.createPasswordResetToken(b, hash(`${prefix}_reset`), future); const token = (await db.getActivePasswordResetToken(hash(`${prefix}_reset`)))!;
    await assert.rejects(db.consumePasswordResetToken(token.id, c, "wrong-fixture-hash"));
    const results = await Promise.allSettled([db.consumePasswordResetToken(token.id, b, "new-fixture-hash"), db.consumePasswordResetToken(token.id, b, "new-fixture-hash")]); assert.equal(results.filter(result => result.status === "fulfilled").length, 1); assert.equal((await db.getUserById(b))!.sessionVersion, before + 1);
  });
  await test("same draft retries create one article and publication charges exactly once", async () => {
    const input = content(); const ids = await Promise.all(Array.from({ length: 6 }, () => db.saveDraft(a, input))); assert.equal(new Set(ids).size, 1); articleId = ids[0];
    const results = await Promise.all(Array.from({ length: 6 }, () => db.publishArticle(a, { ...input, id: articleId }))); assert.equal(new Set(results.map(result => result.articleId)).size, 1); assert.equal((await db.getUserById(a))!.coins, 1);
    const [rows] = await sql.execute("SELECT COUNT(*) AS n FROM coinTransactions WHERE userId=? AND kind='publish'", [a]); assert.equal(Number((rows as any[])[0].n), 1);
  });
  await test("cross-user revision/save/export cannot access private author work", async () => {
    const id = await db.saveDraft(a, content()); await assert.rejects(db.saveDraft(c, { ...content(), id })); assert.deepEqual(await db.listArticleRevisions(c, id), []); await assert.rejects(db.exportArticleMarkdown(c, id)); assert.equal((await db.getArticleById(id, c)), undefined);
  });
  await test("concurrent different publications stop at the last coin", async () => {
    const inputs = [content(), content()]; const ids = await Promise.all(inputs.map(input => db.saveDraft(a, input))); const results = await Promise.allSettled(inputs.map((input, index) => db.publishArticle(a, { ...input, id: ids[index] })));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1); assert.equal((await db.getUserById(a))!.coins, 0);
  });
  await test("a pending human review earns zero, then approval earns three once", async () => {
    const before = (await db.getUserById(b))!.coins; const pending = await db.addPendingFeedback(b, articleId, "Explain the sampling method and include a counterexample.", "Human review pending"); assert.equal((await db.getUserById(b))!.coins, before);
    const results = await Promise.all(Array.from({ length: 4 }, () => db.reviewPendingFeedback(pending.id, "approved", "Specific actionable method feedback."))); assert.equal(results.filter(result => result.changed).length, 1); assert.equal((await db.getUserById(b))!.coins, before + 3);
    await assert.rejects(db.addPendingFeedback(a, articleId, "Self feedback must not earn coins", "pending"));
  });
  await test("pending submission retries preserve one item then one human reward", async () => {
    const body = "Synthetic retry: explain the control and evidence."; const before = (await db.getUserById(b))!.coins;
    const items = await Promise.all(Array.from({ length: 6 }, () => db.addPendingFeedback(b, articleId, body, "Original pending reason")));
    assert.equal(new Set(items.map(item => item.id)).size, 1); assert.equal((await db.getUserById(b))!.coins, before);
    await Promise.all(items.map(item => db.reviewPendingFeedback(item.id, "approved", "Specific control clarification.")));
    const retry = await db.addPendingFeedback(b, articleId, `  ${body}  `, "Changed retry reason"); assert.equal(retry.id, items[0].id); assert.equal(retry.status, "approved"); assert.equal(retry.coins, before + 3); assert.match(retry.reason!, /Human review/);
    const [rows] = await sql.execute("SELECT COUNT(*) AS n FROM feedback WHERE authorId=? AND articleId=? AND body=?", [b, articleId, body]); assert.equal(Number((rows as any[])[0].n), 1);
  });
  await test("AI-approved submission retries return the original decision and reward exactly once", async () => {
    const body = "Synthetic AI retry: include reproducible source evidence."; const before = (await db.getUserById(b))!.coins;
    const items = await Promise.all(Array.from({ length: 6 }, () => db.addFeedback(b, articleId, body, { approved: true, score: 85, reason: "Original synthetic AI decision" })));
    assert.equal(new Set(items.map(item => item.id)).size, 1); assert.ok(items.every(item => item.coins === before + 3));
    const retry = await db.addFeedback(b, articleId, body, { approved: false, score: 0, reason: "Changed retry decision" }); assert.equal(retry.id, items[0].id); assert.equal(retry.status, "approved"); assert.equal(retry.reason, items[0].reason); assert.equal(retry.coins, before + 3);
    const [rows] = await sql.execute("SELECT COUNT(*) AS n FROM feedback WHERE authorId=? AND articleId=? AND body=?", [b, articleId, body]); assert.equal(Number((rows as any[])[0].n), 1);
  });
  await test("legacy null-hash feedback remains reusable and unique hashes reject a bypass insert", async () => {
    const body = "Synthetic legacy feedback retry."; const before = (await db.getUserById(b))!.coins;
    const [old] = await sql.execute("INSERT INTO feedback (articleId,authorId,body,status,aiReason,rewardAmount,rewardedAt) VALUES (?,?,?,'approved','Legacy reason',3,NOW())", [articleId, b, body]);
    const retry = await db.addFeedback(b, articleId, body, { approved: true, score: 99, reason: "Retry" }); assert.equal(retry.id, (old as any).insertId); assert.equal(retry.reason, "Legacy reason"); assert.equal(retry.coins, before);
    const fresh = await db.addPendingFeedback(b, articleId, "Synthetic indexed submission", "pending");
    const [rows] = await sql.execute("SELECT submissionHash FROM feedback WHERE id=?", [fresh.id]); const submissionHash = (rows as any[])[0].submissionHash; assert.match(submissionHash, /^[a-f0-9]{64}$/);
    await assert.rejects(sql.execute("INSERT INTO feedback (articleId,authorId,body,submissionHash) VALUES (?,?,?,?)", [articleId, b, "Bypass duplicate", submissionHash]), (error: any) => error.code === "ER_DUP_ENTRY");
    const [legacy] = await sql.execute("SELECT submissionHash FROM feedback WHERE id=?", [retry.id]); assert.equal((legacy as any[])[0].submissionHash, null);
  });
  await test("feedback appeals reopen once and cannot duplicate an earlier reward", async () => {
    const item = await db.addPendingFeedback(b, articleId, "Add a replicable measurement protocol for reviewers.", "pending"); await db.reviewPendingFeedback(item.id, "approved", "Actionable replication feedback."); const before = (await db.getUserById(b))!.coins;
    await sql.execute("UPDATE feedback SET status='rejected' WHERE id=?", [item.id]); const appeals = await Promise.allSettled([db.appealFeedback(b, item.id, "Please reconsider the actionable methods feedback."), db.appealFeedback(b, item.id, "Please reconsider the actionable methods feedback.")]); assert.equal(appeals.filter(result => result.status === "fulfilled").length, 1);
    await db.reviewPendingFeedback(item.id, "approved", "Methods clarification remains useful."); assert.equal((await db.getUserById(b))!.coins, before);
  });
  await test("AI reservations cannot run below zero at the last credit", async () => {
    await sql.execute("UPDATE users SET aiCredits=1 WHERE id=?", [b]); const results = await Promise.allSettled(Array.from({ length: 8 }, () => db.consumeAiCredit(b))); assert.equal(results.filter(result => result.status === "fulfilled").length, 1); assert.equal((await db.getUserById(b))!.aiCredits, 0);
  });
  await test("an old AI reservation cannot refund a changed allowance period", async () => {
    const owner = await fixture("refund_period", { credits: 2 }); const reservation = await db.consumeAiCredit(owner);
    const changed = new Date(reservation.resetAt.getTime() + 86400000); await sql.execute("UPDATE users SET aiCredits=7,aiCreditsResetAt=? WHERE id=?", [changed, owner]);
    assert.equal(await db.refundAiCredit(owner, reservation.refundContext), false); assert.equal((await db.getUserById(owner))!.aiCredits, 7);
  });
  await test("duplicate payment events and changed-event retries credit one purchase exactly once", async () => {
    const owner = await fixture("payment", { coins: 1 }); const session = `${prefix}_payment_session`; const event = `${prefix}_payment_event`;
    await Promise.all(Array.from({ length: 6 }, () => db.fulfillPurchase(session, event, "coin_pack", owner, 20, undefined, undefined, 200)));
    await db.fulfillPurchase(session, `${event}_retry`, "coin_pack", owner, 20, undefined, undefined, 200);
    assert.equal((await db.getUserById(owner))!.coins, 21);
    const [purchases] = await sql.execute("SELECT COUNT(*) AS n FROM purchases WHERE stripeSessionId=? AND status='succeeded'", [session]); assert.equal(Number((purchases as any[])[0].n), 1);
    const [rewards] = await sql.execute("SELECT COUNT(*) AS n FROM coinTransactions WHERE userId=? AND kind='purchase'", [owner]); assert.equal(Number((rewards as any[])[0].n), 1);
  });
  await test("Paper Desk stores underline/highlight separately and rejects another user", async () => {
    const paper = await db.savePaper(a, { source: "arxiv", externalId: `${prefix}_paper`, title: "Synthetic paper", authors: "Fixture author", abstract: "Method and evidence in an abstract.", year: 2026, url: "https://arxiv.org/", pdfUrl: null }); paperId = paper.id;
    await db.saveResearchNote(a, paperId, "Private source notes"); const id = await db.addPaperAnnotation(a, paperId, { quote: "Method", color: "yellow", style: "underline" }); await db.addPaperAnnotation(a, paperId, { quote: "evidence", color: "green" });
    assert.deepEqual(new Set((await db.listPaperAnnotations(a, paperId)).map(item => item.style)), new Set(["underline", "highlight"])); await assert.rejects(db.addPaperAnnotation(c, paperId, { quote: "Method", color: "yellow" })); await assert.rejects(db.deletePaperAnnotation(c, id)); await assert.rejects(db.saveResearchNote(c, paperId, "Forbidden")); assert.equal(await db.getResearchNote(c, paperId), undefined);
  });
  await test("reversible moderation hides from readers without deleting author research", async () => {
    await setArticleVisibility(articleId, true, "Synthetic safety review requires author clarification."); assert.equal(await db.getArticleById(articleId, b), undefined); assert.ok(await db.getArticleById(articleId, a)); assert.ok(!(await db.listPublishedArticles(b)).some(item => item.id === articleId)); await assert.rejects(db.publishArticle(a, { ...content(), id: articleId, clientDraftId: undefined }));
    await setArticleVisibility(articleId, false, "Synthetic clarification is complete and visible again."); assert.ok(await db.getArticleById(articleId, b));
  });
  await test("human focus and feedback decisions notify transactionally and respect preferences/no-contact", async () => {
    const owner = await fixture("notify_owner", { coins: 2 }); const reviewer = await fixture("notify_peer");
    const input = content(); const publication = await db.publishArticle(owner, input);
    await db.updateProfile(reviewer, { focus: "Synthetic focus", focusValidated: false });
    await db.reviewFocus(reviewer, true, "Private synthetic focus reasoning"); await db.reviewFocus(reviewer, true, "Private synthetic focus reasoning");
    let notes = await db.listNotifications(reviewer); assert.equal(notes.filter(item => item.type === "focus_review").length, 1); assert.ok(notes.every(item => !item.body.includes("Private synthetic")));
    const feedback = await db.addPendingFeedback(reviewer, publication.articleId, "Synthetic notification feedback.", "pending");
    await db.reviewPendingFeedback(feedback.id, "approved", "Private synthetic feedback reasoning"); await db.reviewPendingFeedback(feedback.id, "approved", "Duplicate");
    assert.equal((await db.listNotifications(reviewer)).filter(item => item.type === "feedback_review").length, 1);
    assert.equal((await db.listNotifications(owner)).filter(item => item.type === "feedback").length, 1);
    await db.updateProfile(reviewer, { notificationsEnabled: false }); await db.reviewFocus(reviewer, false, "Disabled student decision");
    const pending = await db.addPendingFeedback(reviewer, publication.articleId, "Synthetic blocked decision notification.", "pending"); await db.blockUser(owner, reviewer);
    await db.reviewPendingFeedback(pending.id, "approved", "Private synthetic blocked decision");
    assert.equal((await db.listNotifications(reviewer)).length, 2); assert.equal((await db.listNotifications(owner)).length, 1);
  });
  await test("visibility notifications honor opted-out and retired authors without recreating private rows", async () => {
    const owner = await fixture("notify_visible", { coins: 1 }); const publication = await db.publishArticle(owner, content());
    await db.updateProfile(owner, { notificationsEnabled: false });
    await Promise.all(Array.from({ length: 4 }, () => setArticleVisibility(publication.articleId, true, "Synthetic visibility explanation."))); assert.equal((await db.listNotifications(owner)).length, 0);
    await db.updateProfile(owner, { notificationsEnabled: true }); await setArticleVisibility(publication.articleId, false, "Private synthetic visibility reasoning");
    const notifications = await db.listNotifications(owner); assert.equal(notifications.length, 1); assert.ok(!notifications[0].body.includes("Private synthetic"));
    await db.deleteAccount(owner); await Promise.all([setArticleVisibility(publication.articleId, true, "Retained publication safety decision"), db.deleteAccount(owner)]);
    assert.equal((await db.listNotifications(owner)).length, 0); assert.equal((await db.getUserById(owner))!.email, null);
  });
  await test("partnership retries create one request and one two-person team", async () => {
    const results = await Promise.allSettled([db.requestPartnership(b, a, articleId), db.requestPartnership(b, a, articleId)]); assert.equal(results.filter(result => result.status === "fulfilled").length, 1); const request = (results.find(result => result.status === "fulfilled") as PromiseFulfilledResult<{ id: number }>).value;
    const accepts = await Promise.allSettled([db.acceptPartnership(a, request.id), db.acceptPartnership(a, request.id)]); assert.equal(accepts.filter(result => result.status === "fulfilled").length, 1); teamId = (accepts.find(result => result.status === "fulfilled") as PromiseFulfilledResult<{ teamId: number }>).value.teamId;
    assert.equal((await db.getTeamConsentStatus(b, teamId)).memberCount, 2); await assert.rejects(db.listTeamMessages(teamId, c));
  });
  await test("team history uses public projections and all-writer consent", async () => {
    await db.addTeamConciergeTurn(teamId, a, "Synthetic question", "Synthetic answer, not a provider test"); await db.addTeamConciergeTurn(teamId, b, "Another synthetic question", "Another synthetic answer"); const messages = await db.listTeamMessages(teamId, b);
    assert.ok(messages.length >= 4); assert.ok(messages.every(item => !("email" in item.user) && !("passwordHash" in item.user) && !("openId" in item.user))); await db.setAiProcessingConsent(a, false); await assert.rejects(db.assertTeamAccess(b, teamId, { requireConsent: true })); await db.setAiProcessingConsent(a, true);
  });
  await test("free partnerships stop at three including pending requests", async () => {
    const free = await fixture("free", { tier: "free", credits: 0 }); const peers = await Promise.all(["p1", "p2", "p3", "p4"].map(label => fixture(label)));
    for (const peer of peers.slice(0, 3)) await db.requestPartnership(free, peer); await assert.rejects(db.requestPartnership(free, peers[3])); assert.equal((await db.partnershipUsage(free)).pending, 3); await assert.rejects(db.consumeAiCredit(free));
  });
  await test("exports are uncapped, correctly labeled and contain only own contributions", async () => {
    for (let index = 0; index < 35; index++) await sql.execute("INSERT INTO coinTransactions (userId,amount,kind,description) VALUES (?,1,'fixture','Synthetic export row')", [a]);
    const exported = await db.exportProfile(a); assert.ok(exported.transactions.length > 30); assert.ok(exported.savedPapers.some(item => item.id === paperId)); assert.ok(exported.annotations.length >= 2); assert.ok(exported.notes.length); assert.equal(exported.feedback.length, 0); assert.ok(exported.sharedConcierge.every(item => item.userId === a)); assert.ok(!("passwordHash" in exported.profile)); assert.ok(!("stripeCustomerId" in exported.profile));
  });
  await test("optional metrics never persist research content or opted-out events", async () => {
    await db.recordEvent(a, "draft_saved"); await assert.rejects(db.recordEvent(a, "draft_saved", { body: "private research" })); const before = await db.getActivationMetrics(1); await db.updateProfile(a, { betaMetricsConsent: true }); await db.recordEvent(a, "draft_saved"); const after = await db.getActivationMetrics(1); assert.equal(after.events.find(item => item.name === "draft_saved")!.count, before.events.find(item => item.name === "draft_saved")!.count + 1);
  });
  await test("blocked users cannot exchange requests, feedback or shared history", async () => {
    await db.blockUser(a, b); await assert.rejects(db.assertNotBlocked(b, a)); await assert.rejects(db.listTeamMessages(teamId, b)); await assert.rejects(db.requestPartnership(b, a)); await assert.rejects(db.addPendingFeedback(b, articleId, "A blocked user must not contact this author", "pending")); await sql.execute("DELETE FROM blockedUsers WHERE blockerId=? AND blockedId=?", [a, b]);
  });
  await test("retirement preserves teammate work, publications and consumed invite bindings", async () => {
    const version = (await db.getUserById(a))!.sessionVersion; await db.deleteAccount(a); const retired = (await db.getUserById(a))!; assert.equal(retired.email, null); assert.equal(retired.passwordHash, null); assert.equal(retired.sessionVersion, version + 1); assert.equal(retired.aiCredits, 0); assert.equal((await db.listSavedPapers(a)).length, 0); assert.equal((await db.listUserDrafts(a)).length, 0);
    assert.ok(await db.getArticleById(articleId, b)); assert.ok(await db.isTeamMember(b, teamId)); assert.equal(await db.isTeamMember(a, teamId), false); assert.ok((await db.listTeamMessages(teamId, b)).some(item => item.user.name === "Deleted student")); await assert.rejects(db.assertTeamAccess(b, teamId, { requireConsent: true })); await assert.rejects(db.saveDraft(a, content()));
    await db.deleteAccount(admitted); const [invites] = await sql.execute("SELECT usedBy,usedAt FROM betaInvites WHERE usedBy=?", [admitted]); assert.equal((invites as any[]).length, 1); assert.ok((invites as any[])[0].usedAt);
  });
  await test("late AI refund cannot resurrect a retired balance", async () => { await db.refundAiCredit(a); assert.equal((await db.getUserById(a))!.aiCredits, 0); });
  await test("late retired tokens, blocker and report never recreate private rows", async () => {
    const owner = await fixture("late_private"); await sql.execute("UPDATE users SET emailVerifiedAt=NULL WHERE id=?", [owner]); const captured = (await db.getUserById(owner))!; assert.ok(captured.email); await db.deleteAccount(owner);
    await assert.rejects(db.createPasswordResetToken(owner, hash(`${prefix}_late_reset`), future), /USER_NOT_FOUND/);
    await assert.rejects(db.createEmailVerificationToken(owner, hash(`${prefix}_late_verify`), future), /USER_NOT_FOUND/);
    await assert.rejects(db.submitBetaFeedback(owner, { task: "save", blocker: "Private late blocker", severity: "high", followUp: false }), /USER_NOT_FOUND/);
    await assert.rejects(db.createReport(owner, { targetType: "article", targetId: articleId, reason: "other", details: "Private late report" }), /USER_NOT_FOUND/);
    for (const [table, column] of [["passwordResetTokens", "userId"], ["emailVerificationTokens", "userId"], ["betaFeedback", "userId"], ["moderationReports", "reporterId"]]) {
      const [rows] = await sql.execute(`SELECT COUNT(*) AS n FROM \`${table}\` WHERE \`${column}\`=?`, [owner]); assert.equal(Number((rows as any[])[0].n), 0);
    }
  });
  await test("late paid fulfillment preserves accounting but cannot resurrect identity or entitlements", async () => {
    await db.fulfillPurchase(`${prefix}_late_session`, `${prefix}_late_event`, "premium", a, 0, "synthetic-subscription", "synthetic-customer", 100, "supernova", 300); const retired = (await db.getUserById(a))!; assert.equal(retired.premium, false); assert.equal(retired.coins, 0); assert.equal(retired.aiCredits, 0); assert.equal(retired.stripeCustomerId, null);
  });
} finally {
  await sql.end(); const connection = await db.getDb() as unknown as { $client?: { end: () => Promise<void> } }; await connection?.$client?.end();
}
console.log(JSON.stringify({ total: outcomes.length, passed: outcomes.filter(item => item.passed).length, failures: outcomes.filter(item => !item.passed) }, null, 2));
if (outcomes.some(item => !item.passed)) process.exitCode = 1;
