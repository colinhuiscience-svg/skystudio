# SKY Studio visual upgrade: creative execution plan

**Status:** Approved on 7 December 2026. The owner subsequently requested the full implementation now, without pausing for a separate v0 review. Keep the final public-deployment confirmation gate. No AI-generated video or feature-review prompts.

## Current priority: one-week beta-readiness sprint

The owner's 7 December instruction approves implementing the beta-relevant competitive plan now. This supersedes earlier planning-only and presentation-only exclusions for this sprint. Preserve existing cloud/brand identity, pages, prices and allowances, Qwen-only behavior, two-person teams and user data. Publication remains separate with auto-publish disabled.

Complete the existing research loop: verified invite access, usable custom focus with a clearly labeled manual/deferred review path, private recoverable drafts, intentional publication, source work and persistent markings, actionable peer feedback, a small owner review/appeal queue, notifications, and short accessible onboarding. Remove invented usefulness scores. Limit operational events to predefined names and scalar metadata; never record research text in analytics.

`server/db.ts` owns row authorization, safe public projections, transactional drafts/coins/rewards, complete owner-scoped export and collaborator-safe account retirement. `server/emailAuth.ts` and `server/beta.ts` own single-use verification/reset/invite binding, trusted email origins and throttling. `server/ai.ts` owns bounded Qwen requests and honest status; `_core/index.ts` owns health and safe request handling. `server/routers.ts` integrates consent and manual review. Minimal additive durable-state changes belong to `drizzle/schema.ts` and reviewed migrations. The existing Home, ResearchDesk, Auth, Teams, OwnerDashboard and Status pages expose those workflows, with small reusable components rather than a new application architecture.

Every Qwen path requires appropriate consent, including all participants whose team history is included and article authors whose work is reviewed. Anonymous model requests are disabled while preserving the public explanatory entry point. Timeouts, concurrency bounds and safe errors leave manual work usable. Wisp keeps zero AI credits: team eligibility does not invent a sending allowance. No alternative model or simulated approval is introduced.

Development and production share a database: tests use mocks or a disposable local database, never real managed users. Migrations are additive and reviewed. Raw invite strings may be replaced with their existing hashes without revoking testers or rewriting history; historical exposure remains an owner follow-up. No real charges, phase changes, public GitHub pushes or publication are included. Valid Resend/sender/inbox proof, genuine reachable Qwen/model evidence, responsible support/moderator contacts, qualified student/privacy/legal review, provider restore evidence and capacity testing remain external release gates. Defer novel social/recommendation engines, institution integrations, expanded teams, new pricing and broad growth features.

## Creative direction: the research room in motion

SKY should feel like a thoughtful student research room, presented with the precision and visual pacing of an editorial product launch. The public site will tell a short visual story through scroll-linked scenes. The studio will use the same visual language with much less motion, so reading, annotating, writing, and responding remain the focus.

This is **Redesign · Preserve**: a substantial visual upgrade that retains the recognizable butler-and-cloud logo, the cloud backdrop, the student-led identity, existing content, all pages, and existing functional contracts. The scroll treatment draws on the *interaction idea* of premium product sites, not a copy of Apple's graphics, wording, or interface.

**Brand essence:** A student-built room for making research questions clearer through peer feedback, source work, and a guide-only AI Concierge.

**Personality:** Curious, composed, capable.

**Voice:** Direct and supportive, with claims limited to what the product actually does. Example: “Make the question clearer. Keep the thinking yours.” Example: “Find evidence. Share work in progress.”

### Creative calibration

- **Business site:** visual variation 6/10; motion 7/10 in the main story, quieter elsewhere; content density 5/10. The homepage earns one signature immersive sequence rather than putting every section in a full-screen animation.
- **Studio:** visual variation 3/10; motion 2/10; information density 7/10. The workspace is an instrument, not a cinematic slideshow.
- **Brand fidelity:** 9/10 on both. Real SKY assets and current voice take priority over generic 3D imagery.
- **Assets:** existing butler-cloud logo, cloud background, user-supplied Colin Hui watermark, and existing interface. Use real, sanitized interface previews only if useful; never invent users, statistics, testimonials, screenshots, or team biographies.

