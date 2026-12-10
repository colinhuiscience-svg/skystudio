import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "@shared/const";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";

// Public messages are an explicit contract, never a general uppercase-pattern
// escape hatch for driver/provider errors. Extend this list with reviewed codes.
const publicErrorMessages = new Set([
  UNAUTHED_ERR_MSG,
  NOT_ADMIN_ERR_MSG,
  "ACCOUNT_CREATE_FAILED",
  "AUTH_RATE_LIMITED",
  "AUTH_SERVICE_UNAVAILABLE",
  "INVALID_CREDENTIALS",
  "EMAIL_ALREADY_REGISTERED",
  "EMAIL_PENDING_VERIFICATION",
  "EMAIL_ALREADY_VERIFIED",
  "EMAIL_NOT_VERIFIED",
  "EMAIL_LOGIN_REQUIRED",
  "STORAGE_LIMIT_REACHED",
  "WRITE_RATE_LIMITED",
  "STORAGE_CHECK_UNAVAILABLE",
  "EMAIL_SERVICE_UNAVAILABLE",
  "EMAIL_DELIVERY_FAILED",
  "SESSION_REVOKED",
  "DATABASE_UNAVAILABLE",
  "VERIFICATION_SERVICE_UNAVAILABLE",
  "VERIFICATION_LINK_USED",
  "BETA_CLOSED",
  "BETA_CODE_REQUIRED",
  "BETA_CODE_INVALID_OR_USED",
  "INVITE_CODE_REQUIRED",
  "VERIFICATION_LINK_EXPIRED",
  "VERIFICATION_LINK_INVALID",
  "VERIFICATION_LINK_REQUIRED",
  "PASSWORD_RESET_LINK_EXPIRED",
  "RESET_LINK_INVALID",
  "USER_NOT_FOUND",
  "FORBIDDEN",
  "OWNER_ACCESS_REQUIRED",
  "OWNER_CODE_INVALID",
  "ARTICLE_NOT_FOUND",
  "ARTICLE_ALREADY_PUBLISHED",
  "ARTICLE_REVIEW_REQUIRED",
  "DRAFT_SAVE_REQUIRED",
  "DRAFT_SAVE_FAILED",
  "DRAFT_KEY_INVALID",
  "DRAFT_KEY_MISMATCH",
  "DRAFT_CONFLICT",
  "DRAFT_REVISION_INVALID",
  "FOCUS_REQUIRED",
  "PAGE_INPUT_INVALID",
  "INSUFFICIENT_COINS",
  "FEEDBACK_SELF_REVIEW",
  "FEEDBACK_SELF_REWARD_NOT_ALLOWED",
  "FEEDBACK_NOT_FOUND",
  "FEEDBACK_NOT_REJECTED",
  "FEEDBACK_REVIEW_CONFLICT",
  "FOCUS_NOT_FOUND",
  "FOCUS_REVIEW_CONFLICT",
  "REVIEW_REASON_REQUIRED",
  "REVIEW_STATUS_INVALID",
  "REPORT_NOT_FOUND",
  "REPORT_REVIEW_CONFLICT",
  "REPORT_CONFLICT",
  "REPORT_STATUS_INVALID",
  "BLOCKER_NOT_FOUND",
  "AI_CONSENT_REQUIRED",
  "ARTICLE_AUTHOR_CONSENT_REQUIRED",
  "AI_AUTHORIZATION_UNAVAILABLE",
  "AI_CREDIT_REFUND_UNAVAILABLE",
  "AI_CREDITS_EXHAUSTED",
  "CONCIERGE_PROVIDER_ERROR",
  "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED",
  "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_NOT_RETURNED",
  "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURN_UNKNOWN",
  "TUTOR_CONTEXT_TOO_LARGE",
  "RESEARCH_SOURCES_UNAVAILABLE",
  "RESEARCH_SOURCE_UNAVAILABLE",
  "QWEN_BUSY",
  "QWEN_TIMEOUT",
  "QWEN_UNAVAILABLE",
  "QWEN_INVALID_INPUT",
  "QWEN_INVALID_RESPONSE",
  "PAPER_NOT_FOUND",
  "ANNOTATION_NOT_FOUND",
  "ANNOTATION_STYLE_INVALID",
  "ANNOTATION_INPUT_INVALID",
  "ANNOTATION_OPERATION_CONFLICT",
  "ANNOTATION_OPERATION_ID_INVALID",
  "ANNOTATION_OPERATION_LIMIT",
  "ANNOTATION_OPERATION_COUNT_INVALID",
  "ANNOTATION_INSERT_RESULT_INVALID",
  "ANNOTATION_DELETE_RESULT_INVALID",
  "NOTE_CONFLICT",
  "NO_CONTACT_RESTRICTED",
  "CANNOT_BLOCK_SELF",
  "PARTNERSHIP_SELF_REQUEST",
  "PARTNERSHIP_EXISTS",
  "PARTNERSHIP_LIMIT_REACHED",
  "PARTNERSHIP_REQUEST_EXISTS",
  "PARTNERSHIP_REQUEST_NOT_FOUND",
  "TEAM_ACCESS_DENIED",
  "TEAM_AI_CONSENT_REQUIRED",
  "TEAM_CONCIERGE_CREDITS_REQUIRED",
  "TEAM_CONCIERGE_PLAN_REQUIRED",
  "TEAM_TWO_MEMBERS_REQUIRED",
  "PROFILE_FIELD_INVALID",
  "PROFILE_CUSTOMIZATION_PLAN_REQUIRED",
  "PROFILE_DECORATION_INVALID",
  "PROFILE_ACCENT_INVALID",
  "EVENT_NAME_INVALID",
  "EVENT_METADATA_INVALID",
  "METRICS_DAYS_INVALID",
  "TESTER_NOT_ELIGIBLE",
  "TESTER_CONSENT_REQUIRED",
  "TESTER_ALREADY_REGISTERED",
  "STRIPE_CUSTOMER_NOT_READY",
  "SUBSCRIPTION_MANAGEMENT_REQUIRED",
  "CHECKOUT_IN_PROGRESS",
  "PAYMENT_ORIGIN_INVALID",
  "BILLING_ORIGIN_INVALID",
  "BILLING_INPUT_INVALID",
  "BILLING_UNAVAILABLE",
  "BILLING_CHECKOUT_FAILED",
  "BILLING_PORTAL_FAILED",
  "BILLING_CHECKOUT_IN_PROGRESS",
  "BILLING_ATTEMPT_CONFLICT",
  "BILLING_ATTEMPT_TERMINAL",
  "BILLING_RECONCILIATION_REQUIRED",
  "BILLING_PURCHASE_CONFLICT",
  "BILLING_PURCHASE_UNRESOLVED",
  "BILLING_REFUND_UNRESOLVED",
  "BILLING_EVENT_CONFLICT",
  "BILLING_PERIOD_UNRESOLVED",
  "BILLING_SUBSCRIPTION_UNRESOLVED",
  "BILLING_SETTLEMENT_INVALID",
  "BILLING_SETTLEMENT_UNRESOLVED",
  "BILLING_SESSION_UNRESOLVED",
  "BILLING_RECONCILIATION_RETRY",
]);

export function publicErrorMessage(error: TRPCError): string {
  if (publicErrorMessages.has(error.message)) return error.message;
  // Preserve the established exhaustion/reset contract, but not arbitrary text.
  const reset =
    /^AI_CREDITS_EXHAUSTED:(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/.exec(
      error.message
    );
  if (reset && Number.isFinite(Date.parse(reset[1]))) return error.message;
  // Only the three whole-message outcomes above carry refund certainty.
  // Legacy/embedded suffixes lose certainty instead of leaking provider text.
  if (error.message.startsWith("CONCIERGE_PROVIDER_ERROR:"))
    return "CONCIERGE_PROVIDER_ERROR";
  return error.code;
}

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    // Keep protocol status/path/code, never dev stacks or arbitrary error data.
    return {
      message: publicErrorMessage(error),
      code: shape.code,
      data: {
        code: shape.data.code,
        httpStatus: shape.data.httpStatus,
        path: shape.data.path,
      },
    };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  })
);
