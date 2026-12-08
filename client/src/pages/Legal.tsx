import { Link } from "wouter";

const sections: Record<
  string,
  { title: string; eyebrow: string; body: string[] }
> = {
  terms: {
    eyebrow: "Draft / qualified legal review required",
    title: "Terms of Service",
    body: [
      "SKY Studio is a student research-sharing workspace in private beta. Access may require an invite, features may change, and services may be unavailable during testing. Every new account, including an invite account, must verify its actual email address; an invite does not verify email. An invite binds to a single account forever and is not recycled after account closure. Existing verified testers and consumed invite bindings are preserved.",
      "You are responsible for the accuracy, permissions, safety and lawful use of material you upload or share. You retain ownership of your research, notes, annotations, profile content and team work. You grant SKY the limited permission needed to host, display, secure and deliver that content to the audiences and teammates you choose. Do not upload confidential institutional data, sensitive participant information or work subject to restrictions you cannot satisfy.",
      "Partnership requests require acceptance and create two-person team rooms within the existing plan limits. Team membership is free, but AI model requests are not an included unlimited service. Wisp has a partnership limit of 10 and zero AI credits. A shared UI plan gate labelled Wisp+ does not create an AI allowance: sending requires Nebula, Supernova or beta credits, required AI consent and an available SKY0.1 host. Block and no-contact restrictions apply to collaboration and related notifications.",
      "AI processing is explicit and optional. Without consent, or when AI is unavailable, a custom focus can be saved as unverified and pending human review and feedback can be saved for human review without pending rewards. AI review of feedback requires both the article author's and feedback writer's consent. Shared-team processing requires consent from every current member and every historical team writer whose content is included, not just the person sending the request. Anonymous public Concierge content is explanatory only and does not make model requests.",
      "The guide-only AI Concierge can be inaccurate, incomplete or unavailable and is not professional advice or verified scholarship. The SKY0.1 endpoint and model are not configured or verified yet; no alternate-model fallback is offered. An accepted model alias is not proof of the deployed model's identity or provenance. Verify important claims independently and do not rely on AI for legal, medical, financial, safety or accreditation decisions.",
      "The Wisp, Nebula and Supernova catalog prices are USD $3, $8 and $18 per month. Monthly subscriptions are intended to renew until cancelled through the payment provider; the current payment integration is test-mode only. Cancellation timing, refunds and live-provider behavior require external verification and reviewed terms. Coins are a participation allowance, not stored cash or a financial instrument. Free Supernova for verified invite accounts is temporary during beta, not a promise of free hosting, unlimited AI or permanent paid benefits. Accounts remain after the beta phase unless closed.",
      "Account closure retires your identity, removes private work and invalidates sessions. Published and shared contributions, teammate rows, consumed-invite tombstones and financial records can remain; closure is not deletion of every record or of other people's contributions. Payment-provider subscription cancellation is a separate follow-up and is not automatically performed by SKY account closure. Use the provider's cancellation channel before closing an account and retain your receipt.",
      "The owner has confirmed retaining the existing 13+ beta admission. Worldwide remains the intended scope; all-age access is a longer-term target subject to legal review, not current beta eligibility. Signup still requires confirmation that you are 13 or older. Support is colinbearrr@icloud.com. Broader admission and applicable parental-consent procedures are not implemented or legally cleared. Moderation and incident responsibilities, response times, governing law, dispute terms and final retention periods remain unconfirmed. The support address is not asserted to be a statutory designated agent. Qualified student/privacy/legal review is required before launch, without a silent change to existing testers’ access.",
    ],
  },
  privacy: {
    eyebrow: "Draft / qualified legal review required",
    title: "Privacy Notice",
    body: [
      "SKY stores password hashes, account and profile information, research posts and drafts, revisions, saved paper metadata, annotations, notes, feedback, conversations, collaboration records, reports and payment status needed to operate the workspace. The implemented payment path uses Stripe-hosted Checkout; SKY does not request raw card details in its own forms. This is not a payment-security certification.",
      "AI processing requires explicit, optional profile consent. With the required consent, prompts and relevant focus, article, feedback, paper or team context can be processed by the configured external SKY0.1 host. Feedback requires both the article author's and feedback writer's consent; team context requires all current members and historical writers represented in the thread to consent. Turning consent off prevents new consent-gated requests, but cannot recall data already sent to a provider.",
      "The SKY0.1 endpoint and model are not configured or verified yet. The host's identity, model artifacts, licence, location, logging, retention, security, training use and cross-border processing require direct confirmation. SKY cannot guarantee that an external host will not use submitted content for training. Do not send confidential, restricted or sensitive material; a model-compatible name or API response is not proof of provenance or privacy policy.",
      "Research search requests contact external literature services such as ArXiv and PubMed. Opening source links or loading externally hosted papers and PDFs contacts the respective hosts, which may receive normal connection information and apply their own terms and privacy practices. These research connections are separate from optional AI processing and are not eliminated by switching AI consent off.",
      "SKY's optional beta activation metrics require a separate betaMetricsConsent opt-in, off by default. They use named scalar events such as studio_opened, focus_saved, draft_saved, article_published, feedback_submitted, paper_saved and onboarding_completed, with only restricted categorical metadata. They do not include draft, article, feedback or message text, arbitrary metadata or session replay. Opting out stops new beta activation-event recording; it does not turn off necessary account, security, financial or review records and aggregate operational counts.",
      "Manus hosting analytics is currently enabled (analytics.enabled is true). It is separate from SKY's beta-metrics opt-in, and this notice does not claim there is no third-party analytics or behavioral measurement. Hosting analytics scope, consent requirements, retention and processor disclosures still need owner and qualified legal review. No application session-replay feature or marketing-email program is currently implemented; any future marketing program needs a separate opt-in and unsubscribe path.",
      "The profile export is owner-scoped and includes the supported account, research, revision, annotation, note, feedback, conversation and transaction records without exposing credentials or another person's private workspace. Closing an account retires its identity and invalidates sessions, removes private work, and preserves published/shared contributions, teammate rows, consumed-invite tombstones and financial records where needed. Account closure does not cancel provider subscriptions or prove erasure from historical provider backups. Final retention, backup expiry and rights-request procedures are UNCONFIRMED.",
      "This is not a GDPR, CCPA, COPPA, HIPAA, PCI DSS or SOC 2 compliance claim. The owner has confirmed retaining the existing 13+ beta admission. Worldwide remains the intended scope; all-age access is a longer-term target subject to legal review. Support is colinbearrr@icloud.com. Child-privacy and parental-consent procedures, jurisdiction-specific rights, moderation responsibilities, retention, processors and transfer terms require qualified review before launch. No new eligibility rule for existing testers is established by this draft.",
    ],
  },
  acceptable: {
    eyebrow: "Draft / qualified legal review required",
    title: "Acceptable Use",
    body: [
      "Do not use SKY to harass, impersonate, spam, expose private personal data, infringe rights, manipulate peer feedback or submit work you did not create or have permission to share. Do not upload unlawful material or sensitive research participant information.",
      "Do not misuse SKY's brand or third-party content, pressure someone into collaboration, bypass a block or no-contact restriction, or send a teammate's content to AI without the required consent. Accepted collaboration does not transfer ownership or grant permission to disclose private material elsewhere.",
      "Do not treat AI output as verified scholarship or professional advice. Signed-in testers can use the implemented report and beta-feedback paths to raise unsafe, abusive or fabricated content. The owner has selected colinbearrr@icloud.com for support. Responsible moderators, response expectations and an incident escalation channel are unconfirmed; submission alone is not proof of review or a guaranteed response time.",
    ],
  },
  refunds: {
    eyebrow: "Draft / business and legal decision required",
    title: "Refunds and cancellation",
    body: [
      "The owner-approved beta draft proposes a 14-day refund-request window for unused coin purchases; consumed coins and services already delivered may be excluded. This is draft wording requiring legal and provider review, not a final enforceable refund promise. Local consumer rights and operational eligibility still require review. Contact colinbearrr@icloud.com with the provider receipt and a redacted request; do not send payment credentials. Response handling has not yet been operationally verified.",
      "Wisp, Nebula and Supernova are intended as recurring monthly subscriptions. Use Stripe's customer portal where configured, or the payment provider's verified account-support channel, to request cancellation. End-of-period versus immediate cancellation, renewal cessation, refund handling and entitlement changes need actual provider test evidence. Current app payment flows are test-mode only; no live charging is authorized by this draft.",
      "Closing a SKY account does not automatically cancel a payment-provider subscription. Cancellation is a separate follow-up; complete it through the provider and retain confirmation before account closure. Financial records may be retained after closure. The final retention and support process remains UNCONFIRMED.",
    ],
  },
  cookies: {
    eyebrow: "Draft / qualified legal review required",
    title: "Cookies and consent",
    body: [
      "SKY uses an authenticated session cookie to keep you signed in and does not store passwords in localStorage. Stripe may set its own cookies on Stripe-hosted Checkout or the customer portal under its terms. Hosting services may also use their own mechanisms; the final cookie/processor inventory requires review.",
      "Optional AI processing consent and betaMetricsConsent are separate choices. Named scalar beta activation events require the latter opt-in and exclude research text and arbitrary metadata. Manus hosting analytics is currently enabled and is not disabled by opting out of SKY beta metrics. Hosting analytics consent and disclosure requirements remain UNCONFIRMED; this draft does not claim that all analytics is absent or opt-in.",
      "No marketing-email program or application session-replay feature is currently implemented. A future marketing program requires separate opt-in, an unsubscribe path and applicable sender disclosures. The owner has confirmed retaining the existing 13+ beta admission. Worldwide remains the intended scope; all-age access is a longer-term target subject to legal review. Applicable consent and child-privacy rules require qualified review, not a silently added restriction on existing testers.",
    ],
  },
  dmca: {
    eyebrow: "Draft / reporting channel UNCONFIRMED",
    title: "Copyright and DMCA reports",
    body: [
      "Only share research, datasets, code, images and excerpts you have permission to publish. SKY is a hosting and discussion workspace, not a rights-determination service. The reporting contact and any designated agent are UNCONFIRMED; this draft does not establish safe-harbor status or a monitored legal-notice address.",
      "A draft infringement notice should identify the copyrighted work and exact SKY location, provide the reporter's name and contact details, include a good-faith statement that the use is unauthorized, an accuracy and authorization statement under penalty of perjury where applicable, and a physical or electronic signature. A qualified lawyer must confirm the required fields and lawful submission channel for the intended countries before this becomes an operational procedure. No placeholder email should be used as if it were a monitored channel.",
      "Before launch, approve and publish a designated reporting channel, counter-notice and restoration process, repeat-infringer policy, records practice and jurisdiction-appropriate guidance. Signed-in reports can flag content during beta but are not asserted to satisfy a statutory notice process. This draft is not legal advice or compliance certification.",
    ],
  },
  ai: {
    eyebrow: "Draft / external SKY0.1 verification required",
    title: "AI and provider disclosure",
    body: [
      "SKY's intended model path is a server-side, self-hosted SKY0.1 endpoint with no alternate-model fallback. The endpoint and model are not configured or verified yet. Configuration presence, observed reachability and verified model identity are different states. An allowed alias, including a custom display alias, or a provider-reported model name does not prove the deployed artifacts' provenance or licence.",
      "AI processing is an explicit, optional profile choice. With required consent, prompts and relevant focus, paper, article, feedback and team context can be sent to the configured external host. Both article author and feedback writer must consent for AI feedback review. Shared context requires every current member and every historical team writer represented in the thread to consent. Anonymous public Concierge content is explanatory only, not a model-request endpoint.",
      "Without consent or with unavailable AI, custom focus remains unverified and pending human review, and feedback is saved for human review with no coins while pending. Manual drafts, literature work and review remain usable. Concierge and tutor requests require remaining AI credits; Wisp has zero, while Nebula has 100 and Supernova has 300 monthly credits. Free beta Supernova does not promise free or unlimited hosting or model service.",
      "The operator must confirm the external SKY0.1 host's identity, model artifact and licence, retention, location, logging, training use and security. SKY cannot guarantee the provider's training policy. Do not submit confidential or sensitive material. Research search and external paper/PDF hosts are contacted separately from AI processing and apply their own practices.",
      "The app bounds model requests and provides unavailable/busy/error states, but these safeguards are not evidence of provider uptime or capacity. There is no promise of free, unlimited or thousands-user model service. Automated checks are recorded in the beta QA report; real completions, measured load and artifact identity still require external evidence. Resend delivery, payment behavior, provider restores and legal review are separate unverified gates.",
    ],
  },
  launch: {
    eyebrow: "Unpublished beta / external gates open",
    title: "Go-live checklist",
    body: [
      "launchReady remains false until actual external evidence is reviewed: a valid Resend sender/key and real inbox verification/recovery, reachable SKY0.1 service with verified model artifacts and licence and measured load, responsible support/moderation contacts and qualified student/privacy/legal review, and provider-backed isolated restore proof. A configuration flag or passing automated check is not provider verification.",
      "Payment-provider ownership, business identity, test-mode transactions and webhook evidence must be reviewed separately. Current code is test-mode only; enabling live payments or approving a live test requires separate owner approval and the necessary implementation/review. Do not use live credentials as a shortcut. Account closure does not automatically cancel provider subscriptions.",
      "The owner has confirmed retaining the existing 13+ beta admission, with worldwide intended scope and all-age access as a longer-term target subject to legal review. Support is colinbearrr@icloud.com. An all-age transition needs explicit reviewed procedures; no under-13 or guardian flow is introduced. Channel monitoring, moderation responsibilities and legal readiness are not verified. No compliance certification or new guardian/age rule is created by these drafts. Owner review of focus, feedback, reports and beta blockers is an operating action; changing the beta/public app phase is a different action from publishing the website. Neither proves launch readiness nor grants public-release approval.",
      "Automated checks are recorded in the beta QA report. This sprint's build notes describe implemented safeguards, not completed external tests. Keep the deployment unpublished until the evidence is reviewed and a separate public-release decision is approved. Provider backup, delivery, identity, training-policy and capacity claims require provider evidence, not app-side configuration presence.",
    ],
  },
};

export default function Legal({ section = "terms" }: { section?: string }) {
  const resolvedSection = Object.hasOwn(sections, section) ? section : "terms";
  const page = sections[resolvedSection];
  return (
    <main className="utility-screen utility-legal legal-page">
      <div className="legal-shell">
        <Link href="/" className="sky-back">
          ← Back to SKY Studio
        </Link>
        <div className="sky-eyebrow">{page.eyebrow}</div>
        <h1 className="sky-view-title">{page.title}</h1>
        {page.body.map((paragraph, index) => (
          <p className="legal-paragraph" key={index}>
            {paragraph}
          </p>
        ))}
        <p className="legal-paragraph">
          Support:{" "}
          <a href="mailto:colinbearrr@icloud.com">colinbearrr@icloud.com</a>.
          Please do not email passwords, API keys, private research or sensitive
          participant information. This is not an emergency channel.
        </p>
        <div className="legal-nav">
          {Object.entries(sections).map(([key, value]) => (
            <Link
              key={key}
              href={`/legal/${key}`}
              className={key === resolvedSection ? "active" : ""}
            >
              {value.title}
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
