import { ArrowRight, CalendarDays, Check, ChevronDown, Cloud, HelpCircle, Layers3, LockKeyhole, Menu, Rocket, Sparkles, Users, X } from "lucide-react";
import { Component, FormEvent, lazy, ReactNode, Suspense, useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";

const SkyStoryVisual = lazy(() => import("@/components/SkyStoryVisual"));

function StoryFallback() {
  return <div className="site-story-fallback" aria-hidden="true"><span /><span /><span /></div>;
}

class StoryErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <StoryFallback /> : this.props.children; }
}

type Page = "home" | "features" | "pricing" | "updates" | "events" | "help" | "about" | "testers";

const featureGroups = [
  { icon: Layers3, eyebrow: "01 / Publish", title: "Research in progress has a home.", body: "Turn a rough observation, note, dataset, or code idea into a clear article that other students can actually respond to.", items: ["Custom focus validation", "Drafts and published work", "Constructive peer feedback", "Copy citations and read abstracts aloud"] },
  { icon: Sparkles, eyebrow: "02 / Think", title: "A coach that keeps your thinking yours.", body: "SKY Concierge helps narrow questions, stress-test methods, and identify the next test without writing the work for you.", items: ["Guide-only coaching", "Paper Desk tutor", "Monthly AI-credit visibility"] },
  { icon: Users, eyebrow: "03 / Collaborate", title: "Make a useful connection actionable.", body: "Invite another student to partner, accept requests, and keep a shared research thread visible in a team room.", items: ["Partnership requests", "Free team pages", "Shared Concierge on Wisp+"] },
];

const updates = [
  { version: "V1", date: "Nov 2026", label: "Platform", title: "The student research room opens", body: "SKY connects work-in-progress publishing, constructive feedback, custom focus validation, and a public research feed." },
  { version: "V2", date: "Nov 2026", label: "Platform", title: "Paper Desk enters the studio", body: "Search ArXiv and PubMed, save papers, annotate evidence, keep sidecar notes beside the reader, copy a citation, and listen to an abstract aloud." },
  { version: "V3", date: "Nov 2026", label: "Collaboration", title: "Partnerships and teams", body: "Students can invite peers into small research teams with plan-aware shared Concierge access." },
  { version: "V4", date: "Nov 2026", label: "Access", title: "Cloud plans become clearer", body: "Wisp, Nebula, and Supernova now show separate publishing coins and AI-credit allowances." },
  { version: "V5", date: "Dec 2026", label: "Beta", title: "Invite-only testing gets safer", body: "Single-use beta codes, verified email, owner phase controls, bounded requests, and a beta feedback path keep private testing deliberate." },
  { version: "V6", date: "Dec 2026", label: "Research", title: "Marks can be undone", body: "Paper Desk annotations are owner-scoped, removable, and clearer about the difference between a temporary selection and a saved mark." },
  { version: "V7", date: "Dec 2026", label: "Identity", title: "Premium profiles get a quieter signature", body: "Supernova members can save a small profile decoration and accent that appears beside their name in the research room." },
  { version: "V8", date: "Dec 2026", label: "Beta", title: "The beta release gets an RSVP home", body: "The digital conference hall now links invited students to the official Luma beta-release RSVP page." },
];

const events = [
  { date: "Beta release", title: "SKY Studio beta release", body: "The beta room is open to invited students testing the feed, Paper Desk, Concierge, publishing, partnerships, and profile systems.", type: "Release", href: "https://luma.com/pieg596q" },
  { date: "Gathering users", title: "Cornucopia monthly article contest", body: "We are gathering the first community now. Once active, 50 shortlisted articles will compete for three awards of one year of free Supernova.", type: "Monthly contest", href: null },
];

const faqs = [
  ["Who is SKY Studio for?", "SKY is built by students for self-directed high-school and early-university students who need a focused place to develop research before they have access to a formal lab or university system."],
  ["Does the Concierge write my research for me?", "No. The guide-only Concierge starts from your own observation or idea. It asks questions, identifies assumptions, and suggests methods or tests rather than producing a full paper."],
  ["What are coins and AI credits?", "Publishing coins cover article publishing and can be topped up once. AI credits are a separate monthly allowance for successful Concierge, tutor, and shared Concierge responses."],
  ["How do partnerships work?", "Invite another SKY student from an article. If they accept, you get a free team page. Shared Concierge access begins with Wisp and above."],
];

