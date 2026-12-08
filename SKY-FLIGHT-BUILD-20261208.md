# SKY Studio: Pilot Your Thinking build

8 December 2026. Built under the user's approval, for an unpublished canonical checkpoint. The public homepage combines runway entry, custom focus, Paper Desk evidence, optional guide-only Concierge, peer partnership, school research, plan comparison, FAQ and final landing into one continuous cloud-and-aircraft journey.

## Delivered behavior

One licensed Three.js aircraft remains the anchor. Native scrolling, reverse scrolling and itinerary links determine the pose; there is no scroll hijack, timed startup, forced waiting or pointer-capturing canvas. A second aircraft appears only in the wingmate chapter. Pricing and FAQ remain exactly still in the timeline, followed by a short final descent and resting endpoint. All headings, prices, questions, buttons and email links are HTML. Native details expand the document, not a fixed reading box.

The public mark controls demonstrate yellow/green/underline/clear locally. The guide-only example switches illustrative coaching text without a model call. Both are clearly labelled examples, not actual papers, student results or saved work. Read without motion uses the same content without scene pinning, preserves chapter position and respects OS reduced motion. Mobile stacks the chapter text, with a smaller scenic area and ordinary-flow pricing/FAQ. Scene initialization/model/WebGL/context failures preserve the static poster/cloud photograph and all content. Rendering is demand-driven, paused hidden/offscreen, with bounded DPR/cloud counts and complete asynchronous/GPU cleanup.

Existing branding, cloud photo, Newsreader/Plex fonts, yellow beta indicator, footer and Colin Hui watermark remain. Public Features, Education, Pricing, Help and other routes are unchanged. Individual public plan facts are shared by both homepage and pricing page, preserving USD $3/$8/$18 and their existing allowances. School Education reuses the unchanged email-only offering. Dashboard, Paper Desk, backend, shared database, invite/auth mechanics, Qwen-only policy and existing source/save repairs were not modified.

## Verification and findings

The final verification receipt is appended below after completion. Dedicated offline tests cover nine semantic sections, declared links, existing prices and FAQ answers, school inquiry, illustration labels, static-first server output, brand/credit assets, the self-contained GLB, deterministic reverse/clamped poses, reading holds, wingmate-only visibility, final landing and native section geometry. Existing public regression checks now follow the composed homepage rather than assuming the old shallow hero structure.

One independent read-only source review initially found two mobile issues: a fixed viewport reading line could select the preceding chapter after an itinerary jump, and a legacy grid selector could split the school offering. The implemented reading offset measures below actual sticky chrome. The school rule has greater scoped specificity than the legacy rule. Targeted geometry/rendering regressions and source-cascade checks passed after these repairs. See `docs/flight-integration-review-20261208.md` for the bounded review and resolution record.

The aircraft is Small Airplane by Vojtěch Balák under CC BY 3.0, visibly credited on the homepage. The GLB is 36,200 bytes, 584 triangles, six primitives, with no external buffers/textures or required extensions. Model plus source poster total 419,880 bytes; this is a low-poly licensed aircraft with refined materials/lighting, not a photorealistic scan. The renderer and GLTFLoader are lazy build chunks. Existing large-bundle/configuration-script warnings remain.

## Remaining limits

No new executable browser acceptance, screenshot pass or physical iPhone test was performed for this homepage. Responsive geometry, lighting, actual native-jump behavior, context-loss recovery and device frame rate still require runtime/device observation; source and automated checks are not a visual or accessibility certification. Prior dashboard browser evidence remains historical, not proof of the new homepage.

Health is HTTP 200 and the database is reachable. Readiness intentionally remains HTTP 503: Qwen endpoint/model, email delivery, Stripe flows, restore evidence, production capacity, support operations and legal review remain unverified. This visual build does not apply annotation migration0019/journal, change provider selection, rotate exposed invites, submit AI prompts, send emails, charge payments or write shared test data. The existing limited no-JavaScript summary remains a summary, not a fully functioning site. No Manus publication or GitHub Pages update is included.

## Final verification receipt

After the final mobile corrections: `pnpm check` passed; `pnpm test:audit` passed 1,107 Vitest tests in 52 files plus the existing standalone database55/billing48/auth29/Composer29 runners; `pnpm build` passed with the pre-existing configuration-script and large-bundle warnings; scoped Prettier and `git diff --check` passed. The final focused flight/public suite passed 119 checks in six files. No real APIs, provider prompts or shared writes were used by these tests.

Read-only local HTTP returned 200 for home, Education, Pricing, Help, health, the valid 17-route manifest, aircraft model, poster, cloud photo and credits. Readiness remained 503 with a reachable live database and the existing external gates. The corrected mobile school selector has three class selectors versus the legacy rule's two; the pure sticky-stack calculation reproduces the reported mobile jump geometry. These are source/automatic/HTTP checks, not browser observations.

Canonical `origin/main` was fetched and remained at the preceding `62b4812` checkpoint before saving. The managed configuration confirmed `publishing.auto_publish=false`, Manus as canonical repository and the reused Preview server on port3000. No protected server/shared/schema/Studio/auth/router/logo-metadata file changed in this build. Only the intended homepage modules/assets, public composition regression and project design/evidence notes are included in the new checkpoint.

## Latest revision: side-by-side cinematic miniature flight

The preceding receipt is historical. The user rejected the first visual result saved at `dbf48c4e52c55af8ed69c0e9a663b38f0abe194d`, then requested a full-screen cinematic homepage. At 17:43 on 8 December the user superseded that direction with text alongside a persistent cinematic miniature world, scrolling text transitions, idle propeller animation, buildings and trees. This section records that latest implementation, not visual approval of the previous build.

