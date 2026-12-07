import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";
import { betaInvites, platformSettings, users } from "../drizzle/schema";
const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  verifySession: vi.fn(),
  signSession: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./_core/sdk", () => ({ sdk: mocks }));
import * as beta from "./beta";

const hash = (code: string) =>
  createHash("sha256").update(code.trim().toUpperCase()).digest("hex");
const until = new Date("2027-01-01T00:00:00Z");
const fixtureUser = (id: number) => ({
  id,
  openId: `email:fixture-${id}`,
  loginMethod: "email",
  passwordHash: "fixture",
  email: `student-${id}@example.test`,
  emailVerifiedAt: new Date(),
  sessionVersion: 0,
  betaInviteId: null,
  betaAccessUntil: null,
  premium: false,
  planTier: "free",
  aiCredits: 0,
  aiCreditsResetAt: null,
  stripeSubscriptionId: null,
});
let records: Record<string, any[]>;
let database: any;
let locks: string[];
const dialect = new MySqlDialect();
function matches(row: any, condition: any) {
  if (!condition) return true;
  const query = dialect.sqlToQuery(condition);
  let offset = 0;
  const clauses = [
    ...query.sql.matchAll(/`\w+`\.`(\w+)`\s*(=\s*\?|is not null|is null)/g),
  ];
  return clauses.every(([, column, op]) =>
    op === "is null"
      ? row[column] == null
      : op === "is not null"
        ? row[column] != null
        : row[column] === query.params[offset++]
  );
}
function queryBuilder(selection?: Record<string, any>) {
  let table: string;
  let condition: any;
  let maximum = Infinity;
  const read = () =>
    records[table]
      .filter(row => matches(row, condition))
      .slice(0, maximum)
      .map(row =>
        selection
          ? Object.fromEntries(
              Object.entries(selection).map(([key, column]) => [
                key,
                row[column.name],
              ])
            )
          : { ...row }
      );
  const query: any = {
    from(value: any) {
      table = getTableName(value);
      return query;
    },
    where(value: any) {
      condition = value;
      return query;
    },
    limit(value: number) {
      maximum = value;
      return query;
    },
    for(mode: string) {
      locks.push(`${table}:${mode}`);
      return query;
    },
    then(resolve: any, reject: any) {
      return Promise.resolve().then(read).then(resolve, reject);
    },
  };
  return query;
}
function updateBuilder(table: any) {
  let values: any;
  const query = {
    set(value: any) {
      values = value;
      return query;
    },
    async where(condition: any) {
      let count = 0;
      for (const row of records[getTableName(table)])
        if (matches(row, condition)) {
          Object.assign(row, values);
          count++;
        }
      return [{ affectedRows: count }];
    },
  };
  return query;
}
beforeEach(() => {
  vi.clearAllMocks();
  records = {
    users: [fixtureUser(1), fixtureUser(2)],
    betaInvites: [
      { id: 10, codeHash: hash("TEST-INVITE-A"), usedBy: null, usedAt: null },
      { id: 11, codeHash: hash("TEST-INVITE-B"), usedBy: null, usedAt: null },
    ],
    platformSettings: [{ key: "release_phase", value: "beta" }],
  };
  locks = [];
  let queue = Promise.resolve();
  database = {
    select: vi.fn(queryBuilder),
    update: vi.fn(updateBuilder),
    insert: vi.fn((table: any) => ({
      values: (value: any) => ({
        onDuplicateKeyUpdate: async () => {
          if (getTableName(table) === "platformSettings")
            Object.assign(records.platformSettings[0], value);
        },
      }),
    })),
    transaction: vi.fn(async (fn: any) => {
      const previous = queue;
      let release!: () => void;
      queue = new Promise<void>(resolve => {
        release = resolve;
      });
      await previous;
      const snapshot = structuredClone(records);
      try {
        return await fn(database);
      } catch (error) {
        records = snapshot;
        throw error;
      } finally {
        release();
      }
    }),
  };
  mocks.getDb.mockResolvedValue(database);
});

