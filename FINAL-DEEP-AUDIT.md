# SKY Studio final deep audit

**Date:** 8 December 2026

**Application:** SKY Studio, actual repaired workspace

**Disposition:** Local implementation and regression verification completed. Public release is not authorized by this audit. Live-provider and production-capacity certification remain incomplete.

## Executive result

Twelve independent feature reviews produced 127 source findings, deduplicated into **116 repair-queue items**: 3 P0, 39 P1, 66 P2 and 8 P3. These are grouped source/mock-confirmed mechanisms, not 116 observed production incidents. Repairs were prepared separately, merged against an immutable baseline, checked at their interfaces, and transferred as **79 intended application/test/configuration paths**. Assets, environment files, dependencies, migration files and unrelated work were not copied. A later correction made one standalone regression runner compatible with the project's pinned TypeScript version.

The final actual-workspace automatic suite passed **1,010 tests in 47 files**. All four standalone regression runners also passed. The responsive browser matrix completed 429 checks with zero runtime errors and zero axe violation categories. Its two failed checks were harness timing/scope issues, not established application defects; the corrected focused replay passed **13/13**, including an actual intercepted null-auth response that retained the dirty Composer. Contrast, Paper Desk and quota-recovery browser suites passed separately.

The original browser baseline's two genuine defects—Notifications not dismissing with Escape and all-session sign-out lacking visible failure feedback—passed after repair. No unresolved application assertion remains in the final executed checks. This is **not** a claim that all 116 items are unconditionally closed, every possible button/input interleaving is proven, or every future bug has been eliminated. Provider-backed reconciliation, financial policy, live SQL behavior and release gates below remain open.

## Exact final evidence

Counts describe separate, sometimes overlapping executions. They must not be added as a unique test total.

| Check | Observed result | Evidence |
|---|---|---|
| Actual workspace `pnpm test:audit`, automatic Vitest collection | 1,010 passed; 0 failed; 47 files passed | [Final complete regression log](/home/ubuntu/sky-audit-20261208/final-actual-audit-regressions-green.log) |
| Standalone real-source database runner | 55/55 passed | Same complete regression log |
| Standalone billing runner | 48/48 passed; none skipped | Same complete regression log |
| Standalone authentication runner | 29/29 passed | Same complete regression log |
| Standalone Composer runner | 29/29 passed | Same complete regression log |
| Actual workspace TypeScript | Exit 0; no diagnostics | [Typecheck log](/home/ubuntu/sky-audit-20261208/final-actual-typecheck.log) |
| Actual workspace production build | Exit 0 | [Build log](/home/ubuntu/sky-audit-20261208/final-actual-build.log) |
| Drizzle snapshot consistency | Passed using a dummy loopback DSN; no database connection or migration | [Consistency log](/home/ubuntu/sky-audit-20261208/final-actual-drizzle.log) |
| Git whitespace validation | Passed | Final workspace `git diff --check` |
| Broad browser matrix | 427 successful checks out of 429; two harness issues subsequently corrected; 47 axe scans with zero violation categories; zero runtime errors | [Original final-matrix results](/home/ubuntu/sky-audit-20261208/browser-final/results.json) |
| Corrected focused browser replay | 13/13 passed; 4 axe scans with zero violation categories; zero runtime errors | [Focused replay results](/home/ubuntu/sky-audit-20261208/browser-final-focused-v2/results.json) |
| Contrast/dialog/tour/icon browser suite | 91/91 passed | [Contrast log](/home/ubuntu/sky-audit-20261208/contrast-final.log) |
| Corrected Paper Desk browser suite | 14/14 passed; zero runtime errors | [Paper Desk results](/home/ubuntu/sky-audit-20261208/paperdesk-browser-final/results.json) |
| Quota/recovery browser suite | 10/10 passed; zero runtime errors | [Quota results](/home/ubuntu/sky-audit-20261208/quota-browser-final/results.json) |
| Read-only HTTP connectivity sample | 200/200 completed at concurrency 20; zero failures; 20 throttled responses honored Retry-After | [Connectivity log](/home/ubuntu/sky-audit-20261208/load-smoke-final.log) |
| Health / readiness | HTTP 200 healthy / HTTP 503 degraded, both no-store | [Fresh observations](/home/ubuntu/sky-audit-20261208/final-health-readiness-observations.json) |
| Route manifest | HTTP 200 valid JSON, 16 declared routes | [Served manifest](/home/ubuntu/sky-audit-20261208/final-route-manifest.json) |