function PublicHeader({ page }: { page: Page }) {
  const [open, setOpen] = useState(false);
  const links: Array<[Page, string]> = [["features", "Features"], ["pricing", "Pricing"], ["updates", "Updates"], ["events", "Events"], ["help", "FAQ / Help"], ["about", "About"]];
  return <header className="site-header"><Link href="/" className="site-logo" aria-label="SKY Studio home"><img src="/sky-butler-logo.png" alt="SKY cloud served by a butler" /><span><strong>SKY STUDIO <b className="site-beta-indicator">BETA</b></strong><small>Studio / research</small></span></Link><button className="site-menu-button" onClick={() => setOpen(value => !value)} aria-label="Toggle site navigation" aria-expanded={open}>{open ? <X size={18} /> : <Menu size={18} />}</button><nav className={`site-nav ${open ? "open" : ""}`} aria-label="Business site"><Link href="/features" className={page === "features" ? "active" : ""}>Features</Link><Link href="/pricing" className={page === "pricing" ? "active" : ""}>Pricing</Link><Link href="/updates" className={page === "updates" ? "active" : ""}>Updates</Link><Link href="/events" className={page === "events" ? "active" : ""}>Events</Link><Link href="/help" className={page === "help" ? "active" : ""}>Help</Link><Link href="/about" className={page === "about" ? "active" : ""}>About</Link><Link href="/testers" className={page === "testers" ? "active" : ""}>Beta</Link></nav><div className="site-header-actions"><Link className="site-signin" href="/auth">Sign in</Link><Link className="site-header-cta" href="/auth">Enter SKY <ArrowRight size={14} /></Link></div></header>;
}

function PublicFooter() { return <footer className="site-footer"><div><Link className="site-logo" href="/"><img src="/sky-butler-logo.png" alt="SKY cloud served by a butler" /><span><small>Studio / research</small></span></Link><p>A feedback studio for student research-in-progress.</p><div className="sky-creator-watermark"><img src="/chui-watermark.jpg" alt="" /><span>UI made by Colin Hui</span></div></div><div className="site-footer-links"><Link href="/features">Features</Link><Link href="/pricing">Pricing</Link><Link href="/updates">Updates</Link><Link href="/help">FAQ / Help</Link><Link href="/status">Status</Link><Link href="/legal/terms">Draft policies</Link></div><span className="site-footer-note">About copy and event details are placeholders while SKY is in development.</span></footer>; }

function PageIntro({ eyebrow, title, body }: { eyebrow: string; title: string; body: string }) { return <section className="site-page-intro"><div className="site-eyebrow">{eyebrow}</div><h1>{title}</h1><p>{body}</p></section>; }

