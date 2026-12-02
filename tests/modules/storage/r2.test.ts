import { afterEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";
import type { AuthenticatedUser } from "@/modules/auth/session";
import type { ResolvedTenant } from "@/modules/tenant/resolve";
import * as r2Module from "@/modules/storage/r2";
import {
  StorageValidationError,
  type UploadPurpose,
  createPresignedDownloadUrlForTenant,
  createPresignedUpload,
  createR2Client,
  deleteObjectFromR2BestEffort,
  validateAndBuildUploadSpec,
} from "@/modules/storage/r2";

const mockResolveTenantFromRequest = vi.fn();
const mockGetCurrentTenantSession = vi.fn();

vi.mock("@/modules/tenant/resolve", () => ({
  resolveTenantFromRequest: (request: Request) =>
    mockResolveTenantFromRequest(request),
}));

vi.mock("@/modules/auth/cookies", () => ({
  getCurrentTenantSession: (tenant: ResolvedTenant | null) =>
    mockGetCurrentTenantSession(tenant),
}));

import { POST } from "@/app/api/storage/presign/route";

function makeTenant(overrides?: Partial<ResolvedTenant>): ResolvedTenant {
  return {
    id: "tenantA",
    slug: "co-lan",
    name: "Lớp Cô Lan",
    customDomain: null,
    isActive: true,
    ...overrides,
  };
}

function makeUser(overrides?: Partial<AuthenticatedUser>): AuthenticatedUser {
  return {
    id: "user-1",
    tenantId: "tenantA",
    role: UserRole.STUDENT,
    fullName: "Nguyễn Văn A",
    phone: "0912345678",
    mustChangePassword: false,
    ...overrides,
  };
}

function expectStorageErrorStatus(fn: () => unknown, status: number) {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(StorageValidationError);
  expect((caught as StorageValidationError).status).toBe(status);
}

async function expectAsyncStorageErrorStatus(
  promise: Promise<unknown>,
  status: number
) {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(StorageValidationError);
  expect((caught as StorageValidationError).status).toBe(status);
}

describe("Cloudflare R2 private storage service (Review Focus #4 & #5)", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.clearAllMocks();
  });

  function setTestR2Env() {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ??
      "postgresql://postgres:postgres@127.0.0.1:5432/postgres";
    process.env.APP_URL = "http://localhost:3000";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-longer-than-32-characters";
    process.env.R2_ACCOUNT_ID = "test-account-id";
    process.env.R2_ACCESS_KEY_ID = "test-access-key-id";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret-access-key";
    process.env.R2_BUCKET_NAME = "webchambai-private";
    delete process.env.R2_ENDPOINT_URL;
  }

  describe("role authorization & tenant isolation on upload spec", () => {
    const teacherOnlyPurposes: UploadPurpose[] = [
      "EXAM_PDF",
      "SOLUTION_PDF",
      "LESSON_ASSET",
      "BRAND_ASSET",
    ];

    it("blocks STUDENT (403 StorageValidationError) from teacher-only upload purposes", () => {
      const student = makeUser({ role: UserRole.STUDENT, tenantId: "tenantA" });

      for (const purpose of teacherOnlyPurposes) {
        expectStorageErrorStatus(
          () =>
            validateAndBuildUploadSpec({
              user: student,
              tenantId: "tenantA",
              purpose,
              contentType: "image/png",
              contentLength: 1024,
            }),
          403
        );
      }
    });

    it("allows STUDENT for ESSAY_PHOTO and TUITION_RECEIPT, and TEACHER for all purposes under tenants/<tenantId>/...", () => {
      const student = makeUser({ role: UserRole.STUDENT, tenantId: "tenantA" });
      const teacher = makeUser({ role: UserRole.TEACHER, tenantId: "tenantA" });

      const essaySpec = validateAndBuildUploadSpec({
        user: student,
        tenantId: "tenantA",
        purpose: "ESSAY_PHOTO",
        contentType: "image/jpeg",
        contentLength: 512_000,
      });
      expect(essaySpec.key).toMatch(
        /^tenants\/tenantA\/essays\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.jpg$/
      );

      const receiptSpec = validateAndBuildUploadSpec({
        user: student,
        tenantId: "tenantA",
        purpose: "TUITION_RECEIPT",
        contentType: "image/webp",
        contentLength: 256_000,
      });
      expect(receiptSpec.key).toMatch(
        /^tenants\/tenantA\/receipts\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.webp$/
      );

      const brandSpec = validateAndBuildUploadSpec({
        user: teacher,
        tenantId: "tenantA",
        purpose: "BRAND_ASSET",
        contentType: "image/png",
        contentLength: 1024,
      });
      expect(brandSpec.key).toMatch(
        /^tenants\/tenantA\/branding\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/
      );
    });

    it("rejects cross-tenant uploads (tenantA user -> tenantB) and null tenantId users with 403", () => {
      const tenantATeacher = makeUser({
        role: UserRole.TEACHER,
        tenantId: "tenantA",
      });
      const superAdmin = makeUser({
        role: UserRole.SUPER_ADMIN,
        tenantId: null,
      });

      expectStorageErrorStatus(
        () =>
          validateAndBuildUploadSpec({
            user: tenantATeacher,
            tenantId: "tenantB",
            purpose: "EXAM_PDF",
            contentType: "application/pdf",
            contentLength: 1024,
          }),
        403
      );

      expectStorageErrorStatus(
        () =>
          validateAndBuildUploadSpec({
            user: superAdmin,
            tenantId: "tenantA",
            purpose: "ESSAY_PHOTO",
            contentType: "image/png",
            contentLength: 1024,
          }),
        403
      );
    });

    it("rejects invalid or path-traversal tenantId values with 400", () => {
      const badTenantIds = [
        "",
        "   ",
        "../tenantA",
        "tenantA/sub",
        "tenantA\\sub",
        "tenantA.b",
        "tenantA b",
        "tenantA\0",
      ];

      for (const badTenantId of badTenantIds) {
        const user = makeUser({
          role: UserRole.TEACHER,
          tenantId: badTenantId,
        });
        expectStorageErrorStatus(
          () =>
            validateAndBuildUploadSpec({
              user,
              tenantId: badTenantId,
              purpose: "EXAM_PDF",
              contentType: "application/pdf",
              contentLength: 1024,
            }),
          400
        );
      }
    });
  });

  describe("MIME type, size, and key generation rules", () => {
    it("rejects dangerous or unsupported MIME types (text/html, application/x-msdownload, image/svg+xml)", () => {
      const teacher = makeUser({ role: UserRole.TEACHER, tenantId: "tenantA" });
      const student = makeUser({ role: UserRole.STUDENT, tenantId: "tenantA" });

      const dangerousMimes = [
        "text/html",
        "application/x-msdownload",
        "image/svg+xml",
        "application/javascript",
      ];

      for (const mime of dangerousMimes) {
        expect(() =>
          validateAndBuildUploadSpec({
            user: teacher,
            tenantId: "tenantA",
            purpose: "EXAM_PDF",
            contentType: mime,
            contentLength: 1024,
          })
        ).toThrow(StorageValidationError);

        expect(() =>
          validateAndBuildUploadSpec({
            user: student,
            tenantId: "tenantA",
            purpose: "ESSAY_PHOTO",
            contentType: mime,
            contentLength: 1024,
          })
        ).toThrow(StorageValidationError);
      }

      // PDF is rejected for image-only purposes
      expect(() =>
        validateAndBuildUploadSpec({
          user: student,
          tenantId: "tenantA",
          purpose: "ESSAY_PHOTO",
          contentType: "application/pdf",
          contentLength: 1024,
        })
      ).toThrow(StorageValidationError);

      expect(() =>
        validateAndBuildUploadSpec({
          user: teacher,
          tenantId: "tenantA",
          purpose: "BRAND_ASSET",
          contentType: "application/pdf",
          contentLength: 1024,
        })
      ).toThrow(StorageValidationError);
    });

    it("rejects contentLength <= 0, non-integer, NaN, and oversized payloads", () => {
      const teacher = makeUser({ role: UserRole.TEACHER, tenantId: "tenantA" });
      const student = makeUser({ role: UserRole.STUDENT, tenantId: "tenantA" });

      for (const badLength of [
        0,
        -1,
        1.5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
      ]) {
        expect(() =>
          validateAndBuildUploadSpec({
            user: teacher,
            tenantId: "tenantA",
            purpose: "EXAM_PDF",
            contentType: "application/pdf",
            contentLength: badLength,
          })
        ).toThrow(StorageValidationError);
      }

      // ESSAY_PHOTO max 2MB
      expect(() =>
        validateAndBuildUploadSpec({
          user: student,
          tenantId: "tenantA",
          purpose: "ESSAY_PHOTO",
          contentType: "image/jpeg",
          contentLength: 2 * 1024 * 1024 + 1,
        })
      ).toThrow(StorageValidationError);

      // EXAM_PDF max 25MB
      expect(() =>
        validateAndBuildUploadSpec({
          user: teacher,
          tenantId: "tenantA",
          purpose: "EXAM_PDF",
          contentType: "application/pdf",
          contentLength: 25 * 1024 * 1024 + 1,
        })
      ).toThrow(StorageValidationError);

      // BRAND_ASSET max 5MB
      expect(() =>
        validateAndBuildUploadSpec({
          user: teacher,
          tenantId: "tenantA",
          purpose: "BRAND_ASSET",
          contentType: "image/png",
          contentLength: 5 * 1024 * 1024 + 1,
        })
      ).toThrow(StorageValidationError);

      // Exact max boundary succeeds
      const exactMax = validateAndBuildUploadSpec({
        user: student,
        tenantId: "tenantA",
        purpose: "ESSAY_PHOTO",
        contentType: "image/png",
        contentLength: 2 * 1024 * 1024,
      });
      expect(exactMax.maxBytes).toBe(2 * 1024 * 1024);
    });

    it("normalizes MIME parameters/casing and generates tenant-namespaced UUID-only UTC keys", () => {
      const teacher = makeUser({ role: UserRole.TEACHER, tenantId: "tenantA" });
      const now = new Date("2026-03-01T00:15:00.000Z");

      const pdfSpec = validateAndBuildUploadSpec({
        user: teacher,
        tenantId: "tenantA",
        purpose: "EXAM_PDF",
        contentType: " Application/PDF ; charset=utf-8 ",
        contentLength: 1024,
        now,
      });

      expect(pdfSpec.contentType).toBe("application/pdf");
      expect(pdfSpec.maxBytes).toBe(25 * 1024 * 1024);
      expect(pdfSpec.key).toMatch(
        /^tenants\/[a-z0-9_-]+\/exams\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/i
      );
      expect(pdfSpec.key).toMatch(
        /^tenants\/tenantA\/exams\/2026\/03\/[0-9a-f-]{36}\.pdf$/
      );

      const solutionSpec = validateAndBuildUploadSpec({
        user: teacher,
        tenantId: "tenantA",
        purpose: "SOLUTION_PDF",
        contentType: "IMAGE/JPEG; quality=90",
        contentLength: 2048,
        now,
      });
      expect(solutionSpec.contentType).toBe("image/jpeg");
      expect(solutionSpec.key).toMatch(
        /^tenants\/tenantA\/solutions\/2026\/03\/[0-9a-f-]{36}\.jpg$/
      );
    });
  });

  describe("presigned upload & tenant-scoped download URLs", () => {
    it("does not export unscoped createPresignedDownloadUrl", () => {
      expect("createPresignedDownloadUrl" in r2Module).toBe(false);
    });

    it("creates signed upload and tenant-scoped download URLs pointing to R2 with expected expirations", async () => {
      setTestR2Env();
      const teacher = makeUser({ role: UserRole.TEACHER, tenantId: "tenantA" });

      const upload = await createPresignedUpload({
        user: teacher,
        tenantId: "tenantA",
        purpose: "EXAM_PDF",
        contentType: "application/pdf",
        contentLength: 4096,
        now: new Date("2026-11-29T08:00:00.000Z"),
      });

      expect(upload.expiresIn).toBe(900);
      expect(upload.key).toMatch(
        /^tenants\/tenantA\/exams\/2026\/11\/[0-9a-f-]{36}\.pdf$/
      );
      expect(upload.uploadUrl).toMatch(
        /^https:\/\/webchambai-private\.test-account-id\.r2\.cloudflarestorage\.com\//
      );
      expect(upload.uploadUrl).toContain("X-Amz-Signature=");
      expect(upload.uploadUrl).toContain("X-Amz-Expires=900");

      const downloadUrl = await createPresignedDownloadUrlForTenant(
        "tenantA",
        upload.key
      );
      expect(downloadUrl).toMatch(
        /^https:\/\/webchambai-private\.test-account-id\.r2\.cloudflarestorage\.com\//
      );
      expect(downloadUrl).toContain("X-Amz-Signature=");
      expect(downloadUrl).toContain("X-Amz-Expires=7200");
    });

    it("createR2Client() resolves R2_ENDPOINT_URL with forcePathStyle: true when set, and Cloudflare R2 with forcePathStyle: false when omitted", async () => {
      setTestR2Env();
      delete process.env.R2_ENDPOINT_URL;

      const prodClient = createR2Client();
      expect(prodClient.config.forcePathStyle).toBe(false);
      const prodEndpoint = await prodClient.config.endpoint?.();
      expect(prodEndpoint?.protocol).toBe("https:");
      expect(prodEndpoint?.hostname).toBe(
        "test-account-id.r2.cloudflarestorage.com"
      );

      process.env.R2_ENDPOINT_URL = "http://127.0.0.1:4566";
      const localClient = createR2Client();
      expect(localClient.config.forcePathStyle).toBe(true);
      const localEndpoint = await localClient.config.endpoint?.();
      expect(localEndpoint?.protocol).toBe("http:");
      expect(localEndpoint?.hostname).toBe("127.0.0.1");
      expect(localEndpoint?.port).toBe(4566);

      const teacher = makeUser({ role: UserRole.TEACHER, tenantId: "tenantA" });
      const upload = await createPresignedUpload({
        user: teacher,
        tenantId: "tenantA",
        purpose: "EXAM_PDF",
        contentType: "application/pdf",
        contentLength: 1024,
      });
      expect(upload.uploadUrl).toMatch(
        /^http:\/\/127\.0\.0\.1:4566\/webchambai-private\/tenants\/tenantA\/exams\//
      );
    });

    it("rejects cross-tenant keys (403), prefix collisions (403), and un-namespaced keys (403)", async () => {
      setTestR2Env();

      await expectAsyncStorageErrorStatus(
        createPresignedDownloadUrlForTenant(
          "tenantB",
          "tenants/tenantA/exams/2026/11/uuid.pdf"
        ),
        403
      );

      await expectAsyncStorageErrorStatus(
        createPresignedDownloadUrlForTenant(
          "tenantA",
          "tenants/tenantA2/exams/2026/11/uuid.pdf"
        ),
        403
      );

      await expectAsyncStorageErrorStatus(
        createPresignedDownloadUrlForTenant(
          "tenantA",
          "exams/2026/11/uuid.pdf"
        ),
        403
      );
    });

    it("rejects empty, path-traversal keys, invalid tenantId, and invalid expiration in createPresignedDownloadUrlForTenant", async () => {
      setTestR2Env();

      for (const badKey of [
        "",
        "   ",
        "../secret.pdf",
        "tenants/tenantA/../tenantB/secret.pdf",
        "/tenants/tenantA/a.pdf",
        "tenants\\tenantA\\a.pdf",
        "tenants/tenantA/a.pdf\0",
      ]) {
        await expectAsyncStorageErrorStatus(
          createPresignedDownloadUrlForTenant("tenantA", badKey),
          400
        );
      }

      for (const badTenantId of ["", "  ", "../tenantA", "tenantA/sub", "a.b"]) {
        await expectAsyncStorageErrorStatus(
          createPresignedDownloadUrlForTenant(
            badTenantId,
            "tenants/tenantA/exams/2026/11/uuid.pdf"
          ),
          400
        );
      }

      for (const badExpiry of [0, -10, 1.5, Number.NaN]) {
        await expectAsyncStorageErrorStatus(
          createPresignedDownloadUrlForTenant(
            "tenantA",
            "tenants/tenantA/exams/2026/11/uuid.pdf",
            badExpiry
          ),
          400
        );
      }
    });
  });

  describe("POST /api/storage/presign", () => {
    it("returns 400 when tenant cannot be resolved from request", async () => {
      mockResolveTenantFromRequest.mockResolvedValue({
        tenant: null,
        source: "none",
      });

      const res = await POST(
        new Request("http://localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "ESSAY_PHOTO",
            contentType: "image/jpeg",
            contentLength: 1024,
          }),
        })
      );

      expect(res.status).toBe(400);
      expect(mockGetCurrentTenantSession).not.toHaveBeenCalled();
    });

    it("returns 403 when tenant is disabled", async () => {
      mockResolveTenantFromRequest.mockResolvedValue({
        tenant: makeTenant({ isActive: false }),
        source: "subdomain",
      });

      const res = await POST(
        new Request("http://co-lan.localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "ESSAY_PHOTO",
            contentType: "image/jpeg",
            contentLength: 1024,
          }),
        })
      );

      expect(res.status).toBe(403);
      expect(mockGetCurrentTenantSession).not.toHaveBeenCalled();
    });

    it("returns 401 when unauthenticated for active tenant", async () => {
      const tenant = makeTenant();
      mockResolveTenantFromRequest.mockResolvedValue({
        tenant,
        source: "subdomain",
      });
      mockGetCurrentTenantSession.mockResolvedValue(null);

      const res = await POST(
        new Request("http://co-lan.localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "ESSAY_PHOTO",
            contentType: "image/jpeg",
            contentLength: 1024,
          }),
        })
      );

      expect(res.status).toBe(401);
      expect(mockGetCurrentTenantSession).toHaveBeenCalledWith(tenant);
    });

    it("returns 403 when user has not completed password change or profile phone", async () => {
      mockResolveTenantFromRequest.mockResolvedValue({
        tenant: makeTenant(),
        source: "subdomain",
      });
      mockGetCurrentTenantSession.mockResolvedValue({
        sessionId: "s1",
        expiresAt: new Date(Date.now() + 60_000),
        user: makeUser({ mustChangePassword: true }),
      });

      const res1 = await POST(
        new Request("http://co-lan.localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "ESSAY_PHOTO",
            contentType: "image/jpeg",
            contentLength: 1024,
          }),
        })
      );
      expect(res1.status).toBe(403);

      mockGetCurrentTenantSession.mockResolvedValue({
        sessionId: "s2",
        expiresAt: new Date(Date.now() + 60_000),
        user: makeUser({ phone: null, mustChangePassword: false }),
      });

      const res2 = await POST(
        new Request("http://co-lan.localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "ESSAY_PHOTO",
            contentType: "image/jpeg",
            contentLength: 1024,
          }),
        })
      );
      expect(res2.status).toBe(403);
    });

    it("returns 400 on invalid JSON or invalid Zod schema", async () => {
      mockResolveTenantFromRequest.mockResolvedValue({
        tenant: makeTenant(),
        source: "subdomain",
      });
      mockGetCurrentTenantSession.mockResolvedValue({
        sessionId: "s1",
        expiresAt: new Date(Date.now() + 60_000),
        user: makeUser({ role: UserRole.TEACHER }),
      });

      const badJsonRes = await POST(
        new Request("http://co-lan.localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{not-json",
        })
      );
      expect(badJsonRes.status).toBe(400);

      const badSchemaRes = await POST(
        new Request("http://co-lan.localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "UNKNOWN_PURPOSE",
            contentType: "",
            contentLength: -10,
          }),
        })
      );
      expect(badSchemaRes.status).toBe(400);
    });

    it("returns 403 when user tenantId differs from resolved tenant (cross-tenant defense-in-depth)", async () => {
      setTestR2Env();
      mockResolveTenantFromRequest.mockResolvedValue({
        tenant: makeTenant({ id: "tenantB", slug: "thay-minh" }),
        source: "subdomain",
      });
      mockGetCurrentTenantSession.mockResolvedValue({
        sessionId: "s1",
        expiresAt: new Date(Date.now() + 60_000),
        user: makeUser({ role: UserRole.STUDENT, tenantId: "tenantA" }),
      });

      const res = await POST(
        new Request("http://thay-minh.localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "ESSAY_PHOTO",
            contentType: "image/jpeg",
            contentLength: 1024,
          }),
        })
      );

      expect(res.status).toBe(403);
    });

    it("returns 403 when STUDENT requests EXAM_PDF and 200 with tenants/<tenantId>/... key on valid request", async () => {
      setTestR2Env();
      mockResolveTenantFromRequest.mockResolvedValue({
        tenant: makeTenant({ id: "tenantA" }),
        source: "subdomain",
      });
      mockGetCurrentTenantSession.mockResolvedValue({
        sessionId: "s1",
        expiresAt: new Date(Date.now() + 60_000),
        user: makeUser({ role: UserRole.STUDENT, tenantId: "tenantA" }),
      });

      const forbiddenRes = await POST(
        new Request("http://co-lan.localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "EXAM_PDF",
            contentType: "application/pdf",
            contentLength: 1024,
          }),
        })
      );
      expect(forbiddenRes.status).toBe(403);

      const okRes = await POST(
        new Request("http://co-lan.localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            purpose: "ESSAY_PHOTO",
            contentType: "image/jpeg",
            contentLength: 1024,
          }),
        })
      );
      expect(okRes.status).toBe(200);
      const data = await okRes.json();
      expect(data.expiresIn).toBe(900);
      expect(data.key).toMatch(
        /^tenants\/tenantA\/essays\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.jpg$/
      );
      expect(data.uploadUrl).toContain("X-Amz-Signature=");
    });
  });

  describe("deleteObjectFromR2BestEffort", () => {
    it("safely ignores null/invalid/cross-tenant keys and swallows S3 errors", async () => {
      // Null / blank / traversal / wrong-tenant keys never trigger S3 send or throw
      await expect(
        deleteObjectFromR2BestEffort("tenantA", null)
      ).resolves.toBeUndefined();
      await expect(
        deleteObjectFromR2BestEffort("tenantA", "../secret.pdf")
      ).resolves.toBeUndefined();
      await expect(
        deleteObjectFromR2BestEffort(
          "tenantA",
          "tenants/tenantB/exams/2026/12/file.pdf"
        )
      ).resolves.toBeUndefined();

      // Missing env vars still swallowed safely
      await expect(
        deleteObjectFromR2BestEffort(
          "tenantA",
          "tenants/tenantA/exams/2026/12/file.pdf"
        )
      ).resolves.toBeUndefined();
    });
  });
});
