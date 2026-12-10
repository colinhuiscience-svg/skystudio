import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { User } from "../drizzle/schema";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { publicProcedure, protectedProcedure, router } from "./_core/trpc";
import * as db from "./db";
import { conciergeReply, evaluateFocus, reviewFeedback } from "./ai";
import {
  createBillingPortalSession,
  createCheckoutSession,
  preflightCheckout,
  PRODUCTS,
} from "./stripe";
import { systemRouter } from "./_core/systemRouter";
import {
  loginWithEmail,
  requestPasswordReset,
  resetPassword,
  resendVerificationEmail,
  signupWithEmail,
  verifyCurrentEmailPassword,
  verifyEmail,
} from "./emailAuth";
import { searchResearch } from "./research";
import {
  enforceOwnerThrottle,
  getOwnerAnalytics,
  getPhase,
  isOwnerCode,
  isOwnerRequest,
  redeemBetaCode,
  setPhase,
  signOwnerSession,
  clearOwnerSession,
} from "./beta";
import { SKY_LIMITS } from "@shared/validation";
import type { Request } from "express";
import { setArticleVisibility, triageBetaBlocker } from "./betaModeration";
import { isTrustedOrigin } from "./trustedOrigins";
import { ARTICLE_REACTION_KEYS } from "@shared/articleReactions";

const positiveId = z.number().int().positive();
const pageInput = z.object({
  limit: z.number().int().min(1).max(100).default(30),
  offset: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER - 100)
    .default(0),
});
const cursorInput = z.object({
  limit: z.number().int().min(1).max(100).default(30),
  cursor: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER - 101)
    .nullish(),
});
function cursorPage<T>(
  items: T[],
  input: { limit: number; cursor?: number | null }
) {
  return {
    items: items.slice(0, input.limit),
    nextCursor:
      items.length > input.limit ? (input.cursor ?? 0) + input.limit : null,
  };
}
function page<T>(items: T[], limit: number, offset: number) {
  return {
    items: items.slice(0, limit),
    nextOffset: items.length > limit ? offset + limit : null,
  };
}
function paymentOrigin(origin: string) {
  if (!isTrustedOrigin(origin))
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "PAYMENT_ORIGIN_INVALID",
    });
  // Never use Host or forwarded-host headers for a payment destination.
  return new URL(origin).origin;
}
function billingFailure(error: unknown): TRPCError {
  const denial = authorizationError(error);
  if (denial) return denial;
  const message = error instanceof Error ? error.message : "";
  if (
    [
      "SUBSCRIPTION_MANAGEMENT_REQUIRED",
      "BILLING_ATTEMPT_TERMINAL",
      "BILLING_RECONCILIATION_REQUIRED",
      "STRIPE_CUSTOMER_NOT_READY",
    ].includes(message)
  )
    return new TRPCError({ code: "PRECONDITION_FAILED", message });
  if (
    [
      "BILLING_CHECKOUT_IN_PROGRESS",
      "BILLING_ATTEMPT_CONFLICT",
      "BILLING_PURCHASE_CONFLICT",
    ].includes(message)
  )
    return new TRPCError({ code: "CONFLICT", message });
  if (["BILLING_INPUT_INVALID", "BILLING_ORIGIN_INVALID"].includes(message))
    return new TRPCError({ code: "BAD_REQUEST", message });
  if (["BILLING_CHECKOUT_FAILED", "BILLING_PORTAL_FAILED"].includes(message))
    return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message });
  // Connection/driver failures are operational, never sign-out or raw text.
  return new TRPCError({
    code: "SERVICE_UNAVAILABLE",
    message: "BILLING_UNAVAILABLE",
  });
}
const paperUrl = z.string().trim().max(2048).url();
type InferenceMessage = { role: "user" | "assistant"; content: string };
// Keep the mandatory selection/question intact. Optional paper metadata shares
// the remaining private 16,000-character budget, before a credit is reserved.
function tutorPrompt(
  paper: { title: string; authors: string; abstract?: string | null },
  quote: string,
  question: string
) {
  const mandatory = `Selected passage: ${quote}\n\nTutor question: ${question}`;
  const labels = "Paper: \nAuthors: \nAbstract: \n";
  let remaining = 16000 - mandatory.length - labels.length;
  if (remaining < 0)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "TUTOR_CONTEXT_TOO_LARGE",
    });
  const take = (text: string, cap: number) => {
    let value = text.slice(0, Math.min(cap, remaining));
    // Do not split a surrogate pair when trimming optional Unicode metadata.
    if (/[\uD800-\uDBFF]$/.test(value)) value = value.slice(0, -1);
    remaining -= value.length;
    return value;
  };
  const title = take(paper.title, 500);
  const authors = take(paper.authors, 2000);
  const abstract = take(paper.abstract || "Not available", 10000);
  const prompt = `Paper: ${title}\nAuthors: ${authors}\nAbstract: ${abstract}\n${mandatory}`;
  // 16,000 UTF-16 units use at most 48,000 UTF-8 bytes, leaving room for the
  // actual Concierge system instruction within its 64 KiB message budget.
  if (prompt.length > 16000 || Buffer.byteLength(prompt, "utf8") > 48000)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "TUTOR_CONTEXT_TOO_LARGE",
    });
  return prompt;
}
const passwordInput = z
  .string()
  .min(8)
  .max(SKY_LIMITS.password)
  .refine(value => value.trim().length > 0, {
    message: "Password cannot be blank or spaces only.",
  });
const draftInput = z.object({
  id: positiveId.optional(),
  clientDraftId: z.string().uuid().optional(),
  expectedRevisionId: positiveId.nullable().optional(),
  title: z.string().max(SKY_LIMITS.articleTitle).default(""),
  abstract: z.string().max(SKY_LIMITS.articleAbstract).optional(),
  body: z.string().max(100000).default(""),
  focus: z.string().max(SKY_LIMITS.articleFocus).default("Unassigned"),
  tags: z
    .array(z.string().trim().max(SKY_LIMITS.articleTag))
    .max(SKY_LIMITS.articleTags)
    .default([]),
});
const articleInput = draftInput.extend({
  title: z.string().trim().min(1).max(SKY_LIMITS.articleTitle),
  body: z.string().trim().min(1).max(100000),
  focus: z.string().trim().min(2).max(SKY_LIMITS.articleFocus),
});
const betaEventNames = [
  "studio_opened",
  "focus_saved",
  "draft_saved",
  "article_published",
  "feedback_submitted",
  "paper_saved",
  "onboarding_completed",
] as const;
async function event(userId: number, name: (typeof betaEventNames)[number]) {
  try {
    await db.recordEvent(userId, name);
  } catch {
    /* Optional metrics never fail a successful research action. */
  }
}
async function requireOwner(req: Request) {
  if (!(await isOwnerRequest(req))) throw new Error("OWNER_ACCESS_REQUIRED");
}

