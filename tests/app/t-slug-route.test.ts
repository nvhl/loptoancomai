import { beforeEach, describe, expect, it, vi } from "vitest";
import { TENANT_COOKIE_NAME } from "@/modules/tenant/resolve";

const { mockTenantFindUnique } = vi.hoisted(() => ({
  mockTenantFindUnique: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    tenant: {
      findUnique: mockTenantFindUnique,
    },
  },
}));

import { GET } from "@/app/t/[slug]/route";

describe("GET /t/[slug] open-redirect hardening", () => {
  beforeEach(() => {
    mockTenantFindUnique.mockReset();
    mockTenantFindUnique.mockResolvedValue({
      id: "tenant-1",
      slug: "co-huong",
      isActive: true,
    });
  });

  it("rejects dot-segment and protocol-relative next paths to / instead of //evil.com", async () => {
    const evilPayloads = [
      "/.//evil.com",
      "//evil.com",
      "https://evil.com/phish",
      "/a/../..//evil.com",
      "/./..//evil.com",
      "/%2e%2e//evil.com",
      "/\\evil.com",
    ];

    for (const nextPayload of evilPayloads) {
      const request = new Request(
        `https://webdayhoc.vn/t/co-huong?next=${encodeURIComponent(nextPayload)}`
      );
      const response = await GET(request, {
        params: Promise.resolve({ slug: "co-huong" }),
      });

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe("https://webdayhoc.vn/");
      expect(response.cookies.get(TENANT_COOKIE_NAME)?.value).toBe("co-huong");
    }
  });

  it("allows safe relative next paths including auth routes while preserving query and hash", async () => {
    const validNextPaths = [
      "/login",
      "/register?joinCode=TOAN12",
      "/student",
      "/lich-hoc?grade=12#schedule",
    ];

    for (const nextPath of validNextPaths) {
      const request = new Request(
        `https://webdayhoc.vn/t/co-huong?next=${encodeURIComponent(nextPath)}`
      );
      const response = await GET(request, {
        params: Promise.resolve({ slug: "co-huong" }),
      });

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        `https://webdayhoc.vn${nextPath}`
      );
    }
  });

  it("redirects inactive or unknown tenant to /login?error=tenant_unavailable and clears cookie", async () => {
    mockTenantFindUnique.mockResolvedValueOnce(null);

    const request = new Request(
      "https://webdayhoc.vn/t/khong-ton-tai?next=/student"
    );
    const response = await GET(request, {
      params: Promise.resolve({ slug: "khong-ton-tai" }),
    });

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://webdayhoc.vn/login?error=tenant_unavailable"
    );
    expect(response.cookies.get(TENANT_COOKIE_NAME)?.value).toBe("");
  });
});
