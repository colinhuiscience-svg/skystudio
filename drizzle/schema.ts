import {
  boolean,
  customType,
  int,
  longtext,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  text,
  timestamp,
  varchar,
  index,
  uniqueIndex,
} from "drizzle-orm/mysql-core";

export const users = mysqlTable(
  "users",
  {
    id: int("id").autoincrement().primaryKey(),
    openId: varchar("openId", { length: 64 }).notNull().unique(),
    name: text("name"),
    email: varchar("email", { length: 320 }),
    loginMethod: varchar("loginMethod", { length: 64 }),
    passwordHash: varchar("passwordHash", { length: 255 }),
    emailVerifiedAt: timestamp("emailVerifiedAt"),
    ageConfirmedAt: timestamp("ageConfirmedAt"),
    termsAcceptedAt: timestamp("termsAcceptedAt"),
    role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
    focus: varchar("focus", { length: 160 }),
    focusValidated: boolean("focusValidated").default(false).notNull(),
    focusValidationNote: text("focusValidationNote"),
    profileBio: text("profileBio"),
    profileDecoration: varchar("profileDecoration", { length: 32 }),
    profileAccent: varchar("profileAccent", { length: 32 }),
    notificationsEnabled: boolean("notificationsEnabled")
      .default(true)
      .notNull(),
    aiProcessingConsent: boolean("aiProcessingConsent")
      .default(false)
      .notNull(),
    aiCredits: int("aiCredits").default(0).notNull(),
    aiCreditsResetAt: timestamp("aiCreditsResetAt"),
    betaAccessUntil: timestamp("betaAccessUntil"),
    betaInviteId: int("betaInviteId"),
    donor: boolean("donor").default(false).notNull(),
    coins: int("coins").default(10).notNull(),
    premium: boolean("premium").default(false).notNull(),
    planTier: mysqlEnum("planTier", ["free", "wisp", "nebula", "supernova"])
      .default("free")
      .notNull(),
    stripeCustomerId: varchar("stripeCustomerId", { length: 128 }),
    stripeSubscriptionId: varchar("stripeSubscriptionId", { length: 128 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
    sessionVersion: int("sessionVersion").default(0).notNull(),
    onboardingCompletedAt: timestamp("onboardingCompletedAt"),
    aiConsentVersion: varchar("aiConsentVersion", { length: 32 }),
    aiConsentAt: timestamp("aiConsentAt"),
    betaMetricsConsent: boolean("betaMetricsConsent").default(false).notNull(),
  },
  table => ({
    emailIdx: index("users_email_idx").on(table.email),
    emailUniqueIdx: uniqueIndex("users_email_unique_idx").on(table.email),
  })
);

export const emailVerificationTokens = mysqlTable(
  "emailVerificationTokens",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    tokenHash: varchar("tokenHash", { length: 128 }).notNull().unique(),
    expiresAt: timestamp("expiresAt").notNull(),
    consumedAt: timestamp("consumedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    userIdx: index("email_verification_user_idx").on(
      table.userId,
      table.createdAt
    ),
  })
);

export const articles = mysqlTable(
  "articles",
  {
    id: int("id").autoincrement().primaryKey(),
    authorId: int("authorId")
      .notNull()
      .references(() => users.id),
    title: varchar("title", { length: 240 }).notNull(),
    abstract: text("abstract"),
    body: longtext("body").notNull(),
    focus: varchar("focus", { length: 160 }).notNull(),
    tags: text("tags"),
    status: mysqlEnum("status", ["draft", "published"])
      .default("draft")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    autosaveAt: timestamp("autosaveAt"),
    publishedAt: timestamp("publishedAt"),
    clientDraftId: varchar("clientDraftId", { length: 64 }),
    moderationHidden: boolean("moderationHidden").default(false).notNull(),
    moderationReason: text("moderationReason"),
  },
  table => ({
    authorStatusIdx: index("articles_author_status_idx").on(
      table.authorId,
      table.status
    ),
    publishedIdx: index("articles_published_idx").on(
      table.status,
      table.publishedAt
    ),
    draftIdentityIdx: uniqueIndex("articles_author_draft_identity_idx").on(
      table.authorId,
      table.clientDraftId
    ),
  })
);