The 503 readiness responses are expected launch-gate observations, not successes of Qwen/email/payment services. The connectivity sample sent 220 HTTP requests including retries: 100 health responses at 200, 100 readiness responses at 503 and 20 rate-limit responses at 429. It is not a benchmark for thousands of users.

## Coverage and safety

The browser matrix covered 17 public/authentication/legal/utility/owner/admin route entries and nine Studio views at **375, 768, 1280 and 1920 pixels**, in light and dark modes. It inventoried visible controls and checked rendering, overflow, navigation, feed search/focus/sort, keyboard article activation, notifications, dialog focus/Escape/restoration, signup/reset fields, purchase status and session-expiry recovery. The focused suites added contrast, welcome-guide/dialog behavior and detailed annotation/note/quota recovery cases.

All browser APIs were intercepted. Browser mutations received synthetic success/error/uncertain-response fixtures rather than reaching the application backend. Only permitted loopback static GET requests were forwarded; external requests, real API forwarding, non-GET forwarding and WebSockets were blocked. The browser result ledgers record **zero forwarded real APIs, mutations or external requests**. The separate health/readiness sample was deliberately read-only; readiness performs bounded health observations, not inference.

Automatic tests kept the host `DATABASE_URL` empty. Legacy configured-database controls ran unchanged function bodies inside a test-only VM with mocked drivers and synthetic VM-local configuration, not a live connection. Real-source loaders are relative to the application, not private repair copies. No shared database test writes, account closures, real emails, payments, Qwen prompts, invite changes, DDL or migrations were performed.

## Repairs by feature area

### Research authoring, publication and feedback

Dirty state now includes abstract, tags and deliberately cleared saved fields, rather than relying only on title/body. Manual save, autosave and navigation protection use the actual editable baseline. Recoverable operation state and numeric draft acknowledgments are preserved. Older asynchronous feedback success no longer erases newer unsent feedback text.

Draft save guards acquire a revision only when fresh persisted content matches the local baseline. A final interface review additionally reproduced **A final save/read → B newer save → A stale publish**. The acquired revision now reaches publication, and the database compares it under existing locks **before debit or write**. The route returns typed `DRAFT_CONFLICT`; both local drafts and B's current saved research survive. Already-published owned acknowledgments retain precedence and cannot debit again. Composer now selects the first row of the server's authoritative timestamp/ID ordering, not a potentially different maximum ID.

Author Markdown export is reachable, self-feedback is not offered, stale reader/error states have appropriate navigation, and publication acknowledgment/ownership/focus checks remain enforced. Legacy callers that omit a revision token intentionally retain compatibility; this is not universal version protection.

### Discovery and paged content

Feed, owner publication shelf, feedback and owner report pages use bounded paged contracts. Visibility, bilateral blocking, literal search, exact focus and global ordering are applied before pagination. Feedback includes exact visible totals. Continuation/error/retry controls preserve loaded work without labeling a failed request as a genuinely empty collection. Offset paging remains stable ordered paging, not a concurrent snapshot cursor.

### Paper Desk and research sources

Highlight/underline rendering retains yellow/green semantics, Unicode reconstruction, sigma folding, overlap handling and surrogate-safe selection. Delayed save/delete/restore, note conflicts and source switches preserve newer local drafts and operation identities. Stale tutor/citation/speech completions cannot silently update a different selection. Research source parsing and trusted arXiv links were repaired; partial source warnings remain truthful and all-source failure is not an empty success.

The corrected original 14-case Paper Desk harness also passed against the unchanged baseline, proving its two earlier timeouts came from obsolete retry-button steps. The harness now follows fresh-mark review and explicit retry controls; those corrections were not misreported as new application fixes. The operation ledger is still unapplied—see launch limits.

### Authentication, sessions, privacy and profile

Storage/service failures are distinguished from genuine anonymous or revoked sessions. Verification recovery retains the same token for transient failures and gives appropriate resend guidance for terminal expiry. Committed signup recovery does not recreate accounts or recycle invitations. Normal duplicate/unique-race signup acknowledgments are generic; passwordless resend remains available. Total constant-time enumeration resistance is not claimed.

Home retains mounted Composer/Paper Desk/Teams work when an established session becomes null/error, visibly announces recovery and pauses private mutations. Dirty account switches require an explicit discard decision. The real QueryClient boundary rechecks identity/generation immediately before dispatch and evicts private/viewer/tester/team/owner caches, including active observers. It cannot unsend requests already dispatched.

