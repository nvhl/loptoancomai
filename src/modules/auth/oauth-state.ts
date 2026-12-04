import { createHmac, timingSafeEqual } from "node:crypto";
import { sanitizeNextPath } from "@/modules/auth/guards";
import {
  extractSubdomainSlug,
  normalizeHostHeader,
  type ResolvedTenant,
} from "@/modules/tenant/resolve";

export const OAUTH_STATE_TTL_SECONDS = 600;
export const OAUTH_HANDOFF_TTL_SECONDS = 60;

export interface OAuthStatePayload {
  nonce: string;
  tenantId: string;
  returnOrigin: string;
  nextPath?: string;
  exp: number;
}

export interface OAuthHandoffPayload {
  nonce: string;
  tenantId: string;
  googleId: string;
  name: string;
  nextPath?: string;
  exp: number;
}

type SignedKind = "oauth_state" | "oauth_handoff";

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

function signToken(envelope: Record<string, unknown>, secret: string): string {
  if (!secret) {
    throw new Error("SESSION_SECRET is required to sign OAuth tokens.");
  }

  const encodedPayload = Buffer.from(JSON.stringify(envelope), "utf8").toString(
    "base64url"
  );
  const signature = createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");

  return `${encodedPayload}.${signature}`;
}

function verifyTokenEnvelope(
  token: string,
  secret: string,
  expectedKind: SignedKind,
  nowMs: number
): Record<string, unknown> | null {
  if (!token || !secret) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }

  const [encodedPayload, encodedSig] = parts;
  if (
    !encodedPayload ||
    !encodedSig ||
    !BASE64URL_PATTERN.test(encodedPayload) ||
    !BASE64URL_PATTERN.test(encodedSig)
  ) {
    return null;
  }

  const expectedSig = createHmac("sha256", secret)
    .update(encodedPayload)
    .digest();
  const actualSig = Buffer.from(encodedSig, "base64url");

  if (
    actualSig.length !== expectedSig.length ||
    !timingSafeEqual(actualSig, expectedSig)
  ) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    );
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object") {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (record.kind !== expectedKind) {
    return null;
  }

  if (typeof record.exp !== "number" || !Number.isFinite(record.exp)) {
    return null;
  }

  if (nowMs >= record.exp) {
    return null;
  }

  return record;
}

function resolveNowMs(options?: { nowMs?: number; now?: Date }): number {
  if (typeof options?.nowMs === "number") {
    return options.nowMs;
  }
  if (options?.now instanceof Date) {
    return options.now.getTime();
  }
  return Date.now();
}

export function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function signOAuthState(
  payload: {
    nonce: string;
    tenantId: string;
    returnOrigin: string;
    nextPath?: string | null;
    exp?: number;
  },
  secret: string,
  options?: { ttlSeconds?: number; nowMs?: number; now?: Date }
): string {
  const nowMs = resolveNowMs(options);
  const ttlMs = (options?.ttlSeconds ?? OAUTH_STATE_TTL_SECONDS) * 1000;
  const exp = payload.exp ?? nowMs + ttlMs;
  const safeNext = sanitizeNextPath(payload.nextPath);

  return signToken(
    {
      kind: "oauth_state" satisfies SignedKind,
      nonce: payload.nonce,
      tenantId: payload.tenantId,
      returnOrigin: payload.returnOrigin,
      ...(safeNext ? { nextPath: safeNext } : {}),
      exp,
    },
    secret
  );
}

export function verifyOAuthState(
  token: string,
  secret: string,
  options?: { nowMs?: number; now?: Date }
): OAuthStatePayload | null {
  const record = verifyTokenEnvelope(
    token,
    secret,
    "oauth_state",
    resolveNowMs(options)
  );
  if (!record) {
    return null;
  }

  if (
    typeof record.nonce !== "string" ||
    !record.nonce ||
    typeof record.tenantId !== "string" ||
    !record.tenantId ||
    typeof record.returnOrigin !== "string" ||
    !record.returnOrigin
  ) {
    return null;
  }

  const safeNext =
    typeof record.nextPath === "string"
      ? sanitizeNextPath(record.nextPath)
      : null;

  return {
    nonce: record.nonce,
    tenantId: record.tenantId,
    returnOrigin: record.returnOrigin,
    ...(safeNext ? { nextPath: safeNext } : {}),
    exp: record.exp as number,
  };
}

