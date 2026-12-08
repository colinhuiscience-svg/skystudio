import { Link } from "wouter";
import {
  SCHOOL_CONTACT_EMAIL,
  SCHOOL_INQUIRY_URL,
} from "@/components/SchoolEducationPlan";

const classroomUses = [
  {
    title: "Inquiry projects and research clubs",
    practice:
      "Students choose a research focus, develop a question in a private draft and publish work when it is ready for feedback.",
    benefit:
      "Give students a reason to explain their methods and revise their thinking for a real audience.",
  },
  {
    title: "Evidence reading across subjects",
    practice:
      "Use Paper Desk to find research, save papers, highlight or underline evidence, and keep notes beside the reader.",
    benefit:
      "Help students connect a claim to a source and discuss the quality of the evidence behind it.",
  },
  {
    title: "Structured peer review",
    practice:
      "Build a review activity around a published article. Students respond to the research question, evidence and next steps using constructive feedback.",
    benefit:
      "Make feedback specific and useful, with a clear opportunity for the writer to improve their work.",
  },
  {
    title: "Two-person research partnerships",
    practice:
      "Students can send and accept partnership requests, then keep a shared research thread in a two-person team page.",
    benefit:
      "Give pairs a place to discuss decisions, divide their investigation and learn from each other’s approach.",
  },
];

export default function EducationPage() {
  return (
    <div className="site-education">
      <section className="site-page-intro">
        <div className="site-eyebrow">
          Education / built by students, for students
        </div>
        <h1>Bring student research into school life.</h1>
        <p>
          Give inquiry projects a place to develop beyond the final submission.
          SKY brings research drafts, evidence reading, peer feedback and
          collaboration together so students can practise the work behind a
          thoughtful investigation.
        </p>
        <div className="site-hero-actions">
          <a className="site-primary-button" href={SCHOOL_INQUIRY_URL}>
            Discuss SKY for your school
          </a>
          <Link className="site-secondary-button" href="/pricing">
            View the School Education plan
          </Link>
        </div>
      </section>

      <section
        className="education-section"
        aria-labelledby="education-uses-title"
      >
        <div className="site-eyebrow">Where SKY fits</div>
        <h2 id="education-uses-title">
          Build it around the way your students learn.
        </h2>
        <p className="education-section-intro">
          Use SKY alongside your existing lessons, research clubs or independent
          projects. Educators set the learning goals and review expectations;
          students use the research tools to put them into practice.
        </p>
        <div className="education-use-list">
          {classroomUses.map((use, index) => (
            <article className="education-use" key={use.title}>
              <span className="site-feature-index" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <div>
                <h3>{use.title}</h3>
                <p>{use.practice}</p>
              </div>
              <div className="education-benefit">
                <div className="site-eyebrow">Learning opportunity</div>
                <p>{use.benefit}</p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section
        className="education-section"
        aria-labelledby="education-workflow-title"
      >
        <div className="site-eyebrow">A classroom activity</div>
        <h2 id="education-workflow-title">
          From a question to a stronger argument.
        </h2>
        <ol className="education-workflow">
          <li>
            <strong>Frame the question.</strong> Set a subject, evidence
            standard and review rubric together. Students keep their early
            thinking in private drafts.
          </li>
          <li>
            <strong>Read and investigate.</strong> Collect sources in Paper Desk
            and use notes and annotations to compare claims and methods.
          </li>
          <li>
            <strong>Share and review.</strong> Publish suitable work for
            community feedback, or work with a consenting research partner.
          </li>
          <li>
            <strong>Reflect and improve.</strong> Discuss the feedback in class,
            identify what changed and carry the next question into the following
            project.
          </li>
        </ol>
        <p className="education-note">
          Published articles are visible to the SKY community, not a private
          classroom. Agree what students may share before publishing, and keep
          personal, confidential or sensitive school information out of posts.
        </p>
      </section>

      <section
        className="education-section"
        aria-labelledby="education-guidance-title"
      >
        <div className="site-eyebrow">Student thinking comes first</div>
        <h2 id="education-guidance-title">Keep the educator in the loop.</h2>
        <p>
          SKY’s optional Concierge is designed to question assumptions and guide
          the next test, rather than generate ideas or write full essays.
          Educators remain responsible for teaching, assessment and research
          ethics. Students can draft, read evidence and use human feedback
          review without AI.
        </p>
        <p>
          AI requires consent, remaining credits and a working Qwen-only
          service. The Qwen endpoint and model are not configured or verified
          yet. A school inquiry does not unlock AI or change existing account
          limits.
        </p>
      </section>

      <section
        className="education-section education-school-inquiry"
        aria-labelledby="education-inquiry-title"
      >
        <div className="site-eyebrow">School Education plan</div>
        <h2 id="education-inquiry-title">Plan a school pilot with us.</h2>
        <p>
          Email us to discuss pricing and logistics for your school. Tell us
          your programme goals, approximate student numbers, age range, country
          and preferred timeline. We will discuss access, allowances,
          onboarding, support and privacy requirements before agreeing a plan.
        </p>
        <p>
          SKY is in beta with existing 13+ admission and invite-based account
          access. School arrangements need review before use. Private
          classrooms, teacher administration, school single sign-on and LMS
          integrations are not currently included.
        </p>
        <div className="site-hero-actions">
          <a className="site-primary-button" href={SCHOOL_INQUIRY_URL}>
            Email for school pricing &amp; logistics
          </a>
          <Link className="site-secondary-button" href="/pricing">
            Compare plans
          </Link>
        </div>
        <p className="education-contact-fallback">
          No email app? Write to{" "}
          <a href={`mailto:${SCHOOL_CONTACT_EMAIL}`}>{SCHOOL_CONTACT_EMAIL}</a>{" "}
          with the subject “School Education inquiry”.
        </p>
      </section>
    </div>
  );
}
