import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  Cloud,
  ConciergeBell,
  HelpCircle,
  Layers3,
  LockKeyhole,
  Menu,
  Rocket,
  Users,
  X,
} from "lucide-react";
import {
  Component,
  FormEvent,
  lazy,
  ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { IS_STATIC_PREVIEW } from "@/lib/staticPreview";
import SchoolEducationPlan from "@/components/SchoolEducationPlan";
import EducationPage from "./EducationPage";

const SkyStoryVisual = lazy(() => import("@/components/SkyStoryVisual"));

function StoryFallback() {
  return (
    <div className="site-story-fallback" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

class StoryErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <StoryFallback /> : this.props.children;
  }
}

type Page =
  | "home"
  | "features"
  | "education"
  | "pricing"
  | "updates"
  | "events"
  | "help"
  | "about"
  | "testers";

const featureGroups = [
  {
    icon: Layers3,
    eyebrow: "01 / Publish",
    title: "Research in progress has a home.",
    body: "Turn a rough observation, note, dataset, or code idea into a clear article that other students can actually respond to. Custom focus and feedback can be saved for human review when AI consent is absent or Qwen is unavailable.",
    items: [
      "Custom focus review",
      "Drafts and published work",
      "Constructive peer feedback",
      "Copy citations and read abstracts aloud",
    ],
  },
  {
    icon: ConciergeBell,
    eyebrow: "02 / Think",
    title: "A coach that keeps your thinking yours.",
    body: "When available, the optional guide-only Concierge helps narrow questions, stress-test methods, and identify the next test. The Qwen-only endpoint and model are not configured or verified yet; manual research remains available.",
    items: [
      "Optional, consent-based coaching",
      "Paper Desk tutor when available",
      "Separate monthly AI-credit limits",
    ],
  },
  {
    icon: Users,
    eyebrow: "03 / Collaborate",
    title: "Make a useful connection actionable.",
    body: "Invite another student to partner, accept requests, and keep a shared research thread visible in a two-person team room. Team membership is free; model requests require consent, credits and an available Qwen host.",
    items: [
      "Partnership requests",
      "Free team pages",
      "Shared AI with Nebula, Supernova or beta credits",
    ],
  },
];

const updates = [
  {
    version: "V1",
    date: "Nov 2026",
    label: "Platform",
    title: "The student research room opens",
    body: "SKY connects work-in-progress publishing, constructive feedback, custom focus validation, and a public research feed.",
  },
  {
    version: "V2",
    date: "Nov 2026",
    label: "Platform",
    title: "Paper Desk enters the studio",
    body: "Search ArXiv and PubMed, save papers, annotate evidence, keep sidecar notes beside the reader, copy a citation, and listen to an abstract aloud.",
  },
  {
    version: "V3",
    date: "Nov 2026",
    label: "Collaboration",
    title: "Partnerships and teams",
    body: "Students can invite peers into two-person research teams. Team membership is free; shared Concierge requests need available credits, the required consent and an available Qwen host. Wisp has no AI credits.",
  },
  {
    version: "V4",
    date: "Nov 2026",
    label: "Access",
    title: "Cloud plans become clearer",
    body: "Wisp, Nebula, and Supernova now show separate publishing coins and AI-credit allowances.",
  },
  {
    version: "V5",
    date: "Dec 2026",
    label: "Beta",
    title: "Invite-only testing gets safer",
    body: "Single-use beta codes, required email verification, owner phase controls, bounded requests, and a beta feedback path keep private testing deliberate.",
  },
  {
    version: "V6",
    date: "Dec 2026",
    label: "Research",
    title: "Marks can be undone",
    body: "Paper Desk annotations are owner-scoped, removable, and clearer about the difference between a temporary selection and a saved mark.",
  },
  {
    version: "V7",
    date: "Dec 2026",
    label: "Identity",
    title: "Premium profiles get a quieter signature",
    body: "Supernova members can save a small profile decoration and accent that appears beside their name in the research room.",
  },
  {
    version: "V8",
    date: "Dec 2026",
    label: "Beta",
    title: "The beta release gets an RSVP home",
    body: "The digital conference hall now links invited students to the official Luma beta-release RSVP page.",
  },
  {
    version: "V9",
    date: "7 Dec 2026",
    label: "Beta essentials",
    title: "Safer private testing, with launch gates still open",
    body: "This sprint adds safer account and invite handling, recoverable draft saves, consent-aware AI paths, human focus and feedback review, scoped exports, account retirement, no-contact checks, and opt-in beta metrics. Wisp remains at zero AI credits. Real inbox delivery, Qwen reachability and artifact identity, measured capacity, provider restore, payments and legal review still need external evidence. These beta build notes are not a launch certification.",
  },
  {
    version: "V10",
    date: "7 Dec 2026",
    label: "Writing",
    title: "Drafts and publication are more recoverable",
    body: "Private drafts save in order and can be restored from revisions. Publication retries preserve the approved version if confirmation is lost, without charging a second publishing coin. Notes, highlights and underlines persist in Paper Desk, with removal and undo controls.",
  },
  {
    version: "V11",
    date: "7 Dec 2026",
    label: "Community safety",
    title: "Review, privacy and account controls",
    body: "Focus and feedback can be saved for human review when AI is unavailable or consent is absent; feedback includes an appeal path. Owner queues bring focus, feedback, reports and beta blockers together. No-contact checks, private exports and account-retirement safeguards have been strengthened.",
  },
  {
    version: "V12",
    date: "7 Dec 2026",
    label: "AI and collaboration",
    title: "Consent stays central to the Concierge",
    body: "Optional AI processing remains Qwen-only. Feedback review requires consent from the article author and feedback writer; shared team context requires consent from current members and historical writers. AI requests remain subject to credits, authorization and a working Qwen host, which has not yet been verified.",
  },
  {
    version: "V13",
    date: "7 Dec 2026",
    label: "Beta access",
    title: "The beta remains 13+",
    body: "The owner confirmed that beta signup continues to require users to be 13 or older. Worldwide access is the intended scope; all-age access is a longer-term goal subject to legal review. Email delivery, Qwen, support operations, privacy, payments and production capacity still require separate verification before launch.",
  },
];

const events = [
  {
    date: "Beta release",
    title: "SKY Studio beta release",
    body: "The beta room is open to invited students testing the feed, Paper Desk, Concierge, publishing, partnerships, and profile systems.",
    type: "Release",
    href: "https://luma.com/pieg596q",
  },
  {
    date: "Gathering users",
    title: "Cornucopia monthly article contest",
    body: "We are gathering the first community now. Once active, 50 shortlisted articles will compete for three awards of one year of free Supernova.",
    type: "Monthly contest",
    href: null,
  },
];

const faqs = [
  [
    "Who is SKY Studio for?",
    "SKY is built by students for self-directed student research before a formal lab or university system. The owner has confirmed retaining the existing 13+ beta admission; signup still requires confirmation that you are 13 or older. Worldwide remains the intended scope, while all-age access is a longer-term target subject to legal review. Broader admission, parental-consent safeguards and country-specific requirements need qualified review before any transition. No worldwide legal-compliance claim is made.",
  ],
  [
    "Does the Concierge write my research for me?",
    "No. The optional guide-only Concierge is designed to ask questions, identify assumptions and suggest tests, not produce a full paper. Anonymous public Concierge content is explanatory only: it does not make model requests. The Qwen-only endpoint and model are not configured or verified yet, and there is no alternate-model fallback.",
  ],
  [
    "What are coins and AI credits?",
    "Publishing coins cover article publishing and can be topped up with a one-time coin purchase. AI credits are a separate monthly allowance for successful Concierge, tutor and shared Concierge responses. Wisp has 30 publishing coins, a partnership limit of 10 and zero AI credits; Nebula has 100 AI credits and Supernova has 300. Credits do not guarantee model availability, free hosting or unlimited usage.",
  ],
  [
    "How do partnerships work?",
    "Invite another SKY student from an article. If they accept, you get a free two-person team page, within the existing partnership limits. A shared UI plan gate labelled Wisp+ does not create a usable model allowance: sending requires Nebula, Supernova or beta credits, an available Qwen host, and AI consent from every current team member and every historical writer whose content is in the thread. Block and no-contact restrictions also apply.",
  ],
  [
    "Can I work without AI consent?",
    "Yes. AI processing is an explicit, optional choice in your profile. You can save a custom focus as unverified and pending human review, keep private drafts and use Paper Desk. Feedback is saved for human review if either the article author or feedback writer has not consented, or AI is unavailable. Pending feedback earns no coins; approved constructive feedback can earn the configured reward after review, with an appeal path.",
  ],
  [
    "What is sent to external services?",
    "With the required consent, prompts and relevant article, feedback, paper or team context can be processed by the configured external Qwen host. A model alias is not proof of model provenance, and SKY cannot guarantee the host's training, retention or security policy. Research searches and external paper/PDF links contact their respective hosts independently of AI consent. Read the draft Privacy and AI notices before sharing sensitive material.",
  ],
  [
    "Does an invite replace email verification?",
    "No. Every new account, including a beta invite account, must verify its actual email address. An invite binds to one account forever and is not recycled when that account closes. Existing verified testers keep their accounts and consumed invite bindings; free Supernova is a beta-phase benefit, not a promise of free or unlimited model service.",
  ],
  [
    "What happens when I close my account?",
    "Closure retires your identity, removes private work and invalidates your sessions. Published or shared contributions, teammate rows, the consumed-invite tombstone and financial records remain where needed. Account closure does not automatically cancel a payment-provider subscription: cancellation is a separate follow-up through the provider. Final retention and support procedures remain draft legal decisions.",
  ],
  [
    "Are beta metrics optional?",
    "SKY's named scalar beta activation events require separate beta-metrics opt-in and exclude article, draft and message text or arbitrary metadata. This is separate from optional AI consent. Manus hosting analytics is currently enabled and is not switched off by the beta-metrics setting; do not read this as a claim that no third-party analytics runs.",
  ],
];

function PublicHeader({ page }: { page: Page }) {
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [page]);
  const links: Array<[Page, string]> = [
    ["features", "Features"],
    ["education", "Education"],
    ["pricing", "Pricing"],
    ["updates", "Updates"],
    ["events", "Events"],
    ["help", "FAQ / Help"],
    ["about", "About"],
  ];
  return (
    <header
      className="site-header"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          setOpen(false);
          menuButton.current?.focus();
        }
      }}
    >
      <Link href="/" className="site-logo" aria-label="SKY Studio home">
        <img
          src={`${import.meta.env.BASE_URL}sky-butler-logo.png`}
          alt="SKY cloud served by a butler"
        />
        <span>
          <strong>
            SKY STUDIO <b className="site-beta-indicator">BETA</b>
          </strong>
          <small>Studio / research</small>
        </span>
      </Link>
      <button
        ref={menuButton}
        type="button"
        className="site-menu-button"
        onClick={() => setOpen((value) => !value)}
        aria-label="Toggle site navigation"
        aria-expanded={open}
        aria-controls="site-navigation"
      >
        {open ? <X size={18} /> : <Menu size={18} />}
      </button>
      <nav
        id="site-navigation"
        className={`site-nav ${open ? "open" : ""}`}
        aria-label="Business site"
        onClick={() => setOpen(false)}
      >
        <Link href="/features" className={page === "features" ? "active" : ""}>
          Features
        </Link>
        <Link
          href="/education"
          className={page === "education" ? "active" : ""}
          aria-current={page === "education" ? "page" : undefined}
        >
          Education
        </Link>
        <Link href="/pricing" className={page === "pricing" ? "active" : ""}>
          Pricing
        </Link>
        <Link href="/updates" className={page === "updates" ? "active" : ""}>
          Updates
        </Link>
        <Link href="/events" className={page === "events" ? "active" : ""}>
          Events
        </Link>
        <Link href="/help" className={page === "help" ? "active" : ""}>
          Help
        </Link>
        <Link href="/about" className={page === "about" ? "active" : ""}>
          About
        </Link>
        <Link href="/testers" className={page === "testers" ? "active" : ""}>
          Beta
        </Link>
      </nav>
      <div className="site-header-actions">
        {IS_STATIC_PREVIEW ? (
          <Link className="site-header-cta" href="/auth">
            Preview limitations <ArrowRight size={14} />
          </Link>
        ) : (
          <>
            <Link className="site-signin" href="/auth">
              Sign in
            </Link>
            <Link className="site-header-cta" href="/auth">
              Enter SKY <ArrowRight size={14} />
            </Link>
          </>
        )}
      </div>
    </header>
  );
}

