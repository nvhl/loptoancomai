import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient, UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { hashPassword } from "@/modules/auth/password";
import { normalizeVnPhone } from "@/modules/auth/phone";

const TENANT_SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;

export interface SeedConfig {
  superAdminPhone?: string;
  superAdminPassword?: string;
  superAdminName?: string;
  tenantSlug?: string;
  tenantName?: string;
  brandName?: string;
  teacherPhone: string;
  teacherPassword: string;
  teacherName: string;
}

export interface SeedResult {
  tenantId: string;
  siteSettingId: string;
  teacherId: string;
  superAdminId: string | null;
}

export async function seedInitialData(
  prisma: PrismaClient,
  config: SeedConfig
): Promise<SeedResult> {
  const rawSuperPhone = config.superAdminPhone?.trim();
  const rawSuperPassword = config.superAdminPassword;
  if (Boolean(rawSuperPhone) !== Boolean(rawSuperPassword)) {
    throw new Error(
      "Both superAdminPhone and superAdminPassword must be provided together."
    );
  }

  let superAdminId: string | null = null;
  if (rawSuperPhone && rawSuperPassword) {
    const superPhone = normalizeVnPhone(rawSuperPhone);
    const superPasswordHash = await hashPassword(rawSuperPassword);
    const superName = config.superAdminName?.trim() || "Super Admin";

    // Prisma composite tenantId_phone where-input rejects null, so query first.
    const existingSuperAdmin = await prisma.user.findFirst({
      where: {
        role: UserRole.SUPER_ADMIN,
        tenantId: null,
        phone: superPhone,
      },
      select: { id: true },
    });

    if (existingSuperAdmin) {
      const updated = await prisma.user.update({
        where: { id: existingSuperAdmin.id },
        data: {
          passwordHash: superPasswordHash,
          fullName: superName,
          role: UserRole.SUPER_ADMIN,
          tenantId: null,
          mustChangePassword: false,
          isActive: true,
        },
        select: { id: true },
      });
      superAdminId = updated.id;
    } else {
      const created = await prisma.user.create({
        data: {
          tenantId: null,
          phone: superPhone,
          passwordHash: superPasswordHash,
          fullName: superName,
          role: UserRole.SUPER_ADMIN,
          mustChangePassword: false,
          isActive: true,
        },
        select: { id: true },
      });
      superAdminId = created.id;
    }
  }

  const tenantSlug = (config.tenantSlug?.trim() || "co-giao").toLowerCase();
  if (!TENANT_SLUG_REGEX.test(tenantSlug)) {
    throw new Error(`Invalid tenantSlug in seed config: "${tenantSlug}"`);
  }

  const brandName = config.brandName?.trim() || "Lớp học Cô giáo";
  const tenantName = config.tenantName?.trim() || brandName;
  const teacherName = config.teacherName.trim();
  const teacherPhone = normalizeVnPhone(config.teacherPhone);
  const teacherPasswordHash = await hashPassword(config.teacherPassword);

  const { tenant, setting, teacher } = await prisma.$transaction(
    async (tx) => {
      const seededTenant = await tx.tenant.upsert({
        where: { slug: tenantSlug },
        create: {
          slug: tenantSlug,
          name: tenantName,
          isActive: true,
        },
        update: {
          name: tenantName,
        },
        select: { id: true },
      });

      const seededSetting = await tx.siteSetting.upsert({
        where: { tenantId: seededTenant.id },
        create: {
          tenantId: seededTenant.id,
          brandName,
          teacherName,
        },
        update: {
          brandName,
          teacherName,
        },
        select: { id: true },
      });

      const seededTeacher = await tx.user.upsert({
        where: {
          tenantId_phone: {
            tenantId: seededTenant.id,
            phone: teacherPhone,
          },
        },
        create: {
          tenantId: seededTenant.id,
          phone: teacherPhone,
          passwordHash: teacherPasswordHash,
          fullName: teacherName,
          role: UserRole.TEACHER,
          mustChangePassword: false,
          isActive: true,
        },
        update: {
          passwordHash: teacherPasswordHash,
          fullName: teacherName,
          role: UserRole.TEACHER,
          mustChangePassword: false,
          isActive: true,
        },
        select: { id: true },
      });

      return {
        tenant: seededTenant,
        setting: seededSetting,
        teacher: seededTeacher,
      };
    }
  );

  return {
    tenantId: tenant.id,
    siteSettingId: setting.id,
    teacherId: teacher.id,
    superAdminId,
  };
}

async function main() {
  const superAdminPhone = process.env.SUPER_ADMIN_PHONE?.trim() || undefined;
  const superAdminPassword =
    process.env.SUPER_ADMIN_PASSWORD?.trim() || undefined;
  const superAdminName = process.env.SUPER_ADMIN_NAME?.trim() || undefined;

  const tenantSlug = process.env.INITIAL_TENANT_SLUG?.trim() || "co-giao";
  const tenantName = process.env.INITIAL_TENANT_NAME?.trim() || undefined;
  const teacherPhone =
    process.env.INITIAL_TEACHER_PHONE?.trim() || "0901000001";
  const teacherPassword =
    process.env.INITIAL_TEACHER_PASSWORD?.trim() || "123456";
  const teacherName =
    process.env.INITIAL_TEACHER_NAME?.trim() || "Cô giáo Quản trị";
  const brandName =
    process.env.INITIAL_BRAND_NAME?.trim() || "Lớp học Trực tuyến";

  const result = await seedInitialData(db, {
    superAdminPhone,
    superAdminPassword,
    superAdminName,
    tenantSlug,
    tenantName,
    teacherPhone,
    teacherPassword,
    teacherName,
    brandName,
  });

  console.log(
    `Seeded tenant (${result.tenantId}), teacher (${result.teacherId}), SiteSetting (${result.siteSettingId}), superAdmin (${result.superAdminId ?? "none"}).`
  );
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main()
    .catch((error) => {
      console.error("Failed to seed database:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await db.$disconnect();
    });
}
