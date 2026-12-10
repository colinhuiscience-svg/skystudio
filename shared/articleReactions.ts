export const ARTICLE_REACTION_KEYS = [
  "support",
  "curious",
  "useful",
  "inspiring",
] as const;

export type ArticleReactionKey = (typeof ARTICLE_REACTION_KEYS)[number];

export const ARTICLE_REACTION_EMOJI: Record<ArticleReactionKey, string> = {
  support: "❤️",
  curious: "🔎",
  useful: "💡",
  inspiring: "✨",
};

export const ARTICLE_REACTION_LABELS: Record<ArticleReactionKey, string> = {
  support: "Support",
  curious: "Curious",
  useful: "Useful",
  inspiring: "Inspiring",
};