### Design system

- **Colors:** retain SKY's cloud-blue identity and warm paper surfaces. Proposed starting tokens: ink `#182b37`, supporting ink `#334b59`, soft paper `#eaf1ef`, deep night `#13242b`, light night text `#e6eeed`, and existing restrained gold for plan/beta signals. The listed primary text pairs have been calculated above 8:1 on their paired solid surfaces; actual contrast, including on photographs and in every UI state, will be checked during the build. Avoid pure-white page backgrounds, harsh gradients, rainbow color, neon, purple-and-black styling, and decorative shadows.
- **Typography:** retain the existing Google Fonts pairing, Newsreader for display and IBM Plex Sans for body and controls, with IBM Plex Mono reserved for compact metadata. This avoids the previously rejected Inter, Geist, and Space Grotesk look. Tune optical size, tracking, line height, and responsive sizes rather than introduce several new fonts. Provide local/system fallbacks and review whether self-hosting the appropriately licensed fonts is worthwhile for privacy and reliability.
- **Spacing and layout:** use a consistent 4px base scale with stronger 8px groupings. Public pages use asymmetrical editorial alignment and readable line lengths. Studio pages use a stable left navigation and predictable content rails, compact but comfortable reading sizes, clear section dividers, and minimal corner radii. Avoid three identical feature cards, bento grids, fake testimonials, radial orbs, dot grids, and unnecessary ornament.
- **Components:** define reusable, accessible atoms for buttons, fields, dividers, tabs, indicators, and typography; assemble them into navigation, forms, research lists, editor panels, and public sections. This applies the requested UI-design skill's atomic-design approach without generating a mockup or submitting a prompt while the design is under review.
- **Iconography:** use a consistent, restrained functional icon vocabulary. Replace decorative or inconsistent icons as appropriate, without removing functional cloud/plan/badge identity or changing controls. Avoid emoji as decoration, sparkle effects, animated arrows, and hover-driven card movement.
- **Accessibility:** text is real HTML, not embedded in the WebGL scene. Preserve heading structure, screen-reader labels, error messages, visible focus, keyboard access, input semantics, and readable dark/light states. Target at least WCAG 2.2 AA contrast: 4.5:1 for normal text and 3:1 for large text and essential non-text controls.

## Business site: the scroll story

### Homepage storyboard

The existing homepage content remains in its current order and its links continue to work. A single bounded, sticky chapter creates the impression of a scene held in place while scrolling reveals new ideas. The page still scrolls normally; it never captures the wheel or traps the visitor.

1. **Arrival:** The existing SKY logo and small beta indicator sit above an editorial introduction. The main line, “Make the question clearer. Keep the thinking yours,” stays readable immediately. The cloud photograph remains a soft backdrop, with a stable contrast layer behind copy.
2. **A question becomes research:** The scene introduces a restrained paper-like 3D plane and source markers, rendered as an abstract research diagram. A text layer explains publishing work in progress. This is a conceptual visualization, not a fake screenshot.
3. **Evidence and feedback:** As the same scene responds to scroll, the planes separate into evidence, draft, and feedback layers. Existing Paper Desk and peer-feedback explanations become visible beside it. One small motion establishes the relationship; the copy remains selectable HTML.
4. **Concierge and collaboration:** The scene shifts to an organized sequence showing the guide-only Concierge and partnership workflow. The actual product claims, plan limitations, AI disclosures, and links remain unchanged. The user may skip the sequence and reach navigation or the next content directly.
5. **Return to the page:** The sticky scene ends, and the existing feature rows, research-loop information, and account entry points continue in ordinary document flow. No repeated full-screen pinning or long waiting period.

The suggested composition is an art-direction proposal, not new product functionality. Motion progresses in either direction with the user's natural scroll and stops immediately when scrolling stops. At small screen sizes the layout simplifies to a shorter, stacked narrative instead of squeezing desktop geometry into the viewport.

### Other public pages

