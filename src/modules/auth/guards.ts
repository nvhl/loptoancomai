import { UserRole } from "@prisma/client";
import type { AuthenticatedUser } from "@/modules/auth/session";

const PUBLIC_AUTH_PATHS = new Set(["/login", "/register"]);
const PROTECTED_ONBOARDING_PATHS = new Set([
  "/change-password",
  "/complete-profile",
]);
const DISALLOWED_NEXT_PATHS = new Set([
  "/login",
  "/register",
  "/complete-profile",
  "/change-password",
]);
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;
const JOIN_CODE_PATTERN = /^[A-Z0-9_-]{1,32}$/;

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function sanitizeNextPath(
  rawNext: string | null | undefined,
  options?: { allowAuthPaths?: boolean }
): string | null {
  if (typeof rawNext !== "string") {
    return null;
  }

  const trimmed = rawNext.trim();
  if (
    !trimmed ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    CONTROL_CHAR_REGEX.test(trimmed)
  ) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "http://placeholder.local");
  } catch {
    return null;
  }

  if (parsed.origin !== "http://placeholder.local") {
    return null;
  }

  if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) {
    return null;
  }

  const normalizedPath =
    parsed.pathname.length > 1
      ? parsed.pathname.replace(/\/+$/, "")
      : parsed.pathname;

  if (!options?.allowAuthPaths) {
    if (
      DISALLOWED_NEXT_PATHS.has(normalizedPath) ||
      matchesPrefix(normalizedPath, "/api/auth")
    ) {
      return null;
    }
  }

  const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  if (normalized.startsWith("//")) {
    return null;
  }

  try {
    if (
      new URL(normalized, "http://placeholder.local").origin !==
      "http://placeholder.local"
    ) {
      return null;
    }
  } catch {
    return null;
  }

  return normalized;
}

export function sanitizeJoinCode(
  raw: string | null | undefined
): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  return JOIN_CODE_PATTERN.test(normalized) ? normalized : null;
}

export function buildAuthPageHref(
  pathname: string,
  params: {
    mode?: string | null;
    next?: string | null;
    joinCode?: string | null;
  }
): string {
  const sp = new URLSearchParams();
  if (params.mode) {
    sp.set("mode", params.mode);
  }
  if (params.joinCode) {
    sp.set("joinCode", params.joinCode);
  }
  if (params.next) {
    sp.set("next", params.next);
  }
  const qs = sp.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

function isNextPathAllowedForRole(role: UserRole, nextPath: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(nextPath, "http://placeholder.local").pathname;
  } catch {
    return false;
  }

  if (role === UserRole.SUPER_ADMIN) {
    return matchesPrefix(pathname, "/super-admin");
  }
  if (role === UserRole.STUDENT) {
    return (
      !matchesPrefix(pathname, "/admin") &&
      !matchesPrefix(pathname, "/super-admin")
    );
  }
  if (role === UserRole.TEACHER) {
    return (
      !matchesPrefix(pathname, "/student") &&
      !matchesPrefix(pathname, "/super-admin")
    );
  }
  return (
    !matchesPrefix(pathname, "/admin") &&
    !matchesPrefix(pathname, "/super-admin")
  );
}

export function resolvePostAuthRedirect(
  user: AuthenticatedUser,
  nextPath?: string | null,
  options?: { cleanSuperAdminUrls?: boolean }
): string {
  const safeNext = sanitizeNextPath(nextPath);
  const compatibleNext =
    safeNext && isNextPathAllowedForRole(user.role, safeNext) ? safeNext : null;

  if (user.mustChangePassword === true) {
    return buildAuthPageHref("/change-password", {
      mode:
        user.role === UserRole.SUPER_ADMIN && !options?.cleanSuperAdminUrls
          ? "super-admin"
          : null,
      next: compatibleNext,
    });
  }

  if (user.phone === null) {
    return buildAuthPageHref("/complete-profile", {
      next: compatibleNext,
    });
  }

  return compatibleNext ?? getDefaultHome(user.role);
}

export function getDefaultHome(role: UserRole): string {
  if (role === UserRole.SUPER_ADMIN) {
    return "/super-admin";
  }
  return role === UserRole.TEACHER ? "/admin" : "/student";
}

export function resolveAccessRedirect(params: {
  user: AuthenticatedUser | null;
  pathname: string;
}): string | null {
  const { user, pathname } = params;

  if (!user) {
    if (matchesPrefix(pathname, "/super-admin")) {
      return "/login?mode=super-admin";
    }
    if (
      matchesPrefix(pathname, "/admin") ||
      matchesPrefix(pathname, "/student") ||
      PROTECTED_ONBOARDING_PATHS.has(pathname)
    ) {
      return "/login";
    }
    return null;
  }

  if (user.mustChangePassword === true) {
    if (pathname === "/change-password") {
      return null;
    }
    return user.role === UserRole.SUPER_ADMIN
      ? "/change-password?mode=super-admin"
      : "/change-password";
  }

  if (user.phone === null) {
    return pathname === "/complete-profile" ? null : "/complete-profile";
  }

  if (user.role === UserRole.SUPER_ADMIN) {
    if (
      PUBLIC_AUTH_PATHS.has(pathname) ||
      pathname === "/complete-profile" ||
      matchesPrefix(pathname, "/admin") ||
      matchesPrefix(pathname, "/student")
    ) {
      return "/super-admin";
    }
    return null;
  }

  if (
    matchesPrefix(pathname, "/super-admin") ||
    PUBLIC_AUTH_PATHS.has(pathname) ||
    pathname === "/complete-profile"
  ) {
    return getDefaultHome(user.role);
  }

  if (matchesPrefix(pathname, "/admin") && user.role !== UserRole.TEACHER) {
    return "/student";
  }

  if (matchesPrefix(pathname, "/student") && user.role !== UserRole.STUDENT) {
    return getDefaultHome(user.role);
  }

  return null;
}
