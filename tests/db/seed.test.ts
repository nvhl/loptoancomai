import { afterEach, describe, expect, it } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { verifyPassword } from "@/modules/auth/password";
import { seedInitialData } from "../../prisma/seed";

describe("seedInitialData", () => {
  const createdTenantSlugs: string[] = [];
  const createdSuperAdminPhones: string[] = [];

  afterEach(async () => {
    if (createdSuperAdminPhones.length > 0) {
      await db.user.deleteMany({
        where: {
          role: UserRole.SUPER_ADMIN,
          tenantId: null,
          phone: { in: createdSuperAdminPhones },
        },
      });
      createdSuperAdminPhones.length = 0;
    }
    if (createdTenantSlugs.length > 0) {
      await db.tenant.deleteMany({
        where: { slug: { in: createdTenantSlugs } },
      });
      createdTenantSlugs.length = 0;
    }
  });

  it("is idempotent and creates Tenant, tenant-scoped SiteSetting, and TEACHER without SUPER_ADMIN when omitted", async () => {
    const slug = `co-huong-seed-${Date.now()}`;
    createdTenantSlugs.push(slug);

    const first = await seedInitialData(db, {
      tenantSlug: `  ${slug.toUpperCase()} `,
      tenantName: "  Không gian Cô Hương  ",
      teacherPhone: "0901.999.888",
      teacherPassword: "secret-password-1",
      teacherName: "  Cô Hương  ",
      brandName: "  Lớp Toán Cô Hương  ",
    });

    const second = await seedInitialData(db, {
      tenantSlug: slug,
      tenantName: "Không gian Cô Hương Cập Nhật",
      teacherPhone: "+84 901 999 888",
      teacherPassword: "secret-password-2",
      teacherName: "Cô Hương",
      brandName: "Lớp Toán Cô Hương 2026",
    });

    expect(first.superAdminId).toBeNull();
    expect(second.superAdminId).toBeNull();
    expect(second.tenantId).toBe(first.tenantId);
    expect(second.teacherId).toBe(first.teacherId);
    expect(second.siteSettingId).toBe(first.siteSettingId);

    const tenant = await db.tenant.findUnique({ where: { id: first.tenantId } });
    expect(tenant?.slug).toBe(slug);
    expect(tenant?.name).toBe("Không gian Cô Hương Cập Nhật");
    expect(tenant?.isActive).toBe(true);

    const teachers = await db.user.findMany({
      where: { tenantId: first.tenantId, phone: "0901999888" },
    });
    expect(teachers).toHaveLength(1);
    expect(teachers[0].role).toBe(UserRole.TEACHER);
    expect(teachers[0].fullName).toBe("Cô Hương");
    expect(teachers[0].mustChangePassword).toBe(false);
    expect(teachers[0].isActive).toBe(true);
    expect(
      await verifyPassword("secret-password-2", teachers[0].passwordHash!)
    ).toBe(true);

    const settings = await db.siteSetting.findMany({
      where: { tenantId: first.tenantId },
    });
    expect(settings).toHaveLength(1);
    expect(settings[0].id).not.toBe("default");
    expect(settings[0].brandName).toBe("Lớp Toán Cô Hương 2026");
    expect(settings[0].teacherName).toBe("Cô Hương");
  });

  it("idempotently seeds optional SUPER_ADMIN (tenantId: null) and defaults tenantSlug to 'co-giao'", async () => {
    createdTenantSlugs.push("co-giao");
    createdSuperAdminPhones.push("0900888777");

    const first = await seedInitialData(db, {
      superAdminPhone: "0900.888.777",
      superAdminPassword: "super-password-1",
      superAdminName: "  Quản Trị Hệ Thống  ",
      teacherPhone: "0900.888.777",
      teacherPassword: "teacher-password-1",
      teacherName: "Cô Giáo Mặc Định",
      brandName: "Lớp Học Mặc Định",
    });

    const second = await seedInitialData(db, {
      superAdminPhone: "+84 900 888 777",
      superAdminPassword: "super-password-2",
      superAdminName: "Super Admin Updated",
      teacherPhone: "0900888777",
      teacherPassword: "teacher-password-2",
      teacherName: "Cô Giáo Mặc Định",
      brandName: "Lớp Học Mặc Định",
    });

    expect(first.superAdminId).toBeTruthy();
    expect(second.superAdminId).toBe(first.superAdminId);
    expect(second.tenantId).toBe(first.tenantId);

    const superAdmins = await db.user.findMany({
      where: {
        role: UserRole.SUPER_ADMIN,
        tenantId: null,
        phone: "0900888777",
      },
    });
    expect(superAdmins).toHaveLength(1);
    expect(superAdmins[0].fullName).toBe("Super Admin Updated");
    expect(superAdmins[0].tenantId).toBeNull();
    expect(superAdmins[0].mustChangePassword).toBe(false);
    expect(
      await verifyPassword("super-password-2", superAdmins[0].passwordHash!)
    ).toBe(true);

    const defaultTenant = await db.tenant.findUnique({
      where: { slug: "co-giao" },
    });
    expect(defaultTenant?.id).toBe(first.tenantId);
  });
});
