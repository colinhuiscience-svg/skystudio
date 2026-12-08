import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";
import { HttpError } from "@shared/_core/errors";
import { TRPCError } from "@trpc/server";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;

  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    // Only deliberate credential/admission denials mean anonymous. A failed
    // verification or auth-store lookup must not clear a valid client session.
    if (!(error instanceof HttpError && [401, 403].includes(error.statusCode))) {
      throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "AUTH_SERVICE_UNAVAILABLE" });
    }
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
  };
}