Desktop now has unboxed editorial text beside the persistent right scenic rail. Mobile has a compact sticky upper scene and readable ordinary-flow text. The fixed homepage header is transparent and borderless; the compact lower itinerary replaces the second top toolbar. All nine chapters, prices, FAQ answers, school email inquiry, account links and SKY identity remain. Chapter-state transforms support text shifts even without scroll-driven CSS; desktop scroll-driven CSS is an enhancement. Prices and FAQ are excluded from the text transforms, and camera progression holds during their reading intervals.

### Scene and license facts

The animated aircraft is a detailed FlightGear C172P, converted from the verified upstream snapshot with original author/contributor notices retained. The GLB is 3,062,408 bytes, 44,969 triangles, 136 meshes and 13 embedded images; no external image or buffer fetches are required. Paint/glass/normal maps, warm directional sunlight, cool fill, a locally generated PMREM environment and geometry shadows support the scene. `flightLandscape.ts` adds instanced miniature terrain, roads, buildings/windows/roofs and organic trees. `flightAtmosphere.ts` adds bounded raymarched clouds adapted from the official Three.js MIT example.

The C172P retains GPL v2, not an attribution-only license. `/flight/C172P-LICENSE.txt` and the complete 13,869,801-byte `/flight/c172p-source.zip` are public and linked in credits. The archive contains original model/textures, LICENSE, README, Thanks, author/animation XML and the reproducible converter. The old CC BY 3.0 model/poster remain static fallbacks and are credited separately. The cloud-shader MIT notice is in `/flight/THREE-LICENSE.txt`. These asset-specific licenses do not relabel the surrounding application.

Only the propeller phase advances with time. Camera/world/cloud movement is scroll-driven. Visible idle draws are capped at desktop30/mobile24/low-power-or-software15 per second; these are limits, not measured frame-rate guarantees. Hidden/offscreen work cancels the stored frame and resets the rotor timestamp; resumed elapsed time is bounded. Recognized software WebGL skips the volumetric layer, uses the original cloud photograph, fewer landscape instances and DPR1. Hardware gets bounded volumetric clouds and capped DPR.

### Verified results and bounded findings

One independent read-only source review found no confirmed blocking finding in the initial seven-module integration. It verified the shader contract, actual-model readiness callback, supplied-model local-X propeller pivot, scroll offsets and cleanup paths. It did not certify runtime rendering. The parent subsequently removed a retained-canvas cleanup hazard: forcibly losing a context during effect cleanup can prevent a replacement renderer from initializing on React/Preview's reused canvas. Explicit shadow-target, model/texture/PMREM and renderer-cache disposal now replaces deliberate context loss. Prior HMR/loading captures showing the red poster are not detailed-scene visual evidence.

After a clean live Preview reload, the detailed aircraft actually drew: `data-scene-status=ready`, `data-scene-ready=true`, canvas opacity1/visibility visible, fallback opacity0/visibility hidden, context not lost and software quality simplified. A bounded 1.5-second idle sample observed 1,116 indexed draw calls with unchanged scroll position. This establishes continuing visible rendering, not a frame-rate measurement or proof of every propeller angle. The live view then showed the detailed aircraft and miniature buildings/trees rather than the old poster.

Native pricing navigation selected chapter6, with the same canvas and ready scene; reverse navigation selected evidence chapter2, again retaining that canvas. Desktop had no horizontal overflow. Read without motion removed the canvas and retained chapter2; using the actual Enable flight motion label restored one ready canvas and chapter2. An initial resume check looked for the wrong button label and was corrected; it was not an application defect. No API mutations or account/provider actions were performed by these probes.

The full disconnected audit before the final cleanup/text-fallback refinements passed 1,107 Vitest tests in52files and database55/billing48/auth29/Composer29 standalone checks. After the final functional edits, TypeScript and all60 affected flight tests in4files passed, including5 new detailed-asset/license/idle-lifecycle/scenery/layout regressions; the production build passed. Source-contract tests are not GPU emulation. Scoped Prettier and Git whitespace checks passed. Existing configuration-script and large-bundle warnings remain.

Read-only HTTP returned200 for home, Education, Pricing, Help, health, the valid17-route manifest, detailed GLB, source ZIP, credits and both new license files. Readiness remains503 with the prior external launch gates. Canonical `origin/main` was fetched and remained at `dbf48c4`; no remote integration was needed. Configuration confirmed Manus canonical and auto-publish false. No protected page/server/shared/schema/auth/framework/entitlement file changed in this revision; no shared writes, migration0019/journal, provider prompts, email/payment actions, invite rotation or public deployment occurred.

### Remaining limits

The observed browser uses software WebGL; hardware cloud rendering, physical iPhone behavior, exact frame rate, sustained device thermals and photographic realism remain unverified. Earlier desktop/mobile screenshot-tool captures show loading/static fallbacks and establish layout only, not detailed scene quality. The new scene is a lit miniature illustration with a detailed simulation aircraft, not a photographic scan or ray-traced production. All content remains independently usable if WebGL fails. Qwen/email/Stripe/restore/capacity/support/legal gates and the separate annotation migration/journal decision remain open.

### Final live reload and save receipt

A bounded Preview hot reload retained the identical canvas with both saved/current WebGL contexts not lost and scene ready. Returning to the runway selected chapter0. The final affected TypeScript/tests/build command exited0. Only the listed homepage implementation/assets and project notes are saved to canonical `origin/main`, with auto-publish false. The checkpoint SHA is supplied by the accepted Git push receipt; no separate public release was requested.