function PublicFooter() {
  return (
    <footer className="site-footer">
      <div>
        <Link className="site-logo" href="/">
          <img
            src={`${import.meta.env.BASE_URL}sky-butler-logo.png`}
            alt="SKY cloud served by a butler"
          />
          <span>
            <small>Studio / research</small>
          </span>
        </Link>
        <p>A feedback studio for student research-in-progress.</p>
        <div className="sky-creator-watermark">
          <img src={`${import.meta.env.BASE_URL}chui-watermark.jpg`} alt="" />
          <span>UI made by Colin Hui</span>
        </div>
      </div>
      <div className="site-footer-links">
        <Link href="/features">Features</Link>
        <Link href="/education">Education</Link>
        <Link href="/pricing">Pricing</Link>
        <Link href="/updates">Updates</Link>
        <Link href="/help">FAQ / Help</Link>
        <Link href="/status">Status</Link>
        <Link href="/legal/terms">Draft policies</Link>
      </div>
      <span className="site-footer-note">
        About copy and event details are placeholders while SKY is in
        development.
      </span>
    </footer>
  );
}

function PageIntro({
  eyebrow,
  title,
  body,
}: {
  eyebrow: string;
  title: string;
  body: string;
}) {
  return (
    <section className="site-page-intro">
      <div className="site-eyebrow">{eyebrow}</div>
      <h1>{title}</h1>
      <p>{body}</p>
    </section>
  );
}