export const articleReactions = mysqlTable(
  "articleReactions",
  {
    id: int("id").autoincrement().primaryKey(),
    articleId: int("articleId")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    userId: int("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reactionKey: varchar("reactionKey", { length: 24 })
      .notNull()
      .$type<"support" | "curious" | "useful" | "inspiring">(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    articleIdx: index("article_reactions_article_idx").on(
      table.articleId,
      table.createdAt
    ),
    userIdx: index("article_reactions_user_idx").on(
      table.userId,
      table.createdAt
    ),
    userArticleReactionIdx: uniqueIndex(
      "article_reactions_user_article_key_idx"
    ).on(table.userId, table.articleId, table.reactionKey),
  })
);

export const feedback = mysqlTable(
  "feedback",
  {
    id: int("id").autoincrement().primaryKey(),
    articleId: int("articleId")
      .notNull()
      .references(() => articles.id),
    authorId: int("authorId")
      .notNull()
      .references(() => users.id),
    body: text("body").notNull(),
    status: mysqlEnum("status", ["pending", "approved", "rejected"])
      .default("pending")
      .notNull(),
    aiScore: int("aiScore"),
    aiReason: text("aiReason"),
    rewardAmount: int("rewardAmount").default(0).notNull(),
    rewardedAt: timestamp("rewardedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    submissionHash: varchar("submissionHash", { length: 64 }),
  },
  table => ({
    articleIdx: index("feedback_article_idx").on(table.articleId, table.status),
    authorIdx: index("feedback_author_idx").on(table.authorId),
    submissionIdentityIdx: uniqueIndex("feedback_author_submission_idx").on(
      table.authorId,
      table.submissionHash
    ),
  })
);

export const coinTransactions = mysqlTable(
  "coinTransactions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    amount: int("amount").notNull(),
    kind: varchar("kind", { length: 64 }).notNull(),
    description: text("description").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    userIdx: index("coin_transactions_user_idx").on(
      table.userId,
      table.createdAt
    ),
  })
);

export const conciergeMessages = mysqlTable(
  "conciergeMessages",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    role: mysqlEnum("role", ["user", "assistant"]).notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    userIdx: index("concierge_messages_user_idx").on(
      table.userId,
      table.createdAt
    ),
  })
);

export const partnershipRequests = mysqlTable(
  "partnershipRequests",
  {
    id: int("id").autoincrement().primaryKey(),
    requesterId: int("requesterId")
      .notNull()
      .references(() => users.id),
    recipientId: int("recipientId")
      .notNull()
      .references(() => users.id),
    articleId: int("articleId").references(() => articles.id),
    status: mysqlEnum("status", ["pending", "accepted", "rejected"])
      .default("pending")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    recipientIdx: index("partnership_requests_recipient_idx").on(
      table.recipientId,
      table.status
    ),
    requesterIdx: index("partnership_requests_requester_idx").on(
      table.requesterId,
      table.status
    ),
  })
);

export const partnerships = mysqlTable(
  "partnerships",
  {
    id: int("id").autoincrement().primaryKey(),
    userAId: int("userAId")
      .notNull()
      .references(() => users.id),
    userBId: int("userBId")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    userAIdx: index("partnerships_user_a_idx").on(table.userAId),
    userBIdx: index("partnerships_user_b_idx").on(table.userBId),
  })
);

export const teams = mysqlTable(
  "teams",
  {
    id: int("id").autoincrement().primaryKey(),
    name: varchar("name", { length: 160 }).notNull(),
    partnershipId: int("partnershipId")
      .notNull()
      .references(() => partnerships.id),
    createdById: int("createdById")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    partnershipIdx: uniqueIndex("teams_partnership_idx").on(
      table.partnershipId
    ),
    creatorIdx: index("teams_creator_idx").on(table.createdById),
  })
);

export const teamMembers = mysqlTable(
  "teamMembers",
  {
    id: int("id").autoincrement().primaryKey(),
    teamId: int("teamId")
      .notNull()
      .references(() => teams.id),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    role: mysqlEnum("role", ["owner", "member"]).default("member").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    teamUserIdx: uniqueIndex("team_members_team_user_idx").on(
      table.teamId,
      table.userId
    ),
    userIdx: index("team_members_user_idx").on(table.userId),
  })
);

export const teamConciergeMessages = mysqlTable(
  "teamConciergeMessages",
  {
    id: int("id").autoincrement().primaryKey(),
    teamId: int("teamId")
      .notNull()
      .references(() => teams.id),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    role: mysqlEnum("role", ["user", "assistant"]).notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    teamIdx: index("team_concierge_messages_team_idx").on(
      table.teamId,
      table.createdAt
    ),
  })
);

export const savedPapers = mysqlTable(
  "savedPapers",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    source: mysqlEnum("source", ["arxiv", "pubmed"]).notNull(),
    externalId: varchar("externalId", { length: 160 }).notNull(),
    title: text("title").notNull(),
    authors: text("authors").notNull(),
    abstract: text("abstract"),
    year: int("year"),
    url: text("url").notNull(),
    pdfUrl: text("pdfUrl"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    userSourceIdx: uniqueIndex("saved_papers_user_source_idx").on(
      table.userId,
      table.source,
      table.externalId
    ),
    userIdx: index("saved_papers_user_idx").on(table.userId, table.updatedAt),
  })
);

