import { UserRole } from "@prisma/client";
import type { AuthenticatedUser } from "@/modules/auth/session";

const PUBLIC_AUTH_PATHS = new Set(["/login", "/register"]);
const PROTECTED_ONBOARDING_PATHS = new Set([
  "/change-password",
  "/complete-profile",
]);

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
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

  return null;
}