describe("tester-safe invitation provisioning and reads", () => {
  it("stores only the existing 25 SHA-256 hash constants in current source", () => {
    const hashes = (beta as any).BETA_CODE_HASHES;
    expect(hashes).toHaveLength(25);
    expect(new Set(hashes).size).toBe(25);
    expect(hashes.every((value: string) => /^[a-f0-9]{64}$/.test(value))).toBe(
      true
    );
    expect((beta as any).BETA_CODES).toBeUndefined();
  });
  it("never provisions from public phase reads or invitation validation", async () => {
    expect(await beta.getPhase()).toBe("beta");
    expect(await beta.validateUnusedBetaCode("TEST-INVITE-A")).toBe(true);
    expect(database.insert).not.toHaveBeenCalled();
    expect(database.update).not.toHaveBeenCalled();
  });
  it("rejects an invite with a usedAt timestamp even if usedBy is null", async () => {
    records.betaInvites[0].usedAt = new Date();
    await expect(beta.validateUnusedBetaCode("TEST-INVITE-A")).rejects.toThrow(
      "BETA_CODE_INVALID_OR_USED"
    );
  });
  it("explicit provisioning preserves consumed invitation bindings", async () => {
    records.betaInvites[0].usedBy = 1;
    records.betaInvites[0].usedAt = new Date();
    await beta.ensureBetaInvites();
    expect(database.insert).toHaveBeenCalledTimes(25);
    expect(records.betaInvites[0]).toMatchObject({
      usedBy: 1,
      usedAt: expect.any(Date),
    });
    expect(database.update).not.toHaveBeenCalled();
  });
  it("requires complete matching account and invitation binding when validating a returning code", async () => {
    records.betaInvites[0].usedBy = 1;
    await expect(
      beta.validateBetaCodeForUser(1, "TEST-INVITE-A")
    ).rejects.toThrow("BETA_CODE_INVALID_OR_USED");
    records.betaInvites[0].usedAt = new Date();
    await expect(
      beta.validateBetaCodeForUser(1, "TEST-INVITE-A")
    ).rejects.toThrow("BETA_CODE_INVALID_OR_USED");
    records.users[0].betaInviteId = 10;
    expect(await beta.validateBetaCodeForUser(1, "TEST-INVITE-A")).toBe(true);
    expect(database.insert).not.toHaveBeenCalled();
  });
});