- **Features:** turn the existing capability rows into a clear editorial sequence, using alignment, typography, and restrained linework rather than a card grid.
- **Pricing:** improve side-by-side or stacked comparison of Wisp, Nebula, and Supernova; keep all prices in USD, existing allowances, descriptions, and sign-in links exactly as currently implemented.
- **Updates:** give the existing V-numbered changelog a legible timeline; preserve the entries and their version labels.
- **Events:** refine the Digital conference hall layout. Preserve the exact beta Luma RSVP URL and its safe external-link behavior; Cornucopia remains unscheduled and its RSVP disabled.
- **Help:** strengthen question hierarchy and animate accordion state changes only where appropriate. Preserve FAQ content and keyboard behavior.
- **About:** retain four clearly labeled team-photo placeholders and their existing placeholder descriptions until real team details and permissions are provided.
- **Beta registry:** make eligibility, account requirements, form fields, consent, loading, success, and error states clear without changing verification or invite rules.
- **Status, legal, authentication, verification, payment admin, owner, and 404:** apply the same color, typography, spacing, and control system without changing access restrictions, forms, policy text, or operational behavior.

## Studio: a calmer, more capable-looking workspace

The existing dashboard uses one `/dashboard` route with state-driven sections. The redesign will preserve that structure and the behavior of selected articles, draft state, dialogs, and navigation.

- **Shared shell:** refine the sidebar, topbar, mobile navigation, beta marker, coin and AI-credit balances, theme control, notification access, focus indicators, and Colin Hui watermark. Keep navigation positions predictable.
- **Research feed and article detail:** improve title, author, metadata, comment, and feedback hierarchy with clear dividers and readable line lengths. Preserve publication, filtering, feedback, badges, author links, and moderation states.
- **Writing and library:** strengthen the editor's spacing, status indicators, inputs, draft list, and save/publish affordances. Do not alter autosave timing, publishing costs, validation, or stored content.
- **Paper Desk:** give the source list, reader, selection/annotation tools, notes, and tutor clear visual roles. Retain article search, PDF/source behavior, highlight and underline selection, yellow marks, annotation deletion, citations, read-aloud, and accessibility. Do not animate text or disrupt active selections.
- **Concierge:** make the conversation, credit balance, consent, loading, error, and unavailable states easy to scan. Preserve the Qwen-only provider, existing credit accounting, and guide-only behavior. No changes to AI prompts, model, or provider are part of this plan.
- **Partnerships and teams:** polish requests, team membership, shared research and shared Concierge states without changing existing plan limits or permissions.
- **Plans, shop, and profile:** improve comparison, USD price visibility, donation and checkout clarity, profile forms, badges, and Supernova customization while retaining existing plan entitlements and server-side authorization.
- **Onboarding and overlays:** align the welcome guide, focus setup, dialogs, toast messages, network banner, empty states, and errors with the same visual system. Preserve their content and behavior, and add no extra blocking startup sequence.

## Motion and technology

### Three.js and WebGL

Use [Three.js][1] for one lightweight, procedural 3D scene in the public homepage's story. It is not currently a top-level dependency, so it would be added only after approval. The 3D scene is decorative and explanatory: it will not replace real buttons, text, inputs, charts, or reading surfaces. Use an intentionally limited number of meshes, simple lighting, and no heavy post-processing or constant particle effects. The current Three.js renderer uses WebGL 2, so a no-WebGL static composition is required. [2]

Load the 3D module only where needed. Render on demand while its section is visible, pause when the page is hidden, cap device pixel ratio, respond to resizing, and handle a lost WebGL context. Clean up animation frames, observers, listeners, GPU geometries, materials, and renderer on unmount. Avoid updating React state on every frame.

### Scroll choreography

Use normal document scrolling, a bounded CSS `position: sticky` region, Intersection Observer for activation, and `requestAnimationFrame` to coordinate scene updates with painting. Use CSS scroll timelines when supported, with a browser-compatible fallback. [3] [4] The result should feel like a sequence is revealed in place without actual scroll hijacking. Users can reverse or jump through the page, use keyboard navigation, zoom, and move to the footer normally. With JavaScript or 3D disabled, all important content remains available as normal HTML.

