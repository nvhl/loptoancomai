import { afterEach, describe, expect, it } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { verifyPassword } from "@/modules/auth/password";
import { InvalidPhoneError } from "@/modules/auth/phone";
import { loginWithPhone } from "@/modules/auth/service";
import { createSession, validateSessionToken } from "@/modules/auth/session";
import {
  SuperAdminError,
  createTeacherTenant,
  createTenantTeacher,
  listTenantUsers,
  listTenants,
  resetTenantTeacherPassword,
  resetTenantUserPassword,
  toggleTenantUserActive,
  updateTenantConfig,
} from "@/modules/super-admin/service";

describe("super-admin tenant management service", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];
  const originalBaseDomain = process.env.BASE_DOMAIN;
  const originalAppUrl = process.env.APP_URL;

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  afterEach(async () => {
    if (originalBaseDomain === undefined) {
      delete process.env.BASE_DOMAIN;
    } else {
      process.env.BASE_DOMAIN = originalBaseDomain;
    }
    if (originalAppUrl === undefined) {
      delete process.env.APP_URL;
    } else {
      process.env.APP_URL = originalAppUrl;
    }

    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  describe("createTeacherTenant", () => {
    it("atomically creates Tenant, SiteSetting, and TEACHER with normalized fields and default mustChangePassword: true", async () => {
      const slug = uniqueSlug("co-lan");
      const domain = `${slug}.example.vn`;

      const created = await createTeacherTenant(db, {
        slug: `  ${slug.toUpperCase()}  `,
        name: "  Lớp Lý Cô Lan  ",
        brandName: "  Vật Lý Cô Lan  ",
        customDomain: `  ${domain.toUpperCase()}.  `,
        teacherFullName: "  Cô Nguyễn Thị Lan  ",
        teacherPhone: "+84 912.345.678",
      });
      createdTenantIds.push(created.tenant.id);

      expect(created.tenant.slug).toBe(slug);
      expect(created.tenant.name).toBe("Lớp Lý Cô Lan");
      expect(created.tenant.customDomain).toBe(domain);
      expect(created.tenant.isActive).toBe(true);

      expect(created.siteSetting.tenantId).toBe(created.tenant.id);
      expect(created.siteSetting.brandName).toBe("Vật Lý Cô Lan");
      expect(created.siteSetting.teacherName).toBe("Cô Nguyễn Thị Lan");

      expect(created.teacher.tenantId).toBe(created.tenant.id);
      expect(created.teacher.role).toBe(UserRole.TEACHER);
      expect(created.teacher.phone).toBe("0912345678");
      expect(created.teacher.fullName).toBe("Cô Nguyễn Thị Lan");
      expect(created.teacher.mustChangePassword).toBe(true);
      expect(created.teacher.isActive).toBe(true);

      // Default password "123456" can be used to sign in on the new tenant
      const login = await loginWithPhone(db, {
        tenantId: created.tenant.id,
        phone: "0912345678",
        password: "123456",
      });
      expect(login.user.id).toBe(created.teacher.id);
      expect(login.user.mustChangePassword).toBe(true);
    });

    it("supports custom password and optional mustChangePassword: false, and allows multiple null customDomains", async () => {
      const slugA = uniqueSlug("co-a");
      const slugB = uniqueSlug("co-b");

      const first = await createTeacherTenant(db, {
        slug: slugA,
        name: "Cô A",
        brandName: "Lớp Cô A",
        customDomain: "",
        teacherFullName: "Cô A",
        teacherPhone: "0911111111",
        teacherPassword: "StrongPassword1",
        mustChangePassword: false,
      });
      const second = await createTeacherTenant(db, {
        slug: slugB,
        name: "Cô B",
        brandName: "Lớp Cô B",
        teacherFullName: "Cô B",
        teacherPhone: "0911111111",
      });
      createdTenantIds.push(first.tenant.id, second.tenant.id);

      expect(first.tenant.customDomain).toBeNull();
      expect(second.tenant.customDomain).toBeNull();
      expect(first.teacher.mustChangePassword).toBe(false);

      const storedFirstTeacher = await db.user.findUnique({
        where: { id: first.teacher.id },
      });
      expect(
        await verifyPassword("StrongPassword1", storedFirstTeacher!.passwordHash!)
      ).toBe(true);
    });

    it("rejects invalid/reserved slugs, invalid custom domains, bad phones, and weak passwords", async () => {
      await expect(
        createTeacherTenant(db, {
          slug: "www",
          name: "Reserved",
          brandName: "Reserved",
          teacherFullName: "Cô R",
          teacherPhone: "0912345678",
        })
      ).rejects.toBeInstanceOf(SuperAdminError);

      await expect(
        createTeacherTenant(db, {
          slug: "super-admin",
          name: "Reserved SA",
          brandName: "Reserved SA",
          teacherFullName: "Cô SA",
          teacherPhone: "0912345678",
        })
      ).rejects.toBeInstanceOf(SuperAdminError);

      await expect(
        createTeacherTenant(db, {
          slug: "-bad-slug-",
          name: "Bad Slug",
          brandName: "Bad Slug",
          teacherFullName: "Cô B",
          teacherPhone: "0912345678",
        })
      ).rejects.toBeInstanceOf(SuperAdminError);

      await expect(
        createTeacherTenant(db, {
          slug: uniqueSlug("bad-domain"),
          name: "Bad Domain",
          brandName: "Bad Domain",
          customDomain: "https://cohuong.vn/lop",
          teacherFullName: "Cô D",
          teacherPhone: "0912345678",
        })
      ).rejects.toBeInstanceOf(SuperAdminError);

      await expect(
        createTeacherTenant(db, {
          slug: uniqueSlug("bad-port"),
          name: "Bad Port",
          brandName: "Bad Port",
          customDomain: "cohuong.vn:3000",
          teacherFullName: "Cô P",
          teacherPhone: "0912345678",
        })
      ).rejects.toBeInstanceOf(SuperAdminError);

      await expect(
        createTeacherTenant(db, {
          slug: uniqueSlug("bad-phone"),
          name: "Bad Phone",
          brandName: "Bad Phone",
          teacherFullName: "Cô Phone",
          teacherPhone: "12345",
        })
      ).rejects.toBeInstanceOf(InvalidPhoneError);

      await expect(
        createTeacherTenant(db, {
          slug: uniqueSlug("weak-pass"),
          name: "Weak Pass",
          brandName: "Weak Pass",
          teacherFullName: "Cô W",
          teacherPhone: "0912345678",
          teacherPassword: "123",
        })
      ).rejects.toBeInstanceOf(SuperAdminError);
    });

    it("rejects IPv4 literals, BASE_DOMAIN, *.BASE_DOMAIN, and APP_URL host as customDomain", async () => {
      process.env.BASE_DOMAIN = "  WebChamBai.VN.  ";
      process.env.APP_URL = "https://Portal.Example.VN:8443/login";

      const rejectedDomains = [
        "127.0.0.1",
        "203.0.113.10",
        "192.168.1.1.",
        "localhost",
        "sub.localhost",
        "webchambai.vn",
        "www.webchambai.vn",
        "co-lan.webchambai.vn",
        "nested.sub.webchambai.vn",
        "portal.example.vn",
      ];

      for (const badDomain of rejectedDomains) {
        await expect(
          createTeacherTenant(db, {
            slug: uniqueSlug("bad-dom"),
            name: "Bad Domain",
            brandName: "Bad Domain",
            customDomain: badDomain,
            teacherFullName: "Cô D",
            teacherPhone: "0912345678",
          })
        ).rejects.toMatchObject({ status: 400, code: "INVALID_CUSTOM_DOMAIN" });
      }

      // Unrelated domain whose suffix happens to share characters with BASE_DOMAIN is still allowed
      const valid = await createTeacherTenant(db, {
        slug: uniqueSlug("ok-dom"),
        name: "Valid Domain",
        brandName: "Valid Domain",
        customDomain: `${uniqueSlug("notwebchambai")}.vn`,
        teacherFullName: "Cô Hợp Lệ",
        teacherPhone: "0912345679",
      });
      createdTenantIds.push(valid.tenant.id);
      expect(valid.tenant.customDomain).toContain(".vn");

      // Invalid APP_URL or localhost APP_URL should not block valid custom domains
      delete process.env.BASE_DOMAIN;
      process.env.APP_URL = "not-a-valid-url";
      const validWithBadAppUrl = await createTeacherTenant(db, {
        slug: uniqueSlug("ok-dom-2"),
        name: "Valid Domain 2",
        brandName: "Valid Domain 2",
        customDomain: `${uniqueSlug("custom")}.example.com`,
        teacherFullName: "Cô Hợp Lệ 2",
        teacherPhone: "0912345680",
      });
      createdTenantIds.push(validWithBadAppUrl.tenant.id);
      expect(validWithBadAppUrl.tenant.customDomain).toContain(".example.com");

      process.env.APP_URL = "http://localhost:3000";
      const validWithLocalhostAppUrl = await createTeacherTenant(db, {
        slug: uniqueSlug("ok-dom-3"),
        name: "Valid Domain 3",
        brandName: "Valid Domain 3",
        customDomain: `${uniqueSlug("local")}.example.net`,
        teacherFullName: "Cô Hợp Lệ 3",
        teacherPhone: "0912345681",
      });
      createdTenantIds.push(validWithLocalhostAppUrl.tenant.id);
      expect(validWithLocalhostAppUrl.tenant.customDomain).toContain(".example.net");
    });

    it("maps duplicate slug and duplicate customDomain to 409 SuperAdminError without partial records", async () => {
      const slug = uniqueSlug("co-dup");
      const domain = `${slug}.example.vn`;

      const first = await createTeacherTenant(db, {
        slug,
        name: "Cô Gốc",
        brandName: "Lớp Cô Gốc",
        customDomain: domain,
        teacherFullName: "Cô Gốc",
        teacherPhone: "0912345001",
      });
      createdTenantIds.push(first.tenant.id);

      await expect(
        createTeacherTenant(db, {
          slug,
          name: "Cô Trùng Slug",
          brandName: "Cô Trùng Slug",
          teacherFullName: "Cô 2",
          teacherPhone: "0912345002",
        })
      ).rejects.toMatchObject({ status: 409, code: "SLUG_CONFLICT" });

      const otherSlug = uniqueSlug("co-dup-domain");
      await expect(
        createTeacherTenant(db, {
          slug: otherSlug,
          name: "Cô Trùng Domain",
          brandName: "Cô Trùng Domain",
          customDomain: domain,
          teacherFullName: "Cô 3",
          teacherPhone: "0912345003",
        })
      ).rejects.toMatchObject({ status: 409, code: "CUSTOM_DOMAIN_CONFLICT" });

      expect(
        await db.tenant.findUnique({ where: { slug: otherSlug } })
      ).toBeNull();
    });
  });

  describe("listTenants", () => {
    it("returns tenants ordered by createdAt with siteSetting, teacher/student counts, and teacher users", async () => {
      const t1 = await createTeacherTenant(db, {
        slug: uniqueSlug("co-list-1"),
        name: "Cô List 1",
        brandName: "Thương hiệu 1",
        teacherFullName: "Cô Một",
        teacherPhone: "0912345101",
      });
      const t2 = await createTeacherTenant(db, {
        slug: uniqueSlug("co-list-2"),
        name: "Cô List 2",
        brandName: "Thương hiệu 2",
        teacherFullName: "Cô Hai",
        teacherPhone: "0912345102",
      });
      createdTenantIds.push(t1.tenant.id, t2.tenant.id);

      await db.user.createMany({
        data: [
          {
            tenantId: t1.tenant.id,
            phone: "0988000101",
            fullName: "HS 1",
            role: UserRole.STUDENT,
          },
          {
            tenantId: t1.tenant.id,
            phone: "0988000102",
            fullName: "HS 2",
            role: UserRole.STUDENT,
          },
        ],
      });

      const all = await listTenants(db);
      const idx1 = all.findIndex((t) => t.id === t1.tenant.id);
      const idx2 = all.findIndex((t) => t.id === t2.tenant.id);

      expect(idx1).toBeGreaterThanOrEqual(0);
      expect(idx2).toBeGreaterThan(idx1);

      const item1 = all[idx1];
      expect(item1.siteSetting?.brandName).toBe("Thương hiệu 1");
      expect(item1._count).toEqual({ teachers: 1, assistants: 0, students: 2 });
      expect(item1.teachers).toHaveLength(1);
      expect(item1.teachers[0]).toMatchObject({
        id: t1.teacher.id,
        fullName: "Cô Một",
        phone: "0912345101",
        mustChangePassword: true,
        isActive: true,
      });

      const item2 = all[idx2];
      expect(item2._count).toEqual({ teachers: 1, assistants: 0, students: 0 });

      await db.user.create({
        data: {
          tenantId: t1.tenant.id,
          phone: "0988000103",
          fullName: "Trợ giảng 1",
          role: UserRole.ASSISTANT,
        },
      });
      const afterAssistant = await listTenants(db);
      const updatedItem1 = afterAssistant.find((t) => t.id === t1.tenant.id)!;
      expect(updatedItem1._count).toEqual({
        teachers: 1,
        assistants: 1,
        students: 2,
      });
    });
  });

  describe("updateTenantConfig", () => {
    it("updates slug, name, brandName (synced to SiteSetting), customDomain, and isActive", async () => {
      const initialSlug = uniqueSlug("co-upd");
      const created = await createTeacherTenant(db, {
        slug: initialSlug,
        name: "Tên Cũ",
        brandName: "Brand Cũ",
        customDomain: `${initialSlug}.example.vn`,
        teacherFullName: "Cô Update",
        teacherPhone: "0912345201",
      });
      createdTenantIds.push(created.tenant.id);

      const newSlug = uniqueSlug("co-upd-new");
      const updated = await updateTenantConfig(db, created.tenant.id, {
        slug: newSlug,
        name: "Tên Mới",
        brandName: "Brand Mới",
        customDomain: "",
        isActive: false,
      });

      expect(updated.slug).toBe(newSlug);
      expect(updated.name).toBe("Tên Mới");
      expect(updated.customDomain).toBeNull();
      expect(updated.isActive).toBe(false);
      expect(updated.siteSetting?.brandName).toBe("Brand Mới");

      const restored = await updateTenantConfig(db, created.tenant.id, {
        customDomain: `${newSlug}.custom.vn`,
        isActive: true,
      });
      expect(restored.customDomain).toBe(`${newSlug}.custom.vn`);
      expect(restored.isActive).toBe(true);
    });

    it("throws 404 on unknown tenant and 409 on conflicting slug/customDomain", async () => {
      await expect(
        updateTenantConfig(db, "nonexistent-tenant-id", { name: "X" })
      ).rejects.toMatchObject({ status: 404, code: "TENANT_NOT_FOUND" });

      const t1 = await createTeacherTenant(db, {
        slug: uniqueSlug("co-c1"),
        name: "Cô 1",
        brandName: "Cô 1",
        customDomain: `${uniqueSlug("d1")}.example.vn`,
        teacherFullName: "Cô 1",
        teacherPhone: "0912345301",
      });
      const t2 = await createTeacherTenant(db, {
        slug: uniqueSlug("co-c2"),
        name: "Cô 2",
        brandName: "Cô 2",
        teacherFullName: "Cô 2",
        teacherPhone: "0912345302",
      });
      createdTenantIds.push(t1.tenant.id, t2.tenant.id);

      await expect(
        updateTenantConfig(db, t2.tenant.id, { slug: t1.tenant.slug })
      ).rejects.toMatchObject({ status: 409, code: "SLUG_CONFLICT" });

      await expect(
        updateTenantConfig(db, t2.tenant.id, {
          customDomain: t1.tenant.customDomain,
        })
      ).rejects.toMatchObject({ status: 409, code: "CUSTOM_DOMAIN_CONFLICT" });

      process.env.BASE_DOMAIN = "webchambai.vn";
      process.env.APP_URL = "https://admin.webchambai-app.vn";

      for (const badDomain of [
        "127.0.0.1",
        "webchambai.vn",
        "co-lan.webchambai.vn",
        "admin.webchambai-app.vn",
      ]) {
        await expect(
          updateTenantConfig(db, t2.tenant.id, { customDomain: badDomain })
        ).rejects.toMatchObject({ status: 400, code: "INVALID_CUSTOM_DOMAIN" });
      }
    });
  });

  describe("resetTenantTeacherPassword", () => {
    it("resets teacher password to default 123456 with mustChangePassword: true and isolates across tenants/roles", async () => {
      const tA = await createTeacherTenant(db, {
        slug: uniqueSlug("co-rst-a"),
        name: "Cô Reset A",
        brandName: "Cô Reset A",
        teacherFullName: "Cô A",
        teacherPhone: "0912345401",
        teacherPassword: "OldPassword1",
        mustChangePassword: false,
      });
      const tB = await createTeacherTenant(db, {
        slug: uniqueSlug("co-rst-b"),
        name: "Cô Reset B",
        brandName: "Cô Reset B",
        teacherFullName: "Cô B",
        teacherPhone: "0912345402",
        teacherPassword: "TeacherBPassword",
        mustChangePassword: false,
      });
      createdTenantIds.push(tA.tenant.id, tB.tenant.id);

      const studentA = await db.user.create({
        data: {
          tenantId: tA.tenant.id,
          phone: "0988000401",
          fullName: "HS A",
          role: UserRole.STUDENT,
        },
      });
      const superAdmin = await db.user.create({
        data: {
          tenantId: null,
          phone: "0900000401",
          fullName: "SA",
          role: UserRole.SUPER_ADMIN,
        },
      });
      createdUserIds.push(studentA.id, superAdmin.id);

      // Reset teacher A to default "123456"
      const resetRes = await resetTenantTeacherPassword(db, {
        tenantId: tA.tenant.id,
        teacherUserId: tA.teacher.id,
      });
      expect(resetRes.mustChangePassword).toBe(true);

      const storedA = await db.user.findUnique({ where: { id: tA.teacher.id } });
      expect(storedA?.mustChangePassword).toBe(true);
      expect(await verifyPassword("123456", storedA!.passwordHash!)).toBe(true);

      // Cross-tenant attempt must fail with 404 and leave teacher B untouched
      await expect(
        resetTenantTeacherPassword(db, {
          tenantId: tA.tenant.id,
          teacherUserId: tB.teacher.id,
        })
      ).rejects.toMatchObject({ status: 404, code: "TEACHER_NOT_FOUND" });

      const storedB = await db.user.findUnique({ where: { id: tB.teacher.id } });
      expect(storedB?.mustChangePassword).toBe(false);
      expect(
        await verifyPassword("TeacherBPassword", storedB!.passwordHash!)
      ).toBe(true);

      // Cannot reset SUPER_ADMIN or STUDENT
      await expect(
        resetTenantTeacherPassword(db, {
          tenantId: tA.tenant.id,
          teacherUserId: superAdmin.id,
        })
      ).rejects.toBeInstanceOf(SuperAdminError);

      await expect(
        resetTenantTeacherPassword(db, {
          tenantId: tA.tenant.id,
          teacherUserId: studentA.id,
        })
      ).rejects.toBeInstanceOf(SuperAdminError);
    });

    it("revokes all active sessions for the reset teacher while keeping other users' sessions intact", async () => {
      const tA = await createTeacherTenant(db, {
        slug: uniqueSlug("co-sess-a"),
        name: "Cô Session A",
        brandName: "Cô Session A",
        teacherFullName: "Cô Session A",
        teacherPhone: "0912345411",
        teacherPassword: "OldPassword1",
        mustChangePassword: false,
      });
      const tB = await createTeacherTenant(db, {
        slug: uniqueSlug("co-sess-b"),
        name: "Cô Session B",
        brandName: "Cô Session B",
        teacherFullName: "Cô Session B",
        teacherPhone: "0912345412",
        teacherPassword: "TeacherBPassword",
        mustChangePassword: false,
      });
      createdTenantIds.push(tA.tenant.id, tB.tenant.id);

      const studentA = await db.user.create({
        data: {
          tenantId: tA.tenant.id,
          phone: "0988000411",
          fullName: "HS Session A",
          role: UserRole.STUDENT,
        },
      });
      createdUserIds.push(studentA.id);

      const teacherASession1 = await createSession(db, {
        userId: tA.teacher.id,
        tenantId: tA.tenant.id,
        role: UserRole.TEACHER,
      });
      const teacherASession2 = await createSession(db, {
        userId: tA.teacher.id,
        tenantId: tA.tenant.id,
        role: UserRole.TEACHER,
      });
      const teacherBSession = await createSession(db, {
        userId: tB.teacher.id,
        tenantId: tB.tenant.id,
        role: UserRole.TEACHER,
      });
      const studentASession = await createSession(db, {
        userId: studentA.id,
        tenantId: tA.tenant.id,
        role: UserRole.STUDENT,
      });

      expect(
        await validateSessionToken(db, teacherASession1.rawToken, {
          expectedTenantId: tA.tenant.id,
        })
      ).not.toBeNull();
      expect(
        await validateSessionToken(db, teacherASession2.rawToken, {
          expectedTenantId: tA.tenant.id,
        })
      ).not.toBeNull();

      await resetTenantTeacherPassword(db, {
        tenantId: tA.tenant.id,
        teacherUserId: tA.teacher.id,
      });

      expect(
        await db.session.count({ where: { userId: tA.teacher.id } })
      ).toBe(0);
      expect(
        await validateSessionToken(db, teacherASession1.rawToken, {
          expectedTenantId: tA.tenant.id,
        })
      ).toBeNull();
      expect(
        await validateSessionToken(db, teacherASession2.rawToken, {
          expectedTenantId: tA.tenant.id,
        })
      ).toBeNull();

      // Other users' sessions remain valid
      const validatedB = await validateSessionToken(db, teacherBSession.rawToken, {
        expectedTenantId: tB.tenant.id,
      });
      expect(validatedB?.user.id).toBe(tB.teacher.id);

      const validatedStudent = await validateSessionToken(
        db,
        studentASession.rawToken,
        {
          expectedTenantId: tA.tenant.id,
        }
      );
      expect(validatedStudent?.user.id).toBe(studentA.id);

      // Teacher A can still sign in with the reset default password
      const reLogin = await loginWithPhone(db, {
        tenantId: tA.tenant.id,
        phone: "0912345411",
        password: "123456",
      });
      expect(reLogin.user.id).toBe(tA.teacher.id);
      expect(reLogin.user.mustChangePassword).toBe(true);
    });
  });

  describe("reserved slugs & tenant users management (listTenantUsers, toggleTenantUserActive, resetTenantUserPassword)", () => {
    it("blocks 'lich-hoc' and 'trial-exams' in RESERVED_SLUGS on create and update", async () => {
      for (const reserved of ["lich-hoc", "trial-exams"]) {
        await expect(
          createTeacherTenant(db, {
            slug: reserved,
            name: "Test Reserved",
            teacherFullName: "Cô Test",
            teacherPhone: "0912345777",
          })
        ).rejects.toMatchObject({ code: "RESERVED_SLUG", status: 400 });
      }

      const valid = await createTeacherTenant(db, {
        slug: uniqueSlug("co-valid-slug"),
        name: "Cô Valid",
        teacherFullName: "Cô Valid",
        teacherPhone: "0912345778",
      });
      createdTenantIds.push(valid.tenant.id);

      await expect(
        updateTenantConfig(db, valid.tenant.id, { slug: "lich-hoc" })
      ).rejects.toMatchObject({ code: "RESERVED_SLUG", status: 400 });

      await expect(
        updateTenantConfig(db, valid.tenant.id, { slug: "trial-exams" })
      ).rejects.toMatchObject({ code: "RESERVED_SLUG", status: 400 });
    });

    it("lists tenant users strictly scoped to tenantId and supports toggleTenantUserActive & resetTenantUserPassword with session revocation", async () => {
      const tA = await createTeacherTenant(db, {
        slug: uniqueSlug("co-users-a"),
        name: "Cô Users A",
        teacherFullName: "Cô Users A",
        teacherPhone: "0912345801",
      });
      const tB = await createTeacherTenant(db, {
        slug: uniqueSlug("co-users-b"),
        name: "Cô Users B",
        teacherFullName: "Cô Users B",
        teacherPhone: "0912345802",
      });
      createdTenantIds.push(tA.tenant.id, tB.tenant.id);

      const studentA = await db.user.create({
        data: {
          tenantId: tA.tenant.id,
          phone: "0988000801",
          fullName: "Học Sinh A",
          schoolGrade: "12A",
          role: UserRole.STUDENT,
          isActive: true,
        },
      });
      const studentB = await db.user.create({
        data: {
          tenantId: tB.tenant.id,
          phone: "0988000802",
          fullName: "Học Sinh B",
          role: UserRole.STUDENT,
          isActive: true,
        },
      });
      const sa = await db.user.create({
        data: {
          tenantId: null,
          phone: "0900000801",
          fullName: "SA Global",
          role: UserRole.SUPER_ADMIN,
        },
      });
      createdUserIds.push(studentA.id, studentB.id, sa.id);

      const listA = await listTenantUsers(db, { tenantId: tA.tenant.id });
      const idsA = listA.map((u) => u.id);
      expect(idsA).toContain(tA.teacher.id);
      expect(idsA).toContain(studentA.id);
      expect(idsA).not.toContain(studentB.id);
      expect(idsA).not.toContain(sa.id);

      const filteredSearch = await listTenantUsers(db, {
        tenantId: tA.tenant.id,
        role: UserRole.STUDENT,
        search: "0988000801",
      });
      expect(filteredSearch).toHaveLength(1);
      expect(filteredSearch[0]?.id).toBe(studentA.id);

      const stuSess = await createSession(db, {
        userId: studentA.id,
        tenantId: tA.tenant.id,
        role: UserRole.STUDENT,
      });

      // Reset student password -> sets 123456, mustChangePassword: true, revokes sessions
      const resetStu = await resetTenantUserPassword(db, {
        tenantId: tA.tenant.id,
        userId: studentA.id,
      });
      expect(resetStu.mustChangePassword).toBe(true);
      expect(await db.session.count({ where: { userId: studentA.id } })).toBe(0);

      const stuLogin = await loginWithPhone(db, {
        tenantId: tA.tenant.id,
        phone: "0988000801",
        password: "123456",
      });
      expect(stuLogin.user.id).toBe(studentA.id);
      expect(stuLogin.user.mustChangePassword).toBe(true);
      void stuSess;

      // Deactivate student -> revokes sessions
      const locked = await toggleTenantUserActive(db, {
        tenantId: tA.tenant.id,
        userId: studentA.id,
        isActive: false,
      });
      expect(locked.isActive).toBe(false);
      expect(await db.session.count({ where: { userId: studentA.id } })).toBe(0);

      // Cross-tenant & SUPER_ADMIN blocked
      await expect(
        toggleTenantUserActive(db, {
          tenantId: tA.tenant.id,
          userId: studentB.id,
          isActive: false,
        })
      ).rejects.toMatchObject({ status: 404 });

      await expect(
        resetTenantUserPassword(db, {
          tenantId: tA.tenant.id,
          userId: sa.id,
        })
      ).rejects.toBeInstanceOf(SuperAdminError);
    });
  });

  describe("createTenantTeacher", () => {
    it("adds an extra TEACHER account to an existing tenant, enforces per-tenant phone uniqueness, and supports login", async () => {
      const created = await createTeacherTenant(db, {
        slug: uniqueSlug("co-extra-teacher"),
        name: "Không gian Nhiều GV",
        brandName: "Lớp Nhiều GV",
        teacherFullName: "Cô Chính",
        teacherPhone: "0912345950",
      });
      createdTenantIds.push(created.tenant.id);

      const secondTeacher = await createTenantTeacher(db, {
        tenantId: created.tenant.id,
        fullName: "  Thầy Phụ Trách  ",
        phone: "+84 912.345.951",
      });
      expect(secondTeacher.role).toBe(UserRole.TEACHER);
      expect(secondTeacher.tenantId).toBe(created.tenant.id);
      expect(secondTeacher.phone).toBe("0912345951");
      expect(secondTeacher.fullName).toBe("Thầy Phụ Trách");
      expect(secondTeacher.mustChangePassword).toBe(true);
      expect(secondTeacher.isActive).toBe(true);

      const loginRes = await loginWithPhone(db, {
        tenantId: created.tenant.id,
        phone: "0912345951",
        password: "123456",
      });
      expect(loginRes.user.id).toBe(secondTeacher.id);

      // Duplicate phone in same tenant -> 409 PHONE_CONFLICT
      await expect(
        createTenantTeacher(db, {
          tenantId: created.tenant.id,
          fullName: "Trùng SĐT",
          phone: "0912345951",
        })
      ).rejects.toMatchObject({ status: 409, code: "PHONE_CONFLICT" });

      // Unknown tenant -> 404 TENANT_NOT_FOUND
      await expect(
        createTenantTeacher(db, {
          tenantId: "missing-tenant-id",
          fullName: "GV Ẩn",
          phone: "0912345952",
        })
      ).rejects.toMatchObject({ status: 404, code: "TENANT_NOT_FOUND" });

      // Invalid phone & weak password
      await expect(
        createTenantTeacher(db, {
          tenantId: created.tenant.id,
          fullName: "GV Lỗi",
          phone: "12345",
        })
      ).rejects.toBeInstanceOf(InvalidPhoneError);

      await expect(
        createTenantTeacher(db, {
          tenantId: created.tenant.id,
          fullName: "GV Mật khẩu yếu",
          phone: "0912345953",
          password: "123",
        })
      ).rejects.toMatchObject({ status: 400, code: "WEAK_PASSWORD" });
    });
  });
});
