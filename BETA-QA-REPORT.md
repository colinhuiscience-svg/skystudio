# SKY Studio — beta essentials QA report

**7 December 2026 · Unpublished implementation · `launchReady: false`**

The beta-relevant implementation of the approved competitive plan is complete in code. This is not a certification that SKY can admit all ages worldwide, that its providers work, or that it supports thousands of concurrent users. Website publication and the beta/public account phase remain separate owner actions; neither was performed in this sprint.

## What was implemented

The research loop now supports custom focus with honest pending human review, private serialized draft saves and recoverable revisions, one-coin idempotent publication, constructive feedback with pending/appeal/human decisions, reliable source notes, persisted yellow highlights and underlines, and removal/undo. Owner queues cover focus, feedback, appeals, reports and beta blockers. Generic review notifications honor user preferences and relevant no-contact rules.

Draft publication now pins the final approved content. If its acknowledgement is lost, confirmation retries that same publication without autosaving a possibly published article. Editing and revision restoration are disabled while the outcome is uncertain; download remains available, and a zero remaining coin balance does not block confirmation. A late completion from an old editor can refresh caches but cannot clear or navigate a replacement draft. Paper Desk callbacks are paper-scoped; failed deletion does not create a restoration action, and tutor answers are discarded after their paper/quote/question context changes.

All new accounts, including invite accounts, require actual email verification. Mail failure does not grant admission. Signup, invite binding and token consumption are transactional; verified legacy users and consumed invite bindings are retained. Session revocation, active-account checks, safe profile/author projections, scoped uncapped exports and teammate-safe account retirement are implemented. Late reset/verification tokens, blockers, reports, credit refunds and payment delivery cannot recreate retired private identity or entitlements.

Qwen remains the only permitted model path, with no alternate-model fallback. All five model paths recheck active account, verification, session version, relevant consent and authorization after queue acquisition, immediately before dispatch. Feedback includes current author consent and visibility; tutor includes saved-paper ownership; team processing includes current and historical writers, blocks and sender plan. Denials do not become unauthorized manual writes, and reserved credits use their original safe refund context. No transaction stays open during inference.

SKY's cloud theme, butler-and-cloud logo, watermark, routes, About placeholders, event links, framework and USD catalog were preserved. Wisp still has zero AI credits; Nebula/Supernova and beta retain their existing allowances. Free team membership is not an unlimited shared-AI allowance. Optional categorical activation metrics remain separate from AI consent and from Manus hosting analytics.

## Final automated and mounted evidence

- **TypeScript:** `pnpm check` passed after final scoped formatting.
- **Automated regressions:** `pnpm test` passed **322/322 tests in 19 files**. This includes 71 database-mock tests, 33 router dispatch tests, 12 adapter dispatch-guard tests, 40 owner UI tests and six draft-session tests. The routine Vitest configuration forces `DATABASE_URL` empty so these tests cannot inherit the shared managed database.
- **Real isolated SQL:** `DATABASE_URL=mysql://root@127.0.0.1:13307/sky_beta_isolated pnpm exec tsx scripts/beta-integration.mts` passed **35/35 checks** on a disposable loopback-only MariaDB. The script rejects a wrong host, port or database before application imports or writes. This engine is now stopped.
- **Mounted browser:** `node /tmp/sky-beta-browser.cjs` passed **22/22 checks**, with zero runtime exceptions, zero forwarded real mutations, zero forwarded real API queries and zero forwarded external requests. It exercised the mounted app using synthetic tRPC responses, not real accounts/providers. There were 22 synthetic mutation requests and 113 synthetic query requests.
- **Production build:** `pnpm build` passed. Existing non-module `/api/platform/config.js` and large-bundle warnings remain; the main and Three.js bundles still need device/performance measurement. A successful build is not mobile-performance certification.
- **Migration consistency:** `pnpm exec drizzle-kit check` passed. Intended source formatting and `git diff --check` passed.
- **Read-only HTTP:** health returned a healthy core, readiness reported the managed database reachable and `launchReady: false`, and `/manus-routes.json` returned valid JSON with all **16 source routes**. Anonymous `auth.me` returned JSON null, not a fabricated user.
- **Bounded connectivity smoke:** the final 200-request run at concurrency 20 completed **200/200**, with zero failed requests: 100 health HTTP 200 responses and 100 truthful degraded-readiness HTTP 503 responses, in 3,022 ms. The script reports `capacityCertified: false`. It respects `Retry-After` within a finite budget rather than bypassing the real API limiter.

