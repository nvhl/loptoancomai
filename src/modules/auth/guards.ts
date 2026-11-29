import { UserRole } from "@prisma/client";
import type { AuthenticatedUser } from "@/modules/auth/session";

const PUBLIC_AUTH_PATHS = new Set(["/login", "/register"]);
const PROTECTED_ONBOARDING_PATHS = new Set([
  "/change-password",
  "/complete-profile",
]);

function isProtectedPath(pathname: string): boolean {
  return (
    pathname.startsWith("/admin") ||
    pathname.startsWith("/student") ||
    PROTECTED_ONBOARDING_PATHS.has(pathname)
  );
}

function getDefaultHome(role: UserRole): string {
  return role === UserRole.TEACHER ? "/admin" : "/student";
}

export function resolveAccessRedirect(params: {
  user: AuthenticatedUser | null;
  pathname: string;
}): string | null {
  const { user, pathname } = params;

  if (!user) {
    return isProtectedPath(pathname) ? "/login" : null;
  }

  if (user.mustChangePassword === true) {
    return pathname === "/change-password" ? null : "/change-password";
  }

  if (user.phone === null) {
    return pathname === "/complete-profile" ? null : "/complete-profile";
  }

  if (PUBLIC_AUTH_PATHS.has(pathname) || pathname === "/complete-profile") {
    return getDefaultHome(user.role);
  }

  if (pathname.startsWith("/admin") && user.role !== UserRole.TEACHER) {
    return "/student";
  }

  return null;
}