function HomePage() {
  return <>
    <section className="site-hero">
      <div className="site-hero-copy">
        <div className="site-eyebrow">Built by students, for students</div>
        <h1>Make the question clearer. Keep the thinking yours.</h1>
        <p>SKY Studio is a student-built research room for publishing work in progress, getting useful peer feedback, finding primary literature, and taking the next test seriously.</p>
        <div className="site-hero-actions"><Link className="site-primary-button" href="/auth">Create your workspace <ArrowRight size={15} /></Link><Link className="site-secondary-button" href="/features">See how SKY works</Link></div>
        <div className="site-proof-row"><span>By students, for students</span><span>Guide-only AI</span><span>Student-first plans</span></div>
      </div>
      <div className="site-hero-panel">
        <div className="site-panel-label">The student research loop</div>
        <div className="site-loop">
          <div><span>01</span><strong>Bring the observation</strong><small>One honest question is enough.</small></div><ArrowRight size={17} />
          <div><span>02</span><strong>Make it testable</strong><small>Use feedback and literature.</small></div><ArrowRight size={17} />
          <div><span>03</span><strong>Run the next test</strong><small>Return with what changed.</small></div>
        </div>
        <div className="site-panel-foot"><Cloud size={16} /> Your work stays yours. Your peers help it move.</div>
      </div>
    </section>
    <section className="site-strip"><span>Built by students before the formal lab</span><span>Articles · papers · teams · feedback</span><Link href="/testers">Join the beta registry <ArrowRight size={13} /></Link></section>
    <section className="site-story-chapter" data-sky-story aria-label="SKY feature sequence">
      <div className="site-story-visual">
        <StoryErrorBoundary><Suspense fallback={<StoryFallback />}>
          <SkyStoryVisual />
        </Suspense></StoryErrorBoundary>
      </div>
      <div className="site-feature-stack site-home-feature-sequence">
        {featureGroups.map(({ icon: Icon, ...feature }, index) => <article className="site-feature-row" key={feature.eyebrow}>
          <div className="site-feature-index">0{index + 1}</div><Icon size={25} />
          <div><div className="site-eyebrow">{feature.eyebrow}</div><h2>{feature.title}</h2><p>{feature.body}</p></div>
          <ul>{feature.items.map(item => <li key={item}>{item}</li>)}</ul>
        </article>)}
      </div>
    </section>
    <section className="site-split-callout"><div><div className="site-eyebrow">One product, two rooms</div><h2>Public enough to find your people. Focused enough to do the work.</h2></div><div><p>The business site explains the product and gives the community a front door. Sign in once and the same account takes you into the SKY research dashboard.</p><Link className="site-text-link" href="/dashboard">Open the dashboard <ArrowRight size={14} /></Link></div></section>
  </>;
}

function FeaturesPage() { return <><PageIntro eyebrow="The product / no mystery" title="A small research system around your next useful move." body="SKY Studio is not a social feed with a research skin. Each surface has a job: clarify, find evidence, publish, respond, or collaborate." /><section className="site-feature-stack">{featureGroups.map(({ icon: Icon, ...feature }, index) => <article className="site-feature-row" key={feature.eyebrow}><div className="site-feature-index">0{index + 1}</div><Icon size={25} /><div><div className="site-eyebrow">{feature.eyebrow}</div><h2>{feature.title}</h2><p>{feature.body}</p></div><ul>{feature.items.map(item => <li key={item}><Check size={14} />{item}</li>)}</ul></article>)}</section><section className="site-plan-note"><div className="site-eyebrow">Cloud access</div><h2>More runway, not more noise.</h2><p>Wisp adds publishing runway and a cloud marker. Nebula adds 100 monthly AI credits. Supernova adds 300 AI credits, profile decoration affordances, founder-DM requests, and beta access.</p><Link className="site-text-link" href="/auth">See the studio plans after sign-in <ArrowRight size={14} /></Link></section></>; }

function PricingPage() {
  const plans = [
    ["Wisp", "USD $3 / month", "30 publishing coins", "Cloud marker, custom focus validation, Paper Desk, and no Concierge allowance."],
    ["Nebula", "USD $8 / month", "75 publishing coins · 100 AI credits", "Everything in Wisp, plus model-backed Concierge responses and paper tutoring."],
    ["Supernova", "USD $18 / month", "150 publishing coins · 300 AI credits", "Everything in Nebula, plus profile decorations, founder-DM requests, and beta features."],
  ];
  return <><PageIntro eyebrow="Pricing / cloud access" title="More runway, not more noise." body="Choose the amount of publishing and guided thinking time that fits your research habit. Coins and AI credits are separate limits." /><section className="site-feature-stack site-pricing-list">{plans.map(([name, price, allowance, body], index) => <article className="site-feature-row" key={name}><div className="site-feature-index">0{index + 1}</div><Cloud size={25} /><div><div className="site-eyebrow">{name}</div><h2>{price}</h2><p>{body}</p></div><div><strong>{allowance}</strong><br /><Link className="site-text-link" href="/auth">Choose after sign in <ArrowRight size={14} /></Link></div></article>)}</section><section className="site-plan-note"><div className="site-eyebrow">Questions before choosing</div><h2>Read the FAQ or enter the studio.</h2><p>Logged-out visitors are never sent directly into checkout. Sign in first, then review the plan in the dashboard before starting Stripe Checkout.</p><Link className="site-text-link" href="/help">Read FAQ / Help <ArrowRight size={14} /></Link></section></>; }
