import { createHash, randomBytes } from "node:crypto";
import { Prisma, PrismaClient, UserRole } from "@prisma/client";

export interface AuthenticatedUser {
  id: string;
  tenantId: string | null;
  role: UserRole;
  fullName: string;
  phone: string | null;
  mustChangePassword: boolean;
}

export interface AuthenticatedSession {
  sessionId: string;
  user: AuthenticatedUser;
  expiresAt: Date;
}

export const SESSION_TTL_DAYS = 30;
export const MAX_STUDENT_SESSIONS = 2;

const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

export function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export interface CreateSessionParams {
  userId: string;
  tenantId: string | null;
  role: UserRole;
  userAgent?: string;
  deviceLabel?: string;
  ipAddress?: string;
  now?: Date;
}

export async function createSessionInTx(
  tx: Prisma.TransactionClient,
  params: CreateSessionParams
): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  const now = params.now ?? new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await tx.session.deleteMany({
    where: {
      userId: params.userId,
      expiresAt: { lte: now },
    },
  });

  if (params.role === UserRole.STUDENT) {
    const remaining = await tx.session.findMany({
      where: { userId: params.userId },
      orderBy: [{ lastActiveAt: "desc" }, { createdAt: "desc" }],
      select: { id: true },
    });

    if (remaining.length >= MAX_STUDENT_SESSIONS) {
      const idsToEvict = remaining
        .slice(MAX_STUDENT_SESSIONS - 1)
        .map((session) => session.id);

      await tx.session.deleteMany({
        where: { id: { in: idsToEvict } },
      });
    }
  }

  await tx.session.create({
    data: {
      userId: params.userId,
      tenantId: params.tenantId,
      tokenHash,
      userAgent: params.userAgent,
      deviceLabel: params.deviceLabel,
      ipAddress: params.ipAddress,
      lastActiveAt: now,
      createdAt: now,
      expiresAt,
    },
  });

  return { rawToken, expiresAt };
}

export async function createSession(
  db: PrismaClient,
  params: CreateSessionParams
): Promise<{ rawToken: string; expiresAt: Date }> {
  const now = params.now ?? new Date();
  const result = await db.$transaction((tx) =>
    createSessionInTx(tx, { ...params, now })
  );

  // Probabilistic global cleanup of expired sessions (~5% of logins)
  if (Math.random() < 0.05) {
    void db.session
      .deleteMany({ where: { expiresAt: { lt: now } } })
      .catch(() => {});
  }

  return result;
}

export async function validateSessionToken(
  db: PrismaClient,
  rawToken: string,
  options: {
    expectedTenantId: string | null;
    now?: Date;
  }
): Promise<AuthenticatedSession | null> {
  if (!rawToken) {
    return null;
  }

  const { expectedTenantId } = options;
  if (expectedTenantId === "") {
    return null;
  }

  const checkNow = options.now ?? new Date();
  const tokenHash = hashSessionToken(rawToken);

  const rows = await db.$queryRaw<
    Array<{
      sessionId: string;
      tenantId: string | null;
      lastActiveAt: Date;
      expiresAt: Date;
      tenantIsActive: boolean | null;
      userId: string;
      userTenantId: string | null;
      userRole: UserRole;
      userFullName: string;
      userPhone: string | null;
      userMustChangePassword: boolean;
      userIsActive: boolean;
    }>
  >`
    SELECT
      s.id AS "sessionId",
      s."tenantId" AS "tenantId",
      s."lastActiveAt" AS "lastActiveAt",
      s."expiresAt" AS "expiresAt",
      t."isActive" AS "tenantIsActive",
      u.id AS "userId",
      u."tenantId" AS "userTenantId",
      u.role AS "userRole",
      u."fullName" AS "userFullName",
      u.phone AS "userPhone",
      u."mustChangePassword" AS "userMustChangePassword",
      u."isActive" AS "userIsActive"
    FROM "Session" s
    INNER JOIN "User" u ON u.id = s."userId"
    LEFT JOIN "Tenant" t ON t.id = s."tenantId"
    WHERE s."tokenHash" = ${tokenHash}
    LIMIT 1
  `;

  const session = rows[0];
  if (!session || session.expiresAt <= checkNow || !session.userIsActive) {
    return null;
  }

  if (expectedTenantId === null) {
    if (
      session.userRole !== UserRole.SUPER_ADMIN ||
      session.userTenantId !== null ||
      session.tenantId !== null
    ) {
      return null;
    }
  } else {
    if (
      session.userRole === UserRole.SUPER_ADMIN ||
      session.tenantId !== expectedTenantId ||
      session.userTenantId !== expectedTenantId ||
      session.tenantIsActive !== true
    ) {
      return null;
    }
  }

  if (checkNow.getTime() - session.lastActiveAt.getTime() >= 60_000) {
    const updated = await db.session.updateMany({
      where: {
        id: session.sessionId,
        expiresAt: { gt: checkNow },
      },
      data: { lastActiveAt: checkNow },
    });
    if (updated.count === 0) {
      return null;
    }
  }

  return {
    sessionId: session.sessionId,
    expiresAt: session.expiresAt,
    user: {
      id: session.userId,
      tenantId: session.userTenantId,
      role: session.userRole,
      fullName: session.userFullName,
      phone: session.userPhone,
      mustChangePassword: session.userMustChangePassword,
    },
  };
}

export async function revokeSession(
  db: PrismaClient,
  rawToken: string
): Promise<void> {
  if (!rawToken) {
    return;
  }

  await db.session.deleteMany({
    where: { tokenHash: hashSessionToken(rawToken) },
  });
}