describe("atomic one-account/one-invite redemption", () => {
  it("locks both account and invitation and claims only once", async () => {
    await beta.redeemBetaCode(1, "TEST-INVITE-A");
    expect(locks).toEqual(
      expect.arrayContaining(["users:update", "betaInvites:update"])
    );
    expect(records.betaInvites[0]).toMatchObject({
      usedBy: 1,
      usedAt: expect.any(Date),
    });
    expect(records.users[0]).toMatchObject({
      betaInviteId: 10,
      premium: true,
      planTier: "supernova",
      aiCredits: 300,
    });
    expect(database.insert).not.toHaveBeenCalled();
  });
  it("does not grant a beta entitlement if public phase commits before the redemption transaction", async () => {
    const transaction = database.transaction.getMockImplementation();
    database.transaction.mockImplementationOnce(async (fn: any) => {
      records.platformSettings[0].value = "public";
      return transaction(fn);
    });
    await expect(beta.redeemBetaCode(1, "TEST-INVITE-A")).rejects.toThrow(
      "BETA_CLOSED"
    );
    expect(records.betaInvites[0].usedBy).toBeNull();
    expect(records.users[0].premium).toBe(false);
  });
  it("does not refresh credits or expiration when the same account returns with its code", async () => {
    Object.assign(records.users[0], {
      betaInviteId: 10,
      betaAccessUntil: until,
      aiCredits: 3,
      aiCreditsResetAt: until,
      premium: true,
      planTier: "supernova",
    });
    Object.assign(records.betaInvites[0], { usedBy: 1, usedAt: new Date() });
    await expect(
      beta.redeemBetaCode(1, "TEST-INVITE-A")
    ).resolves.toMatchObject({ until });
    expect(records.users[0]).toMatchObject({
      aiCredits: 3,
      aiCreditsResetAt: until,
      betaAccessUntil: until,
    });
    expect(database.update).not.toHaveBeenCalled();
  });
  it("does not replace an account's consumed invite with a fresh invite", async () => {
    records.users[0].betaInviteId = 10;
    Object.assign(records.betaInvites[0], { usedBy: 1, usedAt: new Date() });
    await expect(beta.redeemBetaCode(1, "TEST-INVITE-B")).rejects.toThrow(
      "BETA_CODE_INVALID_OR_USED"
    );
    expect(records.betaInvites[1].usedBy).toBeNull();
    expect(records.users[0].betaInviteId).toBe(10);
  });
  it("permits only one of two concurrent accounts to redeem the same invite", async () => {
    const results = await Promise.allSettled([
      beta.redeemBetaCode(1, "TEST-INVITE-A"),
      beta.redeemBetaCode(2, "TEST-INVITE-A"),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(records.users.filter(user => user.betaInviteId === 10)).toHaveLength(
      1
    );
  });
  it("permits only one binding for two concurrent invitations to one account", async () => {
    const results = await Promise.allSettled([
      beta.redeemBetaCode(1, "TEST-INVITE-A"),
      beta.redeemBetaCode(1, "TEST-INVITE-B"),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(
      records.betaInvites.filter(invite => invite.usedBy === 1)
    ).toHaveLength(1);
  });
  it("does not claim timestamp-only consumed rows", async () => {
    records.betaInvites[0].usedAt = new Date();
    await expect(beta.redeemBetaCode(1, "TEST-INVITE-A")).rejects.toThrow(
      "BETA_CODE_INVALID_OR_USED"
    );
  });
  it("preserves a paid subscription and credit balance when binding a beta invite", async () => {
    Object.assign(records.users[0], {
      stripeSubscriptionId: "fixture-paid",
      premium: true,
      planTier: "nebula",
      aiCredits: 19,
      aiCreditsResetAt: until,
    });
    await beta.redeemBetaCode(1, "TEST-INVITE-A");
    expect(records.users[0]).toMatchObject({
      stripeSubscriptionId: "fixture-paid",
      premium: true,
      planTier: "nebula",
      aiCredits: 19,
      aiCreditsResetAt: until,
      betaInviteId: 10,
    });
  });
  it("does not create beta entitlements for a retired or unverified account", async () => {
    records.users[0].passwordHash = null;
    await expect(beta.redeemBetaCode(1, "TEST-INVITE-A")).rejects.toThrow();
    expect(records.betaInvites[0].usedBy).toBeNull();
  });
});

describe("owner code and future phase migration safety", () => {
  it("uses configured owner code and exposes a bounded peer-IP throttle", () => {
    vi.stubEnv("OWNER_ACCESS_CODE", "fixture-owner-code");
    try {
      expect(beta.isOwnerCode("fixture-owner-code")).toBe(true);
      expect(beta.isOwnerCode("wrong-code")).toBe(false);
      const request = {
        socket: { remoteAddress: `fixture-owner-${Date.now()}` },
        ip: "spoofed",
        headers: { "x-forwarded-for": "spoofed" },
      } as any;
      const enforce = (beta as any).enforceOwnerThrottle;
      expect(enforce).toBeTypeOf("function");
      for (let i = 0; i < 12; i++) enforce(request);
      expect(() => enforce(request)).toThrow("AUTH_RATE_LIMITED");
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("public phase transition preserves paid accounts and revokes only temporary beta benefits", async () => {
    Object.assign(records.users[0], {
      betaInviteId: 10,
      premium: true,
      planTier: "supernova",
      aiCredits: 21,
      betaAccessUntil: until,
    });
    Object.assign(records.users[1], {
      betaInviteId: 11,
      stripeSubscriptionId: "fixture-subscription",
      premium: true,
      planTier: "nebula",
      aiCredits: 19,
      aiCreditsResetAt: until,
      betaAccessUntil: until,
    });
    await beta.setPhase("public");
    expect(records.users[0]).toMatchObject({
      betaInviteId: 10,
      premium: false,
      planTier: "free",
      aiCredits: 0,
    });
    expect(records.users[1]).toMatchObject({
      betaInviteId: 11,
      stripeSubscriptionId: "fixture-subscription",
      premium: true,
      planTier: "nebula",
      aiCredits: 19,
      aiCreditsResetAt: until,
    });
    expect(records.users).toHaveLength(2);
  });
});
