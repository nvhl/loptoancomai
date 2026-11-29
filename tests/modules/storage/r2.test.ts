import { afterEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";
import type { AuthenticatedUser } from "@/modules/auth/session";
import {
  StorageValidationError,
  type UploadPurpose,
  createPresignedDownloadUrl,
  createPresignedUpload,
  validateAndBuildUploadSpec,
} from "@/modules/storage/r2";

const mockGetCurrentSession = vi.fn();

vi.mock("@/modules/auth/cookies", () => ({
  getCurrentSession: () => mockGetCurrentSession(),
}));

import { POST } from "@/app/api/storage/presign/route";

function makeUser(overrides?: Partial<AuthenticatedUser>): AuthenticatedUser {
  return {
    id: "user-1",
    role: UserRole.STUDENT,
    fullName: "Nguyễn Văn A",
    phone: "0912345678",
    mustChangePassword: false,
    ...overrides,
  };
}

describe("Cloudflare R2 private storage service (Review Focus #5)", () => {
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
  }

  describe("role authorization", () => {
    const teacherOnlyPurposes: UploadPurpose[] = [
      "EXAM_PDF",
      "SOLUTION_PDF",
      "LESSON_ASSET",
      "BRAND_ASSET",
    ];

    it("blocks STUDENT (403 StorageValidationError) from teacher-only upload purposes", () => {
      const student = makeUser({ role: UserRole.STUDENT });

      for (const purpose of teacherOnlyPurposes) {
        let caught: unknown;
        try {
          validateAndBuildUploadSpec({
            user: student,
            purpose,
            contentType: "image/png",
            contentLength: 1024,
          });
        } catch (err) {
          caught = err;
        }

        expect(caught).toBeInstanceOf(StorageValidationError);
        expect((caught as StorageValidationError).status).toBe(403);
      }
    });

    it("allows STUDENT for ESSAY_PHOTO and TUITION_RECEIPT, and TEACHER for all purposes", () => {
      const student = makeUser({ role: UserRole.STUDENT });
      const teacher = makeUser({ role: UserRole.TEACHER });

      const essaySpec = validateAndBuildUploadSpec({
        user: student,
        purpose: "ESSAY_PHOTO",
        contentType: "image/jpeg",
        contentLength: 512_000,
      });
      expect(essaySpec.key).toMatch(
        /^essays\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.jpg$/
      );

      const receiptSpec = validateAndBuildUploadSpec({
        user: student,
        purpose: "TUITION_RECEIPT",
        contentType: "image/webp",
        contentLength: 256_000,
      });
      expect(receiptSpec.key).toMatch(
        /^receipts\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.webp$/
      );

      const brandSpec = validateAndBuildUploadSpec({
        user: teacher,
        purpose: "BRAND_ASSET",
        contentType: "image/png",
        contentLength: 1024,
      });
      expect(brandSpec.key).toMatch(
        /^branding\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/
      );
    });
  });

  describe("MIME type, size, and key generation rules", () => {
    it("rejects dangerous or unsupported MIME types (text/html, application/x-msdownload, image/svg+xml)", () => {
      const teacher = makeUser({ role: UserRole.TEACHER });
      const student = makeUser({ role: UserRole.STUDENT });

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
            purpose: "EXAM_PDF",
            contentType: mime,
            contentLength: 1024,
          })
        ).toThrow(StorageValidationError);

        expect(() =>
          validateAndBuildUploadSpec({
            user: student,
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
          purpose: "ESSAY_PHOTO",
          contentType: "application/pdf",
          contentLength: 1024,
        })
      ).toThrow(StorageValidationError);

      expect(() =>
        validateAndBuildUploadSpec({
          user: teacher,
          purpose: "BRAND_ASSET",
          contentType: "application/pdf",
          contentLength: 1024,
        })
      ).toThrow(StorageValidationError);
    });

    it("rejects contentLength <= 0, non-integer, NaN, and oversized payloads", () => {
      const teacher = makeUser({ role: UserRole.TEACHER });
      const student = makeUser({ role: UserRole.STUDENT });

      for (const badLength of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() =>
          validateAndBuildUploadSpec({
            user: teacher,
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
          purpose: "ESSAY_PHOTO",
          contentType: "image/jpeg",
          contentLength: 2 * 1024 * 1024 + 1,
        })
      ).toThrow(StorageValidationError);

      // EXAM_PDF max 25MB
      expect(() =>
        validateAndBuildUploadSpec({
          user: teacher,
          purpose: "EXAM_PDF",
          contentType: "application/pdf",
          contentLength: 25 * 1024 * 1024 + 1,
        })
      ).toThrow(StorageValidationError);

      // BRAND_ASSET max 5MB
      expect(() =>
        validateAndBuildUploadSpec({
          user: teacher,
          purpose: "BRAND_ASSET",
          contentType: "image/png",
          contentLength: 5 * 1024 * 1024 + 1,
        })
      ).toThrow(StorageValidationError);

      // Exact max boundary succeeds
      const exactMax = validateAndBuildUploadSpec({
        user: student,
        purpose: "ESSAY_PHOTO",
        contentType: "image/png",
        contentLength: 2 * 1024 * 1024,
      });
      expect(exactMax.maxBytes).toBe(2 * 1024 * 1024);
    });

    it("normalizes MIME parameters/casing and generates UUID-only UTC keys", () => {
      const teacher = makeUser({ role: UserRole.TEACHER });
      const now = new Date("2026-03-01T00:15:00.000Z");

      const pdfSpec = validateAndBuildUploadSpec({
        user: teacher,
        purpose: "EXAM_PDF",
        contentType: " Application/PDF ; charset=utf-8 ",
        contentLength: 1024,
        now,
      });

      expect(pdfSpec.contentType).toBe("application/pdf");
      expect(pdfSpec.maxBytes).toBe(25 * 1024 * 1024);
      expect(pdfSpec.key).toMatch(
        /^exams\/2026\/03\/[0-9a-f-]{36}\.pdf$/
      );

      const solutionSpec = validateAndBuildUploadSpec({
        user: teacher,
        purpose: "SOLUTION_PDF",
        contentType: "IMAGE/JPEG; quality=90",
        contentLength: 2048,
        now,
      });
      expect(solutionSpec.contentType).toBe("image/jpeg");
      expect(solutionSpec.key).toMatch(
        /^solutions\/2026\/03\/[0-9a-f-]{36}\.jpg$/
      );
    });
  });

  describe("presigned upload & download URLs", () => {
    it("creates signed upload and download URLs pointing to R2 with expected expirations", async () => {
      setTestR2Env();
      const teacher = makeUser({ role: UserRole.TEACHER });

      const upload = await createPresignedUpload({
        user: teacher,
        purpose: "EXAM_PDF",
        contentType: "application/pdf",
        contentLength: 4096,
        now: new Date("2026-11-29T08:00:00.000Z"),
      });

      expect(upload.expiresIn).toBe(900);
      expect(upload.key).toMatch(
        /^exams\/2026\/11\/[0-9a-f-]{36}\.pdf$/
      );
      expect(upload.uploadUrl).toMatch(
        /^https:\/\/webchambai-private\.test-account-id\.r2\.cloudflarestorage\.com\//
      );
      expect(upload.uploadUrl).toContain("X-Amz-Signature=");
      expect(upload.uploadUrl).toContain("X-Amz-Expires=900");

      const downloadUrl = await createPresignedDownloadUrl(upload.key);
      expect(downloadUrl).toMatch(
        /^https:\/\/webchambai-private\.test-account-id\.r2\.cloudflarestorage\.com\//
      );
      expect(downloadUrl).toContain("X-Amz-Signature=");
      expect(downloadUrl).toContain("X-Amz-Expires=7200");
    });

    it("rejects empty or path-traversal keys in createPresignedDownloadUrl", async () => {
      setTestR2Env();

      for (const badKey of ["", "   ", "../secret.pdf", "exams/../secret.pdf", "/exams/a.pdf", "exams\\a.pdf"]) {
        await expect(createPresignedDownloadUrl(badKey)).rejects.toThrow(
          StorageValidationError
        );
      }
    });
  });

  describe("POST /api/storage/presign", () => {
    it("returns 401 when unauthenticated", async () => {
      mockGetCurrentSession.mockResolvedValue(null);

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

      expect(res.status).toBe(401);
    });

    it("returns 403 when user has not completed password change or profile phone", async () => {
      mockGetCurrentSession.mockResolvedValue({
        sessionId: "s1",
        expiresAt: new Date(Date.now() + 60_000),
        user: makeUser({ mustChangePassword: true }),
      });

      const res1 = await POST(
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
      expect(res1.status).toBe(403);

      mockGetCurrentSession.mockResolvedValue({
        sessionId: "s2",
        expiresAt: new Date(Date.now() + 60_000),
        user: makeUser({ phone: null, mustChangePassword: false }),
      });

      const res2 = await POST(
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
      expect(res2.status).toBe(403);
    });

    it("returns 400 on invalid JSON or invalid Zod schema", async () => {
      mockGetCurrentSession.mockResolvedValue({
        sessionId: "s1",
        expiresAt: new Date(Date.now() + 60_000),
        user: makeUser({ role: UserRole.TEACHER }),
      });

      const badJsonRes = await POST(
        new Request("http://localhost:3000/api/storage/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{not-json",
        })
      );
      expect(badJsonRes.status).toBe(400);

      const badSchemaRes = await POST(
        new Request("http://localhost:3000/api/storage/presign", {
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

    it("returns 403 when STUDENT requests EXAM_PDF and 200 with uploadUrl/key/expiresIn on valid request", async () => {
      setTestR2Env();
      mockGetCurrentSession.mockResolvedValue({
        sessionId: "s1",
        expiresAt: new Date(Date.now() + 60_000),
        user: makeUser({ role: UserRole.STUDENT }),
      });

      const forbiddenRes = await POST(
        new Request("http://localhost:3000/api/storage/presign", {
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
      expect(okRes.status).toBe(200);
      const data = await okRes.json();
      expect(data.expiresIn).toBe(900);
      expect(data.key).toMatch(/^essays\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.jpg$/);
      expect(data.uploadUrl).toContain("X-Amz-Signature=");
    });
  });
});
