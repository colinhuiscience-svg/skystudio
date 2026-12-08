import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "wouter";
import { IS_STATIC_PREVIEW } from "@/lib/staticPreview";
import SchoolEducationPlan, {
  SCHOOL_CONTACT_EMAIL,
  SCHOOL_INQUIRY_URL,
} from "@/components/SchoolEducationPlan";
import { PUBLIC_PLANS } from "@/components/flight-journey/publicPricing";
import { RESEARCH_SUBJECTS, sectionSide } from "./sectionMotion";
import { OBJECT_ACTIONS } from "./objectActions";
import { useSectionBlend } from "./useSectionBlend";
import "./research-sections.css";
const SectionRenderer = lazy(() => import("./SectionRenderer"));
class RenderBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
type Feature = {
  eyebrow: string;
  title: string;
  body: string;
  items: readonly string[];
};
function ResearchSection({
  index,
  eyebrow,
  title,
  children,
}: {
  index: number;
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  const subject = RESEARCH_SUBJECTS[index];
  return (
    <section
      id={subject.id}
      className={`sky-research-section sky-research-section--${sectionSide(index)}`}
      data-research-section={index}
      aria-labelledby={`research-title-${subject.id}`}
    >
      <div className="sky-research-object-column">
        <div className="sky-research-object-view">
          <div
            className="sky-research-object"
            data-research-object={subject.subject}
          >
            <div className="sky-research-object-placeholder" aria-hidden="true">
              <span>3D study / {subject.label.split(" / ")[0]}</span>
            </div>
            <button
              type="button"
              className="sky-research-object-action"
              data-research-action={subject.subject}
              aria-label={`Play ${OBJECT_ACTIONS[subject.subject].label.toLowerCase()} animation`}
              onClick={event =>
                event.currentTarget.dispatchEvent(
                  new CustomEvent("research-object-activate", {
                    bubbles: true,
                    detail: { subject: subject.subject },
                  })
                )
              }
            >
              <span className="sky-research-action-hint">
                Play {OBJECT_ACTIONS[subject.subject].label.toLowerCase()}
              </span>
            </button>
          </div>
          <div className="sky-research-object-caption" aria-hidden="true">
            <span>
              {String(index + 1).padStart(2, "0")} / {subject.label}
            </span>
            <span className="sky-research-render-status">Interactive 3D</span>
          </div>
        </div>
      </div>
      <div className="sky-research-copy">
        <div className="site-eyebrow">{eyebrow}</div>
        {index === 0 ? (
          <h1 id={`research-title-${subject.id}`}>{title}</h1>
        ) : (
          <h2 id={`research-title-${subject.id}`}>{title}</h2>
        )}
        {children}
      </div>
    </section>
  );
}
export default function ResearchHome({
  features,
  faqItems,
}: {
  features: readonly Feature[];
  faqItems: readonly (readonly string[])[];
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);
  useSectionBlend(rootRef, paused || reduced);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return (
    <div
      className="sky-research-home"
      ref={rootRef}
      data-motion={paused || reduced ? "off" : "on"}
    >
      <RenderBoundary>
        <Suspense fallback={null}>
          <SectionRenderer rootRef={rootRef} paused={paused || reduced} />
        </Suspense>
      </RenderBoundary>
      <div className="sky-research-controls">
        <span>Scroll to move. Cursor to explore. Click a model to play.</span>
        <button
          type="button"
          onClick={() => setPaused(value => !value)}
          disabled={reduced}
          aria-pressed={paused || reduced}
        >
          {reduced
            ? "Reduced motion"
            : paused
              ? "Resume 3D motion"
              : "Pause 3D motion"}
        </button>
      </div>
      <ResearchSection
        index={0}
        eyebrow="Built by students, for students"
        title="Pilot your thinking."
      >
        <p className="sky-research-original-heading">
          Make the question clearer. Keep the thinking yours.
        </p>
        <p className="sky-research-lead">
          SKY Studio is a student-built research room for publishing work in
          progress, getting useful peer feedback, finding primary literature,
          and taking the next test seriously.
        </p>
        <div className="sky-research-actions">
          <Link
            className="site-primary-button"
            href={IS_STATIC_PREVIEW ? "/auth" : "/auth#signup"}
          >
            {IS_STATIC_PREVIEW
              ? "Account access unavailable here"
              : "Create your workspace"}
          </Link>
          <Link className="site-secondary-button" href="/features">
            See how SKY works
          </Link>
        </div>
        <div className="sky-research-proof">
          <span>By students, for students</span>
          <span>Guide-only AI</span>
          <span>Student-first plans</span>
        </div>
        <p className="sky-research-note">
          Invite-based beta · 13+ admission · Email verification required
        </p>
        <ol
          className="sky-research-loop"
          aria-label="The student research loop"
        >
          <li>
            <strong>Bring the observation</strong>
            <span>One honest question is enough.</span>
          </li>
          <li>
            <strong>Make it testable</strong>
            <span>Use feedback and literature.</span>
          </li>
          <li>
            <strong>Run the next test</strong>
            <span>Return with what changed.</span>
          </li>
        </ol>
        <p className="sky-research-note">
          Your work stays yours. Your peers help it move.
        </p>
      </ResearchSection>
      <div className="sky-research-strip">
        <span>Built by students before the formal lab</span>
        <span>Articles · papers · teams · feedback</span>
        <Link href="/testers">
          {IS_STATIC_PREVIEW ? "About beta testing" : "Join the beta registry"}
        </Link>
      </div>
      {features.map((feature, index) => (
        <ResearchSection
          key={feature.eyebrow}
          index={index + 1}
          eyebrow={feature.eyebrow}
          title={feature.title}
        >
          <p className="sky-research-lead">{feature.body}</p>
          <ul className="sky-research-feature-list">
            {feature.items.map(item => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <Link
            className="site-text-link"
            href={index === 1 ? "/legal/ai" : "/features"}
          >
            {index === 1
              ? "Read the AI notice"
              : "Explore the research workflow"}
          </Link>
        </ResearchSection>
      ))}
      <ResearchSection
        index={4}
        eyebrow="One product, two rooms"
        title="Public enough to find your people. Focused enough to do the work."
      >
        <p className="sky-research-lead">
          {IS_STATIC_PREVIEW
            ? "This public static preview explains the product. The research dashboard and account access are unavailable on GitHub Pages."
            : "The business site explains the product and gives the community a front door. Sign in once and the same account takes you into the SKY research dashboard."}
        </p>
        <Link className="site-text-link" href="/dashboard">
          {IS_STATIC_PREVIEW ? "About dashboard access" : "Open the dashboard"}
        </Link>
        <div className="sky-research-actions">
          <Link className="site-secondary-button" href="/testers">
            Beta registry
          </Link>
          <a
            className="site-text-link"
            href="https://luma.com/pieg596q"
            target="_blank"
            rel="noopener noreferrer"
          >
            Beta-release RSVP
          </a>
        </div>
      </ResearchSection>
      <ResearchSection
        index={5}
        eyebrow="Education / Research in the classroom"
        title="A place for students to investigate."
      >
        <p className="sky-research-lead">
          Bring the research process into lessons, clubs and independent
          projects. Students practise explaining the thinking behind their work;
          educators set the goals and review expectations.
        </p>
        <ol className="sky-research-process">
          <li>
            <strong>Investigate a question</strong>
            <span>
              Frame an independent project and keep the first draft private.
            </span>
          </li>
          <li>
            <strong>Read the evidence</strong>
            <span>
              Discuss sources with notes, highlights and underlines nearby.
            </span>
          </li>
          <li>
            <strong>Exchange and revise</strong>
            <span>
              Work in pairs, review suitable published work and explain what
              changed.
            </span>
          </li>
        </ol>
        <div className="sky-research-actions">
          <Link className="site-secondary-button" href="/education">
            Explore SKY for schools
          </Link>
          <a className="site-text-link" href={SCHOOL_INQUIRY_URL}>
            Discuss pricing &amp; logistics
          </a>
        </div>
        <p className="sky-research-note">
          Published work is shared with the SKY community, not a private
          classroom. Beta admission remains 13+. Private classrooms, teacher
          analytics, class administration, LMS and school SSO are not included.
          School use and privacy arrangements require review.
        </p>
      </ResearchSection>
      <ResearchSection
        index={6}
        eyebrow="Pricing / Cloud access"
        title="More runway, not more noise."
      >
        <p className="sky-research-lead">
          Choose the amount of publishing and guided thinking time that fits
          your research habit. Coins and AI credits are separate limits.
        </p>
        <div className="sky-research-free">
          <strong>Start with the free workspace.</strong>
          <span>
            10 signup coins · 1 coin per published article · Up to 3
            partnerships · No monthly AI allowance
          </span>
        </div>
        <div
          className="sky-research-plans"
          aria-label="Monthly individual plans"
        >
          {PUBLIC_PLANS.map(plan => (
            <article key={plan.name}>
              <div className="sky-research-plan-heading">
                <h3>{plan.name}</h3>
                <strong>{plan.price}</strong>
              </div>
              <strong>{plan.allowance}</strong>
              <p>{plan.body}</p>
              <Link href="/auth" className="site-text-link">
                {IS_STATIC_PREVIEW
                  ? "Account access unavailable here"
                  : "Choose after sign in"}
              </Link>
            </article>
          ))}
        </div>
        <SchoolEducationPlan />
        <p className="sky-research-note">
          The SKY0.1 endpoint and model are not configured or verified yet.
          Model credits do not guarantee availability, free hosting or unlimited
          AI. Verified invite accounts receive temporary Supernova during beta;
          accounts and consumed invite bindings remain after beta.
        </p>
        <p className="sky-research-note">
          Logged-out visitors sign in before checkout. Stripe Checkout is
          currently test-mode and unverified. Monthly subscriptions renew until
          cancelled through the provider; closing a SKY account does not cancel
          a subscription. Review the draft 14-day refund policy and its
          conditions before paying.
        </p>
        <p className="sky-research-note">
          One-time coin packs and optional donations of at least USD $1 are
          available in the Studio shop. Donations provide no product benefits;
          signed-in donors can receive the existing donor badge.
        </p>
        <div className="sky-research-actions">
          <Link href="/pricing" className="site-text-link">
            Full pricing details
          </Link>
          <Link href="/legal/refunds" className="site-text-link">
            Draft refund policy
          </Link>
        </div>
      </ResearchSection>
      <ResearchSection
        index={7}
        eyebrow="FAQ / Before you begin"
        title="Good questions deserve clear answers."
      >
        <div className="sky-research-faqs">
          {faqItems.map(([question, answer]) => (
            <details key={question}>
              <summary>
                {question}
                <span aria-hidden="true">+</span>
              </summary>
              <p>{answer}</p>
            </details>
          ))}
          <details>
            <summary>
              Can my school use SKY?<span aria-hidden="true">+</span>
            </summary>
            <p>
              Schools can email {SCHOOL_CONTACT_EMAIL} to discuss pricing,
              access, onboarding and logistics. School Education is a
              contact-only offering, not a self-serve subscription or private
              classroom. School use, student privacy and local requirements need
              review; beta admission remains 13+.{" "}
              <Link href="/education">Read Education</Link>.
            </p>
          </details>
        </div>
        <div className="sky-research-actions">
          <Link href="/help" className="site-text-link">
            FAQ / Help
          </Link>
          <Link href="/status" className="site-text-link">
            Service status
          </Link>
          <a href={`mailto:${SCHOOL_CONTACT_EMAIL}`} className="site-text-link">
            Contact SKY
          </a>
        </div>
        <p className="sky-research-note">
          SKY0.1, email delivery, payment flows and production capacity still
          need real-service verification.
        </p>
        <p className="sky-research-credits">
          3D subjects are illustrations.{" "}
          <a href={`${import.meta.env.BASE_URL}research-objects/CREDITS.md`}>
            Spacecraft sources and credits
          </a>{" "}
          ·{" "}
          <a href={`${import.meta.env.BASE_URL}flight/CREDITS.md`}>
            Aircraft GPL license and source
          </a>
          . No endorsement implied.
        </p>
      </ResearchSection>
    </div>
  );
}
