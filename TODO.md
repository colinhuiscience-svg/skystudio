

## Student-to-student advertising
- [x] Reframe the public homepage as “Built by students, for students,” with peer feedback and student research language in the hero, proof row, FAQ, and About placeholder.
- [x] Reframe the Reel hook, peer-feedback scene, and CTA around a student-made research room for student researchers.
- [x] Rerender the 15-second image-led Reel locally at 720×1260 H.264/AAC without using new generative-video credits.

## Typography refresh
- [x] Replace generic Inter + Space Grotesk usage with IBM Plex Sans, Newsreader, and IBM Plex Mono roles across the app; update the deterministic Reel renderer to use local Liberation font fallbacks.
- [x] Save the typography research and source URLs in `typography-research.md`.

## UI refinement pass
- [x] Replace the public homepage three-card feature grid with a numbered editorial feature sequence and remove decorative checkmark proof bullets.
- [x] Remove active gradient washes, reduce shadow-heavy surfaces and pill controls, and retain the cloud image as the atmospheric background.
- [x] Add transform-only press feedback, scale .97 entrances, reduced-motion handling, and no hover lift on frequent research actions.
- [x] Add a red invalid-password state with a 360ms shake and convert the Help accordion to an in-place height transition.
- [x] Replace plan emoji badges with typographic tier marks.

## Legal safeguards and vertical rhythm
- [x] Require age eligibility and Terms/Privacy acceptance at signup, persist acknowledgement timestamps, and generate migration 0010.
- [x] Disclose recurring monthly renewal and Stripe cancellation terms beside paid plan actions.
- [x] Document that session replay and marketing email are absent from the prototype; add draft DMCA/copyright reporting and safe-harbor launch guidance.
- [x] Normalize shared line-height and spacing roles, including the public homepage hero flow.
- [ ] Obtain qualified lawyer review before live launch; do not treat prototype policy text as legal advice.

## Beta access and owner operations
- [x] Add fifteen single-use beta invite codes; beta-code accounts are auto-verified, receive free Supernova during beta, and remain after public deployment.
- [x] Add a server-only owner access code, protected owner route, timeframe-filtered article analytics, account/feedback/donation metrics, and an owner-controlled beta/public phase switch.
- [x] Keep beta/public phase state in the database and apply reviewed migration 0011 to the shared database.

## Community achievement and support
- [x] Compute server-side badges for 10 published articles, 10 approved comments, beta testers, and donors; expose them on profiles, articles, and feedback surfaces.
- [x] Add optional Stripe donations with a $1 minimum, no product benefit, and a donor heart badge.

## Dashboard and business-site verification pass
- [x] Add a business-site Pricing page with Wisp, Nebula, and Supernova allowances; keep logged-out CTAs routed to sign-in rather than checkout.
- [x] Rename public branding to SKY STUDIO with a separate BETA indicator and make the Help page navigable as FAQ / Help.
- [x] Change beta registry eligibility from paid-plan wording to verified invite-code access and expand the invite-code pool from 10 to 15 codes.
- [x] Enable persistent dashboard light/dark mode with an accessible topbar toggle and dark cloud-surface tokens.
- [x] Improve dashboard subtitle contrast and plan-card renewal/button spacing.
- [x] Render selected Paper Desk abstract text as a safe yellow highlight while preserving quote annotation behavior.
- [x] Configure Qwen as the default Concierge model family, expose provider/model status for verification, and add a Qwen configuration test without claiming provider availability when credentials/services are absent.
- [x] Add non-destructive boundary tests for free/Wisp/Nebula/Supernova AI-credit limits, publishing coins, partnership limits, invite-code eligibility, and public article connectivity routes.
- [x] Run typecheck, tests, build, route-manifest validation, whitespace validation, and local health checks before checkpointing.


