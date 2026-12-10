# SKY Studio beta: external verification and evidence ledger

**Release state: unpublished. `launchReady` remains false.** No external test is marked passed in this document. Configuration presence, a reachable API, verified model artifacts, completed provider operations and release approval are separate facts. Automated checks are recorded in the beta QA report; the deployment agent will append actual results there.

This ledger covers the owner's external actions. See [SKY-BETA-SETUP-GUIDE.md](SKY-BETA-SETUP-GUIDE.md) for the sequence and [BETA-RESTORE-DRILL.md](BETA-RESTORE-DRILL.md) for provider recoverability proof. Keep detailed evidence in restricted owner records. Share only redacted outcome, UTC time, operator, scope and evidence reference—never keys, invite codes, passwords, endpoint credentials, connection strings, verification/reset links or webhook secrets.

## Current gates

| Gate | Current status | Evidence needed for review |
| --- | --- | --- |
| Resend sender and usable sending key | UNVERIFIED; an earlier key was reported invalid | Verified sender-domain status, permissioned key loaded privately, actual delivery log and inbox evidence |
| New-account email verification and recovery | UNVERIFIED with a real inbox | Invite signup cannot log in before actual verification; one-use verification and reset; old password/session rejected after reset |
| Qwen endpoint/model configuration | NOT CONFIGURED / NOT VERIFIED | Protected server configuration accepted for the intended environment |
| Qwen reachability and actual completion | NOT VERIFIED | Non-sensitive real request outcomes, timestamps, safe failure/recovery evidence |
| Qwen artifact identity/licence | NOT VERIFIED | Upstream model/revision, immutable artifact digest/identity, adapter/quantization lineage, serving manifest and applicable licence reviewed by operator |
| Qwen measured beta capacity | NOT VERIFIED | Actual service hardware/runtime, bounded concurrency/queue, request sizes, latency and failure/busy/timeout rates, supported beta limit and costs |
| Qwen host privacy/training policy | UNCONFIRMED | Operator, location, logging, retention, training use, security and processor terms; no assumed training guarantee |
| Intended ages and countries | OWNER DECISION CONFIRMED: retain existing 13+ beta admission; worldwide intended scope; all ages is a longer-term target subject to legal review. Legal readiness NOT VERIFIED | Qualified child/privacy/legal and cross-border review for the beta and any future all-age transition; preserve current signup and existing tester access |
| Support, moderation and incident channels | SUPPORT ADDRESS SELECTED: colinbearrr@icloud.com; operation NOT VERIFIED | Confirm mailbox monitoring, responsible moderator/incident responder, escalation and response expectations |
| Legal/privacy/processor/retention review | UNCONFIRMED | Review of draft policies, consent, host analytics, external research/PDF hosts, closure and provider-backup retention |
| Provider backup and isolated restore | NOT VERIFIED | Real backup identifiers/times, isolated restore proof, schema/data reconciliation, recovery timing and operator sign-off |
| Payment-provider ownership | NOT VERIFIED | Correct Stripe account/business owner and authorized operator; provider ownership/claim confirmation |
| Payment test-mode scope and behavior | NOT VERIFIED or explicitly postponed | Provider test transactions/events, cancellation timing, duplicate delivery/entitlement outcomes; scope recorded |
| Live payment enablement / live test | NOT APPROVED; current code is test-mode only | Separate explicit approval and necessary implementation, provider and legal review; no real charge authorized by this ledger |
| Public publication | NOT APPROVED | Actual evidence review, current QA report and separate explicit public-release approval |

Do not replace these statuses with PASS because a secret exists or `/api/readiness` responds. That endpoint is conservative and does not send mail, charge a card, certify artifacts or restore backups. A healthy `/api/health` response is core-server evidence, not launch readiness.

## 1. Email evidence

The owner verifies the Resend sending domain, enters `RESEND_API_KEY` and `RESEND_FROM_EMAIL` through protected server-side settings, and uses a real inbox in a designated test environment. Testing with an invite permanently consumes/binds it; use an authorized test invite privately, never an existing tester's code or a recycled consumed invite.

Record the actual delivery, successful verification, rejected reused verification link, successful password recovery, rejected reused reset link and rejection of the old password and old sessions. A sent-message UI, a configured key or a provider acceptance response without inbox confirmation is not complete evidence. Mail failure must not silently auto-verify an account. All new accounts require actual email verification even during beta; an optional configuration toggle cannot waive it.

## 2. Qwen evidence and consent scope

Configure only the intended self-hosted Qwen path through protected `QWEN_BASE_URL`, `QWEN_MODEL` and, where required, `QWEN_API_KEY` settings. Do not add a non-Qwen fallback. Configuration, recent reachability and artifact identity must be recorded separately. An alias or provider-reported model name is not provenance.

Use consenting designated test accounts and synthetic content for actual focus, Concierge, tutor, feedback and shared-thread requests. Feedback processing requires both the article author's and feedback writer's consent. Shared processing requires every current team member and every historical writer represented in the thread to consent. Anonymous public Concierge content is explanatory only. Optional AI consent must not be required for manual research: custom focus stays unverified/pending human review and feedback stays pending human review with no rewards while pending when consent is absent or AI unavailable.

Wisp remains at a partnership limit of 10 and zero AI credits; a Wisp+ UI gate grants no usable model allowance. Nebula, Supernova or beta credits plus required consent and an available host are needed to send. Free beta Supernova does not promise free/unlimited service. Measure the actual Qwen host using bounded synthetic load and record hardware, request sizes, time window, concurrency, latency and failures. Local app smoke tests do not establish provider capacity or thousands-user support.