export const paperAnnotations = mysqlTable(
  "paperAnnotations",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    paperId: int("paperId")
      .notNull()
      .references(() => savedPapers.id),
    quote: text("quote").notNull(),
    color: mysqlEnum("color", ["yellow", "green"]).notNull(),
    note: text("note"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    style: mysqlEnum("style", ["highlight", "underline"])
      .default("highlight")
      .notNull(),
  },
  table => ({
    paperIdx: index("paper_annotations_paper_idx").on(
      table.paperId,
      table.createdAt
    ),
    userIdx: index("paper_annotations_user_idx").on(table.userId),
  })
);

// MySQL's varchar builder has no charset/collation option. Keep these
// byte-sensitive identifiers independent of the database's default collation.
const asciiBinaryVarchar = customType<{
  data: string;
  driverData: string;
  config: { length: number };
  configRequired: true;
}>({
  dataType(config) {
    return `varchar(${config.length}) CHARACTER SET ascii COLLATE ascii_bin`;
  },
});

export const paperAnnotationOperations = mysqlTable(
  "paperAnnotationOperations",
  {
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    operationId: asciiBinaryVarchar("operationId", { length: 36 }).notNull(),
    paperId: int("paperId")
      .notNull()
      .references(() => savedPapers.id, { onDelete: "cascade" }),
    requestFingerprint: asciiBinaryVarchar("requestFingerprint", {
      length: 64,
    }).notNull(),
    // Deliberately not a foreign key: annotation deletion must not erase replay state.
    annotationId: int("annotationId").notNull(),
    // Monotonic within a user/paper, including deleted marks; supports a
    // bounded indexed quota check instead of scanning the whole ledger.
    allocationNumber: int("allocationNumber").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    operationPk: primaryKey({ columns: [table.userId, table.operationId] }),
    paperIdx: index("paper_annotation_operations_paper_idx").on(table.paperId),
    allocationIdx: uniqueIndex("paper_annotation_operations_allocation_idx").on(
      table.userId,
      table.paperId,
      table.allocationNumber
    ),
  })
);

export const researchNotes = mysqlTable(
  "researchNotes",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    paperId: int("paperId")
      .notNull()
      .references(() => savedPapers.id),
    content: longtext("content").notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    paperUserIdx: uniqueIndex("research_notes_paper_user_idx").on(
      table.paperId,
      table.userId
    ),
  })
);

export const purchases = mysqlTable(
  "purchases",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    kind: mysqlEnum("kind", [
      "coin_pack",
      "coffee",
      "premium",
      "donation",
    ]).notNull(),
    planTier: mysqlEnum("planTier", [
      "free",
      "wisp",
      "nebula",
      "supernova",
    ]).default("free"),
    amountCents: int("amountCents").notNull(),
    coinAmount: int("coinAmount").default(0).notNull(),
    stripeSessionId: varchar("stripeSessionId", { length: 128 }),
    stripeSubscriptionId: varchar("stripeSubscriptionId", { length: 128 }),
    checkoutIdempotencyKey: varchar("checkoutIdempotencyKey", { length: 128 }),
    stripeCheckoutUrl: text("stripeCheckoutUrl"),
    status: mysqlEnum("status", [
      "processing",
      "succeeded",
      "cancelled",
      "failed",
    ])
      .default("processing")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    sessionIdx: uniqueIndex("purchases_session_idx").on(table.stripeSessionId),
    checkoutIdempotencyIdx: uniqueIndex(
      "purchases_checkout_idempotency_idx"
    ).on(table.checkoutIdempotencyKey),
    userIdx: index("purchases_user_idx").on(table.userId, table.createdAt),
  })
);

