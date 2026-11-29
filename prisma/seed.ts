import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient, UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { hashPassword } from "@/modules/auth/password";
import { normalizeVnPhone } from "@/modules/auth/phone";

export interface SeedConfig {
  teacherPhone: string;
  teacherPassword: string;
  teacherName: string;
  brandName?: string;
}

export async function seedInitialData(
  prisma: PrismaClient,
  config: SeedConfig
): Promise<{ teacherId: string; siteSettingId: string }> {
  const phone = normalizeVnPhone(config.teacherPhone);
  const passwordHash = await hashPassword(config.teacherPassword);
  const fullName = config.teacherName.trim();
  const brandName = config.brandName?.trim() || "Lớp học Cô giáo";

  const teacher = await prisma.user.upsert({
    where: { phone },
    create: {
      phone,
      passwordHash,
      fullName,
      role: UserRole.TEACHER,
      mustChangePassword: false,
      isActive: true,
    },
    update: {
      passwordHash,
      fullName,
      role: UserRole.TEACHER,
      mustChangePassword: false,
      isActive: true,
    },
  });

  const setting = await prisma.siteSetting.upsert({
    where: { id: "default" },
    create: {
      id: "default",
      brandName,
      teacherName: fullName,
    },
    update: {
      brandName,
      teacherName: fullName,
    },
  });

  return {
    teacherId: teacher.id,
    siteSettingId: setting.id,
  };
}

async function main() {
  const teacherPhone =
    process.env.INITIAL_TEACHER_PHONE?.trim() || "0901000001";
  const teacherPassword =
    process.env.INITIAL_TEACHER_PASSWORD?.trim() || "123456";
  const teacherName =
    process.env.INITIAL_TEACHER_NAME?.trim() || "Cô giáo Quản trị";
  const brandName =
    process.env.INITIAL_BRAND_NAME?.trim() || "Lớp học Trực tuyến";

  const result = await seedInitialData(db, {
    teacherPhone,
    teacherPassword,
    teacherName,
    brandName,
  });

  console.log(
    `Seeded initial teacher (${result.teacherId}) and SiteSetting (${result.siteSettingId}).`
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