## Approved research-room-in-motion visual upgrade
- [ ] Preserve the butler-and-cloud logo, cloud backdrop, SKY STUDIO beta indicator, Colin Hui watermark, student-led positioning, the current page tree, links, content, prices, entitlements, data, forms, APIs, user state, access controls, legal and consent language, and Qwen-only provider. No AI-generated video or AI prompts for features under review.
- [ ] Apply a cohesive editorial design system using the existing Google Fonts, responsive type, consistent spacing, readable light/dark semantic color tokens, accessibility contrast, restrained borders, and reliable solid/background fallbacks. Avoid decorative card grids, generic gradients, excessive shadows, hover lifts, neon, and unwanted icon/emoji decoration.
- [ ] Upgrade the public homepage with a bounded, natural-scroll, reversible, Apple-inspired narrative; use one lazy Three.js/WebGL scene, native scrolling and requestAnimationFrame, semantic HTML, no scroll hijacking, no-JS/WebGL fallback, reduced motion, responsive layout, offscreen pause, and GPU resource cleanup. Other public pages receive suitable visual improvements without changing events or pricing: beta RSVP remains https://luma.com/pieg596q, Cornucopia RSVP stays disabled, four About photos remain placeholders, and every changelog item keeps its V-number.
- [ ] Apply the design to all studio views: feed, article and feedback, composer and library, Paper Desk selection/highlights/underlines/annotation deletion/notes/tutor, Concierge and credit state, partnerships and teams, plan/shop/checkout, profile customizations, welcome guide, network and modal states. Keep high-frequency actions fast and preserve existing permissions, navigation, focus, validation, data and backend contracts.
- [ ] Apply matching visual polish to authentication, signup, beta code and verification, password reset, legal, status, 404, owner dashboard, and payment admin without changing policy, signup or authorization behavior; maintain all existing error/loading/empty/disabled states.
- [x] Implement user-gesture-only, optional, low-volume Web Audio cue for the business story with an accessible mute control, off by default. Application remains functional and silent when audio is unsupported or blocked.
- [x] Retain React 19 and Vite 7; add only needed Three.js dependencies with reviewed licensing and exact lockfile. Avoid exposing source-held beta codes, environment files, private credentials, or sensitive data in any GitHub repository or static build. Seek separate approval before code rotation or other changes impacting existing testers.
- [ ] Before release, complete read-only independent implementation review; run typecheck, tests, production build, migration and whitespace checks; validate health/readiness and public routes, asset fallback, accessible motion and responsive/keyboard flows without unsafe shared-database writes. Record unresolved provider or browser test gaps rather than claiming success.
- [ ] Save the verified changes as a Manus checkpoint with auto-publish disabled. Do not immediately publish or push an auto-deploying branch; present results and obtain separate public release approval. The complete beta is intended for the existing Manus-backed environment, not GitHub Pages, which cannot host the backend and has usage restrictions for commercial SaaS and password transactions.

### Visual upgrade verification notes

- TypeScript, 17 automated tests, production build, Drizzle migration check and Git whitespace check passed. A non-destructive local smoke test sent 200 requests at concurrency 20 with no failures; it does not establish capacity for thousands of users. The production build reports an existing non-module configuration-script warning and large-bundle warnings.
- Chromium checks covered public routes at mobile, tablet, desktop and wide widths, and nine studio sections at those widths in both themes using synthetic fixtures and blocked mutations. Focused checks covered normal and reversed scroll, reduced motion, disabled WebGL, failed scene-module loading, sound toggle, FAQ, event links, mobile navigation and the watermark. They are not a complete accessibility or real-account certification.
- Readiness is degraded: the Qwen endpoint/model are not configured, so Concierge, focus validation and tutor availability cannot be demonstrated. Actual signup/login, email delivery, Stripe and other live-provider flows were not exercised against real users or shared production data. The previously configured email key was reported invalid.
- Existing release issues require a separate scoped repair: shared team Concierge does not enforce AI-processing consent; password reset does not expose the password input it submits; Wisp is advertised as having shared Concierge while its AI allowance is zero; and raw beta invite seeds already exist in tracked source/history. Agree a tester-safe migration before removing/rotating invite codes. Do not push source to public GitHub before review.
- The JavaScript-disabled fallback is a homepage summary and RSVP link, not a full route-specific site. A separate persisted underline feature was not found. The welcome-guide modal's full focus entry/trap/restore/Escape behavior remains unverified and has a pre-existing accessibility issue. Full photographic-background contrast coverage and field/device performance targets have not been certified.

