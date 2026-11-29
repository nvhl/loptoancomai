import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import {
  SUPER_SESSION_COOKIE_NAME,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { createSession } from "@/modules/auth/session";

// Vitest runs without @vitejs/plugin-react, so TSX server components expect global React
(globalThis as { React?: typeof React }).React = React;

const { mockCookies, mockRedirect, listTenantsSpy } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
  mockRedirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT:${url}`), { url });
  }),
  listTenantsSpy: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("@/modules/super-admin/service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/super-admin/service")>();
  return {
    ...actual,
    listTenants: (
      ...args: Parameters<typeof actual.listTenants>
    ) => {
      listTenantsSpy(...args);
      return actual.listTenants(...args);
    },
  };
});

import { requireSuperAdminPageSession } from "@/modules/super-admin/page-auth";
import SuperAdminLayout from "@/app/(super-admin)/super-admin/layout";
import SuperAdminPage from "@/app/(super-admin)/super-admin/page";

describe("super-admin page & layout session guard", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  function mockCookieMap(values: Record<string, string | undefined>) {
    mockCookies.mockResolvedValue({
      get: (name: string) =>
        values[name] !== undefined ? { value: values[name] } : undefined,
    });
  }

  beforeEach(() => {
    mockCookies.mockReset();
    mockRedirect.mockClear();
    listTenantsSpy.mockClear();
    mockCookieMap({});
  });

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  it("redirects unauthenticated and tenant-only requests away from /super-admin without invoking listTenants", async () => {
    const tenant = await db.tenant.create({
      data: {
        slug: `co-guard-${Date.now()}`,
        name: "Cô Guard",
      },
    });
    createdTenantIds.push(tenant.id);

    const teacher = await db.user.create({
      data: {
        tenantId: tenant.id,
        phone: "0912345991",
        fullName: "Cô Giáo Guard",
        role: UserRole.TEACHER,
      },
    });
    createdUserIds.push(teacher.id);

    const teacherSession = await createSession(db, {
      userId: teacher.id,
      tenantId: tenant.id,
      role: UserRole.TEACHER,
    });
    mockCookieMap({
      [getTenantSessionCookieName(tenant.slug)]: teacherSession.rawToken,
    });

    await expect(requireSuperAdminPageSession()).rejects.toThrow(
      "NEXT_REDIRECT:/login?mode=super-admin"
    );
    await expect(SuperAdminPage()).rejects.toThrow(
      "NEXT_REDIRECT:/login?mode=super-admin"
    );
    await expect(SuperAdminLayout({ children: null })).rejects.toThrow(
      "NEXT_REDIRECT:/login?mode=super-admin"
    );

    expect(listTenantsSpy).not.toHaveBeenCalled();
  });

  it("redirects SUPER_ADMIN with mustChangePassword: true before invoking listTenants", async () => {
    const saPending = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900000991",
        fullName: "SA Pending Page",
        role: UserRole.SUPER_ADMIN,
        mustChangePassword: true,
      },
    });
    createdUserIds.push(saPending.id);

    const saSession = await createSession(db, {
      userId: saPending.id,
      tenantId: null,
      role: UserRole.SUPER_ADMIN,
    });
    mockCookieMap({ [SUPER_SESSION_COOKIE_NAME]: saSession.rawToken });

    await expect(requireSuperAdminPageSession()).rejects.toThrow(
      "NEXT_REDIRECT:/change-password?mode=super-admin"
    );
    await expect(SuperAdminPage()).rejects.toThrow(
      "NEXT_REDIRECT:/change-password?mode=super-admin"
    );

    expect(listTenantsSpy).not.toHaveBeenCalled();
  });

  it("allows authenticated active SUPER_ADMIN and queries listTenants only after session verification", async () => {
    const saActive = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900000992",
        fullName: "SA Active Page",
        role: UserRole.SUPER_ADMIN,
        mustChangePassword: false,
      },
    });
    createdUserIds.push(saActive.id);

    const saSession = await createSession(db, {
      userId: saActive.id,
      tenantId: null,
      role: UserRole.SUPER_ADMIN,
    });
    mockCookieMap({ [SUPER_SESSION_COOKIE_NAME]: saSession.rawToken });

    const session = await requireSuperAdminPageSession();
    expect(session.user.id).toBe(saActive.id);

    await SuperAdminLayout({ children: null });
    await SuperAdminPage();
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(listTenantsSpy).toHaveBeenCalledTimes(1);
  });
});
