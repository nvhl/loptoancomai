import { expect, test } from "@playwright/test";
import { readQaRuntimeMetadata } from "../helpers/global-setup";

interface PresignApiResponse {
  uploadUrl: string;
  key: string;
  expiresIn: number;
}

interface R2ObjectsApiResponse {
  count: number;
  keys: string[];
  objects: Array<{
    bucket: string;
    key: string;
    fullPath: string;
    size: number;
    contentType: string;
    updatedAt: string;
  }>;
}

test.describe("QA E2E Harness Smoke", () => {
  test("boots PGlite + R2 Mock + multi-tenant seed, resolves tenant cookie, logs in teacher, and completes browser presigned PUT", async ({
    page,
    request,
  }) => {
    const runtime = readQaRuntimeMetadata();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });

    // 1. Health endpoint must be 200 ok
    const healthRes = await request.get("/api/health");
    expect(healthRes.status()).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean };
    expect(healthJson.ok).toBe(true);

    // 2. Visiting /t/loptoancomai sets wdh_tenant=loptoancomai and renders Tenant A landing
    await page.goto(`/t/${runtime.seed.tenantA.slug}`);
    await page.waitForLoadState("networkidle");

    const cookies = await page.context().cookies();
    const tenantCookie = cookies.find((c) => c.name === "wdh_tenant");
    expect(tenantCookie).toBeDefined();
    expect(tenantCookie?.value).toBe(runtime.seed.tenantA.slug);

    await expect(
      page.getByText(runtime.seed.tenantA.name).first()
    ).toBeVisible();

    // 3. Teacher logs in via /login
    await page.goto("/login");
    await page
      .getByLabel("Số điện thoại")
      .fill(runtime.seed.tenantA.teacher.phone);
    await page
      .getByRole("textbox", { name: "Mật khẩu" })
      .fill(runtime.seed.tenantA.teacher.password);
    await page.getByRole("button", { name: "Đăng nhập" }).click();

    await page.waitForURL("**/admin**");
    await expect(
      page.getByRole("heading", { name: "Tổng quan giảng dạy" })
    ).toBeVisible();

    const authedCookies = await page.context().cookies();
    const sessionCookie = authedCookies.find(
      (c) => c.name === `wdh_session_${runtime.seed.tenantA.slug}`
    );
    expect(sessionCookie).toBeDefined();

    // 4. Browser requests presigned upload URL and performs direct CORS PUT to R2 Mock
    const uploadResult = await page.evaluate(async () => {
      const pdfBytes = new TextEncoder().encode(
        "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
      );

      const presignRes = await fetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "EXAM_PDF",
          contentType: "application/pdf",
          contentLength: pdfBytes.byteLength,
        }),
      });

      const presignBody = (await presignRes.json()) as PresignApiResponse;
      if (!presignRes.ok) {
        return {
          presignStatus: presignRes.status,
          putStatus: 0,
          key: "",
          uploadUrl: "",
          byteLength: pdfBytes.byteLength,
        };
      }

      const putRes = await fetch(presignBody.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "application/pdf",
        },
        body: pdfBytes,
      });

      return {
        presignStatus: presignRes.status,
        putStatus: putRes.status,
        key: presignBody.key,
        uploadUrl: presignBody.uploadUrl,
        byteLength: pdfBytes.byteLength,
      };
    });

    expect(uploadResult.presignStatus).toBe(200);
    expect(uploadResult.uploadUrl.startsWith(runtime.r2BaseUrl)).toBe(true);
    expect(
      uploadResult.key.startsWith(`tenants/${runtime.seed.tenantA.id}/exams/`)
    ).toBe(true);
    expect(uploadResult.putStatus).toBe(200);

    // 5. Verify uploaded tenant-scoped key is stored in R2 Mock Server
    const objectsRes = await request.get(`${runtime.r2BaseUrl}/__qa/objects`);
    expect(objectsRes.status()).toBe(200);
    const objectsBody = (await objectsRes.json()) as R2ObjectsApiResponse;

    expect(objectsBody.keys).toContain(uploadResult.key);
    const uploadedEntry = objectsBody.objects.find(
      (obj) => obj.key === uploadResult.key
    );
    expect(uploadedEntry).toBeDefined();
    expect(uploadedEntry?.size).toBe(uploadResult.byteLength);
    expect(uploadedEntry?.contentType).toBe("application/pdf");

    expect(pageErrors).toEqual([]);
  });
});