## Restore the cloud theme
- [x] Restore the existing sky-and-cloud photograph as a clearly visible background across public pages, the studio in light and dark modes, and utility/loading screens while retaining readable text, solid content/control surfaces, existing features and pages. Test the visual repair before saving a checkpoint; do not publish immediately.

### Cloud restoration verification notes

- Inspected representative public, authentication, privacy, status, 404, startup and studio loading screens in Preview; checked the studio feed, Paper Desk and profile with synthetic read-only fixtures on desktop and mobile in light and dark modes. Protected owner/admin and real-account flows were not exercised. The sampled image/text contrast check is not an accessibility certification.
- The cloud asset and Preview health endpoint returned HTTP 200; the focused studio checks found no horizontal page overflow or browser errors. TypeScript, all 17 unit tests, the production build and Git whitespace checks passed. Build warnings and pre-existing launch issues above remain unchanged. Auto-publish remains disabled.

## About page refinement
- [x] Refine the About page for SKY's four-person team with four round portrait placeholders and placeholders for each person's name, role and short biography, retaining the sky theme and existing site navigation.
- [x] Add an accessible, responsive development timeline using the existing provisional build notes without inventing people, roles, milestones or dates. Keep the full Updates page available.

About verification: a server-rendered component check confirmed four portrait/name/role/bio placeholders, a chronological eight-entry ordered timeline, provisional-date copy and the Updates link. TypeScript, all 17 existing tests, the production build, whitespace checks and Preview route/health HTTP checks passed. CSS responsive rules were reviewed in code; no browser visual or real-account test was performed in this pass.

## Approved one-week beta-readiness sprint — 7 December 2026

- [x] Preserve existing SKY features/pages, cloud background, logo, watermark, public links, four-person About placeholders, current framework, USD prices and plan/coin/AI/partnership limits. Keep Qwen-only, two-person teams, free Supernova during beta and enduring accounts after beta. Do not publish immediately.
- [x] Return only necessary public author fields in team messages, and safe self-profile fields from auth/profile APIs; never expose password hashes, billing IDs, session versions or verification/reset tokens.
- [x] Save private drafts using returned IDs, serialized autosave/manual save/publish, explicit save/retry state and recoverable revisions. Verify ownership before any revision/write, prevent published articles becoming drafts accidentally, and charge exactly one coin for an idempotent draft publication without overspending.
- [x] Enforce verified email for all new accounts including invite accounts; remove silent email-failure auto-verification. Make signup/invite binding and reset/verification single-use operations transactional. Preserve existing verified users and consumed invite bindings; throttle resend/reset/login/owner unlock and use trusted email-link origins.
- [x] Remove raw invite seed strings from current source without rotating/revoking existing tester codes or rewriting main history; verify the existing 25-hash provisioned set without exposing codes. Existing historical exposure must remain documented.
- [x] Export accurately labeled, owner-scoped papers, notes, annotations, research, revisions, feedback, conversations and transactions without hidden caps/secrets. Account deletion/retirement removes private data, preserves teammate contributions and consumed invite status, and explains shared-content/financial retention.
- [x] Require appropriate AI consent on focus, Concierge, tutor, feedback and every shared-team content path. Disable anonymous model requests. Bound Qwen request duration/concurrency/response size, keep safe errors/refunds and no non-Qwen fallback. Distinguish configured, reachable and identity-verified states; no free/unlimited or capacity promise.
- [x] Keep research usable when Qwen is unavailable: save a custom focus as unverified/pending manual review, offer an actionable feedback rubric, persist pending feedback without rewards, and provide owner review/appeal decisions with exactly-once constructive-feedback rewards. Remove fake usefulness scores.
- [x] Enforce block/no-contact rules for new partnership requests, acceptance, team access/message processing and related notifications. Preserve existing collaborators' data; explain restricted states clearly.
- [x] Complete the welcome/onboarding path with accessible dialog focus/Escape/restore behavior and limited consent-aware activation events. No draft/article/message text or arbitrary metadata in analytics. Give owners usable beta blockers and review queues.
- [x] Preserve source metadata and reliable note/annotation persistence; implement persisted underline and undo/delete where missing, without breaking yellow highlights or source reading.
- [x] Resolve Wisp shared-Concierge wording truthfully: team membership is free, Wisp has no AI credits, Nebula/Supernova or beta credits are required to send; do not change prices/allowances. Keep unavailable/limit/error states actionable across affected pages.
- [x] Complete independent read-only review and regression/type/build/migration/HTTP checks with safe fixtures; repair confirmed issues, document actual evidence and remaining provider/capacity limits. Save an unpublished canonical Manus checkpoint.
- [ ] Owner release gates: valid Resend key + verified sender + actual inbox verification/reset; real Qwen endpoint/model/provenance + load evidence; responsible support/moderator contacts + qualified student/privacy/legal review; provider-backed restore drill evidence; separately approved public deployment. These are not completed by configuration-presence checks.

