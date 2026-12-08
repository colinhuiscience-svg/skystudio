import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

const mock = vi.hoisted(() => ({
  getUserById: vi.fn(), getSavedPaper: vi.fn(), assertTeamAccess: vi.fn(),
  assertNotBlocked: vi.fn(), getTeamConsentStatus: vi.fn(),
  listConciergeInferenceHistory: vi.fn(), listTeamInferenceHistory: vi.fn(),
  consumeAiCredit: vi.fn(), refundAiCredit: vi.fn(),
  addConciergeTurn: vi.fn(), addTeamConciergeTurn: vi.fn(), conciergeReply: vi.fn(),
}));
vi.mock("./db", () => ({ ...mock, ACTIVATION_EVENT_SOURCES: ["studio"] }));
vi.mock("./ai", () => ({ conciergeReply: mock.conciergeReply, evaluateFocus: vi.fn(), reviewFeedback: vi.fn() }));
vi.mock("./beta", () => ({}));
vi.mock("./emailAuth", () => ({}));
vi.mock("./stripe", () => ({ PRODUCTS: {} }));
vi.mock("@/lib/trpc", () => ({ trpc: {} }));
import { appRouter } from "./routers";
import { publicErrorMessage } from "./_core/trpc";
import { formatAiError } from "../client/src/lib/aiErrors";
import { formatTeamError } from "../client/src/pages/Teams";

let user: any;
const refundContext = { resetAt: new Date("2099-01-01"), premium: true, planTier: "nebula" };
const send = (route: string) => {
  const caller = appRouter.createCaller({ user: { ...user }, req: { headers: {} } as never, res: {} as never });
  return route === "personal" ? caller.concierge.send({ prompt: "Private question" })
    : route === "tutor" ? caller.research.tutor({ paperId: 8, quote: "Selected passage", question: "Explain?" })
    : caller.teams.send({ teamId: 5, prompt: "Shared question" });
};
beforeEach(() => {
  expect(process.env.DATABASE_URL).toBe(""); vi.resetAllMocks();
  vi.stubGlobal("fetch", () => { throw new Error("UNMOCKED_SERVICE_FORBIDDEN"); });
  user = { id: 1, email: "synthetic@example.invalid", loginMethod: "email", passwordHash: "mock-only", emailVerifiedAt: new Date("2026-01-01"), sessionVersion: 7, aiProcessingConsent: true, premium: true, planTier: "nebula", aiCredits: 3 };
  mock.getUserById.mockImplementation(async () => ({ ...user }));
  mock.getSavedPaper.mockResolvedValue({ id: 8, userId: 1, title: "Paper", authors: "Author", abstract: "Context" });
  mock.getTeamConsentStatus.mockResolvedValue({ memberCount: 2, allConsented: true, consentingCount: 2 });
  mock.listConciergeInferenceHistory.mockResolvedValue([]); mock.listTeamInferenceHistory.mockResolvedValue([]);
  mock.consumeAiCredit.mockResolvedValue({ creditsRemaining: 2, resetAt: refundContext.resetAt, refundContext });
  mock.conciergeReply.mockRejectedValue(new Error("private provider stack and raw AI_CREDIT_RETURNED marker"));
});
afterEach(() => { expect(process.env.DATABASE_URL).toBe(""); vi.unstubAllGlobals(); });

const outcomes = [
  ["returned", "AI_CREDIT_RETURNED"],
  ["declined", "AI_CREDIT_NOT_RETURNED"],
  ["unknown", "AI_CREDIT_RETURN_UNKNOWN"],
] as const;
const configureRefund = (outcome: string) => outcome === "unknown"
  ? mock.refundAiCredit.mockRejectedValue(new Error("private refund SQL"))
  : mock.refundAiCredit.mockResolvedValue(outcome === "returned");

describe("integrated exact refund protocol across real consumers", () => {
  for (const route of ["personal", "tutor", "team"]) {
    it.each(outcomes)(`${route} producer, transport, shared formatter and Teams retain %s certainty`, async (outcome, token) => {
      configureRefund(outcome);
      const error = await send(route).catch(error => error);
      expect(error).toBeInstanceOf(TRPCError);
      const message = `CONCIERGE_PROVIDER_ERROR:${token}`;
      expect(error.message).toBe(message); expect(publicErrorMessage(error)).toBe(message);
      const personal = formatAiError(publicErrorMessage(error));
      const team = formatTeamError(publicErrorMessage(error));
      for (const text of [personal, team]) {
        expect(text).not.toMatch(/private|SQL|stack/);
        if (outcome === "returned") expect(text).toMatch(/credit was returned/);
        else {
          expect(text).not.toMatch(/credit was returned|not used|does not use/);
          expect(text).toMatch(outcome === "declined" ? /could not be returned/ : /could not confirm/);
        }
      }
      expect(mock.consumeAiCredit).toHaveBeenCalledTimes(1);
      expect(mock.refundAiCredit).toHaveBeenCalledTimes(1);
      expect(mock.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
      expect(mock.addConciergeTurn).not.toHaveBeenCalled(); expect(mock.addTeamConciergeTurn).not.toHaveBeenCalled();
    });
    it.each(outcomes)(`${route} exact session denial wins over %s refund without persistence`, async outcome => {
      configureRefund(outcome);
      mock.conciergeReply.mockImplementation(async () => { user.sessionVersion++; throw new TRPCError({ code: "UNAUTHORIZED", message: "SESSION_REVOKED" }); });
      const error = await send(route).catch(error => error);
      expect(error).toMatchObject({ code: "UNAUTHORIZED", message: "SESSION_REVOKED" });
      expect(publicErrorMessage(error)).toBe("SESSION_REVOKED");
      expect(mock.refundAiCredit).toHaveBeenCalledTimes(1); expect(mock.refundAiCredit).toHaveBeenCalledWith(1, refundContext);
      expect(mock.addConciergeTurn).not.toHaveBeenCalled(); expect(mock.addTeamConciergeTurn).not.toHaveBeenCalled();
    });
  }
  it.each([
    "CONCIERGE_PROVIDER_ERROR:REFUND_RETURNED",
    "CONCIERGE_PROVIDER_ERROR:returned",
    "CONCIERGE_PROVIDER_ERROR:CREDIT_REFUND_RETURNED",
    "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED:private provider prose",
    "CONCIERGE_PROVIDER_ERROR:private AI_CREDIT_RETURNED",
    "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_NOT_RETURNED:private",
  ])("raw/legacy/embedded message %s cannot forge transport or UI certainty", message => {
    const safe = publicErrorMessage(new TRPCError({ code: "INTERNAL_SERVER_ERROR", message }));
    expect(safe).toBe("CONCIERGE_PROVIDER_ERROR");
    for (const text of [formatAiError(message), formatAiError(safe), formatTeamError(message), formatTeamError(safe)]) {
      expect(text).toMatch(/could not confirm/); expect(text).not.toMatch(/credit was returned|private provider|not used/);
    }
  });
});
