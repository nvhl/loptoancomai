import { afterEach, describe, expect, it } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { verifyPassword } from "@/modules/auth/password";
import { seedInitialData } from "../../prisma/seed";

describe("seedInitialData", () => {
  const createdUserPhones: string[] = [];
  let createdDefaultSetting = false;

  afterEach(async () => {
    if (createdUserPhones.length > 0) {
      await db.user.deleteMany({
        where: { phone: { in: createdUserPhones } },
      });
      createdUserPhones.length = 0;
    }
    if (createdDefaultSetting) {
      await db.siteSetting.deleteMany({
        where: { id: "default" },
      });
      createdDefaultSetting = false;
    }
  });

  it("is idempotent and creates 1 normalized TEACHER and 1 default SiteSetting", async () => {
    createdUserPhones.push("0901999888");
    createdDefaultSetting = true;

    const first = await seedInitialData(db, {
      teacherPhone: "0901.999.888",
      teacherPassword: "secret-password-1",
      teacherName: "  Cô Hương  ",
      brandName: "  Lớp Toán Cô Hương  ",
    });

    const second = await seedInitialData(db, {
      teacherPhone: "+84 901 999 888",
      teacherPassword: "secret-password-2",
      teacherName: "Cô Hương",
      brandName: "Lớp Toán Cô Hương",
    });

    expect(second.teacherId).toBe(first.teacherId);
    expect(second.siteSettingId).toBe("default");
    expect(first.siteSettingId).toBe("default");

    const teachers = await db.user.findMany({
      where: { phone: "0901999888" },
    });
    expect(teachers).toHaveLength(1);

    const teacher = teachers[0];
    expect(teacher.role).toBe(UserRole.TEACHER);
    expect(teacher.fullName).toBe("Cô Hương");
    expect(teacher.mustChangePassword).toBe(false);
    expect(teacher.isActive).toBe(true);
    expect(teacher.passwordHash).toBeTruthy();
    expect(
      await verifyPassword("secret-password-2", teacher.passwordHash!)
    ).toBe(true);

    const settings = await db.siteSetting.findMany({
      where: { id: "default" },
    });
    expect(settings).toHaveLength(1);
    expect(settings[0].brandName).toBe("Lớp Toán Cô Hương");
    expect(settings[0].teacherName).toBe("Cô Hương");
  });
});