// Read-only checks run again AFTER Qwen acquires its queue slot. Never keep a
// transaction/lock open while waiting for the queue or the external provider.
const authorizationCodes = new Set([
  "USER_NOT_FOUND",
  "EMAIL_LOGIN_REQUIRED",
  "EMAIL_NOT_VERIFIED",
  "SESSION_REVOKED",
  "AI_CONSENT_REQUIRED",
  "ARTICLE_AUTHOR_CONSENT_REQUIRED",
  "ARTICLE_NOT_FOUND",
  "FEEDBACK_SELF_REWARD_NOT_ALLOWED",
  "PAPER_NOT_FOUND",
  "TEAM_ACCESS_DENIED",
  "TEAM_AI_CONSENT_REQUIRED",
  "TEAM_TWO_MEMBERS_REQUIRED",
  "TEAM_CONCIERGE_CREDITS_REQUIRED",
  "NO_CONTACT_RESTRICTED",
]);
function authorizationError(error: unknown) {
  if (error instanceof TRPCError) return error;
  if (error instanceof Error && authorizationCodes.has(error.message)) {
    return new TRPCError({
      code: [
        "USER_NOT_FOUND",
        "EMAIL_LOGIN_REQUIRED",
        "EMAIL_NOT_VERIFIED",
        "SESSION_REVOKED",
      ].includes(error.message)
        ? "UNAUTHORIZED"
        : "FORBIDDEN",
      message: error.message,
    });
  }
}
function deny(message: string): never {
  throw authorizationError(new Error(message))!;
}
async function freshSender(session: User, requireConsent = true) {
  const user = await db.getUserById(session.id);
  if (!user?.email) deny("USER_NOT_FOUND");
  if (user.loginMethod !== "email" || !user.passwordHash)
    deny("EMAIL_LOGIN_REQUIRED");
  if (!user.emailVerifiedAt) deny("EMAIL_NOT_VERIFIED");
  if (user.sessionVersion !== session.sessionVersion) deny("SESSION_REVOKED");
  if (requireConsent && !user.aiProcessingConsent) deny("AI_CONSENT_REQUIRED");
  return user;
}
function beforeQwenDispatch(check: () => Promise<unknown>) {
  return async (_signal: AbortSignal) => {
    try {
      await check();
    } catch (error) {
      // A failed authorization lookup is NOT evidence that disclosure is safe,
      // nor ordinary provider downtime eligible for a manual/private write.
      throw (
        authorizationError(error) ??
        new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "AI_AUTHORIZATION_UNAVAILABLE",
        })
      );
    }
  };
}
async function freshFeedbackAccess(
  session: User,
  articleId: number,
  authorId: number,
  requireConsent = true
) {
  await freshSender(session, requireConsent);
  const article = await db.getArticleById(articleId, session.id);
  if (
    !article ||
    article.authorId !== authorId ||
    article.status !== "published" ||
    article.moderationHidden
  )
    deny("ARTICLE_NOT_FOUND");
  if (article.authorId === session.id) deny("FEEDBACK_SELF_REWARD_NOT_ALLOWED");
  const author = await db.getUserById(article.authorId);
  if (!author?.email) deny("USER_NOT_FOUND");
  if (requireConsent && !author.aiProcessingConsent)
    deny("ARTICLE_AUTHOR_CONSENT_REQUIRED");
  return article;
}
async function refundAiFailure(
  userId: number,
  context: Parameters<typeof db.refundAiCredit>[1],
  error: unknown
) {
  const denial = authorizationError(error);
  let outcome: "returned" | "not_returned" | "unknown" = "unknown";
  try {
    outcome =
      (await db.refundAiCredit(userId, context)) === true
        ? "returned"
        : "not_returned";
  } catch {
    // Do not retry a context-free refund or conceal an authorization denial.
    // A failed lookup provides no evidence that the reservation was returned.
  }
  if (denial) throw denial;
  return outcome;
}
function conciergeFailure(outcome: "returned" | "not_returned" | "unknown") {
  return new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message:
      outcome === "returned"
        ? "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURNED"
        : outcome === "not_returned"
          ? "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_NOT_RETURNED"
          : "CONCIERGE_PROVIDER_ERROR:AI_CREDIT_RETURN_UNKNOWN",
  });
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(({ ctx }) => db.safeSelfUser(ctx.user)),
    signup: publicProcedure
      .input(
        z.object({
          email: z.string().email().max(SKY_LIMITS.email),
          password: passwordInput,
          name: z.string().trim().min(1).max(SKY_LIMITS.displayName).optional(),
          ageConfirmed: z.literal(true),
          termsAccepted: z.literal(true),
          betaCode: z.string().trim().max(64).optional(),
        })
      )
      .mutation(({ ctx, input }) => signupWithEmail(ctx.req, input)),
    login: publicProcedure
      .input(
        z.object({
          email: z.string().email().max(SKY_LIMITS.email),
          password: passwordInput,
          betaCode: z.string().trim().max(64).optional(),
        })
      )
      .mutation(({ ctx, input }) => loginWithEmail(ctx.req, ctx.res, input)),
    resendVerification: publicProcedure
      .input(z.object({ email: z.string().email().max(SKY_LIMITS.email) }))
      .mutation(({ ctx, input }) =>
        resendVerificationEmail(ctx.req, input.email)
      ),
    verifyEmail: publicProcedure
      .input(z.object({ token: z.string().min(20).max(256) }))
      .mutation(({ input }) => verifyEmail(input.token)),
    requestPasswordReset: publicProcedure
      .input(z.object({ email: z.string().email().max(SKY_LIMITS.email) }))
      .mutation(({ ctx, input }) => requestPasswordReset(ctx.req, input.email)),
    resetPassword: publicProcedure
      .input(
        z.object({
          token: z.string().min(20).max(256),
          password: passwordInput,
        })
      )
      .mutation(({ ctx, input }) =>
        resetPassword(input.token, input.password, ctx.req)
      ),
    logout: protectedProcedure.mutation(async ({ ctx }) => {
      await db.revokeAllSessions(ctx.user.id);
      ctx.res.clearCookie(COOKIE_NAME, {
        ...getSessionCookieOptions(ctx.req),
        maxAge: -1,
      });
      clearOwnerSession(ctx.res, ctx.req);
      return { success: true } as const;
    }),
  }),
  articles: router({
    list: publicProcedure.query(({ ctx }) =>
      db.listPublishedArticles(ctx.user?.id)
    ),
    listPage: publicProcedure
      .input(
        pageInput.extend({
          search: z.string().trim().max(240).optional(),
          focus: z.string().max(SKY_LIMITS.articleFocus).nullable().optional(),
          sort: z.enum(["newest", "discussed"]).default("newest"),
        })
      )
      .query(async ({ ctx, input }) =>
        page(
          await db.listPublishedArticles(ctx.user?.id, {
            ...input,
            limit: input.limit + 1,
          }),
          input.limit,
          input.offset
        )
      ),
    publishedPage: protectedProcedure
      .input(pageInput)
      .query(async ({ ctx, input }) =>
        page(
          await db.listUserPublishedArticles(ctx.user.id, {
            ...input,
            limit: input.limit + 1,
          }),
          input.limit,
          input.offset
        )
      ),
    feedbackPage: publicProcedure
      .input(pageInput.extend({ articleId: positiveId }))
      .query(async ({ ctx, input }) => {
        const result = await db.listArticleFeedbackPage(
          ctx.user?.id,
          input.articleId,
          { limit: input.limit, offset: input.offset }
        );
        return {
          ...result,
          items: result.items.map(item => ({
            ...item,
            aiReason: "Approved for publication.",
          })),
        };
      }),
    byId: publicProcedure
      .input(z.object({ id: positiveId }))
      .query(async ({ ctx, input }) => {
        const article = await db.getArticleById(input.id, ctx.user?.id);
        return article
          ? {
              ...article,
              feedback: article.feedback.map(item => ({
                ...item,
                aiReason: "Approved for publication.",
              })),
            }
          : undefined;
      }),
    toggleReaction: protectedProcedure
      .input(
        z.object({
          articleId: positiveId,
          reactionKey: z.enum(ARTICLE_REACTION_KEYS),
        })
      )
      .mutation(({ ctx, input }) =>
        db.toggleArticleReaction(ctx.user.id, input.articleId, input.reactionKey)
      ),
    exportMarkdown: protectedProcedure
      .input(z.object({ id: positiveId }))
      .query(({ ctx, input }) =>
        db.exportArticleMarkdown(ctx.user.id, input.id)
      ),
    revisions: protectedProcedure
      .input(z.object({ id: positiveId }))
      .query(({ ctx, input }) =>
        db.listArticleRevisions(ctx.user.id, input.id)
      ),
    drafts: protectedProcedure.query(({ ctx }) =>
      db.listUserDrafts(ctx.user.id)
    ),
    draftsPage: protectedProcedure
      .input(cursorInput)
      .query(async ({ ctx, input }) =>
        cursorPage(
          await db.listUserDrafts(ctx.user.id, {
            limit: input.limit + 1,
            offset: input.cursor ?? 0,
          }),
          input
        )
      ),
    mine: protectedProcedure.query(({ ctx }) =>
      db.listUserArticles(ctx.user.id)
    ),
    saveDraft: protectedProcedure
      .input(draftInput)
      .mutation(async ({ ctx, input }) => {
        let id;
        try {
          id = await db.saveDraft(ctx.user.id, input);
        } catch (error) {
          if (error instanceof Error && error.message === "DRAFT_CONFLICT")
            throw new TRPCError({
              code: "CONFLICT",
              message: "DRAFT_CONFLICT",
            });
          throw error;
        }
        await event(ctx.user.id, "draft_saved");
        return id;
      }),
    publish: protectedProcedure
      .input(articleInput)
      .mutation(async ({ ctx, input }) => {
        if (!input.id && !input.clientDraftId)
          throw new Error("DRAFT_SAVE_REQUIRED");
        // An acknowledgement of an owned, already-published article remains
        // valid if its author subsequently changes their profile focus. The DB
        // must also enforce this prerequisite under its user/publication lock.
        const published = input.id
          ? await db.getArticleById(input.id, ctx.user.id)
          : undefined;
        if (
          input.id &&
          !(
            published?.authorId === ctx.user.id &&
            published.status === "published"
          )
        ) {
          const user = await db.getUserById(ctx.user.id);
          const focus = user?.focus?.trim();
          if (
            !focus ||
            focus.length < 2 ||
            focus.toLowerCase() === "unassigned"
          )
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: "FOCUS_REQUIRED",
            });
        }
        let result;
        try {
          result = await db.publishArticle(ctx.user.id, input);
        } catch (error) {
          if (error instanceof Error && error.message === "DRAFT_CONFLICT")
            throw new TRPCError({
              code: "CONFLICT",
              message: "DRAFT_CONFLICT",
            });
          throw error;
        }
        await event(ctx.user.id, "article_published");
        return result;
      }),
  }),
  feedback: router({
    mine: protectedProcedure.query(({ ctx }) =>
      db.listOwnFeedback(ctx.user.id)
    ),
    minePage: protectedProcedure
      .input(cursorInput)
      .query(async ({ ctx, input }) =>
        cursorPage(
          await db.listOwnFeedback(ctx.user.id, {
            limit: input.limit + 1,
            offset: input.cursor ?? 0,
          }),
          input
        )
      ),
    appeal: protectedProcedure
      .input(
        z.object({
          id: positiveId,
          reason: z.string().trim().min(10).max(1000),
        })
      )
      .mutation(({ ctx, input }) =>
        db.appealFeedback(ctx.user.id, input.id, input.reason)
      ),
    submit: protectedProcedure
      .input(
        z.object({
          articleId: positiveId,
          body: z.string().trim().min(20).max(4000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await freshSender(ctx.user, false);
        const article = await db.getArticleById(input.articleId, ctx.user.id);
        if (!article) throw new Error("ARTICLE_NOT_FOUND");
        if (article.authorId === ctx.user.id)
          throw new Error("FEEDBACK_SELF_REWARD_NOT_ALLOWED");
        const [reviewer, author] = await Promise.all([
          db.getUserById(ctx.user.id),
          db.getUserById(article.authorId),
        ]);
        const access = (requireConsent = true) =>
          freshFeedbackAccess(
            ctx.user,
            input.articleId,
            article.authorId,
            requireConsent
          );
        await access(false);
        // Capacity denial is not provider downtime. Replays return before
        // inference; new writes are checked before sending student content.
        const replay = await db.preflightFeedbackStorage(
          ctx.user.id,
          input.articleId,
          input.body
        );
        if (replay) return replay;
        const pending = async (reason: string) => {
          await access(false);
          return db.addPendingFeedback(
            ctx.user.id,
            input.articleId,
            input.body,
            reason
          );
        };
        const reviewed = async () => {
          let review;
          try {
            review = await reviewFeedback(
              {
                title: article.title,
                abstract: article.excerpt,
                body: article.body,
              },
              input.body,
              beforeQwenDispatch(() => access())
            );
          } catch (error) {
            const denial = authorizationError(error);
            if (denial) throw denial;
            return pending(
              "Qwen could not complete the review. Your feedback is saved for human review and earns no coins yet."
            );
          }
          await access();
          return db.addFeedback(
            ctx.user.id,
            input.articleId,
            input.body,
            review
          );
        };
        const result =
          !reviewer?.aiProcessingConsent || !author?.aiProcessingConsent
            ? await pending(
                "Saved for human review. AI processing requires both the feedback writer's and article author's consent. No coins are awarded while pending."
              )
            : await reviewed();
        await event(ctx.user.id, "feedback_submitted");
        return result;
      }),
  }),
  focus: router({
    validate: protectedProcedure
      .input(
        z.object({
          focus: z.string().trim().min(2).max(160),
          mode: z.enum(["auto", "manual"]).default("auto"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const current = await freshSender(ctx.user, false);
        const pending = async (reason: string) => {
          await freshSender(ctx.user, false);
          const user = await db.updateProfile(ctx.user.id, {
            focus: input.focus,
            focusValidated: false,
            focusValidationNote: `PENDING_MANUAL_REVIEW: ${reason}`,
          });
          await event(ctx.user.id, "focus_saved");
          return {
            valid: false,
            pending: true,
            normalizedFocus: input.focus,
            reason,
            user: db.safeSelfUser(user),
          };
        };
        if (input.mode === "manual" || !current.aiProcessingConsent)
          return pending(
            "Focus saved for human review. You can write drafts and use Paper Desk now without sending your focus to AI."
          );
        let result;
        try {
          result = await evaluateFocus(
            input.focus,
            beforeQwenDispatch(() => freshSender(ctx.user))
          );
        } catch (error) {
          const denial = authorizationError(error);
          if (denial) throw denial;
          return pending(
            "Qwen is unavailable. Focus saved for human review; your manual research workflow remains available."
          );
        }
        await freshSender(ctx.user);
        if (!result.valid)
          return { ...result, pending: false, user: undefined };
        const user = await db.updateProfile(ctx.user.id, {
          focus: result.normalizedFocus,
          focusValidated: true,
          focusValidationNote: result.reason,
        });
        await event(ctx.user.id, "focus_saved");
        return { ...result, pending: false, user: db.safeSelfUser(user) };
      }),
  }),
  profile: router({
    export: protectedProcedure.query(({ ctx }) =>
      db.exportProfile(ctx.user.id)
    ),
    delete: protectedProcedure
      .input(
        z.object({
          confirmation: z.literal("DELETE MY ACCOUNT"),
          currentPassword: z.string().min(1).max(SKY_LIMITS.password),
        })
      )
      .mutation(async ({ ctx, input }) => {
        try {
          await verifyCurrentEmailPassword(
            ctx.req,
            ctx.user,
            input.currentPassword
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          if (message === "AUTH_RATE_LIMITED")
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message });
          if (["INVALID_CREDENTIALS", "SESSION_REVOKED"].includes(message))
            throw new TRPCError({ code: "UNAUTHORIZED", message });
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: "AUTH_SERVICE_UNAVAILABLE",
          });
        }
        try {
          await db.deleteAccount(ctx.user.id, ctx.user.sessionVersion);
        } catch (error) {
          if (error instanceof Error && error.message === "SESSION_REVOKED")
            throw new TRPCError({
              code: "UNAUTHORIZED",
              message: "SESSION_REVOKED",
            });
          throw error;
        }
        ctx.res.clearCookie(COOKIE_NAME, {
          ...getSessionCookieOptions(ctx.req),
          maxAge: -1,
        });
        return { success: true };
      }),
    revokeSessions: protectedProcedure.mutation(({ ctx }) =>
      db.revokeAllSessions(ctx.user.id)
    ),
    me: protectedProcedure.query(async ({ ctx }) =>
      db.safeSelfUser(await db.getUserById(ctx.user.id))
    ),
    update: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(1).max(SKY_LIMITS.displayName).optional(),
          profileBio: z.string().max(SKY_LIMITS.profileBio).optional(),
          notificationsEnabled: z.boolean().optional(),
          aiProcessingConsent: z.boolean().optional(),
          betaMetricsConsent: z.boolean().optional(),
          profileDecoration: z
            .enum(["cloud", "constellation", "orbit"])
            .nullable()
            .optional(),
          profileAccent: z.enum(["sky", "mint", "gold"]).nullable().optional(),
        })
      )
      .mutation(async ({ ctx, input }) =>
        db.safeSelfUser(await db.updateProfile(ctx.user.id, input))
      ),
    transactions: protectedProcedure.query(({ ctx }) =>
      db.listTransactions(ctx.user.id)
    ),
    purchasesPage: protectedProcedure
      .input(cursorInput)
      .query(async ({ ctx, input }) =>
        cursorPage(
          (
            await db.listPurchases(ctx.user.id, {
              limit: input.limit + 1,
              offset: input.cursor ?? 0,
            })
          ).map(item => ({
            id: item.id,
            kind: item.kind,
            planTier: item.planTier,
            amountCents: item.amountCents,
            coinAmount: item.coinAmount,
            status: item.status,
            refundAmountCents: item.refundAmountCents,
            refundState: item.refundState,
            createdAt: item.createdAt,
          })),
          input
        )
      ),
    purchases: protectedProcedure.query(async ({ ctx }) =>
      (await db.listPurchases(ctx.user.id)).map(item => ({
        id: item.id,
        kind: item.kind,
        planTier: item.planTier,
        amountCents: item.amountCents,
        coinAmount: item.coinAmount,
        status: item.status,
        refundAmountCents: item.refundAmountCents,
        refundState: item.refundState,
        createdAt: item.createdAt,
      }))
    ),
  }),
  concierge: router({
    preview: protectedProcedure
      .input(z.object({ prompt: z.string().min(1).max(1200) }))
      .mutation(() => {
        throw new Error(
          "Use the signed-in Concierge with your consent and credit allowance."
        );
      }),
    history: protectedProcedure.query(({ ctx }) =>
      db.listConciergeMessages(ctx.user.id)
    ),
    historyPage: protectedProcedure
      .input(cursorInput)
      .query(async ({ ctx, input }) =>
        cursorPage(
          await db.listConciergeMessages(ctx.user.id, {
            limit: input.limit + 1,
            offset: input.cursor ?? 0,
          }),
          input
        )
      ),
    send: protectedProcedure
      .input(z.object({ prompt: z.string().trim().min(1).max(4000) }))
      .mutation(async ({ ctx, input }) => {
        await freshSender(ctx.user);
        const previous: InferenceMessage[] =
          await db.listConciergeInferenceHistory(ctx.user.id, 8);
        const credit = await db.consumeAiCredit(ctx.user.id, {
          storage: "personal",
        });
        try {
          const reply = await conciergeReply(
            previous.map(item => ({ role: item.role, content: item.content })),
            input.prompt,
            beforeQwenDispatch(() => freshSender(ctx.user))
          );
          await freshSender(ctx.user);
          await db.addConciergeTurn(ctx.user.id, input.prompt, reply);
          return {
            reply,
            creditsRemaining: credit.creditsRemaining,
            resetAt: credit.resetAt,
          };
        } catch (error) {
          throw conciergeFailure(
            await refundAiFailure(ctx.user.id, credit.refundContext, error)
          );
        }
      }),
  }),
  research: router({
    search: protectedProcedure
      .input(
        z.object({
          query: z.string().trim().min(2).max(240),
          source: z.enum(["all", "arxiv", "pubmed"]).default("all"),
        })
      )
      .query(({ input }) => searchResearch(input.query, input.source)),
    library: protectedProcedure.query(({ ctx }) =>
      db.listSavedPapers(ctx.user.id)
    ),
    libraryPage: protectedProcedure
      .input(cursorInput)
      .query(async ({ ctx, input }) =>
        cursorPage(
          await db.listSavedPapers(ctx.user.id, {
            limit: input.limit + 1,
            offset: input.cursor ?? 0,
          }),
          input
        )
      ),
    save: protectedProcedure
      .input(
        z.object({
          source: z.enum(["arxiv", "pubmed"]),
          externalId: z.string().min(1).max(160),
          title: z.string().min(1).max(500),
          authors: z.string().max(2000),
          abstract: z.string().max(10000),
          year: z.number().int().min(-2147483648).max(2147483647).nullable(),
          url: paperUrl,
          pdfUrl: paperUrl.nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const result = await db.savePaper(ctx.user.id, input);
        await event(ctx.user.id, "paper_saved");
        return result;
      }),
    annotations: protectedProcedure
      .input(z.object({ paperId: positiveId }))
      .query(({ ctx, input }) =>
        db.listPaperAnnotations(ctx.user.id, input.paperId)
      ),
    annotationsPage: protectedProcedure
      .input(cursorInput.extend({ paperId: positiveId }))
      .query(async ({ ctx, input }) =>
        cursorPage(
          await db.listPaperAnnotations(ctx.user.id, input.paperId, {
            limit: input.limit + 1,
            offset: input.cursor ?? 0,
          }),
          input
        )
      ),
    annotate: protectedProcedure
      .input(
        z.object({
          paperId: positiveId,
          quote: z.string().trim().min(1).max(5000),
          color: z.enum(["yellow", "green"]),
          style: z.enum(["highlight", "underline"]).default("highlight"),
          note: z.string().max(1000).optional(),
        })
      )
      .mutation(({ ctx, input }) =>
        db.addPaperAnnotation(ctx.user.id, input.paperId, input)
      ),
    // This capability check is chosen before the first save, never after an
    // annotateOnce response is lost: falling back then could duplicate a mark.
    annotationRetryReady: protectedProcedure.query(() =>
      db.annotationRetryReady()
    ),
    // Separate from annotate so a new client fails closed on an old server.
    annotateOnce: protectedProcedure
      .input(
        z.object({
          operationId: z
            .string()
            .uuid()
            .regex(/^[0-9a-f-]+$/),
          paperId: positiveId,
          quote: z.string().trim().min(1).max(5000),
          color: z.enum(["yellow", "green"]),
          style: z.enum(["highlight", "underline"]).default("highlight"),
          note: z.string().max(1000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        try {
          return await db.addPaperAnnotationOnce(
            ctx.user.id,
            input.paperId,
            input
          );
        } catch (error) {
          if (
            error instanceof Error &&
            error.message === "ANNOTATION_OPERATION_CONFLICT"
          )
            throw new TRPCError({
              code: "CONFLICT",
              message: error.message,
              cause: error,
            });
          if (
            error instanceof Error &&
            error.message === "ANNOTATION_OPERATION_LIMIT"
          )
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: error.message,
              cause: error,
            });
          throw error;
        }
      }),
    removeAnnotation: protectedProcedure
      .input(z.object({ id: positiveId }))
      .mutation(({ ctx, input }) =>
        db.removePaperAnnotation(ctx.user.id, input.id)
      ),
    deleteAnnotation: protectedProcedure
      .input(z.object({ id: positiveId }))
      .mutation(({ ctx, input }) =>
        db.deletePaperAnnotation(ctx.user.id, input.id)
      ),
    note: protectedProcedure
      .input(z.object({ paperId: positiveId }))
      .query(({ ctx, input }) =>
        db.getResearchNote(ctx.user.id, input.paperId)
      ),
    saveNote: protectedProcedure
      .input(z.object({ paperId: positiveId, content: z.string().max(30000) }))
      .mutation(({ ctx, input }) =>
        db.saveResearchNote(ctx.user.id, input.paperId, input.content)
      ),
    // Separate endpoint: old servers must not silently strip a compare token.
    noteForEdit: protectedProcedure
      .input(z.object({ paperId: positiveId }))
      .query(({ ctx, input }) =>
        db.getResearchNoteForEdit(ctx.user.id, input.paperId)
      ),
    saveNoteConditional: protectedProcedure
      .input(
        z.object({
          paperId: positiveId,
          content: z.string().max(30000),
          expectedContent: z.string().max(30000).nullable(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        try {
          return await db.saveResearchNote(
            ctx.user.id,
            input.paperId,
            input.content,
            input.expectedContent
          );
        } catch (error) {
          if (error instanceof Error && error.message === "NOTE_CONFLICT") {
            throw new TRPCError({
              code: "CONFLICT",
              message: "NOTE_CONFLICT",
              cause: error,
            });
          }
          throw error;
        }
      }),
    tutor: protectedProcedure
      .input(
        z.object({
          paperId: positiveId,
          quote: z.string().min(1).max(5000),
          question: z.string().trim().min(1).max(1500),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const access = async () => {
          await freshSender(ctx.user);
          const paper = await db.getSavedPaper(ctx.user.id, input.paperId);
          if (!paper || paper.userId !== ctx.user.id) deny("PAPER_NOT_FOUND");
          return paper;
        };
        const paper = await access();
        const prompt = tutorPrompt(paper, input.quote, input.question);
        const credit = await db.consumeAiCredit(ctx.user.id);
        try {
          const answer = await conciergeReply(
            [],
            prompt,
            beforeQwenDispatch(access)
          );
          await access();
          return {
            answer,
            creditsRemaining: credit.creditsRemaining,
            resetAt: credit.resetAt,
          };
        } catch (error) {
          throw conciergeFailure(
            await refundAiFailure(ctx.user.id, credit.refundContext, error)
          );
        }
      }),
  }),
  partnerships: router({
    request: protectedProcedure
      .input(
        z.object({ recipientId: positiveId, articleId: positiveId.optional() })
      )
      .mutation(({ ctx, input }) =>
        db.requestPartnership(ctx.user.id, input.recipientId, input.articleId)
      ),
    incoming: protectedProcedure.query(({ ctx }) =>
      db.listPartnershipRequests(ctx.user.id)
    ),
    sent: protectedProcedure.query(({ ctx }) =>
      db.listSentPartnershipRequests(ctx.user.id)
    ),
    cancel: protectedProcedure
      .input(z.object({ requestId: positiveId }))
      .mutation(({ ctx, input }) =>
        db.cancelPartnershipRequest(ctx.user.id, input.requestId)
      ),
    accept: protectedProcedure
      .input(z.object({ requestId: positiveId }))
      .mutation(({ ctx, input }) =>
        db.acceptPartnership(ctx.user.id, input.requestId)
      ),
    reject: protectedProcedure
      .input(z.object({ requestId: positiveId }))
      .mutation(({ ctx, input }) =>
        db.rejectPartnership(ctx.user.id, input.requestId)
      ),
    usage: protectedProcedure.query(async ({ ctx }) => {
      const user = await db.getUserById(ctx.user.id);
      return {
        ...(await db.partnershipUsage(ctx.user.id)),
        limit: db.partnershipLimit(user?.planTier),
      };
    }),
  }),
  teams: router({
    list: protectedProcedure.query(({ ctx }) => db.listTeams(ctx.user.id)),
    leave: protectedProcedure
      .input(z.object({ teamId: positiveId }))
      .mutation(async ({ ctx, input }) => {
        await db.leaveTeam(ctx.user.id, input.teamId);
        return { left: true } as const;
      }),
    consent: protectedProcedure
      .input(z.object({ teamId: positiveId }))
      .query(({ ctx, input }) =>
        db.getTeamConsentStatus(ctx.user.id, input.teamId)
      ),
    messages: protectedProcedure
      .input(z.object({ teamId: positiveId }))
      .query(async ({ ctx, input }) => {
        await db.assertTeamAccess(ctx.user.id, input.teamId);
        return db.listTeamMessages(input.teamId, ctx.user.id);
      }),
    messagesPage: protectedProcedure
      .input(cursorInput.extend({ teamId: positiveId }))
      .query(async ({ ctx, input }) => {
        await db.assertTeamAccess(ctx.user.id, input.teamId);
        return cursorPage(
          await db.listTeamMessages(input.teamId, ctx.user.id, {
            limit: input.limit + 1,
            offset: input.cursor ?? 0,
          }),
          input
        );
      }),
    send: protectedProcedure
      .input(
        z.object({
          teamId: positiveId,
          prompt: z.string().trim().min(1).max(4000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        let reservedBeta: {
          inviteId: number;
          premium: boolean;
          planTier: string;
          resetAt: number | null;
          accessUntil: number | null;
        } | null = null;
        const dateKey = (value: Date | string | null | undefined) =>
          value == null ? null : new Date(value).getTime();
        const access = async () => {
          const user = await freshSender(ctx.user);
          await db.assertTeamAccess(ctx.user.id, input.teamId, {
            requireConsent: true,
          });
          const status = await db.getTeamConsentStatus(
            ctx.user.id,
            input.teamId
          );
          if (status.memberCount !== 2 || !status.allConsented)
            deny("TEAM_AI_CONSENT_REQUIRED");
          const paid =
            user.premium && ["nebula", "supernova"].includes(user.planTier);
          const sameReservedBeta =
            reservedBeta &&
            user.betaInviteId === reservedBeta.inviteId &&
            user.premium === reservedBeta.premium &&
            user.planTier === reservedBeta.planTier &&
            dateKey(user.aiCreditsResetAt) === reservedBeta.resetAt &&
            dateKey(user.betaAccessUntil) === reservedBeta.accessUntil;
          const beta =
            user.betaInviteId != null &&
            (user.aiCredits > 0 || sameReservedBeta);
          if (!paid && !beta) deny("TEAM_CONCIERGE_CREDITS_REQUIRED");
          return user;
        };
        const sender = await access();
        const messages: (InferenceMessage & { userId: number })[] =
          await db.listTeamInferenceHistory(ctx.user.id, input.teamId, 8);
        const dispatchAccess = async () => {
          // The helper rechecks CURRENT members and historical writers, including
          // no-contact. Also protect every author in the captured payload even if
          // their history/membership changed while this request was queued.
          await access();
          for (const id of new Set(messages.map(item => item.userId))) {
            if (id === ctx.user.id) continue;
            const participant = await db.getUserById(id);
            if (!participant?.email || !participant.aiProcessingConsent)
              deny("TEAM_AI_CONSENT_REQUIRED");
            await db.assertNotBlocked(ctx.user.id, id);
          }
        };
        const credit = await db.consumeAiCredit(ctx.user.id, {
          storage: "team",
        });
        // Spending a beta user's LAST credit must not revoke this funded turn.
        // Still require the same entitlement snapshot and all fresh consent
        // checks; a queued phase/period/plan change must not authorize disclosure.
        if (sender.betaInviteId != null)
          reservedBeta = {
            inviteId: sender.betaInviteId,
            premium: sender.premium,
            planTier: sender.planTier,
            resetAt: dateKey(sender.aiCreditsResetAt),
            accessUntil: dateKey(sender.betaAccessUntil),
          };
        try {
          const reply = await conciergeReply(
            messages.map(item => ({ role: item.role, content: item.content })),
            input.prompt,
            beforeQwenDispatch(dispatchAccess)
          );
          await dispatchAccess();
          await db.addTeamConciergeTurn(
            input.teamId,
            ctx.user.id,
            input.prompt,
            reply
          );
          return {
            reply,
            creditsRemaining: credit.creditsRemaining,
            resetAt: credit.resetAt,
          };
        } catch (error) {
          throw conciergeFailure(
            await refundAiFailure(ctx.user.id, credit.refundContext, error)
          );
        }
      }),
  }),
  testers: router({
    status: protectedProcedure.query(async ({ ctx }) => {
      const user = await db.getUserById(ctx.user.id);
      return {
        eligibility: db.testerEligibility(
          user?.planTier,
          user?.emailVerifiedAt,
          user?.betaInviteId
        ),
        planTier: user?.planTier || "free",
        registration: await db.getTesterRegistration(ctx.user.id),
      };
    }),
    register: protectedProcedure
      .input(
        z.object({
          track: z.enum(["alpha", "beta"]),
          interests: z.string().min(2).max(1000),
          device: z.string().min(2).max(160),
          availability: z.string().min(2).max(160),
          consent: z.literal(true),
        })
      )
      .mutation(({ ctx, input }) => db.registerTester(ctx.user.id, input)),
  }),
  notifications: router({
    list: protectedProcedure.query(({ ctx }) =>
      db.listNotifications(ctx.user.id)
    ),
    markRead: protectedProcedure.mutation(({ ctx }) =>
      db.markNotificationsRead(ctx.user.id)
    ),
  }),
  beta: router({
    completeOnboarding: protectedProcedure.mutation(async ({ ctx }) => {
      const user = await db.completeOnboarding(ctx.user.id);
      await event(ctx.user.id, "onboarding_completed");
      return db.safeSelfUser(user);
    }),
    event: protectedProcedure
      .input(
        z.object({
          name: z.enum(betaEventNames),
          metadata: z
            .object({ source: z.enum(db.ACTIVATION_EVENT_SOURCES).optional() })
            .strict()
            .optional(),
        })
      )
      .mutation(({ ctx, input }) =>
        db.recordEvent(ctx.user.id, input.name, input.metadata)
      ),
    feedback: protectedProcedure
      .input(
        z.object({
          task: z.string().trim().min(1).max(160),
          blocker: z.string().trim().min(1).max(4000),
          severity: z.enum(["low", "medium", "high", "critical"]),
          details: z.string().max(6000).optional(),
          followUp: z.boolean().default(false),
        })
      )
      .mutation(({ ctx, input }) => db.submitBetaFeedback(ctx.user.id, input)),
    phase: publicProcedure.query(() => getPhase()),
    redeem: protectedProcedure
      .input(z.object({ code: z.string().trim().min(8).max(64) }))
      .mutation(({ ctx, input }) => redeemBetaCode(ctx.user.id, input.code)),
  }),
  moderation: router({
    report: protectedProcedure
      .input(
        z.object({
          targetType: z.enum(["article", "feedback", "user", "team"]),
          targetId: positiveId,
          reason: z.string().trim().min(1).max(64),
          details: z.string().max(4000).optional(),
          evidence: z.string().max(4000).optional(),
        })
      )
      .mutation(({ ctx, input }) => db.createReport(ctx.user.id, input)),
    block: protectedProcedure
      .input(z.object({ userId: positiveId }))
      .mutation(({ ctx, input }) => db.blockUser(ctx.user.id, input.userId)),
    reports: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "admin") throw new Error("FORBIDDEN");
      return db.listReports();
    }),
    resolve: protectedProcedure
      .input(
        z.object({
          id: positiveId,
          status: z.enum(["resolved", "dismissed"]),
          reviewerNote: z.string().max(4000).optional(),
        })
      )
      .mutation(({ ctx, input }) => {
        if (ctx.user.role !== "admin") throw new Error("FORBIDDEN");
        return db.resolveReport(input.id, input.status, input.reviewerNote);
      }),
  }),
  owner: router({
    status: publicProcedure.query(async ({ ctx }) => ({
      owner: await isOwnerRequest(ctx.req),
      phase: await getPhase(),
    })),
    // Code-only owners must be able to end their cookie session without an app
    // account. This idempotent mutation grants no privilege and clears no data.
    lock: publicProcedure.mutation(({ ctx }) =>
      clearOwnerSession(ctx.res, ctx.req)
    ),
    unlock: publicProcedure
      .input(z.object({ code: z.string().min(8).max(128) }))
      .mutation(async ({ ctx, input }) => {
        enforceOwnerThrottle(ctx.req);
        if (!isOwnerCode(input.code)) throw new Error("OWNER_CODE_INVALID");
        return signOwnerSession(ctx.res, ctx.req);
      }),
    analytics: publicProcedure
      .input(z.object({ days: z.number().int().min(1).max(3650).default(30) }))
      .query(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return getOwnerAnalytics(input.days);
      }),
    activation: publicProcedure
      .input(z.object({ days: z.number().int().min(1).max(365).default(7) }))
      .query(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return db.getActivationMetrics(input.days);
      }),
    reportsPage: publicProcedure
      .input(
        pageInput.extend({
          status: z.enum(["open", "closed", "all"]).default("open"),
        })
      )
      .query(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return page(
          await db.listReports(input.limit + 1, {
            status: input.status,
            offset: input.offset,
          }),
          input.limit,
          input.offset
        );
      }),
    reviewQueue: publicProcedure.query(async ({ ctx }) => {
      await requireOwner(ctx.req);
      const [feedback, focuses, reports, blockers] = await Promise.all([
        db.listPendingFeedback(),
        db.listPendingFocus(),
        db.listReports(100, { status: "open" }),
        db.listBetaBlockers(),
      ]);
      return { feedback, focuses, reports, blockers };
    }),
    pendingFeedbackPage: publicProcedure
      .input(cursorInput)
      .query(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return cursorPage(
          await db.listPendingFeedback({
            limit: input.limit + 1,
            offset: input.cursor ?? 0,
          }),
          input
        );
      }),
    pendingFocusPage: publicProcedure
      .input(cursorInput)
      .query(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return cursorPage(
          await db.listPendingFocus({
            limit: input.limit + 1,
            offset: input.cursor ?? 0,
          }),
          input
        );
      }),
    blockersPage: publicProcedure
      .input(cursorInput)
      .query(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return cursorPage(
          await db.listBetaBlockers({
            limit: input.limit + 1,
            offset: input.cursor ?? 0,
          }),
          input
        );
      }),
    reviewFeedback: publicProcedure
      .input(
        z.object({
          id: positiveId,
          status: z.enum(["approved", "rejected"]),
          reason: z.string().trim().min(10).max(1000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return db.reviewPendingFeedback(input.id, input.status, input.reason);
      }),
    reviewFocus: publicProcedure
      .input(
        z.object({
          userId: positiveId,
          approved: z.boolean(),
          reason: z.string().trim().min(10).max(1000),
          expectedFocus: z.string().max(SKY_LIMITS.articleFocus).optional(),
          expectedStatus: z.string().max(4000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        try {
          return await db.reviewFocus(
            input.userId,
            input.approved,
            input.reason,
            {
              expectedFocus: input.expectedFocus,
              expectedStatus: input.expectedStatus,
            }
          );
        } catch (error) {
          if (
            error instanceof Error &&
            error.message === "FOCUS_REVIEW_CONFLICT"
          )
            throw new TRPCError({
              code: "CONFLICT",
              message: "FOCUS_REVIEW_CONFLICT",
            });
          throw error;
        }
      }),
    resolveReport: publicProcedure
      .input(
        z.object({
          id: positiveId,
          status: z.enum(["reviewing", "resolved", "dismissed"]),
          reviewerNote: z.string().trim().min(10).max(4000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return db.resolveReport(input.id, input.status, input.reviewerNote);
      }),
    articleVisibility: publicProcedure
      .input(
        z.object({
          articleId: positiveId,
          hidden: z.boolean(),
          reason: z.string().trim().min(10).max(1000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return setArticleVisibility(
          input.articleId,
          input.hidden,
          input.reason
        );
      }),
    triageBlocker: publicProcedure
      .input(
        z.object({ id: positiveId, status: z.enum(["triaged", "closed"]) })
      )
      .mutation(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return triageBetaBlocker(input.id, input.status);
      }),
    setPhase: publicProcedure
      .input(z.object({ phase: z.enum(["beta", "public"]) }))
      .mutation(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return setPhase(input.phase);
      }),
  }),
  payments: router({
    products: publicProcedure.query(() =>
      Object.entries(PRODUCTS).map(([id, product]) => ({ id, ...product }))
    ),
    checkout: protectedProcedure
      .input(
        z.object({
          productId: z.enum([
            "coin10",
            "coin30",
            "coin75",
            "wisp",
            "nebula",
            "supernova",
          ]),
          origin: z.string().url(),
          attemptId: z.string().uuid(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const product = PRODUCTS[input.productId];
        const origin = paymentOrigin(input.origin);
        try {
          await freshSender(ctx.user, false);
          const user = await db.getUserBillingState(ctx.user.id);
          if (product.kind === "premium" && user.stripeSubscriptionId)
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: "SUBSCRIPTION_MANAGEMENT_REQUIRED",
            });
          preflightCheckout(origin);
          const reserved = await db.reserveCheckoutAttempt(
            ctx.user.id,
            product.kind,
            product.amountCents,
            product.coins,
            input.attemptId,
            product.planTier
          );
          if (reserved.sessionId && reserved.url)
            return {
              ...product,
              sessionId: reserved.sessionId,
              url: reserved.url,
            };
          // Never release/rotate a reservation after provider or persistence
          // ambiguity. The helper bounds unknown-session replay by original age.
          const checkout = await createCheckoutSession({
            productId: input.productId,
            userId: ctx.user.id,
            email: reserved.email,
            customerId: reserved.customerId || undefined,
            origin,
            idempotencyKey: reserved.idempotencyKey,
          });
          await db.createPendingPurchase(
            ctx.user.id,
            product.kind,
            product.amountCents,
            product.coins,
            checkout.sessionId,
            reserved.idempotencyKey,
            checkout.url,
            product.planTier
          );
          return checkout;
        } catch (error) {
          throw billingFailure(error);
        }
      }),
    donation: protectedProcedure
      .input(
        z.object({
          amountCents: z.number().int().min(100).max(100000000),
          origin: z.string().url(),
          attemptId: z.string().uuid(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const origin = paymentOrigin(input.origin);
        try {
          await freshSender(ctx.user, false);
          const user = await db.getUserBillingState(ctx.user.id);
          preflightCheckout(origin);
          const reserved = await db.reserveCheckoutAttempt(
            ctx.user.id,
            "donation",
            input.amountCents,
            0,
            input.attemptId
          );
          if (reserved.sessionId && reserved.url)
            return {
              kind: "donation" as const,
              coins: 0,
              aiCredits: 0,
              planTier: undefined,
              amountCents: input.amountCents,
              name: "SKY Studio donation",
              sessionId: reserved.sessionId,
              url: reserved.url,
            };
          const checkout = await createCheckoutSession({
            productId: "donation",
            donationAmountCents: input.amountCents,
            userId: ctx.user.id,
            email: reserved.email,
            customerId: reserved.customerId || undefined,
            origin,
            idempotencyKey: reserved.idempotencyKey,
          });
          await db.createPendingPurchase(
            ctx.user.id,
            "donation",
            input.amountCents,
            0,
            checkout.sessionId,
            reserved.idempotencyKey,
            checkout.url
          );
          return checkout;
        } catch (error) {
          throw billingFailure(error);
        }
      }),
    portal: protectedProcedure
      .input(z.object({ origin: z.string().url() }))
      .mutation(async ({ ctx, input }) => {
        const origin = paymentOrigin(input.origin);
        try {
          await freshSender(ctx.user, false);
          const user = await db.getUserBillingState(ctx.user.id);
          if (!user.stripeCustomerId)
            throw new Error("STRIPE_CUSTOMER_NOT_READY");
          return await createBillingPortalSession({
            customerId: user.stripeCustomerId,
            origin,
          });
        } catch (error) {
          throw billingFailure(error);
        }
      }),
    adminEvents: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "admin")
        throw new TRPCError({ code: "FORBIDDEN", message: "FORBIDDEN" });
      return db.listStripeEvents();
    }),
  }),
});
export type AppRouter = typeof appRouter;
