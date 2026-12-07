import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  revokeAllSessions: vi.fn(),
}));
import { appRouter } from "./routers";
import { revokeAllSessions } from "./db";
import { COOKIE_NAME } from "../shared/const";
import type { TrpcContext } from "./_core/context";
function createAuthContext() {
  const clearedCookies: { name: string; options: Record<string, unknown> }[] =
    [];
  const ctx = {
    user: {
      id: 1,
      openId: "email:fixture",
      email: "sample@example.invalid",
      name: "Sample User",
      loginMethod: "email",
      role: "user",
      emailVerifiedAt: new Date(),
      sessionVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: { protocol: "https", headers: {} },
    res: {
      clearCookie: (name: string, options: Record<string, unknown>) =>
        clearedCookies.push({ name, options }),
    },
  } as unknown as TrpcContext;
  return { ctx, clearedCookies };
}
describe("auth.logout", () => {
  beforeEach(() => vi.mocked(revokeAllSessions).mockReset());
  it("revokes all sessions before clearing the secure Preview cookie", async () => {
    const { ctx, clearedCookies } = createAuthContext();
    expect(await appRouter.createCaller(ctx).auth.logout()).toEqual({
      success: true,
    });
    expect(revokeAllSessions).toHaveBeenCalledWith(1);
    expect(clearedCookies).toHaveLength(1);
    expect(clearedCookies[0]).toMatchObject({
      name: COOKIE_NAME,
      options: {
        maxAge: -1,
        secure: true,
        sameSite: "none",
        httpOnly: true,
        path: "/",
      },
    });
  });
  it("does not claim all sessions were revoked if the persistence step fails", async () => {
    vi.mocked(revokeAllSessions).mockRejectedValueOnce(
      new Error("DATABASE_UNAVAILABLE")
    );
    const { ctx, clearedCookies } = createAuthContext();
    await expect(appRouter.createCaller(ctx).auth.logout()).rejects.toThrow(
      "DATABASE_UNAVAILABLE"
    );
    expect(clearedCookies).toHaveLength(0);
  });
  it("does not mutate sessions for an anonymous caller", async () => {
    const { ctx } = createAuthContext();
    ctx.user = null;
    await expect(appRouter.createCaller(ctx).auth.logout()).rejects.toThrow();
    expect(revokeAllSessions).not.toHaveBeenCalled();
  });
});
