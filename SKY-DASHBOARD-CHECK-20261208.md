# SKY dashboard mechanics check — 8 December 2026

Two additional paper-search/save boundary defects were reproduced and repaired. The full current dashboard browser matrix passed with synthetic data, and the repaired source passed the full disconnected regression suite, TypeScript and production build. A real read-only search returned papers from both arXiv and PubMed. These results do not certify every live-account workflow or beta launch readiness.

The proposed public aircraft/cloud journey remains **pending approval and unimplemented**. Only the source repairs, regression tests and planning/evidence documents changed. No shared user data, schema, invitation, plan or Qwen setting was modified; nothing was published.

## Repairs

**A stalled source could suppress completed results.** The adapter previously waited for every requested source without its own deadline. A PubMed fetch or response body that remained pending prevented finished arXiv papers from being returned. Each requested source now has one explicit 10-second total budget, covering its entire fetch/body sequence. Every fetch receives an AbortSignal, and an operation-level race settles even non-cooperative test promises. Timers are cleared and late failures are consumed. Successful partial results retain their named-source warning; failed empty results are not misrepresented as a successful search with no matches.

**A valid multi-author paper could be found but never saved.** A well-formed 160-author source fixture produced a 4,318-unit citation, exceeding the existing 2,000-unit save boundary. Discovery now preserves in-bound citations and shortens only overlong citations at Unicode grapheme boundaries with a visible ellipsis. Original source/PDF URLs remain intact. The unchanged paper payload now passes the real protected save procedure to the mocked persistence layer once. Existing stored papers and security limits were not rewritten.

Production code changed only in `server/research.ts`. The 32 new app-owned regressions are in `server/research-source-boundaries.test.ts`. Both failures were observed before repair and the source/save reproductions passed afterward. No new annotation or Composer defect was established by the focused reviews.

## Current evidence

The full `pnpm test:audit` run passed 1,052 automatic tests in 49 files and the separate database 55, billing 48, authentication 29 and Composer 29 checks. All use disconnected/mocked boundaries. `pnpm check`, `pnpm build` and `git diff --check` passed. Existing configuration-script and large-bundle build warnings remain; they were not hidden or relabeled as new failures.

The broad Chromium replay passed **429/429 checks**, spanning 375, 768, 1280 and 1920px widths in light/dark themes, the established public-route matrix and nine Studio sections. It also exercised feed searching/sorting, dialogs, keyboard/focus behavior, auth-state recovery and dirty-work preservation. Its **47 axe scans** reported zero violation categories and it recorded zero runtime errors. This is sampled automated accessibility evidence, not a certification of every page, photograph, device or screen-reader interaction. The matrix predates the two source-only repairs; no UI was changed by those repairs.

The dedicated Paper Desk replay passed **14/14 scenarios**: actual mouse selection and clipboard input, yellow/green highlights, underlining, working notes, save/reload, paper isolation, undo/delete/restore, repeated actions, input boundaries, failure/manual retry, overlaps, delayed responses, newer-draft preservation and note conflict review.

The mobile/desktop quota replay passed **10/10 scenarios** at 390 and 1280px. Rejected undo retained the removed passage, note, color and style; other deletion remained usable. Ambiguous responses retained operation identity and newer drafts. These ledger-ready cases used a synthetic ledger, not the still-unapplied shared migration.

The new paper-search replay passed **8/8 scenarios** on mobile/desktop, then passed **8/8 again after repair**. It covered empty/short input, trimmed Enter submission, source switching, partial-source warnings, retry, genuine empty versus outage, preserved unsaved notes and a late old-source response that must not replace new-source results. All browser API replies were synthetic or blocked. The safety ledgers record zero real API, non-GET or external requests forwarded by the browser, and zero AI prompt requests; only allowed loopback static GETs were forwarded. Representative recovery screenshots were inspected.