A further regression repaired never-authenticated/code-only owner recovery: a transient app-auth lookup outage followed by actual successful null may release that anonymous outage latch, while an established account's expiry stays blocked. Owner status alone does not authorize app-private operations. Profile submits only dirty fields so unrelated saves cannot restore withdrawn consent. Fresh-export failure no longer downloads a normal-looking obsolete backup; missing owner-scoped export collections were included.

### Partnerships and teams

Pending request/cancel/block state and cache invalidation are joined. Leaving removes only the departing membership and preserves teammates' contributions and historical room/messages. A later partnership creates a new room, not historical-content reuse. Exactly two current consenting members are required before debit, queued inference, after response and final persistence; a surviving authorized one-member historical room is read-only.

Inference uses bounded chronological history separate from full display/export history. Team rows retain attributed sender IDs for both roles for consent/no-contact checks; only role/content reaches Qwen. Team drafts remain separated in tab memory, and global navigation guards respect them. Full reload/process exit still loses intentionally nondurable local drafts.

### Owner, moderation and payment administration

Explicit owner lock clears the separate owner cookie and private owner caches; ordinary logout clears both cookies only after confirmed session revocation. Focus review uses the exact displayed focus/routing-note snapshot under lock. Missing/no-op decisions remain truthful and retain rationale rather than pretending success. Active and closed report pages are separate. Infrastructure failures do not fabricate zero metrics or empty financial history, and cached private admin data is hidden on errors.

### Billing, allowance and refunds

Checkout refreshes authoritative billing bindings and reserves a scoped durable attempt before provider dispatch. The same returned key is used for adapter and pending persistence, including webhook-before-final-write recovery. Current subscriptions use management rather than duplicate recurring checkout; beta-only access stays eligible. Complete known sessions may be reused; ambiguous rows stay reserved and stale unknown sessions fail safely for reconciliation.

Home uses account/product/donation-amount scopes. **Every ID-less, invalid, unmatched or ambiguous return retains the attempt**; product/amount hints and latest-tab navigation are not exact ownership proof. Cleanup requires a unique recorded current-account provider session. This supersedes the earlier integration handoff's cancellation-hint cleanup claim. Portal returns remain distinct, and no URL flag grants coins, access or credits.

Signed settlement/catalog/currency/customer checks, atomic event/financial changes, funded-period replay guards, cancellation tombstones and UTC month-end clamping were repaired. Stripe-bound accounts do not receive an unfunded lazy refill. A positive eligible allowance reset permits only a server evaluation attempt, not a client credit grant. Safe self projection exposes `hasBillingSubscription` without provider IDs.

Full and partial confirmed refunds are explicitly displayed with refunded USD amounts rather than raw cancelled/succeeded status. Existing refunded-status markers are projected owner-safely. Spent-coin, donor/access clawback and grace policy were not invented or changed.

### Qwen, transport and public business UI

Qwen remains the only inference route, with no Hugging Face, Manus-model or stock-answer fallback. Complete bounded turns and prompt/response limits are preserved. Actual credit-return outcomes are joined end-to-end through three strict whole-message tokens; prose or embedded/legacy markers cannot falsely promise a refund.

Transport centrally sanitizes unknown SQL/provider errors, removes public stacks, applies case/boundary-safe no-store headers, rejects oversized batches, matches the client ten-item batch bound and applies weighted/in-flight admission. API MIME/404 responses remain JSON, and application expiry uses `/auth`, not unusable Manus OAuth. These are process-local safeguards, not distributed capacity proof.

Business signup/eligibility/registration, form validation, account-scoped confirmation, mobile/FAQ navigation and strict readiness rendering were repaired without changing events, pricing, policy intent or the page tree.

## Integration and harness transparency

The first merged test run was 718 passed / 76 failed plus an unhandled error. Old dependency mocks and semantic assumptions were reconciled without removing negative ownership, consent, no-debit, no-write, dirty-work or privacy controls. Shared test discovery was added while retaining empty host database configuration. Final-interface review found the publication race, late acknowledged replacement checkout return and code-only owner outage gaps; targeted red tests preceded their repairs.

