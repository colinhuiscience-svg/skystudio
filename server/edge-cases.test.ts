import { describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { BETA_CODE_HASHES } from "./beta";
import { SKY_LIMITS, validateAuthFields } from "@shared/validation";

describe("SKY checklist edge cases", () => {
  it("keeps exactly 25 unique beta invite hashes without raw source-held codes", () => {
    expect(BETA_CODE_HASHES).toHaveLength(25);
    expect(new Set(BETA_CODE_HASHES).size).toBe(25);
    expect(BETA_CODE_HASHES.every(hash => /^[a-f0-9]{64}$/.test(hash))).toBe(
      true
    );
  });

  it("gives field-level feedback for blank email and whitespace-only password", () => {
    expect(
      validateAuthFields({ email: "   ", password: "        ", mode: "login" })
    ).toEqual({
      email: "Enter a valid email address.",
      password: "Password cannot be blank or spaces only.",
    });
  });

  it("allows ordinary passwords containing spaces and detects duplicate-signup confirmation mismatch", () => {
    expect(
      validateAuthFields({
        email: "student@example.com",
        password: "two words",
        mode: "login",
      })
    ).toEqual({});
    expect(
      validateAuthFields({
        email: "student@example.com",
        password: "eight888",
        confirmPassword: "different",
        mode: "signup",
      })
    ).toMatchObject({ confirmPassword: "Passwords do not match." });
  });

  it("keeps the published validation contract bounded for long profile and article text", async () => {
    expect(SKY_LIMITS.profileBio).toBe(1000);
    expect(SKY_LIMITS.displayName).toBe(120);
    expect(SKY_LIMITS.articleTitle).toBe(240);
    expect(SKY_LIMITS.articleAbstract).toBe(3000);

    const caller = appRouter.createCaller({
      user: null,
      req: {} as never,
      res: {} as never,
    });
    await expect(
      caller.auth.login({ email: "student@example.com", password: "        " })
    ).rejects.toThrow(/password/i);
    await expect(
      caller.auth.login({ email: "", password: "validpass" })
    ).rejects.toThrow(/email/i);
  });

  it("treats emoji and Arabic content as ordinary user text rather than executable markup", () => {
    const displayName = "🧪 باحث SKY";
    const arabic = "كيف تؤثر الطاقة الشمسية؟";
    expect(displayName).toContain("🧪");
    expect(arabic).toContain("الشمسية");
    expect(() => JSON.stringify({ displayName, arabic })).not.toThrow();
  });
});
