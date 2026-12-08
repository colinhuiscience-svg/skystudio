import { Link } from "wouter";

export const SCHOOL_CONTACT_EMAIL = "colinbearrr@icloud.com";
export const SCHOOL_INQUIRY_URL = `mailto:${SCHOOL_CONTACT_EMAIL}?subject=${encodeURIComponent("SKY Studio School Education plan inquiry")}&body=${encodeURIComponent("Hello SKY team,\r\n\r\nI would like to discuss the School Education plan, pricing and logistics.\r\n\r\nSchool / organisation:\r\nMy role:\r\nApproximate student and educator numbers:\r\nStudent age range:\r\nResearch programme / goals:\r\nPreferred timeline:\r\nCountry / region:\r\nQuestions about access, onboarding or privacy:\r\n\r\nThank you.")}`;

export default function SchoolEducationPlan({
  variant = "public",
}: {
  variant?: "public" | "studio";
}) {
  const studio = variant === "studio";
  return (
    <section
      className={
        studio
          ? "sky-card pad sky-school-plan"
          : "site-feature-row site-school-plan"
      }
      aria-labelledby={
        studio ? "studio-school-plan-title" : "school-plan-title"
      }
    >
      {!studio && (
        <>
          <div className="site-feature-index" aria-hidden="true">
            04
          </div>
          <span className="site-school-mark" aria-hidden="true">
            EDU
          </span>
        </>
      )}
      <div>
        <div className={studio ? "sky-eyebrow" : "site-eyebrow"}>
          Schools / research programmes
        </div>
        <h2
          id={studio ? "studio-school-plan-title" : "school-plan-title"}
          className={studio ? "sky-card-title" : undefined}
        >
          School Education
        </h2>
        <p className={studio ? "sky-muted" : undefined}>
          Bring student research, evidence reading and peer feedback into your
          school programme. Pricing, student access, allowances, onboarding and
          support are discussed with your school before any arrangement is
          agreed.
        </p>
      </div>
      <div className="school-plan-actions">
        <strong>Pricing by email</strong>
        <a
          className={studio ? "sky-quiet-btn" : "site-text-link"}
          href={SCHOOL_INQUIRY_URL}
        >
          Email for pricing &amp; logistics
        </a>
        <Link
          className={studio ? "sky-back" : "site-text-link"}
          href="/education"
        >
          Explore SKY for schools
        </Link>
        <span className="school-contact-address">{SCHOOL_CONTACT_EMAIL}</span>
      </div>
    </section>
  );
}
