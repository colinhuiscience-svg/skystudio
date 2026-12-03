# SKY Studio: Student SaaS Beta Readiness

**Timing:** Approximately two weeks before beta deployment  
**Scope:** Research-backed gap analysis and approval menu; no implementation changes have been made.

## Decision recommendation

SKY Studio has a credible beta foundation: invite-only access, email verification, age and terms timestamps, article drafting and publishing, ArXiv/PubMed discovery, saved papers and notes, AI-assisted peer feedback, two-person partnerships, Stripe test-mode checkout, and basic owner analytics.

The platform should not yet run an uncontrolled student beta. The smallest credible launch is **invite-only, 13+ unless legal review confirms another policy, test-mode payments only, small two-person collaboration, manual moderation, and one measurable first-value loop**.

The most important principle is to protect the research loop before adding more features. Students should be able to enter safely, recover their account, write without losing work, receive actionable feedback, report harmful content, and leave with their data.

## What SKY already has

- Hashed, single-use beta invite records with transactional redemption.
- Time-bounded beta access and email verification tokens.
- Age-confirmation and Terms/Privacy timestamps.
- Article draft/published states, public feed, search and focus filters.
- ArXiv/PubMed lookup, saved papers, annotations, research notes, and citation copying.
- AI-assisted constructive-feedback review through the self-hosted Qwen setup.
- Article-based partnership requests, two-person teams, owner/member records, and shared Concierge messages.
- Pricing pages, Stripe-hosted Checkout and Customer Portal routes, purchase history, idempotency/event records, and test-mode billing.
- Input validation, AI credit quotas, Stripe event deduplication, beta controls, and owner totals.

These are useful foundations, but several are capabilities without durable workflow state. The welcome guide is primarily local to the browser, articles lack revisions, notifications lack an inbox, and owner analytics do not yet show activation or retention cohorts.

## Highest-priority gaps

