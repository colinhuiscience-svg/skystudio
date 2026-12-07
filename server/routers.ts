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
  PRODUCTS,
} from "./stripe";
import { systemRouter } from "./_core/systemRouter";
import {
  loginWithEmail,
  requestPasswordReset,
  resetPassword,
  resendVerificationEmail,
  signupWithEmail,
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
} from "./beta";
import { SKY_LIMITS } from "@shared/validation";
import type { Request } from "express";
import { setArticleVisibility, triageBetaBlocker } from "./betaModeration";

const positiveId = z.number().int().positive();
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
  try {
    await db.refundAiCredit(userId, context);
  } catch {
    // A retired/changed-period account may safely decline the refund. If the
    // lookup itself fails, do not hide the original access denial or retry a
    // context-free refund that could recreate credit in a different allowance.
    throw (
      denial ??
      new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "AI_CREDIT_REFUND_UNAVAILABLE",
      })
    );
  }
  if (denial) throw denial;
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
      return { success: true } as const;
    }),
  }),
  articles: router({
    list: publicProcedure.query(({ ctx }) =>
      db.listPublishedArticles(ctx.user?.id)
    ),
    byId: publicProcedure
      .input(z.object({ id: positiveId }))
      .query(({ ctx, input }) => db.getArticleById(input.id, ctx.user?.id)),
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
    mine: protectedProcedure.query(({ ctx }) =>
      db.listUserArticles(ctx.user.id)
    ),
    saveDraft: protectedProcedure
      .input(draftInput)
      .mutation(async ({ ctx, input }) => {
        const id = await db.saveDraft(ctx.user.id, input);
        await event(ctx.user.id, "draft_saved");
        return id;
      }),
    publish: protectedProcedure
      .input(articleInput)
      .mutation(async ({ ctx, input }) => {
        if (!input.id && !input.clientDraftId)
          throw new Error("DRAFT_SAVE_REQUIRED");
        const result = await db.publishArticle(ctx.user.id, input);
        await event(ctx.user.id, "article_published");
        return result;
      }),
  }),
  feedback: router({
    mine: protectedProcedure.query(({ ctx }) =>
      db.listOwnFeedback(ctx.user.id)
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
      .input(z.object({ confirmation: z.literal("DELETE MY ACCOUNT") }))
      .mutation(async ({ ctx }) => {
        await db.deleteAccount(ctx.user.id);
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
    purchases: protectedProcedure.query(async ({ ctx }) =>
      (await db.listPurchases(ctx.user.id)).map(item => ({
        id: item.id,
        kind: item.kind,
        planTier: item.planTier,
        amountCents: item.amountCents,
        coinAmount: item.coinAmount,
        status: item.status,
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
    send: protectedProcedure
      .input(z.object({ prompt: z.string().trim().min(1).max(4000) }))
      .mutation(async ({ ctx, input }) => {
        await freshSender(ctx.user);
        const previous = await db.listConciergeMessages(ctx.user.id);
        const credit = await db.consumeAiCredit(ctx.user.id);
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
          await refundAiFailure(ctx.user.id, credit.refundContext, error);
          throw new Error(
            "CONCIERGE_PROVIDER_ERROR:Qwen could not complete the request. Your AI credit was returned; try again later."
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
    save: protectedProcedure
      .input(
        z.object({
          source: z.enum(["arxiv", "pubmed"]),
          externalId: z.string().min(1).max(160),
          title: z.string().min(1).max(500),
          authors: z.string().max(2000),
          abstract: z.string().max(10000),
          year: z.number().int().nullable(),
          url: z.string().url(),
          pdfUrl: z.string().url().nullable(),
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
          operationId: z.string().uuid().regex(/^[0-9a-f-]+$/),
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
        const credit = await db.consumeAiCredit(ctx.user.id);
        try {
          const answer = await conciergeReply(
            [],
            `Paper: ${paper.title}\nAuthors: ${paper.authors}\nAbstract: ${paper.abstract || "Not available"}\nSelected passage: ${input.quote}\n\nTutor question: ${input.question}`,
            beforeQwenDispatch(access)
          );
          await access();
          return {
            answer,
            creditsRemaining: credit.creditsRemaining,
            resetAt: credit.resetAt,
          };
        } catch (error) {
          await refundAiFailure(ctx.user.id, credit.refundContext, error);
          throw new Error(
            "CONCIERGE_PROVIDER_ERROR:Qwen could not complete the request. Your AI credit was returned."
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
    send: protectedProcedure
      .input(
        z.object({
          teamId: positiveId,
          prompt: z.string().trim().min(1).max(4000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const access = async () => {
          const user = await freshSender(ctx.user);
          await db.assertTeamAccess(ctx.user.id, input.teamId, {
            requireConsent: true,
          });
          if (!user.premium || !["nebula", "supernova"].includes(user.planTier))
            deny("TEAM_CONCIERGE_CREDITS_REQUIRED");
        };
        await access();
        const messages = await db.listTeamMessages(input.teamId, ctx.user.id);
        const dispatchAccess = async () => {
          // The helper rechecks CURRENT members and historical writers, including
          // no-contact. Also protect every author in the captured payload even if
          // their history/membership changed while this request was queued.
          await access();
          for (const id of new Set(messages.map(item => item.message.userId))) {
            if (id === ctx.user.id) continue;
            const participant = await db.getUserById(id);
            if (!participant?.email || !participant.aiProcessingConsent)
              deny("TEAM_AI_CONSENT_REQUIRED");
            await db.assertNotBlocked(ctx.user.id, id);
          }
        };
        const credit = await db.consumeAiCredit(ctx.user.id);
        try {
          const reply = await conciergeReply(
            messages.map(item => ({
              role: item.message.role,
              content: item.message.content,
            })),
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
          await refundAiFailure(ctx.user.id, credit.refundContext, error);
          throw new Error(
            "CONCIERGE_PROVIDER_ERROR:Qwen could not complete the team request. Your AI credit was returned."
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
    reviewQueue: publicProcedure.query(async ({ ctx }) => {
      await requireOwner(ctx.req);
      const [feedback, focuses, reports, blockers] = await Promise.all([
        db.listPendingFeedback(),
        db.listPendingFocus(),
        db.listReports(),
        db.listBetaBlockers(),
      ]);
      return { feedback, focuses, reports, blockers };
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
        })
      )
      .mutation(async ({ ctx, input }) => {
        await requireOwner(ctx.req);
        return db.reviewFocus(input.userId, input.approved, input.reason);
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
        const checkout = await createCheckoutSession({
          productId: input.productId,
          userId: ctx.user.id,
          email: ctx.user.email,
          origin: input.origin,
          idempotencyKey: input.attemptId,
        });
        await db.createPendingPurchase(
          ctx.user.id,
          product.kind,
          product.amountCents,
          product.coins,
          checkout.sessionId,
          input.attemptId,
          checkout.url,
          product.planTier
        );
        return checkout;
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
        const checkout = await createCheckoutSession({
          productId: "donation",
          donationAmountCents: input.amountCents,
          userId: ctx.user.id,
          email: ctx.user.email,
          origin: input.origin,
          idempotencyKey: input.attemptId,
        });
        await db.createPendingPurchase(
          ctx.user.id,
          "donation",
          input.amountCents,
          0,
          checkout.sessionId,
          input.attemptId,
          checkout.url
        );
        return checkout;
      }),
    portal: protectedProcedure
      .input(z.object({ origin: z.string().url() }))
      .mutation(({ ctx, input }) => {
        if (!ctx.user.stripeCustomerId)
          throw new Error("STRIPE_CUSTOMER_NOT_READY");
        return createBillingPortalSession({
          customerId: ctx.user.stripeCustomerId,
          origin: input.origin,
        });
      }),
    adminEvents: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "admin") throw new Error("FORBIDDEN");
      return db.listStripeEvents();
    }),
  }),
});
export type AppRouter = typeof appRouter;
