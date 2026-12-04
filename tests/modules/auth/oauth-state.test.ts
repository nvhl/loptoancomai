import { describe, it, expect } from "vitest";
import {
  OAUTH_STATE_TTL_SECONDS,
  OAUTH_HANDOFF_TTL_SECONDS,
  signOAuthState,
  verifyOAuthState,
  signOAuthHandoff,
  verifyOAuthHandoff,
  isAllowedReturnOrigin,
  resolveSafeErrorOrigin,
} from "@/modules/auth/oauth-state";

const SECRET = "super-secret-session-key-at-least-32-chars";

describe("Google OAuth HMAC state, handoff tokens & origin validation", () => {
  describe("signOAuthState & verifyOAuthState", () => {
    it("signs and verifies OAuth state with default 10-minute TTL", () => {
      const nowMs = 1_700_000_000_000;
      const token = signOAuthState(
        {
          nonce: "nonce-abc-123",
          tenantId: "tenant-co-huong",
          returnOrigin: "https://co-huong.webchambai.vn",
        },
        SECRET,
        { nowMs }
      );

      expect(OAUTH_STATE_TTL_SECONDS).toBe(600);

      const verified = verifyOAuthState(token, SECRET, {
        nowMs: nowMs + 599_000,
      });
      expect(verified).toEqual({
        nonce: "nonce-abc-123",
        tenantId: "tenant-co-huong",
        returnOrigin: "https://co-huong.webchambai.vn",
        exp: nowMs + 600_000,
      });

      // Expired at exact exp timestamp
      expect(
        verifyOAuthState(token, SECRET, { nowMs: nowMs + 600_000 })
      ).toBeNull();
    });

    it("rejects tampered payload, tampered signature, wrong secret, malformed tokens, and handoff tokens", () => {
      const nowMs = 1_700_000_000_000;
      const token = signOAuthState(
        {
          nonce: "nonce-1",
          tenantId: "tenant-1",
          returnOrigin: "https://webchambai.vn",
        },
        SECRET,
        { nowMs }
      );

      const [payloadPart, sigPart] = token.split(".");
      expect(verifyOAuthState(token, "wrong-secret", { nowMs })).toBeNull();
      expect(verifyOAuthState(`${payloadPart}.tampered`, SECRET, { nowMs })).toBeNull();
      expect(verifyOAuthState(`tampered.${sigPart}`, SECRET, { nowMs })).toBeNull();
      expect(verifyOAuthState("", SECRET, { nowMs })).toBeNull();
      expect(verifyOAuthState("not-two-parts", SECRET, { nowMs })).toBeNull();

      // Tamper tenantId inside payload while keeping signature
      const decoded = JSON.parse(
        Buffer.from(payloadPart, "base64url").toString("utf8")
      ) as Record<string, unknown>;
      decoded.tenantId = "tenant-other";
      const modifiedPayload = Buffer.from(JSON.stringify(decoded)).toString(
        "base64url"
      );
      expect(
        verifyOAuthState(`${modifiedPayload}.${sigPart}`, SECRET, { nowMs })
      ).toBeNull();

      // Cross-type substitution: handoff token must NOT validate as state token
      const handoff = signOAuthHandoff(
        {
          nonce: "nonce-1",
          tenantId: "tenant-1",
          googleId: "g-1",
          name: "Student",
        },
        SECRET,
        { nowMs }
      );
      expect(verifyOAuthState(handoff, SECRET, { nowMs })).toBeNull();
    });
  });

  describe("signOAuthHandoff & verifyOAuthHandoff", () => {
    it("signs and verifies OAuth handoff token with default 60-second TTL", () => {
      const nowMs = 1_700_000_000_000;
      const token = signOAuthHandoff(
        {
          nonce: "nonce-xyz",
          tenantId: "tenant-co-huong",
          googleId: "google-sub-42",
          name: "Nguyễn Văn An",
        },
        SECRET,
        { nowMs }
      );

      expect(OAUTH_HANDOFF_TTL_SECONDS).toBe(60);

      const verified = verifyOAuthHandoff(token, SECRET, {
        nowMs: nowMs + 59_000,
      });
      expect(verified).toEqual({
        nonce: "nonce-xyz",
        tenantId: "tenant-co-huong",
        googleId: "google-sub-42",
        name: "Nguyễn Văn An",
        exp: nowMs + 60_000,
      });

      expect(
        verifyOAuthHandoff(token, SECRET, { nowMs: nowMs + 60_000 })
      ).toBeNull();

      // State token must NOT validate as handoff token
      const stateToken = signOAuthState(
        {
          nonce: "nonce-xyz",
          tenantId: "tenant-co-huong",
          returnOrigin: "https://co-huong.webchambai.vn",
        },
        SECRET,
        { nowMs }
      );
      expect(verifyOAuthHandoff(stateToken, SECRET, { nowMs })).toBeNull();
    });

    it("round-trips sanitized nextPath on state and handoff tokens and drops unsafe nextPath", () => {
      const nowMs = 1_700_000_000_000;
      const stateWithNext = signOAuthState(
        {
          nonce: "nonce-next-1",
          tenantId: "tenant-1",
          returnOrigin: "https://webchambai.vn",
          nextPath: "/student/exams/ex1?classGroupId=cg1",
        },
        SECRET,
        { nowMs }
      );
      expect(verifyOAuthState(stateWithNext, SECRET, { nowMs })).toEqual({
        nonce: "nonce-next-1",
        tenantId: "tenant-1",
        returnOrigin: "https://webchambai.vn",
        nextPath: "/student/exams/ex1?classGroupId=cg1",
        exp: nowMs + 600_000,
      });

      const stateUnsafeNext = signOAuthState(
        {
          nonce: "nonce-next-2",
          tenantId: "tenant-1",
          returnOrigin: "https://webchambai.vn",
          nextPath: "https://evil.com/phish",
        },
        SECRET,
        { nowMs }
      );
      expect(verifyOAuthState(stateUnsafeNext, SECRET, { nowMs })).toEqual({
        nonce: "nonce-next-2",
        tenantId: "tenant-1",
        returnOrigin: "https://webchambai.vn",
        exp: nowMs + 600_000,
      });

      const handoffWithNext = signOAuthHandoff(
        {
          nonce: "nonce-next-3",
          tenantId: "tenant-1",
          googleId: "g-next",
          name: "An",
          nextPath: "/student/tuition",
        },
        SECRET,
        { nowMs }
      );
      expect(verifyOAuthHandoff(handoffWithNext, SECRET, { nowMs })).toEqual({
        nonce: "nonce-next-3",
        tenantId: "tenant-1",
        googleId: "g-next",
        name: "An",
        nextPath: "/student/tuition",
        exp: nowMs + 60_000,
      });
    });
  });

  describe("isAllowedReturnOrigin", () => {
    const tenant = {
      slug: "co-huong",
      customDomain: "luyenthicohuong.vn",
    };

    it("allows appUrl, tenant customDomain, and matching tenant subdomains", () => {
      expect(
        isAllowedReturnOrigin(
          "https://webchambai.vn",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe(true);

      expect(
        isAllowedReturnOrigin(
          "https://co-huong.webchambai.vn",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe(true);

      expect(
        isAllowedReturnOrigin(
          "https://luyenthicohuong.vn",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe(true);

      expect(
        isAllowedReturnOrigin(
          "http://localhost:3000",
          tenant,
          "http://localhost:3000"
        )
      ).toBe(true);

      expect(
        isAllowedReturnOrigin(
          "http://co-huong.localhost:3000",
          tenant,
          "http://localhost:3000"
        )
      ).toBe(true);
    });

    it("rejects other tenants, evil domains, protocol downgrades, and malformed origins", () => {
      expect(
        isAllowedReturnOrigin(
          "https://co-lan.webchambai.vn",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe(false);

      expect(
        isAllowedReturnOrigin(
          "http://co-lan.localhost:3000",
          tenant,
          "http://localhost:3000"
        )
      ).toBe(false);

      expect(
        isAllowedReturnOrigin(
          "https://evil.com",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe(false);

      expect(
        isAllowedReturnOrigin(
          "https://co-huong.webchambai.vn.evil.com",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe(false);

      expect(
        isAllowedReturnOrigin(
          "http://co-huong.webchambai.vn",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe(false);

      expect(
        isAllowedReturnOrigin(
          "https://luyenthicohuong.vn/path",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe(false);

      expect(
        isAllowedReturnOrigin(
          "javascript:alert(1)",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe(false);
    });
  });

  describe("resolveSafeErrorOrigin", () => {
    const tenant = {
      slug: "co-huong",
      customDomain: "luyenthicohuong.vn",
    };

    it("keeps appUrl and verified tenant origins while falling back to appUrl for untrusted hosts", () => {
      expect(
        resolveSafeErrorOrigin(
          "https://webchambai.vn",
          null,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe("https://webchambai.vn");

      expect(
        resolveSafeErrorOrigin(
          "https://co-huong.webchambai.vn",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe("https://co-huong.webchambai.vn");

      expect(
        resolveSafeErrorOrigin(
          "https://luyenthicohuong.vn",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe("https://luyenthicohuong.vn");

      // Untrusted X-Forwarded-Host must fall back to appUrl even when tenant is null or active
      expect(
        resolveSafeErrorOrigin(
          "https://evil.com",
          null,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe("https://webchambai.vn");

      expect(
        resolveSafeErrorOrigin(
          "https://evil.com",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe("https://webchambai.vn");

      expect(
        resolveSafeErrorOrigin(
          "https://co-lan.webchambai.vn",
          tenant,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe("https://webchambai.vn");

      expect(
        resolveSafeErrorOrigin(
          "https://co-huong.webchambai.vn",
          null,
          "https://webchambai.vn",
          "webchambai.vn"
        )
      ).toBe("https://webchambai.vn");
    });
  });
});