1. **No defined activation funnel.** There is no durable onboarding completion, event ledger, activation definition, time-to-first-value, cohort retention, or feature-adoption view. Activation should measure a meaningful first action rather than signup alone. [Amplitude activation guidance](https://amplitude.com/glossary/terms/activation-rate) and [PostHog product analytics](https://posthog.com/product-analytics) support this approach.
2. **Authentication recovery is incomplete.** There is no self-service forgot-password flow, session revocation, sign-out-all control, or visible throttling for authentication and invite redemption. OWASP recommends generic recovery responses, short-lived single-use tokens, rate limits, and session invalidation. [Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) [Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
3. **No minimum trust-and-safety loop.** There is no report action, block/mute relation, moderation queue, evidence snapshot, enforcement state, appeal path, or visible community rule. AI feedback review is useful but cannot replace human moderation. [Reddit reporting](https://support.reddithelp.com/hc/en-us/articles/360058311612-How-do-I-report-a-post-or-comment) [Reddit enforcement and appeals](https://support.reddithelp.com/hc/en-us/articles/23511059871252-Content-Moderation-Enforcement-and-Appeals)
4. **No product-feedback channel.** Article critique and tester recruitment are not a beta-experience feedback workflow. SKY needs a separate way to report blockers, severity, task attempted, and permission to follow up.
5. **Privacy and account rights are incomplete.** There is no export, deletion workflow, retention schedule, consent version/history, or fully usable rights-request contact. Current legal pages are still draft/placeholder content. [ICO right to be informed](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/individual-rights/right-to-be-informed/) [ICO right to erasure](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/individual-rights/right-to-erasure/) [ICO data portability](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/individual-rights/right-to-data-portability/)
6. **No durable collaboration notifications.** Partnership events are not delivered to a member inbox, sent requests cannot be viewed or canceled, and there is no unread/read state. [Slack invitations](https://slack.com/help/articles/201330256-Invite-new-members-to-your-workspace) [GitHub notifications](https://docs.github.com/en/subscriptions-and-notifications/concepts/about-notifications)
7. **Research work is not recoverable or portable.** Articles have no autosave/revisions/restore, attached source metadata, or Markdown/HTML/PDF export. [Google Docs version history](https://support.google.com/docs/answer/190843?hl=en%26co=GENIE.Platform%3DDesktop) [arXiv versions](https://info.arxiv.org/help/versions.html)
8. **Operational safety net is insufficient.** Health is process-level, with no demonstrated restore drill, request correlation IDs, structured error reporting, dependency timeout budget, support intake, or public status surface. [Google SRE monitoring](https://sre.google/sre-book/monitoring-distributed-systems/) [CISA ransomware guide](https://www.cisa.gov/stopransomware/ransomware-guide)
9. **Payments and legal copy are not live-ready.** Pricing needs clearer recurring terms, checkout consent evidence, failed-payment handling, refund operations, and conservative labeling for support payments. [FTC negative-option guidance](https://www.ftc.gov/business-guidance/blog/2024/10/click-cancel-ftcs-amended-negative-option-rule-what-it-means-your-business) [Stripe subscriptions](https://docs.stripe.com/billing/subscriptions/overview)

## Approval menu

Reply with the item numbers you approve. I recommend approving **1–8**, with 9 strongly recommended if writing is the main beta promise.

### 1. Launch policy, community rules, and support/status entry point — **Launch blocker**

Publish the actual operator/support contact, policy effective date/version, 13+ and under-13 handling, AI data-flow explanation, retention/deletion contact, community rules, test-mode/payment status, refund route, response target, and emergency escalation guidance. Add a simple operational status page or status section.

**Effort:** Medium plus policy/legal and operations work.  
**Risk if omitted:** Users have no trustworthy recovery path, and serious reports may be missed.

### 2. Forgot-password, session revocation, and abuse throttles — **Launch blocker**

Add a generic forgot-password response, hashed random single-use reset tokens with short expiry, reset email, authentication and invite-code rate limits, session invalidation after reset, and a sign-out-all action. Apply bounded limits to feedback, reports, partnership requests, and Concierge usage too.

**Effort:** Medium to large.  
**Risk if omitted:** Account lockout, brute-force abuse, invite-code guessing, and unrecoverable accounts.

### 3. Report, block, and manual moderation minimum — **Launch blocker**

Add report buttons for articles and feedback with reason categories and optional detail. Add block/mute. Create an owner moderation queue with review, dismiss, hide, warn, suspend, and audit-note actions. Show the constructive-feedback rubric before submission and preserve rejected text for edit/resubmit.

**Effort:** Medium to large.  
**Risk if omitted:** Harassment, spam, plagiarism, unsafe content, and AI mistakes have no response path.

### 4. Durable onboarding, activation event, and beta feedback — **Launch blocker**

Persist onboarding status server-side. Record `beta_redeemed`, `email_verified`, `focus_validated`, `first_draft_saved`, `first_article_published`, `first_feedback_submitted`, and `first_return`. Show a checklist with one next action. Add a separate one-minute beta feedback form for blockers, severity, task attempted, free text, and follow-up permission.

**Effort:** Medium.  
**Risk if omitted:** SKY cannot tell whether students activate, where they stall, or what to fix.

### 5. Verified backups, restore drill, and dependency-aware readiness — **Launch blocker**

Verify managed database and object-storage backup settings, retention, access, and recovery. Restore a production-like sample into isolation and verify users, articles, feedback, coins, purchases, and Stripe event records. Separate liveness from readiness and add a black-box probe for auth/public content.

**Effort:** Medium plus provider access and operations work.  
**Risk if omitted:** A provider backup may be inaccessible, incomplete, or untested when needed.

### 6. Draft autosave plus limited restore — **High-value beta**

Add debounced autosave, visible save state, the last 3–10 checkpoints, restore/duplicate, ownership checks, and a retention limit.

**Effort:** Medium.  
**Risk if omitted:** Students lose work during the central writing workflow.

### 7. Structured feedback and collaboration notifications — **High-value beta**

Add feedback categories such as clarity, evidence, method, and next step, plus `pending/actioned` state and optional author reply. Add a notification table with type, actor, object ID, created time, read time, and an inbox/badge. Emit partnership-created, accepted, and declined events.

**Effort:** Medium.  
**Risk if omitted:** Peer input disappears into free text and users miss partnership activity.

### 8. Safe invitation lifecycle and small-team controls — **High-value beta**

Show incoming and sent requests, prevent reciprocal duplicates, allow cancel/revoke, show the originating article, and add a member panel. Support owner/member display, rename, remove, leave, and ownership transfer. Keep the current two-person cap.

**Effort:** Medium.  
**Risk if omitted:** Stale requests and unsafe team ownership make collaboration unreliable.

### 9. Article and paper portability — **High-value beta**

Add Markdown and print-friendly HTML export for owned articles. Include title, body, author, timestamps, and references where present. Preserve DOI/source identifiers for new saved papers. Add a minimal article-source connection if feasible.

**Effort:** Medium.  
**Risk if omitted:** Students cannot easily submit, share, or keep work outside SKY.

### 10. Minimal data export and deletion — **High-value beta**

Provide a verified JSON/ZIP export of the user’s profile, articles/drafts, authored feedback, saved papers, annotations, notes, Concierge messages, tester data, and coin/purchase history. Add deletion with email/re-auth confirmation, session revocation, and a documented cascade/anonymization policy.

**Effort:** Medium to large.  
**Risk if omitted:** Privacy requests become manual and inconsistent.

### 11. Privacy dashboard and granular notifications — **Nice-to-have**

Show policy version, AI consent version/timestamp and withdrawal, beta-contact consent, export/delete controls, active sessions, and separate notification toggles for partnerships, teams, feedback, and system notices.

**Effort:** Medium.  
**Risk if omitted:** Controls exist but are harder to discover.

### 12. Operational dashboard and performance baseline — **Nice-to-have**

Track activation, return, 4xx/5xx, p50/p95 latency, Qwen/research failures, database errors, support queue, and saturation. Baseline LCP, INP, and CLS on key routes. [web.dev Web Vitals](https://web.dev/articles/vitals)

**Effort:** Medium.  
**Risk if omitted:** Regressions are found through complaints rather than signals.

## Do not build before beta

Defer real-time co-editing, typing indicators, public/email invite links, unrestricted DMs, large teams, recommendation feeds, broad index expansion, journal-ready DOCX/LaTeX publishing, formal reviewer assignment, rich diff UI, automated toxicity/reputation scoring, MFA/passkeys, multi-region failover, a full helpdesk, trials/coupons/education discounts, tax automation, and referral gamification.

A narrow, staffed beta is better than a broad beta with no recovery, moderation, or restore path.

## Five beta success metrics

1. **Activation rate:** invited accounts that verify, validate a focus, and complete one first-value action within seven days.
2. **Time to first value:** median and p75 time from beta redemption to first saved draft, published note, or approved peer response.
3. **Day-7 return:** activated users who perform a meaningful action during days 7–14.
4. **Core-loop completion:** research discovery/saving followed by drafting/editing and feedback/collaboration.
5. **Trust and reliability:** auth/recovery success, 5xx rate, p95 latency, Qwen/research failure rate, unresolved safety reports within SLA, and support response rate.

## Proposed two-week order

**Days 1–3:** items 1–5: policy/support, auth recovery and throttles, report/block/moderation, activation instrumentation, and backup/restore verification.

**Days 4–7:** item 6: autosave/restore; item 7: structured feedback and notifications.

**Days 8–10:** item 8: partnership lifecycle and team controls; item 9 if capacity allows: Markdown export.

**Days 11–14:** full regression testing, mobile/desktop smoke tests, abuse tests, dependency outage tests, support drill, restore drill, and a small internal pilot before inviting the full beta cohort.

## References

- [Amplitude activation rate](https://amplitude.com/glossary/terms/activation-rate)
- [PostHog product analytics](https://posthog.com/product-analytics)
- [OWASP Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [Reddit reporting](https://support.reddithelp.com/hc/en-us/articles/360058311612-How-do-I-report-a-post-or-comment)
- [Reddit enforcement and appeals](https://support.reddithelp.com/hc/en-us/articles/23511059871252-Content-Moderation-Enforcement-and-Appeals)
- [ICO right to be informed](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/individual-rights/right-to-be-informed/)
- [ICO right to erasure](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/individual-rights/right-to-erasure/)
- [ICO data portability](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/individual-rights/right-to-data-portability/)
- [Google Docs version history](https://support.google.com/docs/answer/190843?hl=en%26co=GENIE.Platform%3DDesktop)
- [arXiv versions](https://info.arxiv.org/help/versions.html)
- [Slack invitations](https://slack.com/help/articles/201330256-Invite-new-members-to-your-workspace)
- [GitHub notifications](https://docs.github.com/en/subscriptions-and-notifications/concepts/about-notifications)
- [Google SRE monitoring](https://sre.google/sre-book/monitoring-distributed-systems/)
- [CISA ransomware guide](https://www.cisa.gov/stopransomware/ransomware-guide)
- [FTC negative-option guidance](https://www.ftc.gov/business-guidance/blog/2024/10/click-cancel-ftcs-amended-negative-option-rule-what-it-means-your-business)
- [Stripe subscriptions](https://docs.stripe.com/billing/subscriptions/overview)
- [web.dev Web Vitals](https://web.dev/articles/vitals)
