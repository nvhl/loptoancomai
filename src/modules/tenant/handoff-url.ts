export interface BuildZaloExternalHandoffUrlOptions {
  tenantSlug?: string | null;
  isCookieTenant?: boolean;
}

/**
 * Rewrites an in-app Zalo WebView URL for external Safari/Chrome handoff.
 * Cookie-mode (`wdh_tenant`) tenants lose their tenant cookie when opened in
 * an external browser, so we route through `/t/<slug>?next=...` to re-set the
 * cookie before landing on the target path. Subdomain and custom-domain tenants
 * preserve their URL as-is.
 */
export function buildZaloExternalHandoffUrl(
  currentHref: string,
  options?: BuildZaloExternalHandoffUrlOptions
): string {
  if (!currentHref || !options?.isCookieTenant) {
    return currentHref;
  }

  const slug = options.tenantSlug?.trim().toLowerCase();
  if (!slug) {
    return currentHref;
  }

  if (currentHref.startsWith("/") && !currentHref.startsWith("//")) {
    try {
      const parsed = new URL(currentHref, "http://placeholder.local");
      const normalizedPathname = parsed.pathname.toLowerCase();
      if (
        normalizedPathname === `/t/${slug}` ||
        normalizedPathname.startsWith(`/t/${slug}/`)
      ) {
        return currentHref;
      }
      const nextTarget = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      return `/t/${encodeURIComponent(slug)}?next=${encodeURIComponent(nextTarget)}`;
    } catch {
      return currentHref;
    }
  }

  try {
    const parsed = new URL(currentHref);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return currentHref;
    }
    const normalizedPathname = parsed.pathname.toLowerCase();
    if (
      normalizedPathname === `/t/${slug}` ||
      normalizedPathname.startsWith(`/t/${slug}/`)
    ) {
      return currentHref;
    }
    const nextTarget = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return `${parsed.origin}/t/${encodeURIComponent(slug)}?next=${encodeURIComponent(nextTarget)}`;
  } catch {
    return currentHref;
  }
}
