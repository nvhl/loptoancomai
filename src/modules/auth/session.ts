import { createHash, randomBytes } from "node:crypto";
import { PrismaClient, UserRole } from "@prisma/client";

export interface AuthenticatedUser {
  id: string;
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

export async function createSession(
  db: PrismaClient,
  params: {
    userId: string;
    role: UserRole;
    userAgent?: string;
    deviceLabel?: string;
    ipAddress?: string;
    now?: Date;
  }
): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(rawToken);
  const now = params.now ?? new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await db.$transaction(async (tx) => {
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
        tokenHash,
        userAgent: params.userAgent,
        deviceLabel: params.deviceLabel,
        ipAddress: params.ipAddress,
        lastActiveAt: now,
        createdAt: now,
        expiresAt,
      },
    });
  });

  return { rawToken, expiresAt };
}

export async function validateSessionToken(
  db: PrismaClient,
  rawToken: string,
  now?: Date
): Promise<AuthenticatedSession | null> {
  if (!rawToken) {
    return null;
  }

  const checkNow = now ?? new Date();
  const tokenHash = hashSessionToken(rawToken);

  const session = await db.session.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      expiresAt: true,
      user: {
        select: {
          id: true,
          role: true,
          fullName: true,
          phone: true,
          mustChangePassword: true,
          isActive: true,
        },
      },
    },
  });

  if (!session || session.expiresAt <= checkNow || !session.user.isActive) {
    return null;
  }

  await db.session.update({
    where: { id: session.id },
    data: { lastActiveAt: checkNow },
  });

  return {
    sessionId: session.id,
    expiresAt: session.expiresAt,
    user: {
      id: session.user.id,
      role: session.user.role,
      fullName: session.user.fullName,
      phone: session.user.phone,
      mustChangePassword: session.user.mustChangePassword,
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
