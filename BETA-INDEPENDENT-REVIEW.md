# SKY Studio — independent beta implementation review

**Verdict: Request Changes before beta acceptance; no publication.** The sprint completes the existing student research loop while preserving SKY identity, prices, allowances and user data. The implementation substantially meets that intent, but the concrete internal defects below remain. Saving an explicitly unpublished checkpoint is separate from accepting the implementation or approving release.

## Scope and evidence

Read-only integrated source review of dirty `main`, against `plan.md:5–15`, `TODO.md:80–95` and standing requirements `TODO.md:47–56`. Reviewed database/router/auth/AI/readiness connections, Composer/DraftSession, Paper Desk, Teams, Home, owner queues, status/legal changes and relevant new tests. No tests, browser, MCP, providers, database operations, commits or pushes were run. Only this requested report was added to the repository.

Parent-supplied—not independently rerun—evidence is the latest **243/243 mocked tests**, passing TypeScript and **20/20 isolated MariaDB integration checks**, with migration head 17 and all 25 expected invite hashes present, one consumed binding unchanged. The integration script explicitly restricts its DSN before importing database helpers (`scripts/beta-integration.mts:4–10`). Source migrations 15–17 add columns/indexes without deleting user data; this review does not independently certify the shared database or provider state.

## Prioritized internal findings

### 1. P1 — Lost publication acknowledgement cannot be recovered by the actual client

**Files:** `client/src/lib/draftSession.ts:42–54`; `server/db.ts:315–316, 338–339`; `client/src/components/ComposerWorkspace.tsx:73–75`.

The server's publication retry is correctly idempotent. However, every client publication attempt first calls `persist`. If the server commits publication but its response is lost, the client clears `publishTask` and offers a safe retry. That retry calls `saveDraft`, which correctly rejects `ARTICLE_ALREADY_PUBLISHED`; it never reaches the idempotent publication endpoint. The UI can indefinitely claim publication was unconfirmed and the draft remains recoverable even though the article is already public.

**Fix:** retain the final saved snapshot/identity and distinguish an unconfirmed publication from an unsaved draft; retry/reconcile the publication itself without first editing a possibly published article. Do not weaken the server's published-to-draft guard. Add a client test where publication commits then rejects its acknowledgement and subsequent saves reject as published. Existing `draftSession.test.ts:16–25` tests failed **save**, not this case.

### 2. P1 — A previous editor's publication completion can discard a new draft

**Files:** `client/src/components/ComposerWorkspace.tsx:42, 67–75`; `client/src/pages/Home.tsx:130`.

Autosave callbacks check `alive`, but successful publication unconditionally calls `onDirtyChange(false)` and `onDone()`. Navigation and “Start a separate new draft” allow the user to confirm leaving while publication is pending. If they start editing another draft before the old publication completes, the old callback clears the new draft selection and switches directly to the feed, bypassing the new editor's unsaved-navigation guard.

**Fix:** scope publication completion to the still-mounted editor/session (and current editor epoch), while allowing cache invalidation independently. Guard error/status callbacks as well. Exercise delayed publication → confirm leaving/start a new draft → type new content → old completion; the new editor must remain intact.

### 3. P1 — Queued inference can send content after consent withdrawal or a block

**Files:** `server/routers.ts:64–69, 84–86, 107–110, 124–127, 143–149`; `server/ai.ts:177–196, 313–335`; `server/db.ts:439, 646–655`.

Initial checks correctly include the article author and current/historical team writers. But `callQwen` can wait in its queue after those checks; after acquiring a slot it immediately sends the previously assembled payload without revalidating active-account state, consent or no-contact status. A writer can withdraw consent, a member can retire, or a participant can block the sender while the request is queued, yet their history/article is subsequently transmitted. Team/personal append guards run **after** inference and cannot undo disclosure.

**Fix:** add a narrowly scoped pre-dispatch authorization/consent recheck after queue acquisition and immediately before external `fetch`, covering the represented participants and active sender; reject/refund denied reservations without calling Qwen. Do not hold a database transaction open across inference. Add a queued-request test that withdraws consent/blocks before releasing the occupied slot.

### 4. P2 — The UI does not recognize the server's real block error