The first oversized burst encountered 22 explicit rate-limit failures; another intermediate run coincided with a source-watch restart and had refused connections. These were not represented as successful capacity tests. The default limiter is 180 requests per minute per canonical observed-IP bucket, with bounded state. Shared-IP/proxy behavior, multi-instance/global limits and production load remain capacity-review concerns. The final successful connectivity sample is not a thousands-user, database-throughput or Qwen benchmark.

The browser suite corrected earlier selector/timing assumptions and verified lost-publication response recovery, a new/existing replacement editor surviving a late publication, actual `NO_CONTACT_RESTRICTED` cached-history hiding, late annotation/delete safety, two reset password fields, explanatory-only anonymous Concierge, Help focus trapping/restoration and staged owner phase confirmation. No owner phase mutation was submitted. Expected injected API/resource errors were classified separately from runtime exceptions. The new tutor-context guard was checked in code, not certified by a separate mounted tutor race test.

## Independent findings and regression repairs

The independent read-only review originally returned **Request Changes**. Its original findings and source-line references remain preserved in [BETA-INDEPENDENT-REVIEW.md](BETA-INDEPENDENT-REVIEW.md); they were not overwritten with an invented independent approval.

All eight concrete findings were remediated: publication acknowledgement recovery; old-editor completion; queued consent/block disclosure; the real Teams block error; SQL text capacity; duplicate feedback submission/rewards; retired late private writes; and cross-paper annotation Undo. The additional review-notification and evidence-copy gaps were also repaired. The parent checked these changes with the focused regressions above; no second broad acceptance audit or independent sign-off is claimed.

Red-before-fix evidence was obtained for the actual failure patterns. Lost-publication acknowledgement failed the client regression before the pinning repair. Queued focus-consent withdrawal originally became a manual profile write instead of a denial. Expanded database regressions failed on late private writes, duplicate feedback and storage boundaries before repair. The real SQL suite also exposed retirement refund/payment defects earlier in the sprint. Green results exercise the repaired call paths, not merely renamed placeholder errors.

## Managed data preparation and preservation

Development and the older published version share the managed database. The following were real deployment preparation, not test fixtures:

1. Reviewed additive migrations 0015–0017 were applied after a fresh original-head and duplicate-email preflight. The missing ten original invite-hash identities were explicitly provisioned, giving **25 identities with one existing consumed binding preserved**.
2. Migration **0018_beta_integrity**, timestamp **1796645761993**, was first applied and tested only in the disposable SQL database. Its reviewed file SHA256 was `064a97aeb4d7cc0e1849bc7c38b90f425c38ee9e8e90445d58003bc155de96f2`.
3. A fresh managed preflight confirmed head 17, three original TEXT columns, no submission-hash column and all 25 invite identities. The gated `scripts/prepare-beta-storage.mts` then applied only the reviewed next migration and verified the resulting schema and unchanged invite rows/bindings.

Migration 0018 widens `articles.body`, `articleRevisions.body` and `researchNotes.content` to UTF-8 LONGTEXT without lowering the advertised 100,000/30,000-character limits. It adds nullable `feedback.submissionHash` and unique `(authorId, submissionHash)` index `feedback_author_submission_idx`. Existing feedback keeps NULL; historical rows are neither deleted nor backfilled. Server-derived normalization supports retry deduplication while retaining the displayed original body. Isolated migration checks preserved row IDs/counts and canonical text hashes.

Managed before/after counts were identical: **2 users, 0 articles, 0 feedback, 0 revisions, 1 research note, 25 invites and 1 consumed invite**. All invite identities and consumed bindings compared unchanged. No fixture signup, article, payment, consent, phase change or deletion was performed in shared data. No provider inference, mail or charge was performed during QA. The empty managed article feed means real shared-account article visibility was not observed; isolated SQL and synthetic UI paths are separate evidence.

Current-source invite cleanup does not erase historical raw-code exposure. No history rewrite, tester-code rotation, revocation, consumed-code recycling, public GitHub push or publication was performed. The preparation scripts are deliberately one-shot and refuse an unexpected migration head; the owner must not rerun them.

## Owner decisions and remaining launch gates

The owner has confirmed **retaining the existing 13+ beta admission**, with **worldwide intended scope** and **all ages as a longer-term target subject to legal review**. Support remains **colinbearrr@icloud.com**. The address is now displayed in unpublished Help, Status and policy pages. This is a selected address, not proof of mailbox monitoring, response time or an incident process. Moderation responsibilities remain unconfirmed; it is not an emergency or statutory designated-agent channel.