function UpdatesPage() { return <><PageIntro eyebrow="Changelog / what moved" title="A product that shows its work." body="These are honest build notes from SKY Studio’s current development cycle. Dates and language will become public release notes as the product matures." /><section className="site-timeline">{updates.map((item, index) => <article className="site-update" key={item.title}><div className="site-update-marker">{item.version}</div><div><div className="site-update-meta"><span>{item.date}</span><b>{item.label}</b></div><h2>{item.title}</h2><p>{item.body}</p></div></article>)}</section></>; }

function EventsPage() { return <><PageIntro eyebrow="Events / beta calendar" title="Digital conference hall." body="The calendar is intentionally small while SKY gathers its first users. The beta release is active; Cornucopia will begin once there is enough work to shortlist." /><section className="site-events-grid">{events.map(event => <article className="site-event-card" key={event.title}><div className="site-event-top"><CalendarDays size={19} /><span>{event.type}</span></div><div className="site-eyebrow">{event.date}</div><h2>{event.title}</h2><p>{event.body}</p>{event.href ? <a className="site-secondary-button" href={event.href} target="_blank" rel="noopener noreferrer">RSVP <ArrowRight size={14} /></a> : <button className="site-secondary-button" type="button" disabled title="The contest date will be announced later">RSVP <ArrowRight size={14} /></button>}</article>)}</section></>; }

function HelpPage() { const [open, setOpen] = useState<number | null>(0); return <><PageIntro eyebrow="Help / start here" title="The answers before the first question." body="If you are new to SKY, begin with the dashboard guide after signing in. These answers cover the product model and the decisions that matter." /><section className="site-help-list">{faqs.map(([question, answer], index) => <article className={`site-faq ${open === index ? "open" : ""}`} key={question}><button onClick={() => setOpen(open === index ? null : index)} aria-expanded={open === index}><span>{question}</span>{open === index ? <X size={15} /> : <ChevronDown size={15} />}</button><div className="site-faq-answer">{open === index && <p>{answer}</p>}</div></article>)}</section><div className="site-help-contact"><HelpCircle size={19} /><div><strong>Still stuck?</strong><p>Support contact details are placeholders until the SKY team publishes its support channel.</p></div><Link className="site-text-link" href="/auth">Sign in to continue <ArrowRight size={14} /></Link></div></>; }

