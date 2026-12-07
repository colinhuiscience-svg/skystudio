import type { Request } from "express";

// Exact known SKY origins, not suffix matches or values supplied by a request.
const SKY_PUBLISHED_ORIGINS = [
  "https://sky-studio.manus.space",
  "https://skystudio-iun3n3zb.manus.space",
];
const CURRENT_PREVIEW_ORIGIN =
  "https://8328-iy9ffl8hokrpnww4k85bm-6475fb5a.sg2.manus.computer";

function cleanOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !["https:", "http:"].includes(url.protocol)
    )
      return null;
    if (url.pathname !== "/") return null;
    const loopback =
      url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (
      url.protocol !== "https:" &&
      !(process.env.NODE_ENV === "development" && loopback)
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function trustedOrigins(): Set<string> {
  const configured = [
    process.env.SKY_PUBLIC_ORIGIN || "",
    ...(process.env.SKY_ALLOWED_ORIGINS || "").split(","),
  ];
  const origins = new Set(SKY_PUBLISHED_ORIGINS);
  for (const value of configured) {
    const origin = cleanOrigin(value.trim());
    if (origin) origins.add(origin);
  }
  if (process.env.NODE_ENV === "development") {
    origins.add(CURRENT_PREVIEW_ORIGIN);
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  return origins;
}

export function isTrustedOrigin(value: string): boolean {
  const origin = cleanOrigin(value);
  return Boolean(
    origin &&
      value.replace(/\/$/, "") === origin &&
      trustedOrigins().has(origin)
  );
}

export function resolveEmailOrigin(req: Request): string {
  if (process.env.SKY_PUBLIC_ORIGIN) {
    const origin = cleanOrigin(process.env.SKY_PUBLIC_ORIGIN.trim());
    if (!origin) throw new Error("EMAIL_ORIGIN_UNCONFIGURED");
    return origin;
  }
  const origin = req.headers.origin;
  if (typeof origin === "string" && isTrustedOrigin(origin))
    return new URL(origin).origin;
  // Host and X-Forwarded-Host are deliberately never used to create token links.
  throw new Error("EMAIL_ORIGIN_UNCONFIGURED");
}