**Files:** `server/db.ts:130–132, 640`; `client/src/pages/Teams.tsx:30–48, 432–455, 530–557`; `server/shared-ui-beta.test.ts:223–228`.

The database returns `NO_CONTACT_RESTRICTED`, but the Teams restriction/error helpers only recognize different block codes. On a refetch denied by an actual block, cached conversation text is still rendered as “last authorized saved history,” and the explanatory no-contact state is not shown. Sending is indirectly disabled by missing consent data, but the explicit restricted-history behavior is broken. The passing UI test supplies `TEAM_CONTACT_BLOCKED`, which the backend does not emit.

**Fix:** recognize `NO_CONTACT_RESTRICTED` consistently in both helpers and test with the actual backend code plus previously cached messages. Keep history hidden on authorization denial, while retaining it for ordinary transport failures.

### 5. P2 — Accepted draft lengths exceed durable SQL storage

**Files:** `server/routers.ts:22, 25`; `client/src/components/ComposerWorkspace.tsx:88–89`; `drizzle/schema.ts:56, 240`; `server/db.ts:325–326, 343–347`.

The editor/API advertise and accept 100,000 body characters, but both article and revision bodies remain MySQL `TEXT`, whose byte capacity is smaller than that accepted range. Large valid drafts—especially UTF-8 text—fail their transaction instead of being saved. Changing only the article column would still leave revision insertion failing. This mismatch predates parts of this sprint, but contradicts the new recoverable-draft contract and displayed limit.

**Fix:** align both durable body columns with the approved character allowance through a reviewed, data-preserving migration, or obtain approval for a lower truthful byte-aware limit. Add isolated SQL boundary coverage for accepted ASCII and multibyte bodies; existing integration draft fixtures are short.

### 6. P2 — Feedback submission retries can duplicate feedback and rewards

**Files:** `client/src/pages/Home.tsx:72`; `server/routers.ts:60–70`; `server/db.ts:362–363, 378, 395–401`; `drizzle/schema.ts:73–87`.

Human decisions reward a given feedback row exactly once, which is correct. Submission itself has no stable attempt identity or duplicate guard: after a lost response, retrying the same comment creates another row. AI-approved duplicates each receive three coins; duplicate pending rows can each later receive a human reward. Per-row `rewardedAt` does not protect the original user operation.

**Fix:** retain a submission identity across retries and enforce it transactionally per author; an identical retry should return the original status/result rather than create another rewarded item. Cover both automatic and manual-review submission retries, not only repeated decisions on one existing row.

### 7. P2 — Some late writes recreate data after account retirement

**Files:** `server/db.ts:64–70, 162–169, 116, 267–298`; `server/emailAuth.ts:152–156, 192–196`.

Retirement correctly blocks drafts, source work, personal/team turns, balances and fulfillment. However, reset-token creation checks only that a user row exists, and verification-token creation checks existence/unverified status—not that the tombstone is active. A reset/resend request that fetched a live account before retirement can insert a fresh token afterward and send to the old address. `submitBetaFeedback` likewise inserts directly using an already-authenticated context, allowing a delayed request to recreate the private blocker text retirement just deleted. These do not restore login, but breach the promised removal/late-write boundary.

**Fix:** use the same active-user lock/check as the protected durable writers before token/blocker insertion. Add retirement-between-lookup-and-write coverage. Retain confirmed financial history deliberately; it is not equivalent to recreating private tokens or blocker text.

### 8. P2 — A late annotation result can make Undo delete a different paper's mark

**Files:** `client/src/pages/ResearchDesk.tsx:31, 40, 47, 57`.

Opening paper B resets `lastAddedId`, but a pending mark-save callback from paper A subsequently sets it unconditionally. B's “Undo last saved mark” uses that bare ID with no paper check and can delete A's annotation. “Undo removal” already checks `paperId`; the save/undo path does not.

**Fix:** store `{id, paperId}` and apply completion/Undo only to the matching active paper, or retain per-paper undo state. Test save A → switch B → A completes → Undo on B; it must not delete A.

## Remaining bounded acceptance gaps

