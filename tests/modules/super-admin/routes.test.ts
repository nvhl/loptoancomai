import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import {
  SUPER_SESSION_COOKIE_NAME,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { verifyPassword } from "@/modules/auth/password";
import { createSession } from "@/modules/auth/session";
import {
  GET as tenantsGet,
  POST as tenantsPost,
} from "@/app/api/super-admin/tenants/route";
import { PATCH as tenantPatch } from "@/app/api/super-admin/tenants/[id]/route";
import {
  GET as tenantUsersGet,
  POST as tenantUsersPost,
} from "@/app/api/super-admin/tenants/[id]/users/route";

const { mockCookies } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

describe("super-admin API routes", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function mockCookieMap(values: Record<string, string | undefined>) {
    mockCookies.mockResolvedValue({
      get: (name: string) =>
        values[name] !== undefined ? { value: values[name] } : undefined,
    });
  }

  beforeEach(() => {
    mockCookies.mockReset();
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

  it("returns 401 when unauthenticated and ignores tenant teacher cookies", async () => {
    const tenant = await db.tenant.create({
      data: { slug: uniqueSlug("co-api-auth"), name: "Cô Auth" },
    });
    createdTenantIds.push(tenant.id);

    const teacher = await db.user.create({
      data: {
        tenantId: tenant.id,
        phone: "0912345901",
        fullName: "Cô Giáo",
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

    const getRes = await tenantsGet();
    expect(getRes.status).toBe(401);

    const postRes = await tenantsPost(
      new Request("https://webchambai.vn/api/super-admin/tenants", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: uniqueSlug("co-unauth"),
          name: "Cô Mới",
          teacherFullName: "Cô Mới",
          teacherPhone: "0912345902",
        }),
      })
    );
    expect(postRes.status).toBe(401);
  });

  it("returns 403 when SUPER_ADMIN still has mustChangePassword: true", async () => {
    const saPending = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900000901",
        fullName: "SA Pending",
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

    const getRes = await tenantsGet();
    expect(getRes.status).toBe(403);

    const patchRes = await tenantPatch(
      new Request("https://webchambai.vn/api/super-admin/tenants/t1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: "t1" }) }
    );
    expect(patchRes.status).toBe(403);
  });

  it("supports GET, POST, PATCH config, and PATCH reset_teacher_password for active SUPER_ADMIN", async () => {
    const sa = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900000902",
        fullName: "SA Active",
        role: UserRole.SUPER_ADMIN,
        mustChangePassword: false,
      },
    });
    createdUserIds.push(sa.id);

    const saSession = await createSession(db, {
      userId: sa.id,
      tenantId: null,
      role: UserRole.SUPER_ADMIN,
    });
    mockCookieMap({ [SUPER_SESSION_COOKIE_NAME]: saSession.rawToken });

    const slug = uniqueSlug("co-api");
    const createRes = await tenantsPost(
      new Request("https://webchambai.vn/api/super-admin/tenants", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug,
          name: "Lớp Hóa Cô Mai",
          brandName: "Hóa Học Cô Mai",
          customDomain: `${slug}.example.vn`,
          teacherFullName: "Cô Mai",
          teacherPhone: "0912345903",
          teacherPassword: "InitPassword1",
          mustChangePassword: false,
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as {
      tenant: { id: string; slug: string };
      teacher: { id: string };
    };
    createdTenantIds.push(createdBody.tenant.id);

    // List tenants
    const listRes = await tenantsGet();
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      tenants: Array<{ id: string; slug: string }>;
    };
    expect(listBody.tenants.some((t) => t.id === createdBody.tenant.id)).toBe(
      true
    );

    // Update tenant config
    const patchRes = await tenantPatch(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${createdBody.tenant.id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            brandName: "Lớp Hóa 12 Cô Mai",
            customDomain: "",
            isActive: false,
          }),
        }
      ),
      { params: Promise.resolve({ id: createdBody.tenant.id }) }
    );
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      tenant: {
        isActive: boolean;
        customDomain: string | null;
        siteSetting: { brandName: string } | null;
      };
    };
    expect(patchBody.tenant.isActive).toBe(false);
    expect(patchBody.tenant.customDomain).toBeNull();
    expect(patchBody.tenant.siteSetting?.brandName).toBe("Lớp Hóa 12 Cô Mai");

    // Reset teacher password
    const resetRes = await tenantPatch(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${createdBody.tenant.id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "reset_teacher_password",
            teacherUserId: createdBody.teacher.id,
          }),
        }
      ),
      { params: Promise.resolve({ id: createdBody.tenant.id }) }
    );
    expect(resetRes.status).toBe(200);

    const storedTeacher = await db.user.findUnique({
      where: { id: createdBody.teacher.id },
    });
    expect(storedTeacher?.mustChangePassword).toBe(true);
    expect(
      await verifyPassword("123456", storedTeacher!.passwordHash!)
    ).toBe(true);
  });

  it("POST /api/super-admin/tenants/[id]/users creates an extra TEACHER with Cache-Control: no-store and enforces auth & duplicate phone", async () => {
    const sa = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900000909",
        fullName: "SA Users",
        role: UserRole.SUPER_ADMIN,
        mustChangePassword: false,
      },
    });
    createdUserIds.push(sa.id);

    const tenant = await db.tenant.create({
      data: { slug: uniqueSlug("co-add-teacher"), name: "Lớp Thêm GV" },
    });
    createdTenantIds.push(tenant.id);

    // Unauthenticated POST -> 401 with no-store
    const unauthPost = await tenantUsersPost(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${tenant.id}/users`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            fullName: "Cô Mới",
            phone: "0912345990",
          }),
        }
      ),
      { params: Promise.resolve({ id: tenant.id }) }
    );
    expect(unauthPost.status).toBe(401);
    expect(unauthPost.headers.get("cache-control")).toBe("no-store");

    const saSession = await createSession(db, {
      userId: sa.id,
      tenantId: null,
      role: UserRole.SUPER_ADMIN,
    });
    mockCookieMap({ [SUPER_SESSION_COOKIE_NAME]: saSession.rawToken });

    // Create extra teacher -> 201 with no-store
    const createRes = await tenantUsersPost(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${tenant.id}/users`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            fullName: "Thầy Minh",
            phone: "0912345990",
            password: "TeacherPassword1",
            mustChangePassword: false,
          }),
        }
      ),
      { params: Promise.resolve({ id: tenant.id }) }
    );
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get("cache-control")).toBe("no-store");
    const createdJson = (await createRes.json()) as {
      user: { id: string; role: UserRole; phone: string; mustChangePassword: boolean };
    };
    expect(createdJson.user.role).toBe(UserRole.TEACHER);
    expect(createdJson.user.phone).toBe("0912345990");
    expect(createdJson.user.mustChangePassword).toBe(false);

    // Appears in GET /api/super-admin/tenants/[id]/users
    const listRes = await tenantUsersGet(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${tenant.id}/users`,
        { method: "GET" }
      ),
      { params: Promise.resolve({ id: tenant.id }) }
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("cache-control")).toBe("no-store");
    const listJson = (await listRes.json()) as {
      users: Array<{ id: string; role: UserRole }>;
    };
    expect(listJson.users.some((u) => u.id === createdJson.user.id)).toBe(true);

    // Duplicate phone -> 409 PHONE_CONFLICT with no-store
    const dupRes = await tenantUsersPost(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${tenant.id}/users`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            fullName: "Thầy Trùng SĐT",
            phone: "0912345990",
          }),
        }
      ),
      { params: Promise.resolve({ id: tenant.id }) }
    );
    expect(dupRes.status).toBe(409);
    expect(dupRes.headers.get("cache-control")).toBe("no-store");
    const dupJson = (await dupRes.json()) as { code: string };
    expect(dupJson.code).toBe("PHONE_CONFLICT");
  });
});