Beta QA: final TypeScript and production build passed; 322/322 automated tests, 35/35 disposable SQL checks and 22/22 intercepted mounted UI checks passed. Reviewed migrations0015–0018 and all25 invite identities/one consumed binding were verified with preserved data. The final bounded connectivity sample completed200/200 but is not a production/Qwen capacity proof. See BETA-QA-REPORT.md. Manus confirmed unpublished implementation checkpoint c54d1fe16fdae778b23dd6c1730055421385da67; the evidence/status documentation is saved alongside it in the final checkpoint.

Owner decisions: the owner confirmed on 7 December 2026 that the existing 13+ beta admission is retained. Worldwide remains the intended scope; all ages is a longer-term target subject to legal review. Support remains colinbearrr@icloud.com. This confirms admission intent, not provider verification, legal clearance, channel readiness or publication.

## Confirmed beta admission wording

- [x] Align public FAQ, draft policy pages and owner/evidence guidance with the confirmed existing 13+ beta admission, worldwide intended scope and longer-term all-age goal subject to legal review. Preserve the signup checkbox, API age confirmation, invites, email verification, existing tester access and entitlements. Keep legal, provider, support-operation and publication gates open; validate and save an unpublished checkpoint.

Admission-copy validation: TypeScript, all 322 existing tests in 19 files, production build, scoped source formatting and whitespace checks passed again. Source consistency checks confirmed the signup/router/schema and original independent review remain unchanged; only seven wording/decision files changed. No SQL, migration, browser, provider or load test was rerun for this copy-only update. See the follow-up section in BETA-QA-REPORT.md; the canonical checkpoint remains unpublished.

## Update log and GitHub Pages — 7 December 2026

- [x] Update the existing V-numbered public changelog with the completed beta work and confirmed 13+ admission, accurately distinguishing implemented safeguards from still-unverified Qwen, email, payment, legal, support and capacity readiness. Preserve the existing site, signup mechanics, cloud design, prices, data and prior entries; do not include credentials, invite codes or private user data.
- [x] Test the changelog and relevant build before the user-requested GitHub Pages update. Deploy only a safe public static preview, with a persistent limitation notice and no operational login, signup, account, research-data, owner or payment screen. Keep existing normal-host behavior unchanged; never ship invite values, private user data or Manus source history in the artifact. Preserve Manus as the canonical repository and do not publish the Manus-hosted website unless separately requested. Record any access, deployment or verification blocker truthfully.