### Interface motion

Use CSS transitions for normal controls and WebGL only where spatial visuals actually help. UI transitions use a restrained ease-out curve and approximately 150–250ms durations. Press feedback can use the existing `scale(0.97)` and 150ms guideline. Popovers originate at their trigger; fast repeated or keyboard-initiated operations are instant or nearly instant. Avoid `transition: all`, animate transforms and opacity rather than layout properties where feasible, and keep rapid state changes interruptible. No hover-based lifting, fake loading skeletons, or needless page-wide motion.

Honor `prefers-reduced-motion`: present all information in normal flow, remove pinned movement and large transformations, and use a static scene. [5] Motion never controls access to content or changes behavior. Avoid strobing or high-frequency animation.

### Web Audio API

If included after approval, audio is a small optional enhancement, not background music. Default is silent. A clearly labeled user-controlled sound setting can enable a quiet, brief interaction cue after an explicit gesture; mute remains available and the app works identically when sound is unavailable. Never autoplay or use audio as the only feedback. [6]

### Framework versions and open-source choices

The checked-out project actually uses **React 19.2.1, Vite 7.3.7, and TypeScript 5.9.3**, not React 18/Vite 5. The recommended low-risk plan is to retain those existing versions and add Three.js, rather than downgrade a working application solely to match the version numbers in the request. Downgrading would require a separate compatibility and dependency review, a lockfile change, and full regression testing. Your approval should explicitly choose whether to retain the current versions or require the downgrade.

The project already includes Framer Motion, but the proposed scene can use Three.js and native browser primitives without adding another scroll-animation library. React Three Fiber is optional for a larger scene; for one controlled canvas, vanilla Three.js keeps the integration smaller and avoids introducing another React-renderer compatibility constraint. [1] [7]

## Preservation and safety boundaries

The redesign will preserve page routes and labels; form fields and validation; public links; existing legal text; persistent theme and welcome-guide preferences; authentication and verification flows; tRPC contracts; user-generated content; credits, coins, access limits and entitlements; Stripe configuration; and owner/admin protections. No feature under review will be added or prompted into existence. No backend redesign, database migration, AI-provider switch, or new marketing claims is part of the visual pass.

The preview and published application may share a database. Tests must not delete real content, change real entitlements, switch the release phase, send unapproved email, trigger real charges, or alter existing user accounts. Use disposable test data and a genuinely isolated staging database where available. If isolation or external credentials are unavailable, report which end-to-end checks were not completed rather than guessing.

One important source-control issue requires resolution before any future public repository update: the tracked `server/beta.ts` currently contains the beta invite-code list in source before hashing the entries for the database. Determine whether any existing repository copy is public. Move code provisioning to a secure server-side mechanism and rotate affected unused codes only with the owner's approval, because doing so could affect testers. Do not display or commit codes, tokens, passwords, or `.env` files. A source cleanup alone does not remove values already present in Git history. This security repair is separate from the visual redesign and requires an agreed migration and distribution plan.

## Deployment choice: GitHub Pages and functional testing

**GitHub Pages is not a suitable default for the full requested SKY beta.** GitHub says Pages is not allowed as free hosting for an online business or a site primarily providing commercial SaaS, and says Pages sites should not be used for sensitive transactions such as sending passwords. [8] GitHub Pages also serves static files; it cannot run SKY's Express backend, Qwen service, database, email service, or payment webhooks. [9] A separate backend does not by itself resolve GitHub's usage-policy concern. Pages sites are publicly accessible, not a private, link-only beta. [9]

The existing repository does contain a Vite static build, but it has no checked-in Pages workflow or complete configuration for Pages in the current checkout. The existing app also assumes root-relative routes and assets, and its platform-hosted cloud image is not in `client/public`. A project Pages URL under a repository subpath would require base-aware assets and navigation plus a deliberate direct-link/refresh strategy. A custom `404.html` recovery is not the same as a server-side rewrite. Verification links, auth sessions, Stripe returns, readiness requests, and storage would each need separate handling. Cross-origin cookies may also be blocked despite correct CORS. [10] [11]