The explicit admission decision was received on 7 December 2026. Existing signup still requires 13+ confirmation; the checkbox and API requirement remain unchanged, with no under-13 or guardian flow added. No invite, email-verification, entitlement or existing tester access change was authorized. Qualified child/privacy/legal and cross-border review remains an open launch gate, including applicable local rules and any later all-age transition; neither a terms checkbox nor optional AI consent establishes worldwide legal readiness.

The domain/Oracle proposal is recorded, not deployed. Current Oracle official free resources are 2 Ampere A1 OCPUs and 12 GB RAM, with availability/reclamation limitations; domain ownership alone provides no Qwen compute. Keep the existing website/database on Manus and use a separately secured Qwen host unless a migration is explicitly selected. Cloudflare's quota-limited Qwen and an already-owned computer are alternatives, not free unlimited service. See the cited hosting options in the [owner setup guide](SKY-BETA-SETUP-GUIDE.md).

External gates still open:

- A valid Resend key, an owned verified sender domain and actual controlled-inbox verification/recovery. The selected iCloud support inbox is separate from the domain Resend must verify.
- A reachable configured Qwen service, actual guide-only completions, artifact/licence and data-policy evidence, and measured host load. Qwen endpoint/model remain unconfigured; no completed fine-tuning or free/unlimited service is asserted.
- Stripe ownership and provider test-mode flow/cancellation evidence if payments are in beta scope. Live payments have not been authorized or enabled.
- Named support/moderation/incident operators, verified channels and qualified privacy/legal/admission review.
- Provider-backed backup and isolated restore evidence, measured production capacity and a separate public-release decision.

These gates remain open in [BETA-EXTERNAL-VERIFICATION.md](BETA-EXTERNAL-VERIFICATION.md). Auto-publication is disabled. The checkpoint is for Preview/Version history, not a new published website.

## Preserved evidence files

The project contains [mounted browser handoff](qa/beta-2026-12-07/report.json), [individual UI results](qa/beta-2026-12-07/results.json), [synthetic network ledger](qa/beta-2026-12-07/network-ledger.json), [isolated SQL results](qa/beta-2026-12-07/isolated-sql-results.log), [managed invite preparation](qa/beta-2026-12-07/managed-invite-preparation.log) and [managed storage preparation](qa/beta-2026-12-07/managed-storage-preparation.log). The copied evidence contains synthetic UI data and aggregate preservation results, not credentials or tester invite values.

![Synthetic UI: uncertain publication can be confirmed with zero coins](/home/ubuntu/skystudio/qa/beta-2026-12-07/publication-uncertain-zero-balance.png)

![Synthetic UI: an actual no-contact denial hides cached team history](/home/ubuntu/skystudio/qa/beta-2026-12-07/teams-no-contact-cached-history-hidden.png)

## Checkpoint record

Manus confirmed the unpublished implementation checkpoint **c54d1fe16fdae778b23dd6c1730055421385da67** and completion/evidence checkpoint **51ed46e498240c50872b84e5a656443511d91e9e** on canonical `origin/main`. The latter saved the completion/status record and preserved QA logs, with application code unchanged from the tested implementation. The admission-copy follow-up below is saved as another unpublished checkpoint; use Version history for the latest checkpoint and Preview to inspect it. Auto-publication remained disabled, and no publication was requested.

## Confirmed admission copy follow-up — 7 December 2026

Updated the public FAQ, draft Terms/Privacy/Cookies/launch wording, owner setup guide, external gate ledger, ToDo and parent remediation note to retain existing 13+ beta admission, worldwide intended scope and all ages as a longer-term target subject to legal review. The signup source, router and schema were confirmed byte-for-byte unchanged from the preceding checkpoint; the original independent review was also preserved unchanged before its parent remediation section. No enrollment, invite, verification, entitlement or database behavior was changed.

For this follow-up, `pnpm check`, the existing `pnpm test` suite (**322/322 in 19 files**), `pnpm build`, scoped Prettier checks and `git diff --check` passed again. Source consistency checks found no stale pending-admission question in the seven edited files and no out-of-scope file changes. Existing build warnings remain. SQL, migrations, mounted-browser, provider and load tests were not rerun for this copy-only update; their earlier evidence above remains historical. Legal, provider, support-operation, restore, production-capacity and publication gates remain open, with `launchReady: false` and auto-publication disabled.