Pre-deployment validation: TypeScript, scoped formatting and all 324 automated tests in 20 files passed. The Pages-only build omits project runtime values, includes direct-route and no-JavaScript fallbacks, and passed 27 local desktop/mobile browser checks with zero forwarded backend requests, runtime errors or missing assets. All 25 exposed invite values were checked against the 38-file artifact and none were found. An additional 22/22 normal-app mounted checks passed with synthetic responses and no forwarded real mutations. These do not verify external providers, real account flows, legal compliance or production capacity.

Deployment verification: the public, static-only project preview is available at https://colinhuiscience-svg.github.io/skystudio/; the separate account-root Pages site was not changed. GitHub Actions run 47826453600 completed successfully after checking out the tested, parentless static snapshot 160bdf74cd9333279b1150c364b0226eb287047c. Live home and Updates HTML, JavaScript, CSS and the empty runtime configuration returned HTTP 200 and matched the tested release hashes. The live site passed 29 desktop/mobile browser checks, including restricted account routes, persistent notice, direct loads and reloads, with no backend attempts, runtime errors or missing assets; external non-site requests were blocked during the check. GitHub Pages is public rather than unlisted and does not run the backend. The Manus-hosted website was not published or changed; Manus remains canonical with auto-publish disabled.

Security finding at deployment: both existing public GitHub repositories contained plaintext values matching all 25 current invite identities. This predates the present update. Code removal from a current tree cannot erase public history, and rotating or revoking codes would affect testers; no rotation or revocation was authorized. The owner has been alerted. Do not put those values in public artifacts, evidence or messages.

## Public GitHub invite-source cleanup — 7 December 2026

- [x] Keep the project repository public and the existing GitHub Pages URL accessible on GitHub Free. Remove the 25 exposed invite values and their matching unsalted hashes from the latest project repository source without changing existing tester codes, bindings, database state, the separate account-root repository, the static Pages artifact or the Manus-hosted site.
- [ ] Treat the 25 invites as compromised: project repository history and the separate public account-root repository still expose the values. Any tester-safe rotation/reissue and any history cleanup require separate owner authorization; account and consumed-invite bindings must be preserved. A source cleanup or history rewrite cannot invalidate leaked codes or remove existing copies/caches.

Cleanup evidence: GitHub project main commit 75d7fe14c94baf4bf8949de85f6ee7fcce28b2ae removes the raw seed array and expects optional seed hashes through private runtime configuration; without configuration it leaves already provisioned database rows unchanged. The latest 190-file public working tree was checked against all 25 raw values and matching hashes with no matches, and the live GitHub file was independently confirmed. TypeScript and all 20 legacy-repository tests passed with the database disconnected and provider responses mocked. GitHub Actions run 47829239455 succeeded; live home, Updates and empty runtime config returned HTTP 200 and matched the previously tested static snapshot. The repository remains public; no codes were rotated, no data was modified, and Manus auto-publish stayed disabled.

## Dark-mode legibility and Concierge icon — 7 December 2026

- [x] Find and fix white or low-contrast text in dark mode across the public business pages and Studio views, including text over cloud photography, panels, controls and states. Preserve the existing cloud theme, branding, content, functionality, permissions, user data and light-mode readability; use responsive, accessible contrast choices.
- [x] Replace the AI Concierge wand icon with a reception-bell icon wherever it represents Concierge, preserving labels, interactions and accessibility.
- [x] Reproduce the reported readability issue, test affected views in both themes with safe synthetic data, run the relevant checks, and save an unpublished Manus checkpoint. Do not alter invite codes or publish the website or GitHub Pages without a separate request.

