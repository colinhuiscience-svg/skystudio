import { and, eq } from "drizzle-orm";
import { articles, betaFeedback, users } from "../drizzle/schema";
import { getDb, notifyLockedUser } from "./db";

export async function setArticleVisibility(
  articleId: number,
  hidden: boolean,
  reason: string
) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  if (reason.trim().length < 10 || reason.length > 1000)
    throw new Error("REVIEW_REASON_REQUIRED");
  const initial = (
    await db
      .select({ authorId: articles.authorId })
      .from(articles)
      .where(eq(articles.id, articleId))
      .limit(1)
  )[0];
  if (!initial) throw new Error("ARTICLE_NOT_FOUND");
  return db.transaction(async tx => {
    // Match retirement/publication lock order. Retained retired publications can
    // be moderated, but no late notification may recreate private account data.
    const user = (
      await tx
        .select()
        .from(users)
        .where(eq(users.id, initial.authorId))
        .limit(1)
        .for("update")
    )[0];
    const article = (
      await tx
        .select()
        .from(articles)
        .where(eq(articles.id, articleId))
        .limit(1)
        .for("update")
    )[0];
    if (
      !article ||
      article.status !== "published" ||
      article.authorId !== initial.authorId
    )
      throw new Error("ARTICLE_NOT_FOUND");
    await tx
      .update(articles)
      .set({
        moderationHidden: hidden,
        moderationReason: `Human review: ${reason.trim()}`,
      })
      .where(eq(articles.id, articleId));
    if (article.moderationHidden !== hidden)
      await notifyLockedUser(
        tx,
        user,
        "article_review",
        "Article visibility review completed",
        "A human review changed your article's visibility. Open your article to see the decision. Contact support if you need help.",
        "/dashboard"
      );
    return { articleId, hidden };
  });
}
export async function triageBetaBlocker(
  id: number,
  status: "triaged" | "closed"
) {
  const db = await getDb();
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  return db.transaction(async tx => {
    const current = (
      await tx
        .select({ status: betaFeedback.status })
        .from(betaFeedback)
        .where(eq(betaFeedback.id, id))
        .limit(1)
        .for("update")
    )[0];
    if (!current) return { changed: false, status: null, found: false };
    if (current.status === "closed" || current.status === status)
      return { changed: false, status: current.status, found: true };
    const result = await tx
      .update(betaFeedback)
      .set({ status })
      .where(
        and(eq(betaFeedback.id, id), eq(betaFeedback.status, current.status))
      );
    const changed = Number(result[0].affectedRows) > 0;
    return { changed, status: changed ? status : current.status, found: true };
  });
}
