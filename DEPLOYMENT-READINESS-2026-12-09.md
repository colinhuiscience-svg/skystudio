# SKY Studio is not deployment-ready

**Assessment:** not ready for beta deployment or public release. The repaired implementation passes the final disconnected audit, the typecheck, the production build, read-only route checks and a dedicated security recheck. The release gates that depend on owner-controlled providers, real inboxes, model hosting, recovery operations, legal review, support staffing, capacity evidence and payment ownership remain open.

**Assessment date:** 9 December 2026. Final security recheck completed 10 December 2026 UTC.

**Project state:** Manus is the canonical repository. Automatic publication is disabled. The existing cloud theme, pages, accounts, invitations, bindings, history, USD prices, plan allowances, 13+ beta admission, support address and Qwen-only product direction were preserved.

## What was repaired

The application now applies transactional per-account storage safety limits at the existing persistence seams. The limits cover record counts, UTF-8 byte growth and recent-write pressure across drafts, revisions, papers, notes, marks, feedback, reports, events, notifications, partnerships, checkout reservations and AI history. Rejected growth does not debit coins, call a provider or silently discard local work. Historical research and accounting records are retained.

These budgets are safety limits, not plan entitlements. They do not change the free, Wisp, Nebula or Supernova allowances. Immutable revision history is preserved, so a shrinking draft update still requires a revision slot even when the new body is smaller.

High-volume list responses now have additive cursor pagination with older-page controls and deduplication in the affected drafts, feedback, Concierge history, library, annotations, purchases, team messages and owner queues. The implementation keeps direct item access, authorization, paper isolation, truthful counts and dirty-work recovery.

The authentication and account-safety repairs cover the confirmed email-only OAuth collision path, dummy password work for absent identities, current-password and session-version checks for account closure, single-use verification and reset-token handling, trusted link origins and no-referrer URL cleanup. Existing scheduled provider-JWT verification remains separate from interactive OAuth provisioning. [1] [2]

The billing repair closes the confirmed first-customer race. Checkout reservation now returns the locked current customer and email snapshot, and both checkout routers dispatch with that snapshot instead of the earlier stale billing read. Payment configuration is checked before reservation writes. Live keys, live charges and unverified subscription policy remain rejected or unavailable. [3]

The AI path remains Qwen-only and has no Hugging Face, Ollama or built-in-model fallback. Public plaintext Qwen endpoints are rejected, controlled local HTTP requires an explicit exception, accepted focus values must meet publication prerequisites, and feedback or AI-history capacity is checked before inference or deduction. Manual focus, research and feedback workflows remain usable when AI is unavailable or consent is absent. The public product label remains SKY0.1; it is not evidence that a Qwen artifact is deployed. [4] [5]

Other repairs cover unsaved-work protection, safe storage-error recovery, contextual report and block controls, author-only moderation notices, generic public feedback rationale, read-time masking of generated team titles, bounded pool and probe behavior, graceful drain tracking and redacted operational events. The compatible dependency refresh completed without known package advisories.

## Final implementation evidence

The final disconnected acceptance command passed 71 Vitest files with 1,391 tests. Its saved log is [`acceptance-final.log`](/tmp/sky-readiness-checks/acceptance-final.log). The runner completed the database compatibility suite with 55 passes, the billing regression runner with 48, the authentication regression runner with 30 and the Composer regression runner with 29. It ended with: “All local mocked audit runners passed. Live services, persistence and production capacity remain unverified.”

The focused storage, router and infrastructure rerun passed 163 tests across three files. The saved log is [`review-fix-tests.log`](/tmp/sky-readiness-checks/review-fix-tests.log). The final typecheck passed through `pnpm check`, the production build passed through `pnpm build`, and Git whitespace validation passed through `git diff --check`. The build retains existing large-chunk warnings. The zero-advisory result covers 785 dependency entries with zero informational, low, moderate, high or critical advisories. It is not runtime, container-image, ingress or SBOM certification.

The dedicated security recheck completed after the repair checkpoint. It marked the cumulative retained-storage-growth finding fixed and recorded zero known findings and zero new findings in [`scan-result.json`](/tmp/manus-security-scan/wdp_cdce08da2bef4cce412e4335/scan-result.json). This result is a source and static security recheck, not a substitute for production configuration and operational testing.

## Fresh HTTP evidence

The fresh health probe returned HTTP 200 with `status: ok`, `coreStatus: healthy` and `launchReady: false`. The saved response is [`health-final.json`](/tmp/sky-readiness-checks/health-final.json).

The readiness probe returned HTTP 503 with `status: degraded`, while the database was configured and reachable. It correctly left email delivery, Qwen configuration and reachability, Qwen completion and artifact identity, Stripe flow, backup restore, capacity and support/legal review unresolved. The saved response is [`readiness-final.json`](/tmp/sky-readiness-checks/readiness-final.json). A healthy core endpoint is not launch approval.

The route manifest returned HTTP 200 and declared 17 routes. All 17 static route checks returned HTTP 200. The eight actual legal slugs—terms, privacy, acceptable use, refunds, cookies, DMCA, AI and launch—also returned HTTP 200. The saved evidence is [`page-routes-final.json`](/tmp/sky-readiness-checks/page-routes-final.json) and [`legal-routes-final.json`](/tmp/sky-readiness-checks/legal-routes-final.json).

## Gates that still block release

### Email and account delivery