**Feedback/review notifications are not connected.** Production notification inserts currently occur only for partnership request/acceptance (`server/db.ts:585, 628`). The `notify` helper (`103–115`) has no production caller; feedback decisions (`386–405`) and focus decisions (`420–428`) do not create a signal. Thus the Profile/Settings feedback-notification wording (`Home.tsx:94, 97`) and beta notification requirement are not delivered for the new human-review loop. Wire preference-aware, active-account-safe decision notifications into the existing transactions; peer-related notifications must retain no-contact checks.

**Evidence copy needs final reconciliation.** `BETA-EXTERNAL-VERIFICATION.md:65` still says ten hashes are missing/pending provisioning. The parent reports provisioning is complete. Update that ledger from the actual QA evidence, without asking the owner to repeat provisioning or exposing invite values.

## What is working well

Explicit self/public allowlists avoid password/session/billing exposure (`server/db.ts:30–38, 645`). Draft ownership, stable client keys, conditional debit, revision/publication transactions and per-row human rewards are sound safeguards. Reset/verification consumption binds both token and user and uses locks/conditional updates. Invite signup remains unverified, preserves consumed bindings and does not auto-verify on mail failure. Historical team authors are included in consent/block checks. Owner APIs validate the separate owner session; review reasons and admission-phase confirmation are explicit. Manual focus/feedback fallbacks are honest, pending feedback earns no coins, and public usefulness scores are removed. USD prices, Wisp's zero AI allowance and two-person team creation remain faithful. `launchReady: false`, no alternate model, and draft legal/provider caveats are appropriate—not defects.

## Test-quality and release caveats

The DB mock globally serializes **every** transaction (`server/db-beta-mock.ts:293–308`), so its concurrent tests cannot independently prove real row-lock ordering, SQL isolation or driver behavior. The isolated MariaDB suite materially improves confidence for its covered paths, including retirement refunds/fulfillment, but primarily calls DB helpers; it does not connect actual HTTP authentication, React effects, lost acknowledgements or live provider operations. Static UI tests and source assertions do not exercise mounted navigation/callback races or certify keyboard/dialog behavior. Fix the focused cases above and rerun affected checks rather than repeat a broad page audit.

**External release blockers remain separate:** usable Resend key, verified sender and real verification/reset inbox evidence; configured/reachable/provenance-verified Qwen and measured capacity; Stripe ownership and approved test-mode flow evidence; responsible support/moderation contacts, intended ages/countries and qualified legal/privacy review; provider-backed restore evidence; and separate public-release approval. Passing mocks, local SQL and a checkpoint do not satisfy them. Preserve canonical Manus source control and auto-publish disabled; do not publish.

## Parent remediation record — 7 December 2026

The original Request Changes verdict above is retained as provenance; no new independent approval is asserted. The parent remediated all eight concrete findings and the notification/evidence gaps, then exercised the affected paths. Lost publication acknowledgement now retries a pinned publication without autosave; old-editor completion is mount-scoped; all five Qwen paths have post-queue authorization guards; Teams recognizes NO_CONTACT_RESTRICTED; migration0018 widens all three durable text columns; feedback retries reuse a server-derived submission identity and legacy rows; late retired token/blocker/report writes check an active locked user; and annotation/delete/undo completions stay paper-scoped. Review/moderation notifications are generic, transactional, preference-aware and no-contact/retirement-safe.

Final evidence is recorded in [BETA-QA-REPORT.md](BETA-QA-REPORT.md): TypeScript/build/migration/whitespace checks passed, 322 automated tests, 35 genuine isolated SQL checks and 22 fully synthetic mounted-browser checks passed. The reviewed additive migration0018 was separately applied to the managed database after local SQL success and a fresh head17 preflight; counts and all25 invite identities/one consumed binding remained unchanged. No shared fixtures, provider tests, charges, phase changes or publication were performed.

The owner subsequently confirmed retaining the existing 13+ beta admission, worldwide intended scope and all ages as a longer-term target subject to legal review, with colinbearrr@icloud.com for support. The admission decision is resolved; the signup checkbox and API requirement remain unchanged. These are recorded decisions, not legal/channel verification. Provider, restore, production-capacity, legal/moderation and separate release gates remain open. This remediation record is parent-authored, not an independent re-review.
