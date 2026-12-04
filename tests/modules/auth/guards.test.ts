import { describe, it, expect } from "vitest";
import { UserRole } from "@prisma/client";
import type { AuthenticatedUser } from "@/modules/auth/session";
import {
  buildAuthPageHref,
  resolveAccessRedirect,
  resolvePostAuthRedirect,
  sanitizeJoinCode,
  sanitizeNextPath,
} from "@/modules/auth/guards";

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
    expect(resolveAccessRedirect({ user: teacher, pathname: "/student" })).toBe("/admin");
    expect(resolveAccessRedirect({ user: teacher, pathname: "/student/tuition" })).toBe("/admin");
    expect(resolveAccessRedirect({ user: teacher, pathname: "/student/classes" })).toBe("/admin");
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

  describe("sanitizeNextPath, sanitizeJoinCode, buildAuthPageHref & resolvePostAuthRedirect", () => {
    it("sanitizes relative next paths and rejects open redirects, backslashes, control chars, and auth loops", () => {
      expect(sanitizeNextPath("/student/exams/e1?classGroupId=cg1#part1")).toBe(
        "/student/exams/e1?classGroupId=cg1#part1"
      );
      expect(sanitizeNextPath("  /admin/courses  ")).toBe("/admin/courses");

      expect(sanitizeNextPath(null)).toBeNull();
      expect(sanitizeNextPath("")).toBeNull();
      expect(sanitizeNextPath("//evil.com")).toBeNull();
      expect(sanitizeNextPath("/\\evil.com")).toBeNull();
      expect(sanitizeNextPath("https://evil.com/student")).toBeNull();
      expect(sanitizeNextPath("javascript:alert(1)")).toBeNull();
      expect(sanitizeNextPath("/student\r\nSet-Cookie:a=1")).toBeNull();
      expect(sanitizeNextPath("/login")).toBeNull();
      expect(sanitizeNextPath("/login/")).toBeNull();
      expect(sanitizeNextPath("/register?joinCode=ABC")).toBeNull();
      expect(sanitizeNextPath("/register///")).toBeNull();
      expect(sanitizeNextPath("/complete-profile")).toBeNull();
      expect(sanitizeNextPath("/complete-profile/")).toBeNull();
      expect(sanitizeNextPath("/change-password")).toBeNull();
      expect(sanitizeNextPath("/change-password/")).toBeNull();
      expect(sanitizeNextPath("/api/auth/google")).toBeNull();
      expect(sanitizeNextPath("/api/auth/")).toBeNull();
      expect(sanitizeNextPath("/api/auth/google/")).toBeNull();
      expect(sanitizeNextPath("/.//evil.com")).toBeNull();
      expect(sanitizeNextPath("/a/../..//evil.com")).toBeNull();
      expect(sanitizeNextPath("/./..//evil.com")).toBeNull();
      expect(sanitizeNextPath("/x/..///evil.com")).toBeNull();
      expect(sanitizeNextPath("/%2e%2e//evil.com")).toBeNull();
      expect(sanitizeNextPath("/login/", { allowAuthPaths: true })).toBe("/login/");
      expect(
        sanitizeNextPath("/register?joinCode=ABC", { allowAuthPaths: true })
      ).toBe("/register?joinCode=ABC");
    });

    it("sanitizes join codes and builds auth hrefs cleanly", () => {
      expect(sanitizeJoinCode(" toan12a ")).toBe("TOAN12A");
      expect(sanitizeJoinCode("lop_9-a")).toBe("LOP_9-A");
      expect(sanitizeJoinCode("")).toBeNull();
      expect(sanitizeJoinCode("bad code!")).toBeNull();

      expect(buildAuthPageHref("/login", { next: "/student/tuition" })).toBe(
        "/login?next=%2Fstudent%2Ftuition"
      );
      expect(buildAuthPageHref("/login", {})).toBe("/login");
    });

    it("resolves post-auth redirects enforcing mustChangePassword, phone onboarding, and role boundaries", () => {
      const student = makeUser({ role: UserRole.STUDENT });
      expect(resolvePostAuthRedirect(student, "/student/exams/1?a=b")).toBe(
        "/student/exams/1?a=b"
      );
      expect(resolvePostAuthRedirect(student, "/admin/courses")).toBe("/student");
      expect(resolvePostAuthRedirect(student, "/super-admin")).toBe("/student");
      expect(resolvePostAuthRedirect(student, "https://evil.com")).toBe("/student");
      expect(resolvePostAuthRedirect(student, "/.//evil.com")).toBe("/student");
      expect(resolvePostAuthRedirect(student, "/a/../..//evil.com")).toBe("/student");

      const teacher = makeUser({ role: UserRole.TEACHER });
      expect(resolvePostAuthRedirect(teacher, "/admin/grading")).toBe(
        "/admin/grading"
      );
      expect(resolvePostAuthRedirect(teacher, "/student")).toBe("/admin");
      expect(resolvePostAuthRedirect(teacher, "/student/tuition")).toBe("/admin");
      expect(resolvePostAuthRedirect(teacher, "/super-admin/tenants")).toBe(
        "/admin"
      );
      expect(resolvePostAuthRedirect(teacher, "/./..//evil.com")).toBe("/admin");

      const superAdmin = makeUser({
        role: UserRole.SUPER_ADMIN,
        tenantId: null,
      });
      expect(resolvePostAuthRedirect(superAdmin, "/super-admin/tenants")).toBe(
        "/super-admin/tenants"
      );
      expect(resolvePostAuthRedirect(superAdmin, "/student/exams/1")).toBe(
        "/super-admin"
      );
      expect(resolvePostAuthRedirect(superAdmin, "/x/..///evil.com")).toBe(
        "/super-admin"
      );

      const forcedStudent = makeUser({
        role: UserRole.STUDENT,
        mustChangePassword: true,
      });
      expect(resolvePostAuthRedirect(forcedStudent, "/student/tuition")).toBe(
        "/change-password?next=%2Fstudent%2Ftuition"
      );
      expect(resolvePostAuthRedirect(forcedStudent, "/admin")).toBe(
        "/change-password"
      );
      expect(resolvePostAuthRedirect(forcedStudent, "/.//evil.com")).toBe(
        "/change-password"
      );

      const googleStudent = makeUser({
        role: UserRole.STUDENT,
        phone: null,
      });
      expect(resolvePostAuthRedirect(googleStudent, "/student?joinCode=T12")).toBe(
        "/complete-profile?next=%2Fstudent%3FjoinCode%3DT12"
      );
      expect(resolvePostAuthRedirect(googleStudent, "/a/../..//evil.com")).toBe(
        "/complete-profile"
      );
    });
  });
});
