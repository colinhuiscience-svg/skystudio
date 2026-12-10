import { describe, expect, it } from "vitest";
import {
  ARTICLE_REACTION_EMOJI,
  ARTICLE_REACTION_KEYS,
  ARTICLE_REACTION_LABELS,
} from "./articleReactions";

describe("article reaction contract", () => {
  it("keeps reaction keys bounded, stable, and displayable", () => {
    expect(ARTICLE_REACTION_KEYS).toEqual([
      "support",
      "curious",
      "useful",
      "inspiring",
    ]);
    expect(new Set(ARTICLE_REACTION_KEYS).size).toBe(4);
    for (const key of ARTICLE_REACTION_KEYS) {
      expect(ARTICLE_REACTION_EMOJI[key]).toBeTruthy();
      expect(ARTICLE_REACTION_LABELS[key]).toBeTruthy();
    }
  });
});