**Recommended:** use the existing Manus-backed environment for the complete authenticated beta after testing, so frontend, API, and database can remain together. Keep GitHub as the source repository only after a visibility and secrets review. The current published version and the new preview must be treated as separate states. No existing live version will be replaced during design work.

**Alternative if GitHub Pages is essential:** first confirm the intended use with GitHub's policy; only then consider a separately scoped, public, non-sensitive static visual demonstration. It would not be the complete functional app and must not collect passwords or payment details. Any actual backend integration needs a suitable separate host, security design, and explicit approval. This alternative would be a distinct test artifact, not a substitute for preserving the full app.

Qwen remains a separate known blocker: the last preview readiness check reported no explicitly configured Qwen endpoint/model. The visual upgrade will not make Concierge, focus validation, or tutoring operational by itself. Email and Stripe must likewise be verified with their actual providers before claiming that those flows work. See the existing beta setup guide for the owner-controlled provider steps.

## Execution stages after approval

1. **Baseline and protected contracts:** confirm the target hosting choice and framework versions, inspect current git/remote state without overwriting work, inventory routes and behavior, and capture a baseline. Establish semantic light/dark tokens, font sizing, logo/asset handling, and accessibility fixes that do not change product behavior.
2. **Representative v0 for your review:** build a viewable preview of the homepage's core visual direction and one representative studio surface, preferably the Paper Desk or dashboard shell. Show the proposed scroll behavior and static/reduced-motion fallback without changing the rest of the product. Continue through the remaining surfaces now, as explicitly requested after approval.
3. **Complete the visual pass:** extend the approved system across all public pages, studio sections, and utility screens. Add the Three.js scene and restrained motion. Keep styles and new components modular and scoped. Preserve existing handlers, contracts, data, copy, and user-facing states.
4. **Review and test before release:** perform a read-only code and motion review; run TypeScript, unit tests, production build, existing migration checks, and applicable non-destructive integration tests. Verify keyboard and focus, color contrast in both themes, reduced motion, WebGL failure, native scroll behavior, asset loading, and all major journeys on desktop, tablet, and mobile. Inspect at 375px, 768px, 1280px, and 1920px, plus browser zoom and long content. Validate the built site with actual rendered preview checks when authorized; report browser/device or provider gaps.
5. **Performance and handoff:** compare measured pre/post bundle size and actual page performance on representative devices. Targets, not promises: LCP at or below 2.5 seconds, INP at or below 200ms, CLS at or below 0.1 under representative conditions; aim to limit the added 3D chunk to roughly 200 KiB compressed and reduce effects if these targets cannot be met. These are frontend experience targets, not proof that the backend can handle thousands of simultaneous users.
6. **Checkpoint, then explicit release decision:** save a recoverable project checkpoint after checks pass and show you the outcome. Do not immediately publish or push an automatically deploying branch. Ask for your final go-ahead before updating any public test deployment. Use the hosting option you approve and report the actual URL only after deployment succeeds.

## Project structure

- `client/src/pages/BusinessSite.tsx`: retain public pages and content; compose the approved story sections and shared shell.
- `client/src/pages/Home.tsx`, `ResearchDesk.tsx`, and `Teams.tsx`: retain existing studio behavior; extract reusable presentation components only when contracts stay stable.
- `client/src/pages/Auth.tsx`, `VerifyEmail.tsx`, `Legal.tsx`, `Status.tsx`, `OwnerDashboard.tsx`, `AdminPayments.tsx`, and `NotFound.tsx`: visual consistency without changing route or permission logic.
- `client/src/components/`: shared accessible controls, homepage scene boundary, and motion hooks in small separate modules.
- `client/src/index.css` and focused stylesheets: semantic design tokens, light/dark roles, responsive layout, reduced-motion rules, and scoped component styles. Consolidate overlapping CSS carefully instead of replacing the entire file at once.
- `client/public/`: retain the actual logo and creator watermark; validate that the existing platform-hosted cloud background resolves in the chosen deployment, with a solid fallback.
- `vite.config.ts`, deployment configuration, and CI: change only as required by the approved host; keep secrets and server-only values out of browser artifacts.
- Existing server and database modules: preserve their behavior; any security or deployment changes beyond presentation are surfaced separately for approval.

