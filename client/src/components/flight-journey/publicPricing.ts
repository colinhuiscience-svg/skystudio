import { SKY_MODEL_DISPLAY_NAME } from "@/lib/modelBrand";

// Existing public pricing facts, shared by the reference page and the journey.
// This is presentation only; server-owned billing and allowances remain unchanged.
export const PUBLIC_PLANS = [
  {
    name: "Wisp",
    price: "USD $3 / month",
    allowance: "30 publishing coins · 0 AI credits",
    body: "Cloud marker, custom focus review, Paper Desk and a partnership limit of 10. Free team membership does not include a usable Concierge model allowance.",
  },
  {
    name: "Nebula",
    price: "USD $8 / month",
    allowance: "75 publishing coins · 100 AI credits",
    body: `Everything in Wisp, a partnership limit of 20, and credits for optional Concierge responses and paper tutoring when ${SKY_MODEL_DISPLAY_NAME} is available and required consent is present.`,
  },
  {
    name: "Supernova",
    price: "USD $18 / month",
    allowance: "150 publishing coins · 300 AI credits",
    body: "Everything in Nebula, no plan-imposed partnership count cap, profile decorations, founder-DM requests and beta features. AI usage remains credit-limited; beta-registry access requires a verified invite account.",
  },
] as const;
