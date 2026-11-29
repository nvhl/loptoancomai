import { describe, it, expect } from "vitest";
import { UserRole } from "@prisma/client";
import type { AuthenticatedUser } from "@/modules/auth/session";
import { resolveAccessRedirect } from "@/modules/auth/guards";

function makeUser(overrides?: Partial<AuthenticatedUser>): AuthenticatedUser {
  const role = overrides?.role ?? UserRole.STUDENT;
  return {
    id: "user-1",
    tenantId: role === UserRole.SUPER_ADMIN ? null : "tenant-1",
    role,
    fullName: "Nguyễn Văn A",
    phone: "0912345678",
    mustChangePassword: false,
    ...overrides,
  };
}

describe("auth route guards (multi-tenant & SUPER_ADMIN)", () => {
  it("redirects unauthenticated users from protected app, super-admin, and onboarding routes", () => {
    expect(resolveAccessRedirect({ user: null, pathname: "/student" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/student/classes" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/admin" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/admin/courses" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/change-password" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/complete-profile" })).toBe("/login");
    expect(resolveAccessRedirect({ user: null, pathname: "/super-admin" })).toBe(
      "/login?mode=super-admin"
    );
    expect(
      resolveAccessRedirect({ user: null, pathname: "/super-admin/tenants" })
    ).toBe("/login?mode=super-admin");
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

    const superAdmin = makeUser({
      role: UserRole.SUPER_ADMIN,
      tenantId: null,
      mustChangePassword: true,
    });
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/super-admin" })).toBe(
      "/change-password?mode=super-admin"
    );
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/login" })).toBe(
      "/change-password?mode=super-admin"
    );
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/admin" })).toBe(
      "/change-password?mode=super-admin"
    );
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/student" })).toBe(
      "/change-password?mode=super-admin"
    );
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/change-password" })).toBeNull();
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
    const student = makeUser({
      role: UserRole.STUDENT,
      phone: "0912345678",
      mustChangePassword: false,
    });

    expect(resolveAccessRedirect({ user: student, pathname: "/admin/courses" })).toBe("/student");
    expect(resolveAccessRedirect({ user: student, pathname: "/super-admin" })).toBe("/student");
    expect(resolveAccessRedirect({ user: student, pathname: "/super-admin/tenants" })).toBe(
      "/student"
    );
    expect(resolveAccessRedirect({ user: student, pathname: "/login" })).toBe("/student");
    expect(resolveAccessRedirect({ user: student, pathname: "/register" })).toBe("/student");
    expect(resolveAccessRedirect({ user: student, pathname: "/complete-profile" })).toBe("/student");
    expect(resolveAccessRedirect({ user: student, pathname: "/student" })).toBeNull();
    expect(resolveAccessRedirect({ user: student, pathname: "/change-password" })).toBeNull();
  });

  it("enforces role and onboarding completion redirects for completed TEACHER", () => {
    const teacher = makeUser({
      role: UserRole.TEACHER,
      phone: "0901234567",
      mustChangePassword: false,
    });

    expect(resolveAccessRedirect({ user: teacher, pathname: "/admin" })).toBeNull();
    expect(resolveAccessRedirect({ user: teacher, pathname: "/admin/courses" })).toBeNull();
    expect(resolveAccessRedirect({ user: teacher, pathname: "/super-admin" })).toBe("/admin");
    expect(resolveAccessRedirect({ user: teacher, pathname: "/super-admin/tenants" })).toBe(
      "/admin"
    );
    expect(resolveAccessRedirect({ user: teacher, pathname: "/login" })).toBe("/admin");
    expect(resolveAccessRedirect({ user: teacher, pathname: "/register" })).toBe("/admin");
    expect(resolveAccessRedirect({ user: teacher, pathname: "/complete-profile" })).toBe("/admin");
    expect(resolveAccessRedirect({ user: teacher, pathname: "/student" })).toBeNull();
  });

  it("isolates completed SUPER_ADMIN to /super-admin and blocks /admin and /student", () => {
    const superAdmin = makeUser({
      role: UserRole.SUPER_ADMIN,
      tenantId: null,
      phone: "0900000001",
      mustChangePassword: false,
    });

    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/super-admin" })).toBeNull();
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/super-admin/tenants" })).toBeNull();
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/change-password" })).toBeNull();
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/" })).toBeNull();

    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/login" })).toBe("/super-admin");
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/register" })).toBe("/super-admin");
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/complete-profile" })).toBe(
      "/super-admin"
    );
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/admin" })).toBe("/super-admin");
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/admin/courses" })).toBe(
      "/super-admin"
    );
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/student" })).toBe("/super-admin");
    expect(resolveAccessRedirect({ user: superAdmin, pathname: "/student/classes" })).toBe(
      "/super-admin"
    );
  });
});