## Approval decisions

1. **Visual direction:** approve “research room in motion” and the staged homepage/studio rollout, or describe what to change.
2. **Framework versions:** retain React 19/Vite 7 as recommended, or explicitly require React 18/Vite 5 and accept the extra migration risk.
3. **Testing host:** approve the existing Manus-backed environment for the complete functional beta, or request a separate GitHub Pages visual-only option subject to GitHub's policy and the limitations above.
4. **Audio:** accept an optional, off-by-default sound control, or omit sound entirely.

The owner has approved this plan and requested the complete build now. Public release remains a separate decision after tests.

## References

[1]: https://github.com/mrdoob/three.js "Three.js open-source project"
[2]: https://threejs.org/docs/pages/WebGLRenderer.html "Three.js WebGLRenderer documentation"
[3]: https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Scroll-driven_animations "MDN scroll-driven animations"
[4]: https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API "MDN Intersection Observer API"
[5]: https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion "MDN prefers-reduced-motion"
[6]: https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay "MDN autoplay guide for media and Web Audio APIs"
[7]: https://r3f.docs.pmnd.rs/getting-started/installation "React Three Fiber installation and React version pairing"
[8]: https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits "GitHub Pages usage limits and restrictions"
[9]: https://docs.github.com/articles/creating-project-pages-manually "GitHub Pages creation, static hosting, and visibility"
[10]: https://vite.dev/guide/build "Vite production build and public base path"
[11]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS "MDN cross-origin requests and credentialed cookies"


---

# Archived project planning history

The following is historical project context. Where it conflicts with the approved plan above or the current source, the approved plan and current source control. In particular, SKY remains Qwen-only.

## Pass 3 implementation decisions

Replace the prototype-only Manus OAuth login surface with application-owned email/password authentication. Signup creates a user record with a scrypt password hash, a short-lived hashed verification token, and the initial 10-coin balance; Resend sends the verification link. Login checks the password and verified timestamp, then signs the existing `webdev_app_session` cookie with the project JWT secret so Preview and the current protected tRPC procedures continue to work. Add a dedicated `/verify-email` route that consumes the token and returns the user to login. Passwords are never logged, returned to the browser, or persisted outside the hash.

The Concierge will call the Hugging Face chat-completions endpoint for every authenticated prompt, preserving the last eight turns as context. Remove the stock-response fallback from the normal user path; provider failures become a visible, specific service error so the product does not pretend that canned text is generated by the model. The pre-login preview can remain a clearly labeled sample, but the authenticated Concierge must be model-backed.

Refresh the visual system with a generated, text-free sky-and-cloud background stored in project assets and applied as a low-contrast atmospheric layer so dense research content remains readable. Refine typography by loading a serif editorial display face for major research headings and a neutral sans-serif for controls/body copy; preserve the compact labels and accessible contrast.

## Additional structure

- `server/emailAuth.ts`: password hashing, verification-token lifecycle, session-cookie issuance, and Resend delivery.
- `client/src/pages/VerifyEmail.tsx`: verification link consumption and success/error states.
- `drizzle/schema.ts`, `drizzle/*.sql`: password credentials, verification timestamps, and one-time token persistence.
- `client/public/sky-clouds.webp`: generated atmospheric background asset used by the app shell.

## Approved feature pass

Implement the approved first research desk slice: unified ArXiv/PubMed search, native in-app PDF reading, saved papers, quote annotations/highlights, side-by-side notes, and an in-context AI tutor/glossary. Keep the existing student research feed and Concierge intact.

Implement Stripe in sandbox/test mode only. Keep the confirmed one-time catalog: 10 coins $2, 30 coins $5, and 75 coins $10. Replace the old Premium/coffee offers with three subscriptions: Wisp $3/month with 30 coins and no Concierge allowance, Nebula $8/month with 75 coins and 100 AI credits, and Supernova $18/month with 150 coins, 300 AI credits, profile decorations, founder DM requests, and beta access. Harden Checkout with server-side pricing, Stripe idempotency keys, signature-verified webhooks, event idempotency, Stripe-hosted receipts, subscription cancellation through the Stripe Billing Portal, transparent renewal/refund disclosures, and an admin-only payment-event view. Add draft legal pages and a launch checklist labeled for qualified-lawyer review.