export function signOAuthHandoff(
  payload: {
    nonce: string;
    tenantId: string;
    googleId: string;
    name: string;
    nextPath?: string | null;
    exp?: number;
  },
  secret: string,
  options?: { ttlSeconds?: number; nowMs?: number; now?: Date }
): string {
  const nowMs = resolveNowMs(options);
  const ttlMs = (options?.ttlSeconds ?? OAUTH_HANDOFF_TTL_SECONDS) * 1000;
  const exp = payload.exp ?? nowMs + ttlMs;
  const safeNext = sanitizeNextPath(payload.nextPath);

  return signToken(
    {
      kind: "oauth_handoff" satisfies SignedKind,
      nonce: payload.nonce,
      tenantId: payload.tenantId,
      googleId: payload.googleId,
      name: payload.name,
      ...(safeNext ? { nextPath: safeNext } : {}),
      exp,
    },
    secret
  );
}

export function verifyOAuthHandoff(
  token: string,
  secret: string,
  options?: { nowMs?: number; now?: Date }
): OAuthHandoffPayload | null {
  const record = verifyTokenEnvelope(
    token,
    secret,
    "oauth_handoff",
    resolveNowMs(options)
  );
  if (!record) {
    return null;
  }

  if (
    typeof record.nonce !== "string" ||
    !record.nonce ||
    typeof record.tenantId !== "string" ||
    !record.tenantId ||
    typeof record.googleId !== "string" ||
    !record.googleId ||
    typeof record.name !== "string"
  ) {
    return null;
  }

  const safeNext =
    typeof record.nextPath === "string"
      ? sanitizeNextPath(record.nextPath)
      : null;

  return {
    nonce: record.nonce,
    tenantId: record.tenantId,
    googleId: record.googleId,
    name: record.name,
    ...(safeNext ? { nextPath: safeNext } : {}),
    exp: record.exp as number,
  };
}

export function isAllowedReturnOrigin(
  returnOrigin: string,
  tenant: Pick<ResolvedTenant, "slug" | "customDomain">,
  appUrl: string,
  baseDomain?: string
): boolean {
  let parsedReturn: URL;
  let parsedApp: URL;
  try {
    parsedReturn = new URL(returnOrigin);
    parsedApp = new URL(appUrl);
  } catch {
    return false;
  }

  if (parsedReturn.origin !== returnOrigin) {
    return false;
  }

  if (
    parsedReturn.protocol !== "http:" &&
    parsedReturn.protocol !== "https:"
  ) {
    return false;
  }

  if (parsedReturn.origin === parsedApp.origin) {
    return true;
  }

  if (
    parsedApp.protocol === "https:" &&
    parsedReturn.protocol !== "https:"
  ) {
    return false;
  }

  const normalizedReturnHost = normalizeHostHeader(parsedReturn.host);
  if (!normalizedReturnHost) {
    return false;
  }

  const normalizedCustomDomain = normalizeHostHeader(tenant.customDomain);
  if (normalizedCustomDomain && normalizedReturnHost === normalizedCustomDomain) {
    return true;
  }

  const isLocalhostSubdomain =
    parsedReturn.hostname === "localhost" ||
    parsedReturn.hostname.endsWith(".localhost");
  const isLocalAppHost =
    parsedApp.hostname === "localhost" ||
    parsedApp.hostname === "127.0.0.1" ||
    parsedApp.hostname === "[::1]";

  if (
    isLocalhostSubdomain &&
    process.env.NODE_ENV === "production" &&
    !isLocalAppHost
  ) {
    return false;
  }

  const subSlug = extractSubdomainSlug(parsedReturn.host, baseDomain);
  return subSlug !== null && subSlug === tenant.slug;
}

export function resolveSafeErrorOrigin(
  origin: string,
  tenant: Pick<ResolvedTenant, "slug" | "customDomain"> | null,
  appUrl: string,
  baseDomain?: string
): string {
  let safeAppUrl: string;
  try {
    safeAppUrl = new URL(appUrl).origin;
  } catch {
    return appUrl;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return safeAppUrl;
  }

  if (parsedOrigin.origin === safeAppUrl && parsedOrigin.origin === origin) {
    return safeAppUrl;
  }

  if (
    tenant !== null &&
    isAllowedReturnOrigin(origin, tenant, safeAppUrl, baseDomain)
  ) {
    return origin;
  }

  return safeAppUrl;
}
