import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient, UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { hashPassword } from "@/modules/auth/password";
import { normalizeVnPhone } from "@/modules/auth/phone";

export interface ProductionTeacherSeedSpec {
  slug: string;
  tenantName: string;
  brandName: string;
  teacherName: string;
  teacherPhone: string;
  initialPassword: string;
  customDomain: string | null;
  addressText: string;
  primaryColor: string;
}

export interface SeedProductionResultItem {
  slug: string;
  tenantId: string;
  teacherId: string;
  teacherPhone: string;
  createdUser: boolean;
}

const DEFAULT_SCHEDULE_TITLE = "Lịch học năm học 2026–2027";
const DEFAULT_SCHEDULE_SUBTITLE =
  "Mỗi lớp học 2 buổi một tuần, lịch cố định suốt năm học. Giờ trong bảng là giờ bắt đầu buổi học.";

export function buildProductionTeacherSpecs(
  env: NodeJS.ProcessEnv = process.env
): ProductionTeacherSeedSpec[] {
  return [
    {
      slug: "loptoancomai",
      tenantName: "Lớp Toán Cô Mai",
      brandName: "Lớp Toán Cô Mai",
      teacherName: "Cô Lê Thị Ngọc Mai",
      teacherPhone: "0983528303",
      initialPassword: env.CO_MAI_INITIAL_PASSWORD?.trim() || "CoMai@2026!",
      customDomain: env.CO_MAI_DOMAIN?.trim().toLowerCase() || null,
      addressText:
        "277/26 Nguyễn Hoàng, khu phố Thiên Bình, phường Tam Phước, TP. Đồng Nai",
      primaryColor: "#1d4ed8",
    },
    {
      slug: "loptoancokimnga",
      tenantName: "Lớp Toán Cô Kim Nga",
      brandName: "Lớp Toán Cô Kim Nga",
      teacherName: "Cô Kim Nga",
      teacherPhone: "0768247153",
      initialPassword:
        env.CO_KIM_NGA_INITIAL_PASSWORD?.trim() || "CoKimNga@2026!",
      customDomain: env.CO_KIM_NGA_DOMAIN?.trim().toLowerCase() || null,
      addressText:
        "Số nhà 28, đường liên khu phố 3-5, phường Trị An, TP. Đồng Nai",
      primaryColor: "#047857",
    },
  ];
}

/**
 * Idempotently bootstrap the real production teacher tenants (Cô Mai & Cô Kim Nga)
 * and optional Super Admin account without overwriting existing live passwords
 * unless `FORCE_RESET_PASSWORD=true`.
 */
export async function seedProductionTeachers(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env
): Promise<{
  superAdminId: string | null;
  tenants: SeedProductionResultItem[];
}> {
  const forceResetPassword = env.FORCE_RESET_PASSWORD === "true";

  let superAdminId: string | null = null;
  const rawSuperPhone = env.SUPER_ADMIN_PHONE?.trim();
  const rawSuperPassword = env.SUPER_ADMIN_PASSWORD?.trim();
  if (rawSuperPhone && rawSuperPassword) {
    const superPhone = normalizeVnPhone(rawSuperPhone);
    const superName = env.SUPER_ADMIN_NAME?.trim() || "Super Admin";
    const superPasswordHash = await hashPassword(rawSuperPassword);

    const existingSuper = await prisma.user.findFirst({
      where: {
        role: UserRole.SUPER_ADMIN,
        tenantId: null,
        phone: superPhone,
      },
      select: { id: true },
    });

    if (existingSuper) {
      const updated = await prisma.user.update({
        where: { id: existingSuper.id },
        data: {
          fullName: superName,
          isActive: true,
          ...(forceResetPassword
            ? { passwordHash: superPasswordHash, mustChangePassword: false }
            : {}),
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

  const specs = buildProductionTeacherSpecs(env);
  const tenants: SeedProductionResultItem[] = [];

  for (const spec of specs) {
    const teacherPhone = normalizeVnPhone(spec.teacherPhone);
    const passwordHash = await hashPassword(spec.initialPassword);

    const seeded = await prisma.$transaction(async (tx) => {
      const existingTenant = await tx.tenant.findUnique({
        where: { slug: spec.slug },
        select: { id: true, customDomain: true },
      });

      const tenant = existingTenant
        ? await tx.tenant.update({
            where: { id: existingTenant.id },
            data: {
              name: spec.tenantName,
              isActive: true,
              ...(spec.customDomain !== null
                ? { customDomain: spec.customDomain }
                : {}),
            },
            select: { id: true, slug: true },
          })
        : await tx.tenant.create({
            data: {
              slug: spec.slug,
              name: spec.tenantName,
              customDomain: spec.customDomain,
              isActive: true,
            },
            select: { id: true, slug: true },
          });

      await tx.siteSetting.upsert({
        where: { tenantId: tenant.id },
        create: {
          tenantId: tenant.id,
          brandName: spec.brandName,
          teacherName: spec.teacherName,
          hotlinePhone: teacherPhone,
          zaloPhone: teacherPhone,
          addressText: spec.addressText,
          scheduleTitle: DEFAULT_SCHEDULE_TITLE,
          scheduleSubtitle: DEFAULT_SCHEDULE_SUBTITLE,
          primaryColor: spec.primaryColor,
        },
        update: {
          brandName: spec.brandName,
          teacherName: spec.teacherName,
          hotlinePhone: teacherPhone,
          zaloPhone: teacherPhone,
          addressText: spec.addressText,
        },
      });

      const existingTeacher = await tx.user.findUnique({
        where: {
          tenantId_phone: {
            tenantId: tenant.id,
            phone: teacherPhone,
          },
        },
        select: { id: true },
      });

      if (existingTeacher) {
        const updatedTeacher = await tx.user.update({
          where: { id: existingTeacher.id },
          data: {
            fullName: spec.teacherName,
            role: UserRole.TEACHER,
            isActive: true,
            ...(forceResetPassword
              ? { passwordHash, mustChangePassword: true }
              : {}),
          },
          select: { id: true },
        });
        return {
          slug: tenant.slug,
          tenantId: tenant.id,
          teacherId: updatedTeacher.id,
          teacherPhone,
          createdUser: false,
        };
      }

      const createdTeacher = await tx.user.create({
        data: {
          tenantId: tenant.id,
          phone: teacherPhone,
          passwordHash,
          fullName: spec.teacherName,
          role: UserRole.TEACHER,
          mustChangePassword: true,
          isActive: true,
        },
        select: { id: true },
      });

      return {
        slug: tenant.slug,
        tenantId: tenant.id,
        teacherId: createdTeacher.id,
        teacherPhone,
        createdUser: true,
      };
    });

    tenants.push(seeded);
  }

  return { superAdminId, tenants };
}

async function main() {
  const result = await seedProductionTeachers(db, process.env);
  for (const item of result.tenants) {
    console.log(
      `Seeded production tenant [${item.slug}] (${item.tenantId}), teacher=${item.teacherPhone} (${item.createdUser ? "created" : "updated"})`
    );
  }
  console.log(`SuperAdmin=${result.superAdminId ?? "unchanged"}`);
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main()
    .catch((error) => {
      console.error("Failed to seed production teachers:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await db.$disconnect();
    });
}