## Architecture additions

- `server/research.ts`: server-side ArXiv and PubMed adapters with normalized paper records; no provider keys in the browser.
- `drizzle/schema.ts` and `server/db.ts`: saved papers, annotations, side-by-side notes, AI-processing consent, checkout idempotency, and payment-event metadata.
- `server/routers.ts`: protected research/library/note/tutor procedures, consent update, Stripe portal, and admin payment events.
- `client/src/pages/ResearchDesk.tsx`: search results, paper reader iframe, highlight/annotation composer, notes panel, and in-context tutor/glossary panel.
- `client/src/pages/Legal.tsx` and `client/src/pages/AdminPayments.tsx`: draft policy pages and admin-only payment event list.
- `client/src/pages/Home.tsx` and `client/src/App.tsx`: navigation, consent affordance, legal/admin routes, and research desk entry point.

## Constraints and design

Stripe card data stays on Stripe Checkout. Secrets remain server-only. Checkout prices are defined on the server, receipts are handled by Stripe, webhooks are signature-verified and idempotent, and no Stripe Connect or payouts are introduced. Legal copy is draft text for lawyer review, not a claim of compliance or legal advice. AI use requires explicit user consent and includes an accuracy/professional-advice notice.

Design movement: a quiet digital reading room with a pale atmospheric sky, dense research utility, and restrained editorial typography. Use a split-pane paper desk—search/library rail, large reader surface, and persistent notes/tutor rail—with cloud-blue source badges, yellow/green quote marks, and serif research titles paired with compact sans-serif controls.

## AI-credit and support model

The Concierge uses a separate AI-credit allowance, not publishing coins. Wisp has no Concierge allowance; Nebula receives 100 successful Concierge or paper-tutor responses per monthly reset; Supernova receives 300. A credit is consumed only after consent is present and the provider returns successfully; provider failures refund the credit. Focus validation and community feedback moderation remain product-level operations rather than user Concierge conversations. The UI shows remaining credits and the active cloud tier.

SKY no longer presents a Buy Me a Coffee product or support link. All paid plans are SKY-owned cloud memberships with server-side Stripe pricing and verified webhook entitlements.

## Integrated business website pass

Keep one SKY Studio application and one account system. The public business site becomes the unauthenticated front door at `/`, with shared pages at `/features`, `/updates`, `/events`, `/help`, and `/about`. The existing authenticated research workspace moves to `/dashboard`; `/auth` remains the email/password sign-in and signup route, and successful login redirects to `/dashboard`. Logged-out visitors who attempt `/dashboard` are sent to `/auth` without losing the public-site navigation.

The public site uses the existing SKY butler-cloud logo, cloud atmosphere, editorial/sans typography, and research-workspace language, but presents a restrained SaaS overview rather than a card-heavy marketing funnel. Its content is placeholder data for now: feature groups, changelog entries, events, FAQs, and About Us copy.

Add a protected `testerRegistrations` table keyed uniquely by user. The Alpha/Beta page may be viewed publicly, but submission requires a verified account whose server-side beta invite is redeemed and whose email is verified. The server—not the browser—checks invite eligibility, stores track/device/interest/availability/consent, prevents duplicates, and returns explicit eligibility, success, waitlist, and error states. The invite-code rule is configurable later without changing the public page.

Use a small route-aware `BusinessSite` component for public pages and a reusable `PublicHeader`/`PublicFooter`. Do not duplicate authentication or payment logic; public CTAs link to `/auth` or `/dashboard`, and existing Stripe plan checkout remains inside the dashboard. Keep the route manifest synchronized, add the tester migration through Drizzle, then run checks and Preview verification before the checkpoint.

## Student-led positioning