function AboutPage() {
  const teamMembers = ["01", "02", "03", "04"];

  return <>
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
        {teamMembers.map(number => <article key={number}>
          <div className="site-team-photo" role="img" aria-label={`Portrait placeholder for team member ${number}`}>
            <span>Portrait<br />placeholder</span>
          </div>
          <h3>Team member {number}</h3>
          <div className="site-team-role">Role to be added</div>
          <p>Short biography to be added.</p>
        </article>)}
      </div>
    </section>
    <section className="site-about-development" aria-labelledby="site-development-title">
      <div className="site-about-section-heading">
        <div>
          <div className="site-eyebrow">The story so far</div>
          <h2 id="site-development-title">Development timeline.</h2>
        </div>
        <p>Milestones follow our current build notes. Dates and details are provisional.</p>
      </div>
      <ol className="site-development-timeline">
        {updates.map(item => <li key={item.version}>
          <div className="site-development-date">{item.date}<span>{item.version}</span></div>
          <div><h3>{item.title}</h3><p>{item.body}</p></div>
        </li>)}
      </ol>
      <Link className="site-text-link" href="/updates">Read all build notes <ArrowRight size={14} /></Link>
    </section>
  </>;
}

  function TestersPage() { const auth = trpc.auth.me.useQuery(); const status = trpc.testers.status.useQuery(undefined, { enabled: Boolean(auth.data) }); const register = trpc.testers.register.useMutation({ onSuccess: () => { status.refetch(); setMessage({ tone: "success", text: "You are on the beta waitlist. We will use your verified account email for next steps." }); }, onError: error => setMessage({ tone: "error", text: error.message.includes("TESTER_ALREADY_REGISTERED") ? "This account is already registered for beta testing." : error.message.includes("EMAIL_NOT_VERIFIED") ? "Verify your email before joining the beta." : error.message.includes("INVITE_CODE_REQUIRED") ? "A valid beta invite code is required before joining the beta." : "We could not save your registration. Please try again." }) }); const [interests, setInterests] = useState(""); const [device, setDevice] = useState(""); const [availability, setAvailability] = useState(""); const [consent, setConsent] = useState(false); const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null); const submit = (event: FormEvent) => { event.preventDefault(); register.mutate({ track: "beta", interests, device, availability, consent: true }); };
  const registration = status.data?.registration; return <><PageIntro eyebrow="Beta registry" title="Help shape the room before public deployment." body="The beta registry is for students testing the complete SKY interface. Enter a beta invite code during signup for free Supernova access throughout the beta phase." /><div className="site-tester-layout"><section className="site-tester-card"><div className="site-tester-card-head"><Rocket size={20} /><div><div className="site-eyebrow">Eligibility</div><h2>{auth.data ? status.isLoading ? "Checking your account…" : status.data?.eligibility.eligible ? `${status.data.planTier} member · eligible` : "An invite code is required" : "Sign in to check your plan"}</h2></div></div>{registration ? <div className="site-registration-success"><Check size={17} /><div><strong>Beta registration received</strong><p>You are listed for the beta track. Current status: {registration.status}.</p></div></div> : !auth.data ? <div className="site-gate"><LockKeyhole size={18} /><p>Sign in or create an account first. Beta invite accounts receive Supernova during beta.</p><Link className="site-primary-button" href="/auth">Sign in / create account <ArrowRight size={14} /></Link></div> : !status.data?.eligibility.eligible ? <div className="site-gate"><LockKeyhole size={18} /><p>{status.data?.eligibility.reason === "EMAIL_NOT_VERIFIED" ? "Verify your email to join." : "Enter a valid beta invite code during signup, verify your email, then return here to join."}</p><Link className="site-secondary-button" href="/dashboard">Open dashboard <ArrowRight size={14} /></Link></div> : <form className="site-tester-form" onSubmit={submit}><label>Device / platform<input value={device} onChange={event => setDevice(event.target.value)} placeholder="e.g. MacBook + iPhone" required /></label><label>What do you want to test?<textarea value={interests} onChange={event => setInterests(event.target.value)} placeholder="Paper Desk, partnerships, Concierge, publishing…" required /></label><label>Availability<input value={availability} onChange={event => setAvailability(event.target.value)} placeholder="e.g. two 30-minute sessions per month" required /></label><label className="site-consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} required /> I agree to be contacted about beta testing.</label>{message && <div className={`site-form-message ${message.tone}`}>{message.text}</div>}<button className="site-primary-button" type="submit" disabled={register.isPending || !consent}>{register.isPending ? "Saving registration…" : "Join the beta registry"} <ArrowRight size={14} /></button></form>}</section><aside className="site-tester-aside"><div className="site-eyebrow">What beta testers get</div><ul><li><Check size={14} /> Full UI access during beta</li><li><Check size={14} /> Free Supernova for invite-code accounts</li><li><Check size={14} /> A direct feedback channel</li></ul><div className="site-rule" /><p>Accounts remain after beta. Beta-only Supernova access ends when the owner activates public deployment.</p></aside></div></>; }

export default function BusinessSite({ page }: { page: Page }) { return <main className="site-shell"><PublicHeader page={page} /><div className="site-content">{page === "home" ? <HomePage /> : page === "features" ? <FeaturesPage /> : page === "pricing" ? <PricingPage /> : page === "updates" ? <UpdatesPage /> : page === "events" ? <EventsPage /> : page === "help" ? <HelpPage /> : page === "about" ? <AboutPage /> : <TestersPage />}</div><PublicFooter /></main>; }
