import * as nextHeaders from "next/headers";
import * as nextNavigation from "next/navigation";
import {
  type ResolvedHostDomainZone,
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";

export async function readServerRequestHostSafe(): Promise<string | null> {
  try {
    const headersFn = (
      nextHeaders as unknown as {
        headers?: () => Promise<Headers> | Headers;
      }
    ).headers;
    if (typeof headersFn !== "function") {
      return null;
    }
    const store = await headersFn();
    if (!store || typeof store.get !== "function") {
      return null;
    }
    return readTrustedHostFromHeaders(store);
  } catch {
    return null;
  }
}

export async function getServerDomainZone(): Promise<ResolvedHostDomainZone> {
  const host = await readServerRequestHostSafe();
  return resolveHostDomainZone({
    host,
    baseDomain: process.env.BASE_DOMAIN,
    superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
  });
}

export function triggerServerNotFound(): never {
  const notFoundFn = (
    nextNavigation as unknown as { notFound?: () => never }
  ).notFound;
  if (typeof notFoundFn === "function") {
    return notFoundFn();
  }
  const err = new Error("NEXT_NOT_FOUND") as Error & { digest?: string };
  err.digest = "NEXT_HTTP_ERROR_FALLBACK;404";
  throw err;
}
