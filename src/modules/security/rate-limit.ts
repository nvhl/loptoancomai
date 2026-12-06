import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export function hashIdentifier(raw: string): string {
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

export function extractClientIpFromRequest(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

/**
 * PostgreSQL-backed fixed-window rate limiter (no Redis required).
 * Uses atomic `INSERT ... ON CONFLICT DO UPDATE` on `PublicRateLimitBucket`.
 */
export async function consumePublicRateLimit(
  database: PrismaClient,
  input: {
    scope: string;
    tenantId: string;
    identifier: string;
    limit: number;
    windowSeconds: number;
    now?: Date;
  }
): Promise<RateLimitResult> {
  const now = input.now ?? new Date();
  const windowMs = Math.max(1, input.windowSeconds) * 1000;
  const windowIndex = Math.floor(now.getTime() / windowMs);
  const windowEndMs = (windowIndex + 1) * windowMs;
  const expiresAt = new Date(windowEndMs + 60_000);
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((windowEndMs - now.getTime()) / 1000)
  );

  const key = hashIdentifier(
    `${input.scope}:${input.tenantId}:${input.identifier}:${windowIndex}`
  );

  const rows = await database.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "PublicRateLimitBucket" ("key", "count", "expiresAt")
    VALUES (${key}, 1, ${expiresAt})
    ON CONFLICT ("key")
    DO UPDATE SET "count" = "PublicRateLimitBucket"."count" + 1
    RETURNING "count"
  `;

  const count = Number(rows[0]?.count ?? 1);

  // Probabilistic cleanup of expired buckets (~5% of calls)
  if (Math.random() < 0.05) {
    void database.publicRateLimitBucket
      .deleteMany({ where: { expiresAt: { lt: now } } })
      .catch(() => {});
  }

  return {
    allowed: count <= input.limit,
    count,
    limit: input.limit,
    remaining: Math.max(0, input.limit - count),
    retryAfterSeconds,
  };
}
