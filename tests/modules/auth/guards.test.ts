import { describe, it, expect } from "vitest";
import { UserRole } from "@prisma/client";
import type { AuthenticatedUser } from "@/modules/auth/session";
import { resolveAccessRedirect } from "@/modules/auth/guards";

function makeUser(overrides?: Partial<AuthenticatedUser>): AuthenticatedUser {
  return {
    id: "user-1",
    role: UserRole.STUDENT,
    fullName: "Nguyễn Văn A",
    phone: "0912345678",
    mustChangePassword: false,
    ...overrides,
  };
}

describe("auth route guards (Review Focus #4)", () => {
  it("redirects unauthenticated users from protected app and onboarding routes to /login", () => {
    expect(resolveAccessRedirect({ user: null, pathname: "/student" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/student/classes" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/admin" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/admin/courses" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/change-password" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/complete-profile" })).toBe("/login");
  });

  it("allows unauthenticated users on /login, /register, and public paths", () => {
    expect(resolveAccessRedirect({ user: null, pathname: "/login" })).toBeNull();
    expect(resolveAccessRedirect({ user: null, pathname: "/register" })).toBeNull();
    expect(resolveAccessRedirect({ user: null, pathname: "/" })).toBeNull();
  });

  it("forces users with mustChangePassword: true to /change-password", () => {
    const user = makeUser({ mustChangePassword: true });

    expect(resolveAccessRedirect({ user, pathname: "/student" })).toBe("/change-password");
    expect(resolveAccessRedirect({ user, pathname: "/complete-profile" })).toBe("/change-password");
    expect(resolveAccessRedirect({ user, pathname: "/login" })).toBe("/change-password");
    expect(resolveAccessRedirect({ user, pathname: "/admin" })).toBe("/change-password");
    expect(resolveAccessRedirect({ user, pathname: "/change-password" })).toBeNull();
  });

  it("forces users with phone: null (and mustChangePassword: false) to /complete-profile", () => {
    const user = makeUser({ phone: null, mustChangePassword: false });

    expect(resolveAccessRedirect({ user, pathname: "/student" })).toBe("/complete-profile");
    expect(resolveAccessRedirect({ user, pathname: "/admin" })).toBe("/complete-profile");
    expect(resolveAccessRedirect({ user, pathname: "/login" })).toBe("/complete-profile");
    expect(resolveAccessRedirect({ user, pathname: "/complete-profile" })).toBeNull();
  });

  it("prioritizes mustChangePassword over phone: null when both are set", () => {
    const user = makeUser({ phone: null, mustChangePassword: true });

    expect(resolveAccessRedirect({ user, pathname: "/complete-profile" })).toBe("/change-password");
    expect(resolveAccessRedirect({ user, pathname: "/change-password" })).toBeNull();
  });

  it("enforces role and onboarding completion redirects for completed STUDENT", () => {
    const student = makeUser({ role: UserRole.STUDENT, phone: "0912345678", mustChangePassword: false });

    expect(resolveAccessRedirect({ user: student, pathname: "/admin/courses" })).toBe("/student");
    expect(resolveAccessRedirect({ user: student, pathname: "/login" })).toBe("/student");
    expect(resolveAccessRedirect({ user: student, pathname: "/register" })).toBe("/student");
    expect(resolveAccessRedirect({ user: student, pathname: "/complete-profile" })).toBe("/student");
    expect(resolveAccessRedirect({ user: student, pathname: "/student" })).toBeNull();
    expect(resolveAccessRedirect({ user: student, pathname: "/change-password" })).toBeNull();
  });

  it("enforces role and onboarding completion redirects for completed TEACHER", () => {
    const teacher = makeUser({ role: UserRole.TEACHER, phone: "0901234567", mustChangePassword: false });

    expect(resolveAccessRedirect({ user: teacher, pathname: "/admin" })).toBeNull();
    expect(resolveAccessRedirect({ user: teacher, pathname: "/admin/courses" })).toBeNull();
    expect(resolveAccessRedirect({ user: teacher, pathname: "/login" })).toBe("/admin");
    expect(resolveAccessRedirect({ user: teacher, pathname: "/register" })).toBe("/admin");
    expect(resolveAccessRedirect({ user: teacher, pathname: "/complete-profile" })).toBe("/admin");
    expect(resolveAccessRedirect({ user: teacher, pathname: "/student" })).toBeNull();
  });
});