Dark-mode verification: the Studio settings dialog primary button reproduced white on pale at 1.16:1 before the fix. Radix portals dialogs outside the Studio token scope; dedicated portal theme classes now supply the matching light/dark colors and control states. Partnership errors and the disabled public RSVP received targeted contrast refinements; the public pages otherwise retained their existing dark text on light cloud surfaces. Concierge-specific icons now use a reception bell, including the selected-paper tutor; other unrelated icons remain unchanged.

After the fix, 91/91 Chromium checks passed at desktop and mobile sizes: representative public dark-mode routes, Studio views and dialogs in both themes, photo-overlay contrast samples, keyboard focus and Escape, theme persistence, and Concierge icons. The browser harness used synthetic responses, forwarded no API requests, and blocked mutations and external requests; it did not test real accounts or certify all content, photographs, devices or accessibility. TypeScript, 324/324 automated tests, production build and whitespace checks passed. The existing configuration-script and large-bundle build warnings remain. Preview health, home and route manifest returned HTTP 200; auto-publish is disabled. Existing provider, beta-release and compromised-invite-history limitations above remain unchanged.

## Paper Desk stress-test repairs — 7 December 2026

- [x] Prevent a completed mark save or undo-removal from erasing a newer unsaved annotation passage or note. Keep annotation and working-note drafts per paper while switching, warn before leaving with unconfirmed edits, retain interrupted delete/restore details and retry identities, and preserve existing user data, keyboard access and error handling. Drafts remain in memory and are not a substitute for saving or downloading before leaving.
- [x] Render yellow and green highlights in their respective colors, render highlighting and underlining distinctly, handle Unicode and overlaps correctly, and remove the silent 200-mark display cutoff. Reduce repeated-match work and coalesce adjacent equivalent segments. Quote-based matching still highlights every matching occurrence. For an unusually large estimated workload or more than 3,000 distinct rendered segments, pause abstract marks with a visible explanation and an explicit Show all marks control; showing all can still be slow.
- [ ] Complete durable duplicate-free annotation retries: the new operation ledger and endpoint passed isolated tests, but migration `0019_paper_annotation_operations` is not applied to the shared database and requires the owner's approval. Until then, Preview uses existing mark storage, disables automatic mutation retries, and requires a fresh, paper-bound mark-list check before a manual retry; a late commit can still cause duplicates. Repeatable deletion and conditional note-conflict handling are implemented. Older published clients remain last-write-wins; even the new exact-content comparison cannot detect an intervening A→B→A change. Coordinate a tester-safe upgrade before treating conflict protection as universal. The ledger has an explicit limit of 100,000 operation identities per user/paper, including deleted marks; existing identities remain replayable at the limit.
- [ ] Existing Paper Desk columns in the current database were verified read-only as utf8mb4. A read-only portability checker and fresh-install instructions now flag Latin-1 columns; existing Latin-1 data still needs a separately reviewed backup/conversion. Keep Qwen-only behavior: no Qwen endpoint/model is configured and no live inference has been verified.
- [x] Complete independent reviews, fix confirmed issues, and re-run reproduced failures, bounded browser and disposable-database stress tests, TypeScript, automated regressions, build and whitespace checks. Save an unpublished Manus checkpoint and do not publish or push to GitHub Pages.

Paper Desk verification: 23/23 synthetic mounted-browser scenarios passed with no real API, non-GET, external or AI-prompt requests forwarded; four computed light/dark highlight checks passed. The full suite passed 444/444 tests, plus 15/15 offline charset fixtures and 9/9 original plus 4/4 new disposable MariaDB scenarios. TypeScript, build and whitespace checks passed; existing build warnings remain. The current database's nine targeted columns passed a read-only utf8mb4 check. Preview health was HTTP 200 and readiness was HTTP 503 with Qwen unconfigured. No shared-database migration was applied. Tests do not certify real-account persistence, TiDB write/concurrency behavior, production load, older published code or live Qwen. The tRPC transport now bounds response-body wait time but buffers responses and does not provide streaming or a separate body-size limit.