export const stripeEvents = mysqlTable("stripeEvents", {
  id: varchar("id", { length: 128 }).primaryKey(),
  type: varchar("type", { length: 128 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const testerRegistrations = mysqlTable(
  "testerRegistrations",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    track: mysqlEnum("track", ["alpha", "beta"]).notNull(),
    interests: text("interests").notNull(),
    device: varchar("device", { length: 160 }).notNull(),
    availability: varchar("availability", { length: 160 }).notNull(),
    consent: boolean("consent").default(false).notNull(),
    status: mysqlEnum("status", ["waitlist", "invited", "active", "declined"])
      .default("waitlist")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    userIdx: uniqueIndex("tester_registrations_user_idx").on(table.userId),
    trackIdx: index("tester_registrations_track_idx").on(
      table.track,
      table.createdAt
    ),
  })
);

export const betaInvites = mysqlTable("betaInvites", {
  id: int("id").autoincrement().primaryKey(),
  codeHash: varchar("codeHash", { length: 64 }).notNull().unique(),
  usedBy: int("usedBy").references(() => users.id),
  usedAt: timestamp("usedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const passwordResetTokens = mysqlTable(
  "passwordResetTokens",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    tokenHash: varchar("tokenHash", { length: 128 }).notNull().unique(),
    expiresAt: timestamp("expiresAt").notNull(),
    consumedAt: timestamp("consumedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    userIdx: index("password_reset_user_idx").on(table.userId, table.createdAt),
  })
);

export const articleRevisions = mysqlTable(
  "articleRevisions",
  {
    id: int("id").autoincrement().primaryKey(),
    articleId: int("articleId")
      .notNull()
      .references(() => articles.id),
    authorId: int("authorId")
      .notNull()
      .references(() => users.id),
    title: varchar("title", { length: 240 }).notNull(),
    abstract: text("abstract"),
    body: longtext("body").notNull(),
    focus: varchar("focus", { length: 160 }).notNull(),
    tags: text("tags"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    articleIdx: index("article_revisions_article_idx").on(
      table.articleId,
      table.createdAt
    ),
  })
);

export const notifications = mysqlTable(
  "notifications",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    type: varchar("type", { length: 64 }).notNull(),
    title: varchar("title", { length: 180 }).notNull(),
    body: text("body").notNull(),
    href: varchar("href", { length: 255 }),
    readAt: timestamp("readAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    userIdx: index("notifications_user_idx").on(table.userId, table.createdAt),
  })
);

export const moderationReports = mysqlTable(
  "moderationReports",
  {
    id: int("id").autoincrement().primaryKey(),
    reporterId: int("reporterId")
      .notNull()
      .references(() => users.id),
    targetType: varchar("targetType", { length: 32 }).notNull(),
    targetId: int("targetId").notNull(),
    reason: varchar("reason", { length: 64 }).notNull(),
    details: text("details"),
    evidence: text("evidence"),
    status: mysqlEnum("status", ["open", "reviewing", "resolved", "dismissed"])
      .default("open")
      .notNull(),
    reviewerNote: text("reviewerNote"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    resolvedAt: timestamp("resolvedAt"),
  },
  table => ({
    statusIdx: index("moderation_reports_status_idx").on(
      table.status,
      table.createdAt
    ),
    reporterIdx: index("moderation_reports_reporter_idx").on(table.reporterId),
  })
);

export const blockedUsers = mysqlTable(
  "blockedUsers",
  {
    id: int("id").autoincrement().primaryKey(),
    blockerId: int("blockerId")
      .notNull()
      .references(() => users.id),
    blockedId: int("blockedId")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    uniqueBlock: uniqueIndex("blocked_users_unique_idx").on(
      table.blockerId,
      table.blockedId
    ),
  })
);

export const betaFeedback = mysqlTable(
  "betaFeedback",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    task: varchar("task", { length: 160 }).notNull(),
    blocker: text("blocker").notNull(),
    severity: mysqlEnum("severity", ["low", "medium", "high", "critical"])
      .default("medium")
      .notNull(),
    details: text("details"),
    followUp: boolean("followUp").default(false).notNull(),
    status: mysqlEnum("status", ["open", "triaged", "closed"])
      .default("open")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    feedbackIdx: index("beta_feedback_status_idx").on(
      table.status,
      table.createdAt
    ),
  })
);

export const productEvents = mysqlTable(
  "productEvents",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    name: varchar("name", { length: 80 }).notNull(),
    metadata: text("metadata"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    userEventIdx: index("product_events_user_idx").on(
      table.userId,
      table.name,
      table.createdAt
    ),
  })
);

export const platformSettings = mysqlTable("platformSettings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: varchar("value", { length: 160 }).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Article = typeof articles.$inferSelect;
export type Feedback = typeof feedback.$inferSelect;
export type CoinTransaction = typeof coinTransactions.$inferSelect;
export type ConciergeMessage = typeof conciergeMessages.$inferSelect;
export type PartnershipRequest = typeof partnershipRequests.$inferSelect;
export type Partnership = typeof partnerships.$inferSelect;
export type Team = typeof teams.$inferSelect;
export type TeamMember = typeof teamMembers.$inferSelect;
export type TeamConciergeMessage = typeof teamConciergeMessages.$inferSelect;
export type SavedPaper = typeof savedPapers.$inferSelect;
export type PaperAnnotation = typeof paperAnnotations.$inferSelect;
export type ResearchNote = typeof researchNotes.$inferSelect;
export type Purchase = typeof purchases.$inferSelect;
export type TesterRegistration = typeof testerRegistrations.$inferSelect;
export type BetaInvite = typeof betaInvites.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type ModerationReport = typeof moderationReports.$inferSelect;
