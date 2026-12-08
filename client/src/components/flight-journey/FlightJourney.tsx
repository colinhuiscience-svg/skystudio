import {
  Component,
  lazy,
  Suspense,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Link } from "wouter";
import { IS_STATIC_PREVIEW } from "@/lib/staticPreview";
import SchoolEducationPlan, {
  SCHOOL_CONTACT_EMAIL,
  SCHOOL_INQUIRY_URL,
} from "@/components/SchoolEducationPlan";
import { PUBLIC_PLANS } from "./publicPricing";
import { FLIGHT_CHAPTERS, useFlightJourney } from "./useFlightJourney";
import "./flight-journey.css";

const FlightScene = lazy(() => import("./FlightScene"));
function FlightFallback() {
  return (
    <div className="sky-flight-static" aria-hidden="true">
      <img
        src={`${import.meta.env.BASE_URL}sky-clouds.webp`}
        alt=""
        decoding="async"
        draggable={false}
        onError={event => {
          event.currentTarget.style.visibility = "hidden";
        }}
      />
    </div>
  );
}
class FlightBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <FlightFallback /> : this.props.children;
  }
}
function Chapter({
  index,
  title,
  children,
  wide = false,
}: {
  index: number;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const chapter = FLIGHT_CHAPTERS[index];
  return (
    <section
      id={chapter.id}
      data-flight-chapter={index}
      className={`sky-flight-chapter${wide ? " sky-flight-chapter--wide" : ""}${index >= 1 && index <= 5 && index % 2 === 1 ? " sky-flight-chapter--right" : ""}`}
      aria-labelledby={`flight-title-${chapter.id}`}
    >
      <div className="sky-flight-copy">
        <div className="sky-flight-kicker">
          <span>{String(index + 1).padStart(2, "0")} / 09</span>
          {chapter.label}
        </div>
        {index === 0 ? (
          <h1 id={`flight-title-${chapter.id}`}>{title}</h1>
        ) : (
          <h2 id={`flight-title-${chapter.id}`}>{title}</h2>
        )}
        {children}
      </div>
    </section>
  );
}
function EntryActions({ final = false }: { final?: boolean }) {
  return (
    <div className="sky-flight-actions">
      <Link
        href={IS_STATIC_PREVIEW ? "/auth" : "/auth#signup"}
        className="site-primary-button"
      >
        {IS_STATIC_PREVIEW
          ? "About account access"
          : "Enter the beta with your invite code"}
      </Link>
      <Link href="/auth" className="site-secondary-button">
        {IS_STATIC_PREVIEW ? "Preview limitations" : "Sign in"}
      </Link>
      {final && (
        <a href={SCHOOL_INQUIRY_URL} className="site-text-link">
          Plan a school pilot
        </a>
      )}
    </div>
  );
}
function EvidenceIllustration() {
  const [mark, setMark] = useState<"yellow" | "green" | "underline" | null>(
    "yellow"
  );
  return (
    <div className="sky-flight-example">
      <div className="sky-flight-example-heading">
        <span>Paper Desk / illustrative excerpt</span>
        <span>No real paper or saved data</span>
      </div>
      <div className="sky-flight-evidence-flow">
        <span>Source</span>
        <span>Passage</span>
        <span>Your note</span>
      </div>
      <p className="sky-flight-passage">
        Compare the method, not only the conclusion.{" "}
        <span
          className={
            mark ? `sky-flight-mark sky-flight-mark--${mark}` : undefined
          }
        >
          Which conditions could change the result?
        </span>{" "}
        Keep the source beside the claim.
      </p>
      <div
        className="sky-flight-mark-tools"
        role="group"
        aria-label="Try an illustrative passage mark"
      >
        <button
          type="button"
          onClick={() => setMark("yellow")}
          aria-pressed={mark === "yellow"}
        >
          Yellow
        </button>
        <button
          type="button"
          onClick={() => setMark("green")}
          aria-pressed={mark === "green"}
        >
          Green
        </button>
        <button
          type="button"
          onClick={() => setMark("underline")}
          aria-pressed={mark === "underline"}
        >
          Underline
        </button>
        <button
          type="button"
          onClick={() => setMark(null)}
          disabled={mark === null}
        >
          Clear example
        </button>
      </div>
      <div className="sky-flight-note">
        <span>Working note / example</span>
        <p>What evidence would change my explanation?</p>
      </div>
      <small>
        These controls only change this illustration. They do not search, save
        or alter your Paper Desk.
      </small>
    </div>
  );
}
function GuidanceIllustration() {
  const [guidance, setGuidance] = useState(false);
  return (
    <div className="sky-flight-example sky-flight-guidance">
      <div className="sky-flight-example-heading">
        <span>Concierge / example only</span>
      </div>
      <p className="sky-flight-guide-question">
        “I have an observation. What should I examine next?”
      </p>
      <button
        type="button"
        className="sky-flight-guide-toggle"
        aria-pressed={guidance}
        onClick={() => setGuidance(!guidance)}
      >
        Illustrative guidance {guidance ? "on" : "off"}
      </button>
      <div className="sky-flight-guide-answer">
        {guidance ? (
          <p>
            Which assumption could you test? What evidence would count against
            your first explanation?
          </p>
        ) : (
          <p>
            Your question and your course remain yours. You can research without
            AI.
          </p>
        )}
      </div>
      <small>
        A labelled coaching example, not a live response. No model request is
        made and no AI credits are used.
      </small>
    </div>
  );
}
export default function FlightJourney({
  faqItems,
}: {
  faqItems: readonly (readonly string[])[];
}) {
  const flight = useFlightJourney();
  return (
    <div
      ref={flight.rootRef}
      className="sky-flight-journey"
      style={
        {
          "--flight-sky": `url("${import.meta.env.BASE_URL}sky-clouds.webp")`,
          "--flight-cloud-bank": `url("${import.meta.env.BASE_URL}flight/clouds/cloud-bank.webp")`,
        } as CSSProperties
      }
      data-motion={flight.motion ? "on" : "off"}
      data-low-power={flight.lowPower ? "true" : "false"}
      data-active-chapter={flight.active}
      data-in-view="true"
    >
      <div className="sky-flight-toolbar">
        <a href="#runway" className="sky-flight-journey-name">
          Pilot your thinking
        </a>
        <nav aria-label="Flight itinerary" className="sky-flight-itinerary">
          {FLIGHT_CHAPTERS.map((chapter, index) => (
            <a
              href={`#${chapter.id}`}
              key={chapter.id}
              aria-current={flight.active === index ? "step" : undefined}
              aria-label={`${String(index + 1).padStart(2, "0")} ${chapter.label}`}
            >
              <span aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span>{chapter.label}</span>
            </a>
          ))}
        </nav>
        <button
          type="button"
          className="sky-flight-motion-control"
          onClick={flight.toggleReading}
          aria-pressed={!flight.motion}
          disabled={flight.reducedMotion}
          title={
            flight.reducedMotion
              ? "Your device's reduced-motion setting is respected"
              : undefined
          }
        >
          {flight.reducedMotion
            ? "Reduced motion"
            : flight.reading
              ? "Enable flight motion"
              : "Read without motion"}
        </button>
      </div>
      <div className="sky-flight-stage" aria-hidden="true">
        <div className="sky-flight-scene-frame">
          {flight.motion ? (
            <FlightBoundary>
              <Suspense fallback={<FlightFallback />}>
                <FlightScene
                  progressRef={flight.progressRef}
                  lowPower={flight.lowPower}
                />
              </Suspense>
            </FlightBoundary>
          ) : (
            <FlightFallback />
          )}
        </div>
        <div className="sky-flight-scene-caption">
          <span>
            {String(flight.active + 1).padStart(2, "0")} /{" "}
            {FLIGHT_CHAPTERS[flight.active].label}
          </span>
          <span>A cloud-flight illustration. Your direction.</span>
        </div>
      </div>
      <div className="sky-flight-camera-veil" aria-hidden="true" />
      <div className="sky-flight-chapters">
        <Chapter index={0} title="Pilot your thinking.">
          <p className="sky-flight-lead">
            Built by students, for students. Develop your questions through
            evidence, feedback and optional AI guidance. You choose the
            direction.
          </p>
          <EntryActions />
          <p className="sky-flight-small">
            Invite-based beta · 13+ admission · Email verification required
          </p>
          <div className="sky-flight-departure">
            <span>Flight plan</span>
            <p>A question. A source. A better next test.</p>
            <a href="#heading">Explore the journey</a>
          </div>
        </Chapter>
        <Chapter
          index={1}
          title="Choose the question. Keep the direction yours."
        >
          <p>
            Start with what you want to understand. Your research focus is
            something you write, not a category selected for you.
          </p>
          <div className="sky-flight-heading-example">
            <span>Illustrative focus, not a signup form</span>
            <strong>How could I investigate solar energy?</strong>
            <p>
              Turn an interest into a question you can test, then explain what
              would count as evidence.
            </p>
          </div>
          <p className="sky-flight-small">
            Custom focus can be saved as unverified and pending human review
            when AI consent is absent or Qwen is unavailable. Your research need
            not wait for AI.
          </p>
          <Link href="/features" className="site-text-link">
            Explore the research workflow
          </Link>
        </Chapter>
        <Chapter index={2} title="Navigate with evidence.">
          <p>
            Find primary literature through arXiv and PubMed. Save a source,
            mark a passage and keep your working notes beside it.
          </p>
          <EvidenceIllustration />
          <p className="sky-flight-small">
            Paper Desk marks abstract text. External PDFs open on their own
            hosts; arbitrary PDF text is not marked by this illustration. Save
            your work in the dashboard and review its confirmation state.
          </p>
          <Link href="/features" className="site-text-link">
            See Paper Desk and publishing
          </Link>
        </Chapter>
        <Chapter index={3} title="Guidance, never autopilot.">
          <p>
            Help with the next question. Ownership of the answer stays with you.
            The optional Concierge is designed to question assumptions and
            critique your approach, never generate your ideas or write a full
            essay.
          </p>
          <GuidanceIllustration />
          <p className="sky-flight-small">
            AI requires consent, credits and an available Qwen-only host. The
            endpoint and model are not configured or verified yet; there is no
            alternate-model fallback. Manual research remains available.
          </p>
          <Link href="/legal/ai" className="site-text-link">
            Read the AI notice
          </Link>
        </Chapter>
        <Chapter index={4} title="Find a wingmate.">
          <p>
            Share research in progress. Give specific, constructive feedback.
            When a connection is worth exploring, send a partnership request and
            begin a shared research thread after it is accepted.
          </p>
          <div className="sky-flight-peer-example">
            <span>Illustrative peer feedback</span>
            <blockquote>
              “Could you compare the same conditions in both trials? That would
              make the next revision easier to evaluate.”
            </blockquote>
            <p>
              A useful comment points to the evidence and a possible next step.
            </p>
          </div>
          <div className="sky-flight-facts">
            <p>
              <strong>Two people, one team page.</strong> Membership is free
              within your plan's partnership limit. This is a shared discussion
              thread, not simultaneous document editing.
            </p>
            <p>
              Shared Concierge sending needs Nebula, Supernova or beta credits,
              the required consent and a working Qwen host. Wisp has no AI
              credits.
            </p>
          </div>
          <Link href="/features" className="site-text-link">
            Explore feedback and partnerships
          </Link>
        </Chapter>
        <Chapter index={5} title="A school flight academy.">
          <p>
            Bring the research process into lessons, clubs and independent
            projects. Students practise explaining the thinking behind their
            work; educators set the goals and review expectations.
          </p>
          <ol className="sky-flight-school-process">
            <li>
              <span>01</span>
              <div>
                <strong>Investigate a question</strong>
                <p>
                  Frame an independent project and keep the first draft private.
                </p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>Read the evidence</strong>
                <p>
                  Discuss sources with notes, highlights and underlines nearby.
                </p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>Exchange and revise</strong>
                <p>
                  Work in pairs, review suitable published work and explain what
                  changed.
                </p>
              </div>
            </li>
          </ol>
          <div className="sky-flight-actions">
            <Link href="/education" className="site-secondary-button">
              Explore SKY for schools
            </Link>
            <a href={SCHOOL_INQUIRY_URL} className="site-text-link">
              Discuss pricing &amp; logistics
            </a>
          </div>
          <p className="sky-flight-small">
            Published work is shared with the SKY community, not a private
            classroom. Beta admission remains 13+. Private classrooms, teacher
            analytics, class administration, LMS and school SSO are not
            included. School use and privacy arrangements require review.
          </p>
        </Chapter>
        <Chapter index={6} title="Plan your range." wide>
          <p className="sky-flight-lead">
            More publishing runway, the same ownership of your ideas. Coins and
            AI credits are separate. A paid plan never makes you a better pilot.
          </p>
          <div className="sky-flight-free">
            <strong>Start with the free workspace.</strong>
            <span>
              10 signup coins · 1 coin per published article · Up to 3
              partnerships · No monthly AI allowance
            </span>
            <Link
              href={IS_STATIC_PREVIEW ? "/auth" : "/auth#signup"}
              className="site-text-link"
            >
              {IS_STATIC_PREVIEW
                ? "About account access"
                : "Enter with an invite"}
            </Link>
          </div>
          <div
            className="sky-flight-plan-list"
            aria-label="Monthly individual plans"
          >
            {PUBLIC_PLANS.map(plan => (
              <article key={plan.name}>
                <div>
                  <h3>{plan.name}</h3>
                  <strong className="sky-flight-price">{plan.price}</strong>
                </div>
                <div>
                  <strong>{plan.allowance}</strong>
                  <p>{plan.body}</p>
                </div>
                <Link href="/auth" className="site-secondary-button">
                  {IS_STATIC_PREVIEW
                    ? "Account access unavailable here"
                    : "Choose after sign in"}
                </Link>
              </article>
            ))}
          </div>
          <SchoolEducationPlan />
          <div className="sky-flight-pricing-notes">
            <p>
              Model credits do not guarantee availability, free hosting or
              unlimited AI. Verified invite accounts receive temporary Supernova
              during beta; accounts and consumed invite bindings remain after
              beta.
            </p>
            <p>
              Logged-out visitors sign in before any checkout. Stripe Checkout
              is currently test-mode and unverified. Monthly subscriptions are
              intended to renew until cancelled through the provider; closing a
              SKY account does not cancel a subscription. Review the draft
              14-day refund policy and its conditions before paying.
            </p>
            <p>
              One-time coin packs and optional donations of at least USD $1 are
              available in the Studio shop. Donations provide no product
              benefits; signed-in donors can receive the existing donor badge.
            </p>
            <div className="sky-flight-actions">
              <Link href="/pricing" className="site-text-link">
                Full pricing details
              </Link>
              <Link href="/legal/refunds" className="site-text-link">
                Draft refund policy
              </Link>
            </div>
          </div>
        </Chapter>
        <Chapter index={7} title="Preflight questions." wide>
          <p className="sky-flight-lead">
            Take your time. The view settles while you read.
          </p>
          <div className="sky-flight-faq-list">
            {faqItems.map(([question, answer], index) => (
              <details className="sky-flight-faq" key={question}>
                <summary id={`flight-faq-${index}`}>
                  {question}
                  <span aria-hidden="true">+</span>
                </summary>
                <p>{answer}</p>
              </details>
            ))}
            <details className="sky-flight-faq">
              <summary>
                Can my school use SKY?<span aria-hidden="true">+</span>
              </summary>
              <p>
                Schools can email {SCHOOL_CONTACT_EMAIL} to discuss pricing,
                access, onboarding and logistics. School Education is a
                contact-only offering, not a self-serve subscription or private
                classroom. School use, student privacy and local requirements
                need review; beta admission remains 13+.{" "}
                <Link href="/education">Read Education</Link>.
              </p>
            </details>
          </div>
          <div className="sky-flight-actions">
            <Link href="/help" className="site-text-link">
              FAQ / Help
            </Link>
            <Link href="/status" className="site-text-link">
              Service status
            </Link>
            <a
              href={`mailto:${SCHOOL_CONTACT_EMAIL}`}
              className="site-text-link"
            >
              Contact SKY
            </a>
          </div>
        </Chapter>
        <Chapter index={8} title="Your next question is ready for takeoff.">
          <p className="sky-flight-lead">
            Bring your curiosity into the Studio. Keep the thinking yours, and
            let evidence and your peers help it move.
          </p>
          <EntryActions final />
          {IS_STATIC_PREVIEW && (
            <div className="sky-flight-static-notice">
              <p>
                This public static preview explains the product. The research
                dashboard and account access are unavailable on GitHub Pages.
              </p>
              <Link href="/dashboard" className="site-text-link">
                About dashboard access
              </Link>
            </div>
          )}
          <p className="sky-flight-small">
            The beta remains invite-based with email verification and 13+
            admission. Qwen, email delivery, payment flows and production
            capacity still need real-service verification.
          </p>
          <div className="sky-flight-arrival-links">
            <Link href="/testers">Beta registry</Link>
            <a
              href="https://luma.com/pieg596q"
              target="_blank"
              rel="noopener noreferrer"
            >
              Beta-release RSVP
            </a>
            <Link href="/events">Digital conference hall</Link>
          </div>
          <p className="sky-flight-credit">
            Animated aircraft: C172P FlightGear contributors, GPL v2. Scale,
            materials and lighting adapted for SKY. Earlier aircraft asset:{" "}
            <a
              href="https://poly.pizza/m/7cvx6ex-xfL"
              target="_blank"
              rel="noopener noreferrer"
            >
              Small Airplane by Vojtěch Balák
            </a>
            ,{" "}
            <a
              href="https://creativecommons.org/licenses/by/3.0/"
              target="_blank"
              rel="noopener noreferrer"
            >
              CC BY 3.0
            </a>
            .{" "}
            <a href={`${import.meta.env.BASE_URL}flight/CREDITS.md`}>
              Asset credits, GPL license and aircraft source
            </a>
            .
          </p>
        </Chapter>
      </div>
    </div>
  );
}