The public acquisition voice is explicitly “built by students, for students.” Hero copy, FAQ, About placeholders, and the image-led Reel should foreground peer language, unfinished student research, and practical next steps rather than institution-first or corporate claims. Use the existing approved visual assets and deterministic renderer for ad refreshes so new creative can be produced without additional generative-video credits.

- Typography system: IBM Plex Sans for interface/body and metrics, Newsreader for editorial/display and research headings, and IBM Plex Mono for compact metadata/data labels; this replaces the previous Inter + Space Grotesk pairing.

## UI refinement pass
Use a quiet editorial interface rather than decorative dashboard tropes: the public homepage presents its three product capabilities as a numbered research sequence, while dense workspace surfaces keep borders, whitespace, and source hierarchy doing the work. Remove the active gradient washes, reduce shadow dependence, tighten corner radii, and keep the cloud image as the only atmospheric background layer. Functional Lucide icons remain where they improve recognition or accessibility; decorative checkmark and emoji badges are removed.

Motion is feedback-led and transform-first. Route surfaces enter from opacity 0 and scale .97, buttons press to .97 for 150ms, hover does not lift cards, password failure shakes and reddens the password field for 360ms, and FAQ answers expand in place with `interpolate-size: allow-keywords`. Reduced-motion users lose movement but retain state/color changes.

## Legal safeguards and rhythm normalization
Signup now requires a 13-or-older confirmation and explicit Terms/Privacy acceptance, with timestamp fields persisted in the user record. Subscription plan actions disclose monthly automatic renewal, Stripe portal cancellation, and access through the paid period. The prototype explicitly remains free of session replay, behavioral recording, analytics, and marketing email. A lawyer-review DMCA/copyright reporting draft and safe-harbor launch guidance are available under `/legal/dmca`. Shared spacing and line-height tokens normalize page rhythm, including the public hero stack.

## Beta release and owner operations decision
The current release is beta-only and is visibly labeled beside SKY branding. Fifteen hashed, single-use invite codes create accounts that retain free Supernova access only while the release phase is beta; moving to public deployment preserves accounts, research, and the beta-tester badge while revoking that temporary entitlement. Owner operations live behind a separate server-validated session code and expose a selected article window, account growth, feedback, donation totals, and the phase control. The generated Drizzle migration was reviewed locally before being applied to the shared database.

## Achievement and donation decision
Badges are derived from durable activity rather than client claims: 10 published articles, 10 approved comments, beta tester status, and donor status. The heart donor badge is the only donation recognition and does not unlock product features. Donations use one-time Stripe Checkout with server validation, a $1 minimum, and a bounded currency amount for payment-provider safety; paid cloud plans remain recurring subscriptions.


## Dashboard and business-site verification pass
The public site now includes a route-aware Pricing page for Wisp ($3), Nebula ($8), and Supernova ($18), with sign-in CTAs that do not initiate logged-out Stripe checkout. Public branding is SKY STUDIO with a separate BETA marker; Help is labeled FAQ / Help and remains the explicit FAQ surface. Beta registration is invite-code based after verified email, with fifteen single-use codes seeded from the server-side list; public-phase revocation preserves the beta badge identity.

The dashboard now enables the existing ThemeContext as a persistent light/dark switch, with a compact topbar control and contrast-aware dark tokens for cards, inputs, plan surfaces, Paper Desk, and atmospheric cloud backgrounds. Subtitle color and shared rhythm were strengthened, and plan action/renewal-note spacing was normalized. Paper Desk renders a selected abstract substring as an escaped yellow mark, while annotation text remains stored as plain text.

The Concierge defaults to the Qwen model family for Hugging Face, Ollama, and configured managed fallback names, while explicit environment overrides remain authoritative. A provider-status helper reports the configured provider/model family and tests verify Qwen configuration; runtime credentials or an Ollama service are still required for a live response, so the UI and delivery notes do not claim availability that has not been observed. Non-destructive tests cover zero-boundary publishing and AI credits, plan allowances, partnership limits, invite-code eligibility, and the public article-list route contract. Validation includes typecheck, ten passing Vitest tests, production build, route-manifest JSON, whitespace checks, and a local health response.