Prompts/content may be processed by the configured external Qwen host. Record its operator and data handling, including training use; do not infer or guarantee the training policy. Research search and external paper/PDF loading separately contact their hosts and must be reflected in reviewed disclosures.

## 3. Legal, support, moderation and analytics decisions

On 7 December 2026 the owner confirmed **retaining the existing 13+ beta admission**, with **worldwide intended scope** and **all ages as a longer-term target subject to legal review**, and selected **colinbearrr@icloud.com** for support. The current signup checkbox and API age-confirmation requirement remain unchanged. This resolves the admission decision only; no under-13/guardian flow or worldwide legal clearance is established. Mailbox monitoring, named moderators, response times, incident escalation and qualified legal review remain unverified. Do not silently change existing tester access or designate the support mailbox as a statutory agent without approval.

Review optional AI consent separately from `betaMetricsConsent`. The latter controls named scalar beta activation events, with restricted categorical metadata and no article/draft/feedback/message text or arbitrary metadata. Manus hosting `analytics.enabled` is currently true and is independent of this opt-in; there is no basis for a “no third-party analytics” claim. Hosting analytics scope, consent and processor/retention terms need owner/legal review.

Confirm closure wording and procedures: retire identity, remove private work and invalidate sessions, while preserving published/shared contributions, teammate rows, consumed-invite tombstones and financial records. Provider subscription cancellation is a separate follow-up, not automatic. Provider-backup expiry and rights requests are additional decisions, not erased by the app's closure action.

## 4. Provider-backed recoverability

The owner/operator performs the isolated restore described in [BETA-RESTORE-DRILL.md](BETA-RESTORE-DRILL.md). Do not restore over the shared live database, create live drill fixtures or enable production outbound effects in the restored copy. Prove the restored schema and sampled known records reconcile and the isolated app reads them. Record missing data, limitations, timestamps and operator sign-off. A backup-enabled setting or app-side configuration check is not recoverability proof.

## 5. Payment ownership and separately approved scope

If beta payments are postponed, explicitly record that scope and keep payments unavailable; postponement is not a verified live-payment gate. If testing, confirm the actual provider account/business owner and use the managed Stripe test integration in a designated environment. Source handlers cover `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `invoice.paid`, `customer.subscription.deleted` and `charge.refunded`. Managed registration has a fixed six-event subscription and cannot add the missing events through its configuration tool. Actual delivery scope remains unverified; do not create another webhook or treat source handlers as delivered evidence. Subscription status/plan changes, funded initial service periods, subscription payment/refund linkage and failed-refund/dispute reconciliation remain implementation gates before enabled payments.

Collect actual test checkout/renewal/cancellation/coin/donation evidence and duplicate-delivery outcomes. Confirm unchanged USD prices and allowances and cancellation timing from the provider rather than assuming it. Account closure does not automatically cancel provider subscriptions. Current code rejects live keys/events; live enablement or any live test requires separate explicit approval and necessary implementation/legal/provider review. No live charge is authorized here.

## 6. Implementation handoff and invite integrity—not owner repeat work

The deployment agent owns migrations, safe code regression checks, source cleanup, invite-hash verification/provisioning and the unpublished canonical checkpoint. Reviewed additive migrations 0015–0018 and explicit provisioning of the missing 10 identities were completed by the deployment agent: **25 hash identities, one consumed binding preserved**, with original user/article/feedback row counts unchanged. Migration 0018 widens article/revision bodies and research notes to LONGTEXT and adds a nullable feedback hash/unique index; its isolated SQL pass and managed preservation checks are recorded in the QA report. Preparation was not a fixture test and must not be repeated; do not ask the owner to rerun provisioning, rotate/revoke tester codes or rewrite repository history. Earlier raw invite exposure in historical source remains documented even after current-source cleanup.

Consumed invites stay bound to one account forever and are not recycled on closure. Existing verified users and consumed bindings must survive this sprint. Any correction to the counts or provisioning status belongs in the deployment agent's actual evidence record, without exposing invite values.

## 7. Beta operations, app phase and publication

An authorized owner reviews pending focus, pending/appealed feedback, reports and beta blockers with recorded decisions. Pending feedback earns no coins; approved constructive-feedback rewards must be exactly once. Queue triage and optional activation metrics support private beta operation; neither is a provider certification.

The app phase switch is not the website publication control. Switching to public ends temporary unpaid beta Supernova while preserving accounts/bindings and paid subscriptions; it does not itself publish or cancel provider billing. Leave phase changes and public publication for separate explicit decisions. `launchReady` remains false until actual external evidence is reviewed; do not manufacture readiness by editing a flag.

## Evidence entry template

Use one entry per external gate. Leave unperformed tests as NOT TESTED and failed tests as FAILED; never fill in proof from anticipated behavior.

- Gate and scope: NOT RECORDED
- Current outcome (NOT TESTED / FAILED / evidence collected pending review / reviewed): NOT TESTED
- UTC start/completion and provider observation times: NOT RECORDED
- Authorized operator and reviewer: UNCONFIRMED
- Designated environment and non-sensitive test case: NOT RECORDED
- Restricted evidence reference and redacted outcome: NOT RECORDED
- Limitations, missing data or outstanding decisions: NOT RECORDED
- Review decision and follow-up owner: NOT RECORDED

No passing provider result, release approval or checkpoint identifier is asserted by this template.