The final broad browser run had two harness failures: a synchronous count before a paged query completed, and a session probe referencing an out-of-scope fixture. After correcting those, the first focused replay exposed that its synthetic visibility event did not bubble to React Query's window listener, so it had never delivered null auth. The final focused replay corrected event propagation, required evidence of the actual synthetic null-auth query and passed with unchanged draft text and the recovery notice. Original failed evidence remains preserved.

The durable audit command initially found an auth-runner portability error: `--ignoreConfig` exists in the global TypeScript 6 CLI but not the pinned project TypeScript 5.9.3. Removing that unnecessary flag from an explicit-file temporary-directory compile repaired the runner. The entire `pnpm test:audit` command then passed. No application compiler options or behavioral assertions were weakened. The staging-only Drizzle command lacked its copied configuration; the actual workspace consistency command subsequently passed with the real configuration and dummy DSN.

For provenance and detailed reproduction records, see the [deduplicated finding inventory](/home/ubuntu/sky-audit-20261208/combined-findings.md), [final interface review](/home/ubuntu/sky-audit-20261208/final-integration-review.md), [publication race repair](/home/ubuntu/sky-audit-20261208/publication-cas-final-report.md), [return/owner recovery repair](/home/ubuntu/sky-audit-20261208/return-owner-final-report.md) and [verified transfer receipt](/home/ubuntu/sky-audit-20261208/applied-source-manifest.json). Earlier handoffs describe intermediate states, not the final release disposition.

## Preservation and remaining gates

The cloud photograph, butler-hand-and-cloud logo, SKY identity/beta indicator, Colin Hui watermark, routes, four-person About placeholders, timeline, Luma RSVP, USD catalog/prices, plan limits, 13+ admission, invitation bindings and Qwen-only intent remain. Compared with the baseline, assets, migration/journal files, lockfile, TypeScript configuration, shared limits/constants and main CSS were unchanged. No GitHub Pages update or public deployment was performed.

The following remain open and must not be inferred from green local tests:

1. **Qwen service/model:** readiness still reports no configured endpoint or model, no observed completion and no verified artifact provenance. Earlier investigation found a Qwen3 4B guide-instruction Modelfile, not actual fine-tuned weights or a running model. A reachable Qwen service and model evidence are still required; free/unlimited operation is not promised.
2. **Email and payments:** readiness reports email configuration/inbox verification incomplete and Stripe test mode configured but its actual flow unverified. Real verification/reset inbox delivery, Stripe API-version fixtures, webhook/provider recovery and portal configuration require operator evidence.
3. **Checkout and refund operations:** stale/abandoned/closed attempts require provider-backed reconciliation, including cancellation without exact return correlation. Competing independently paid subscriptions, legacy unlinked and renewal refunds, authoritative initial paid-through/grace, spent-coin and donor/entitlement refund effects remain unresolved policy/operational work. No negative balances or guessed clawback were introduced.
4. **Annotation ledger:** migration 0019 and its separate Drizzle journal authorization remain pending. No table or journal entry was applied in this audit. Fresh mark-list review reduces risk but cannot guarantee duplicate-free fallback retries after late commits. Exact-content note/focus snapshots cannot detect all ABA changes or protect older clients universally.
5. **SQL, capacity and real devices:** serialized mocks do not certify actual TiDB isolation, deadlocks, plans, collation or multi-process races. Read-only health traffic does not certify thousands of users or Qwen concurrency. Native iPhone/Safari/embedded cookies, cross-tab delivery, screen readers, unload/clipboard/speech/download behavior and field performance need further empirical evidence.
6. **Release/security/legal:** provider-backed restore drill, operational support/moderation and qualified student/privacy/legal review remain unverified. Worldwide is intended scope; beta retains 13+ admission and all-age access remains a longer-term reviewed goal. Historical public invite exposure remains unchanged as instructed; current-code cleanup does not invalidate leaked codes. Public release requires separate approval.

## Repeatable commands and checkpoint

`pnpm test:audit` now runs the full automatic suite and all four standalone runners with the shared database disconnected. `pnpm check`, `pnpm build` and `pnpm test:contrast` remain available. Drizzle consistency is check-only; do not substitute `db:push` or `db:migrate` for testing.

Manus confirmed the unpublished implementation checkpoint **`2101b000dfc2f7fa151ab9d12fc5ba83a9db15a2`** on canonical main. Auto-publish was explicitly verified disabled immediately before the push. This documentation receipt is saved in a subsequent documentation-only checkpoint; its final SHA is provided in the task handoff and Version history. No GitHub remote or public deployment was updated. A saved checkpoint is not a published update.