The new focused source/save tests passed **130/130** across four suites. The original isolated reproductions passed **5/5** after repair. Independent focused saving/session tests also passed 155/155, with separate Composer 29/29 and actual-Home hook integration 39/39. These are overlapping subsets, not extra tests to add to the full-suite count.

## Real connectivity and public sources

The real Preview backend returned **HTTP 200** for `/api/health`. `/api/readiness` returned **HTTP 503**, correctly reporting a healthy core with unresolved release gates; its live database check reported reachable. A bounded read-only sample completed **100/100 requests at concurrency 10** with zero transport failures: 50 health responses were 200 and 50 readiness responses were the expected degraded 503. This is not a concurrency/capacity benchmark.

A credential-free GET to the protected paper-search RPC returned **401 JSON**, not an HTML fallback. It verified transport/authorization, not authenticated search or saving.

After repair, one direct read-only public-source adapter query for **solar energy** returned **24 papers: 12 arXiv and 12 PubMed**, with no unavailable-source warning, in approximately 9.9 seconds. It used no account, database write, Qwen inference or payment/email provider. Source response time and relevance can vary; this is one successful actual lookup, not an availability guarantee or an authenticated save/reload test.

## Limits that remain

Qwen endpoint/model configuration is absent. Concierge, tutor and automatic focus validation cannot be presented as operational. Email delivery, genuine signup/verification/reset, the real Stripe flow, restore, legal/support operations and production capacity remain unverified. The readiness 503 must not be concealed to make the website appear launch-ready.

The shared annotation operation ledger migration 0019 is still unapplied; its separate journal authorization remains pending. Legacy mark retry uses a fresh, paper-bound list review, but an ambiguous late commit can still cause duplicates without the ledger. The synthetic lost-response cases do not remove that operational limitation.

Marks remain quote-based: identical text occurring multiple times in an abstract is marked at every match, not independently anchored by position. PDF selection/embedding depends on the external reader; the in-app abstract marking and source fallback are the tested capabilities. Unsaved Paper Desk drafts/retained details remain memory-only and must be saved or copied before leaving. Older clients can remain last-write-wins, and exact-content note comparison does not detect an intervening A→B→A change.

No real-user write/reload, shared TiDB write concurrency, cross-device/session persistence, real browser cookie policy or thousands-user capacity was certified. No schema migration, live charge/email, AI prompt, account/code rotation, GitHub Pages update or public deployment occurred.

## Evidence files

[Final full regression log](/home/ubuntu/sky-flight-20261208/dashboard-regressions-final.log), [TypeScript log](/home/ubuntu/sky-flight-20261208/typecheck-final.log) and [production build log](/home/ubuntu/sky-flight-20261208/build-final.log) record the final source checks.

[Full browser matrix](/home/ubuntu/sky-flight-20261208/browser-matrix/results.json), [Paper Desk scenarios](/home/ubuntu/sky-flight-20261208/paperdesk-browser/results.json), [quota recovery](/home/ubuntu/sky-flight-20261208/quota-browser/results.json) and [post-repair search replay](/home/ubuntu/sky-flight-20261208/paper-search-browser-final/results.json) record synthetic UI results and safety counts.

[Final backend observations](/home/ubuntu/sky-flight-20261208/backend-observations-final.json), [bounded connectivity sample](/home/ubuntu/sky-flight-20261208/connectivity-smoke.log), [protected search transport](/home/ubuntu/sky-flight-20261208/protected-search-transport.json) and [actual public-source lookup](/home/ubuntu/sky-flight-20261208/live-public-source-search.json) distinguish real read-only checks from browser fixtures.

The [source repair/reproduction report](/home/ubuntu/sky-flight-20261208/paper-search-repair-review.md), [Paper Desk source review](/home/ubuntu/sky-flight-20261208/paperdesk-source-review.md) and [saving/session source review](/home/ubuntu/sky-flight-20261208/saving-connectivity-source-review.md) provide the focused findings and test commands.