No usable Resend sender is verified. `RESEND_FROM_EMAIL` is absent, and the previously configured Resend key was reported invalid. No real inbox signup, verification, resend, password recovery or one-use-link test was performed. New accounts must not be silently auto-verified. A verified domain, valid protected key, approved sender, real inbox evidence and recovery evidence are required.

### Qwen service and AI capacity

No reachable, secured Qwen endpoint or model is configured. The deployed artifact, immutable digest, quantization or adapter lineage, serving runtime, licence, data handling and operator responsibilities are unverified. No real focus, Concierge, tutor or feedback completion was sent. No load test against an actual Qwen service was run.

The Oracle account and a domain do not by themselves provide a model host. Oracle A1 capacity was not provisioned after the recorded out-of-capacity result. A self-hosted Qwen service may be used later, but it must be reachable from the SKY server, secured, identity-verified and measured. No free or unlimited AI capacity is promised.

### Recovery and infrastructure

The restore procedure is documented, but no provider-backed backup was restored into an isolated disposable copy. Backup identifiers, retention, recovery timing, schema reconciliation and operator sign-off are absent. Production ingress, trusted frame ancestors, statement deadlines, runtime and image provenance, SBOM evidence, log operations and deployment-drain behavior still need operator evidence. The local connectivity smoke checks are not a capacity test. [8] [9]

### Legal, privacy, moderation and support

The current beta retains the existing 13+ admission. Worldwide is the intended scope, and all-ages access remains a longer-term goal subject to legal review. No qualified student/privacy/cross-border review has cleared the beta. Draft Terms, Privacy, acceptable-use, copyright, cookie, AI, retention and closure language still require review against actual providers and analytics. [6] [7]

`colinbearrr@icloud.com` is the selected support contact. Mailbox monitoring, a named moderator, incident ownership, escalation rules and response expectations are not verified. The owner must also review moderation queues, consent boundaries, shared-team AI processing and provider retention. Existing historical invite exposure remains documented; no rotation or revocation was authorized.

The pending annotation ledger migration remains unapplied. Until it is separately reconciled and applied through an approved operator process, automatic duplicate-free annotation retries cannot be claimed across ambiguous failures.

### Payments

Stripe is configured in test mode but is unclaimed and its end-to-end flow is unverified. No checkout, renewal, cancellation, coin purchase, donation, delayed settlement, duplicate webhook, refund or dispute test was performed. Managed webhook coverage and subscription entitlement, funded-period, refund and cancellation handling require provider-backed evidence and policy review. Live keys, charges and live payment tests remain unauthorized.

## Owner actions required before release

The owner must verify a domain and sender with Resend, load the key and sender privately, then run the designated real-inbox verification and recovery tests without recycling an existing tester invite. The owner must provide a secured Qwen service or choose another Qwen-only host, preserve artifact and licence evidence, configure it through protected settings and run an agreed synthetic load test.

The owner and the provider operator must complete an isolated restore drill. They must assign support, moderation and incident roles, obtain qualified legal and student-privacy review, confirm analytics and processor disclosures, and record the intended countries and 13+ beta boundaries. They must decide whether payments remain postponed or complete separately approved Stripe test evidence. They must not switch the app phase or publish the website as a substitute for these gates.

## Scope and non-actions

No real account was created. No invite was redeemed. No verification or reset email was sent. No Qwen request, payment charge, provider webhook, migration 0019, shared-data fixture, code rotation, history rewrite or live publication was performed. Existing beta codes, bindings and history were left unchanged. The saved implementation checkpoint is unpublished and automatic publication remains disabled.

## Evidence and saved research

The final project ledger and owner instructions remain [`BETA-EXTERNAL-VERIFICATION.md`](/home/ubuntu/skystudio/BETA-EXTERNAL-VERIFICATION.md) and [`SKY-BETA-SETUP-GUIDE.md`](/home/ubuntu/skystudio/SKY-BETA-SETUP-GUIDE.md). The implementation scope and preserved product contracts remain [`plan.md`](/home/ubuntu/skystudio/plan.md) and [`TODO.md`](/home/ubuntu/skystudio/TODO.md).

The saved research files used for this assessment are [`authentication research`](/tmp/sky-readiness-auth.md), [`data and privacy research`](/tmp/sky-readiness-data.md), [`payment research`](/tmp/sky-readiness-payments.md), [`Qwen and hosting research`](/tmp/sky-readiness-ai.md), [`infrastructure research`](/tmp/sky-readiness-infra.md), [`legal and student-safety research`](/tmp/sky-readiness-legal.md), [`security standards research`](/tmp/sky-readiness-standards.md) and [`UX and recovery research`](/tmp/sky-readiness-ux.md).

## References

[1]: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html "OWASP Authentication Cheat Sheet"
[2]: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html "OWASP Authorization Cheat Sheet"
[3]: https://docs.stripe.com/webhooks "Stripe webhook delivery and retries"
[4]: https://docs.oracle.com/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm "Oracle Always Free Resources"
[5]: https://github.com/QwenLM/Qwen3 "Qwen official serving and licence documentation"
[6]: https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions "FTC COPPA guidance"
[7]: https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/legal-grounds-processing-data/are-there-any-specific-safeguards-data-about-children_en "European Commission child-data safeguards"
[8]: https://asvs.owasp.org/ "OWASP Application Security Verification Standard"
[9]: https://expressjs.com/en/advanced/healthcheck-graceful-shutdown/ "Express health checks and graceful shutdown"
[10]: https://www.w3.org/TR/WCAG22/ "W3C Web Content Accessibility Guidelines 2.2"