function HomePage() {
  return (
    <>
      <section className="site-hero">
        <div className="site-hero-copy">
          <div className="site-eyebrow">Built by students, for students</div>
          <h1>Make the question clearer. Keep the thinking yours.</h1>
          <p>
            SKY Studio is a student-built research room for publishing work in
            progress, getting useful peer feedback, finding primary literature,
            and taking the next test seriously.
          </p>
          <div className="site-hero-actions">
            <Link
              className="site-primary-button"
              href={IS_STATIC_PREVIEW ? "/auth" : "/auth#signup"}
            >
              {IS_STATIC_PREVIEW
                ? "Account access unavailable here"
                : "Create your workspace"}{" "}
              <ArrowRight size={15} />
            </Link>
            <Link className="site-secondary-button" href="/features">
              See how SKY works
            </Link>
          </div>
          <div className="site-proof-row">
            <span>By students, for students</span>
            <span>Guide-only AI</span>
            <span>Student-first plans</span>
          </div>
        </div>
        <div className="site-hero-panel">
          <div className="site-panel-label">The student research loop</div>
          <div className="site-loop">
            <div>
              <span>01</span>
              <strong>Bring the observation</strong>
              <small>One honest question is enough.</small>
            </div>
            <ArrowRight size={17} />
            <div>
              <span>02</span>
              <strong>Make it testable</strong>
              <small>Use feedback and literature.</small>
            </div>
            <ArrowRight size={17} />
            <div>
              <span>03</span>
              <strong>Run the next test</strong>
              <small>Return with what changed.</small>
            </div>
          </div>
          <div className="site-panel-foot">
            <Cloud size={16} /> Your work stays yours. Your peers help it move.
          </div>
        </div>
      </section>
      <section className="site-strip">
        <span>Built by students before the formal lab</span>
        <span>Articles · papers · teams · feedback</span>
        <Link href="/testers">
          {IS_STATIC_PREVIEW ? "About beta testing" : "Join the beta registry"}{" "}
          <ArrowRight size={13} />
        </Link>
      </section>
      <section
        className="site-story-chapter"
        data-sky-story
        aria-label="SKY feature sequence"
      >
        <div className="site-story-visual">
          <StoryErrorBoundary>
            <Suspense fallback={<StoryFallback />}>
              <SkyStoryVisual />
            </Suspense>
          </StoryErrorBoundary>
        </div>
        <div className="site-feature-stack site-home-feature-sequence">
          {featureGroups.map(({ icon: Icon, ...feature }, index) => (
            <article className="site-feature-row" key={feature.eyebrow}>
              <div className="site-feature-index">0{index + 1}</div>
              <Icon size={25} />
              <div>
                <div className="site-eyebrow">{feature.eyebrow}</div>
                <h2>{feature.title}</h2>
                <p>{feature.body}</p>
              </div>
              <ul>
                {feature.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>
      <section className="site-split-callout">
        <div>
          <div className="site-eyebrow">One product, two rooms</div>
          <h2>
            Public enough to find your people. Focused enough to do the work.
          </h2>
        </div>
        <div>
          <p>
            {IS_STATIC_PREVIEW
              ? "This public static preview explains the product. The research dashboard and account access are unavailable on GitHub Pages."
              : "The business site explains the product and gives the community a front door. Sign in once and the same account takes you into the SKY research dashboard."}
          </p>
          <Link className="site-text-link" href="/dashboard">
            {IS_STATIC_PREVIEW
              ? "About dashboard access"
              : "Open the dashboard"}{" "}
            <ArrowRight size={14} />
          </Link>
        </div>
      </section>
    </>
  );
}

function FeaturesPage() {
  return (
    <>
      <PageIntro
        eyebrow="The product / no mystery"
        title="A small research system around your next useful move."
        body="SKY Studio is not a social feed with a research skin. Each surface has a job: clarify, find evidence, publish, respond, or collaborate."
      />
      <section className="site-feature-stack">
        {featureGroups.map(({ icon: Icon, ...feature }, index) => (
          <article className="site-feature-row" key={feature.eyebrow}>
            <div className="site-feature-index">0{index + 1}</div>
            <Icon size={25} />
            <div>
              <div className="site-eyebrow">{feature.eyebrow}</div>
              <h2>{feature.title}</h2>
              <p>{feature.body}</p>
            </div>
            <ul>
              {feature.items.map((item) => (
                <li key={item}>
                  <Check size={14} />
                  {item}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </section>
      <section className="site-plan-note">
        <div className="site-eyebrow">Cloud access</div>
        <h2>More runway, not more noise.</h2>
        <p>
          Wisp adds 30 publishing coins, a cloud marker and a partnership limit
          of 10, but zero AI credits. Nebula adds 100 monthly AI credits.
          Supernova adds 300 AI credits, profile decoration affordances and
          founder-DM requests. Verified invite access, not a paid plan alone,
          determines beta-registry eligibility. AI requests remain optional and
          depend on consent, remaining credits and a verified available Qwen
          host.
        </p>
        <Link className="site-text-link" href="/auth">
          {IS_STATIC_PREVIEW
            ? "About account access"
            : "See the studio plans after sign-in"}{" "}
          <ArrowRight size={14} />
        </Link>
      </section>
    </>
  );
}

function PricingPage() {
  const plans = [
    [
      "Wisp",
      "USD $3 / month",
      "30 publishing coins · 0 AI credits",
      "Cloud marker, custom focus review, Paper Desk and a partnership limit of 10. Free team membership does not include a usable Concierge model allowance.",
    ],
    [
      "Nebula",
      "USD $8 / month",
      "75 publishing coins · 100 AI credits",
      "Everything in Wisp, a partnership limit of 20, and credits for optional Concierge responses and paper tutoring when Qwen is available and required consent is present.",
    ],
    [
      "Supernova",
      "USD $18 / month",
      "150 publishing coins · 300 AI credits",
      "Everything in Nebula, no plan-imposed partnership count cap, profile decorations, founder-DM requests and beta features. AI usage remains credit-limited; beta-registry access requires a verified invite account.",
    ],
  ];
  return (
    <>
      <PageIntro
        eyebrow="Pricing / cloud access"
        title="More runway, not more noise."
        body="Choose the amount of publishing and guided thinking time that fits your research habit. Coins and AI credits are separate limits. The Qwen-only endpoint and model are not configured or verified yet; these allowances are not an availability or capacity promise."
      />
      <section className="site-feature-stack site-pricing-list">
        {plans.map(([name, price, allowance, body], index) => (
          <article className="site-feature-row" key={name}>
            <div className="site-feature-index">0{index + 1}</div>
            <Cloud size={25} />
            <div>
              <div className="site-eyebrow">{name}</div>
              <h2>{price}</h2>
              <p>{body}</p>
            </div>
            <div>
              <strong>{allowance}</strong>
              <br />
              <Link className="site-text-link" href="/auth">
                {IS_STATIC_PREVIEW
                  ? "Account access unavailable here"
                  : "Choose after sign in"}{" "}
                <ArrowRight size={14} />
              </Link>
            </div>
          </article>
        ))}
      </section>
      <SchoolEducationPlan />
      <section className="site-plan-note">
        <div className="site-eyebrow">Questions before choosing</div>
        <h2>Read the FAQ or enter the studio.</h2>
        <p>
          Logged-out visitors are never sent directly into checkout. Sign in
          first, then review the plan in the dashboard before starting Stripe
          test-mode Checkout. Monthly subscriptions are intended to renew until
          cancelled through the provider; live payment ownership, cancellation
          behavior and release approval remain external checks. Closing a SKY
          account does not automatically cancel a subscription.
        </p>
        <Link className="site-text-link" href="/help">
          Read FAQ / Help <ArrowRight size={14} />
        </Link>
      </section>
    </>
  );
}
function UpdatesPage() {
  return (
    <>
      <PageIntro
        eyebrow="Changelog / what moved"
        title="A product that shows its work."
        body="These are honest build notes from SKY Studio’s current development cycle. Dates and language will become public release notes as the product matures."
      />
      <section className="site-timeline">
        {updates.map((item, index) => (
          <article className="site-update" key={item.title}>
            <div className="site-update-marker">{item.version}</div>
            <div>
              <div className="site-update-meta">
                <span>{item.date}</span>
                <b>{item.label}</b>
              </div>
              <h2>{item.title}</h2>
              <p>{item.body}</p>
            </div>
          </article>
        ))}
      </section>
    </>
  );
}

function EventsPage() {
  return (
    <>
      <PageIntro
        eyebrow="Events / beta calendar"
        title="Digital conference hall."
        body="The calendar is intentionally small while SKY gathers its first users. The beta release is active; Cornucopia will begin once there is enough work to shortlist."
      />
      <section className="site-events-grid">
        {events.map((event) => (
          <article className="site-event-card" key={event.title}>
            <div className="site-event-top">
              <CalendarDays size={19} />
              <span>{event.type}</span>
            </div>
            <div className="site-eyebrow">{event.date}</div>
            <h2>{event.title}</h2>
            <p>{event.body}</p>
            {event.href ? (
              <a
                className="site-secondary-button"
                href={event.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                RSVP <ArrowRight size={14} />
              </a>
            ) : (
              <button
                className="site-secondary-button"
                type="button"
                disabled
                title="The contest date will be announced later"
              >
                RSVP <ArrowRight size={14} />
              </button>
            )}
          </article>
        ))}
      </section>
    </>
  );
}

function HelpPage() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <>
      <PageIntro
        eyebrow="Help / start here"
        title="The answers before the first question."
        body="If you are new to SKY, begin with the dashboard guide after signing in. These answers cover the product model and the decisions that matter."
      />
      <section className="site-help-list">
        {faqs.map(([question, answer], index) => (
          <article
            className={`site-faq ${open === index ? "open" : ""}`}
            key={question}
          >
            <button
              id={`site-faq-question-${index}`}
              type="button"
              onClick={() => setOpen(open === index ? null : index)}
              aria-expanded={open === index}
              aria-controls={`site-faq-answer-${index}`}
            >
              <span>{question}</span>
              {open === index ? <X size={15} /> : <ChevronDown size={15} />}
            </button>
            <div
              id={`site-faq-answer-${index}`}
              className="site-faq-answer"
              aria-labelledby={`site-faq-question-${index}`}
              hidden={open !== index}
            >
              {open === index && <p>{answer}</p>}
            </div>
          </article>
        ))}
      </section>
      <div className="site-help-contact">
        <HelpCircle size={19} />
        <div>
          <strong>Still stuck?</strong>
          <p>
            Contact support at{" "}
            <a href="mailto:colinbearrr@icloud.com">colinbearrr@icloud.com</a>.
            Signed-in beta feedback can also record a blocker. Response times,
            moderation responsibilities and incident escalation are not yet
            confirmed; this is not an emergency channel.
          </p>
        </div>
        <Link className="site-text-link" href="/auth">
          Sign in to continue <ArrowRight size={14} />
        </Link>
      </div>
    </>
  );
}

function AboutPage() {
  const teamMembers = ["01", "02", "03", "04"];

  return (
    <>
      <PageIntro
        eyebrow="About SKY / built by students"
        title="Built by students who were not ready to call the work finished."
        body="SKY Studio is being shaped by a four-person team. Names, roles, portraits and biographies will be added when the team is ready to share them."
      />
      <section className="site-about-team" aria-labelledby="site-team-title">
        <div className="site-about-section-heading">
          <div>
            <div className="site-eyebrow">The people behind SKY</div>
            <h2 id="site-team-title">Meet the team.</h2>
          </div>
          <p>Four people, building a space for student research together.</p>
        </div>
        <div className="site-about-grid site-team-grid">
          {teamMembers.map((number) => (
            <article key={number}>
              <div
                className="site-team-photo"
                role="img"
                aria-label={`Portrait placeholder for team member ${number}`}
              >
                <span>
                  Portrait
                  <br />
                  placeholder
                </span>
              </div>
              <h3>Team member {number}</h3>
              <div className="site-team-role">Role to be added</div>
              <p>Short biography to be added.</p>
            </article>
          ))}
        </div>
      </section>
      <section
        className="site-about-development"
        aria-labelledby="site-development-title"
      >
        <div className="site-about-section-heading">
          <div>
            <div className="site-eyebrow">The story so far</div>
            <h2 id="site-development-title">Development timeline.</h2>
          </div>
          <p>
            Milestones follow our current build notes. Dates and details are
            provisional.
          </p>
        </div>
        <ol className="site-development-timeline">
          {updates.map((item) => (
            <li key={item.version}>
              <div className="site-development-date">
                {item.date}
                <span>{item.version}</span>
              </div>
              <div>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <Link className="site-text-link" href="/updates">
          Read all build notes <ArrowRight size={14} />
        </Link>
      </section>
    </>
  );
}

function TestersPage() {
  const auth = trpc.auth.me.useQuery(undefined, {
    enabled: !IS_STATIC_PREVIEW,
  });
  const status = trpc.testers.status.useQuery(undefined, {
    enabled: !IS_STATIC_PREVIEW && Boolean(auth.data),
  });
  const register = trpc.testers.register.useMutation({
    onSuccess: (result) => {
      if (submittedAccount.current !== auth.data?.id) return;
      setConfirmedRegistration({ userId: auth.data.id, status: result.status });
      setMessage({
        tone: "success",
        text: "You are on the beta waitlist. We will use your verified account email for next steps.",
      });
      // The write is confirmed; a failed follow-up read must not reopen the form.
      void status.refetch().catch(() => undefined);
    },
    onError: (error) =>
      setMessage({
        tone: "error",
        text: error.message.includes("TESTER_ALREADY_REGISTERED")
          ? "This account is already registered for beta testing."
          : error.message.includes("EMAIL_NOT_VERIFIED")
            ? "Verify your email before joining the beta."
            : error.message.includes("INVITE_CODE_REQUIRED")
              ? "A valid beta invite code is required before joining the beta."
              : error.data?.code === "BAD_REQUEST"
                ? "Check the field lengths: device and availability need 2–160 characters; testing interests need 2–1000 characters. Contact consent is required."
                : "We could not save your registration. Please try again.",
      }),
  });
  const [interests, setInterests] = useState("");
  const [device, setDevice] = useState("");
  const [availability, setAvailability] = useState("");
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const submittedAccount = useRef<number | null>(null);
  const [confirmedRegistration, setConfirmedRegistration] = useState<{
    userId: number;
    status: string;
  } | null>(null);
  const registration =
    !IS_STATIC_PREVIEW && auth.data
      ? (status.data?.registration ??
        (confirmedRegistration?.userId === auth.data.id
          ? confirmedRegistration
          : null))
      : null;
  const authChecking = !auth.data && (auth.isLoading || auth.isPending);
  const statusChecking =
    Boolean(auth.data) &&
    !status.data &&
    (status.isLoading || status.isPending);
  const statusUnavailable = status.isError || (!status.data && !statusChecking);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (
      IS_STATIC_PREVIEW ||
      !auth.data ||
      auth.isError ||
      statusUnavailable ||
      statusChecking ||
      status.data?.eligibility.eligible !== true ||
      register.isPending ||
      registration
    )
      return;
    if (
      device.length < 2 ||
      device.length > 160 ||
      interests.length < 2 ||
      interests.length > 1000 ||
      availability.length < 2 ||
      availability.length > 160 ||
      !consent
    ) {
      setMessage({
        tone: "error",
        text: "Check the field lengths: device and availability need 2–160 characters; testing interests need 2–1000 characters. Contact consent is required.",
      });
      return;
    }
    submittedAccount.current = auth.data.id;
    setMessage(null);
    register.mutate({
      track: "beta",
      interests,
      device,
      availability,
      consent: true,
    });
  };
  return (
    <>
      <PageIntro
        eyebrow="Beta registry"
        title="Help shape the room before public deployment."
        body={
          IS_STATIC_PREVIEW
            ? "This public static preview cannot accept beta registrations, account credentials or invite codes. Actual beta access requires an eligible account, a beta invitation and verified email on a separate server-backed SKY deployment."
            : "Enter a beta invite during signup and verify your actual email address to join private testing with free Supernova during the beta phase. An invite binds to one account forever; it does not replace email verification or promise available, free or unlimited AI service."
        }
      />
      <div className="site-tester-layout">
        <section className="site-tester-card">
          <div className="site-tester-card-head">
            <Rocket size={20} />
            <div>
              <div className="site-eyebrow">Eligibility</div>
              <h2>
                {IS_STATIC_PREVIEW
                  ? "Account access is unavailable here"
                  : authChecking || statusChecking
                    ? "Checking your account…"
                    : auth.isError || (auth.data && statusUnavailable)
                      ? "Account eligibility could not be confirmed"
                      : auth.data
                        ? status.data?.eligibility.eligible === true
                          ? `${status.data.planTier} member · eligible`
                          : "Verified email and an invite are required"
                        : "Sign in to check your account"}
              </h2>
            </div>
          </div>
          {registration ? (
            <div className="site-registration-success">
              <Check size={17} />
              <div>
                <strong>Beta registration received</strong>
                <p>
                  You are listed for the beta track. Current status:{" "}
                  {registration.status}.
                </p>
                {registration.status === "waitlist" &&
                  confirmedRegistration?.userId === auth.data?.id &&
                  message?.tone === "success" && (
                    <p role="status">{message.text}</p>
                  )}
              </div>
            </div>
          ) : !IS_STATIC_PREVIEW && authChecking ? (
            <div className="site-gate" role="status">
              <p>
                Checking your account. Please wait before checking beta
                eligibility.
              </p>
            </div>
          ) : !IS_STATIC_PREVIEW && auth.isError ? (
            <div className="site-gate" role="alert">
              <p>
                We could not check your account. Your sign-in and beta
                eligibility have not been confirmed. Retry the account check.
              </p>
              <button
                className="site-secondary-button"
                type="button"
                disabled={auth.isFetching}
                onClick={() => void auth.refetch().catch(() => undefined)}
              >
                Retry account check
              </button>
            </div>
          ) : IS_STATIC_PREVIEW || !auth.data ? (
            <div className="site-gate">
              <LockKeyhole size={18} />
              <p>
                {IS_STATIC_PREVIEW
                  ? "Registration and account sign-in are disabled in this public static preview. Do not enter an invite code or password here."
                  : "Sign in or create an account first. New beta invite accounts must verify their email before accessing the studio."}
              </p>
              <Link className="site-primary-button" href="/auth">
                {IS_STATIC_PREVIEW
                  ? "About preview limitations"
                  : "Sign in / create account"}{" "}
                <ArrowRight size={14} />
              </Link>
            </div>
          ) : statusChecking ? (
            <div className="site-gate" role="status">
              <p>
                Checking beta eligibility. Please wait; no invitation or
                verification decision has been made.
              </p>
            </div>
          ) : statusUnavailable ? (
            <div className="site-gate" role="alert">
              <p>
                We could not check beta eligibility. This does not mean your
                account is ineligible. Retry the account check.
              </p>
              <button
                className="site-secondary-button"
                type="button"
                disabled={status.isFetching}
                onClick={() => void status.refetch().catch(() => undefined)}
              >
                Retry eligibility check
              </button>
            </div>
          ) : status.data?.eligibility.eligible !== true ? (
            <div className="site-gate">
              <LockKeyhole size={18} />
              <p>
                {status.data?.eligibility.reason === "EMAIL_NOT_VERIFIED"
                  ? "Open the verification email and verify your address to join. An invite is not email verification."
                  : "Enter a valid beta invite code during signup, verify your email, then return here to join."}
              </p>
              <Link className="site-secondary-button" href="/dashboard">
                Open dashboard <ArrowRight size={14} />
              </Link>
            </div>
          ) : (
            <form className="site-tester-form" onSubmit={submit}>
              <p id="site-registration-field-bounds">
                Device and availability: 2–160 characters. Testing interests:
                2–1000 characters. Contact consent is required.
              </p>
              <label>
                Device / platform
                <input
                  value={device}
                  onChange={(event) => setDevice(event.target.value)}
                  placeholder="e.g. MacBook + iPhone"
                  required
                  minLength={2}
                  maxLength={160}
                  aria-describedby="site-registration-field-bounds"
                />
              </label>
              <label>
                What do you want to test?
                <textarea
                  value={interests}
                  onChange={(event) => setInterests(event.target.value)}
                  placeholder="Paper Desk, partnerships, Concierge, publishing…"
                  required
                  minLength={2}
                  maxLength={1000}
                  aria-describedby="site-registration-field-bounds"
                />
              </label>
              <label>
                Availability
                <input
                  value={availability}
                  onChange={(event) => setAvailability(event.target.value)}
                  placeholder="e.g. two 30-minute sessions per month"
                  required
                  minLength={2}
                  maxLength={160}
                  aria-describedby="site-registration-field-bounds"
                />
              </label>
              <label className="site-consent">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                  required
                />{" "}
                I agree to be contacted about beta testing.
              </label>
              {message?.tone === "error" && (
                <div
                  className={`site-form-message ${message.tone}`}
                  role="alert"
                >
                  {message.text}
                </div>
              )}
              <button
                className="site-primary-button"
                type="submit"
                disabled={register.isPending || !consent}
              >
                {register.isPending
                  ? "Saving registration…"
                  : "Join the beta registry"}{" "}
                <ArrowRight size={14} />
              </button>
            </form>
          )}
        </section>
        <aside className="site-tester-aside">
          <div className="site-eyebrow">What beta testers get</div>
          <ul>
            <li>
              <Check size={14} /> Studio UI access during beta
            </li>
            <li>
              <Check size={14} /> Free Supernova for verified invite accounts
            </li>
            <li>
              <Check size={14} /> Signed-in beta feedback submission
            </li>
          </ul>
          <div className="site-rule" />
          <p>
            Accounts and consumed invite bindings remain after beta; closed
            accounts do not release their invites. Temporary unpaid beta
            Supernova ends when the owner changes the app phase to public. That
            phase change is separate from publishing the website and does not
            cancel paid provider subscriptions.
          </p>
          <p>
            AI tools remain subject to optional consent, credits and external
            Qwen availability. Support:{" "}
            <a href="mailto:colinbearrr@icloud.com">colinbearrr@icloud.com</a>.
            Moderation responsibilities and response times still require
            confirmation.
          </p>
        </aside>
      </div>
    </>
  );
}

export default function BusinessSite({ page }: { page: Page }) {
  return (
    <main className="site-shell">
      <PublicHeader page={page} />
      <div className="site-content">
        {page === "home" ? (
          <HomePage />
        ) : page === "features" ? (
          <FeaturesPage />
        ) : page === "education" ? (
          <EducationPage />
        ) : page === "pricing" ? (
          <PricingPage />
        ) : page === "updates" ? (
          <UpdatesPage />
        ) : page === "events" ? (
          <EventsPage />
        ) : page === "help" ? (
          <HelpPage />
        ) : page === "about" ? (
          <AboutPage />
        ) : (
          <TestersPage />
        )}
      </div>
      <PublicFooter />
    </main>
  );
}
