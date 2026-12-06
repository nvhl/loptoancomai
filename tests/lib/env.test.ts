import { afterEach, describe, expect, it } from "vitest";
import { getEnv, parseEnv } from "@/lib/env";

const validEnvInput = {
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/webchambai",
  APP_URL: "http://localhost:3000",
  SESSION_SECRET: "a-very-long-session-secret-that-is-at-least-32-chars",
  R2_ACCOUNT_ID: "acc_123456",
  R2_ACCESS_KEY_ID: "key_123456",
  R2_SECRET_ACCESS_KEY: "secret_123456",
  R2_BUCKET_NAME: "webchambai-bucket",
};

describe("env validation", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("parses valid required environment variables", () => {
    const parsed = parseEnv(validEnvInput);

    expect(parsed.DATABASE_URL).toBe(validEnvInput.DATABASE_URL);
    expect(parsed.APP_URL).toBe(validEnvInput.APP_URL);
    expect(parsed.SESSION_SECRET).toBe(validEnvInput.SESSION_SECRET);
    expect(parsed.R2_ACCOUNT_ID).toBe(validEnvInput.R2_ACCOUNT_ID);
    expect(parsed.R2_ACCESS_KEY_ID).toBe(validEnvInput.R2_ACCESS_KEY_ID);
    expect(parsed.R2_SECRET_ACCESS_KEY).toBe(validEnvInput.R2_SECRET_ACCESS_KEY);
    expect(parsed.R2_BUCKET_NAME).toBe(validEnvInput.R2_BUCKET_NAME);
    expect(parsed.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(parsed.GOOGLE_CLIENT_SECRET).toBeUndefined();
    expect(parsed.INITIAL_TEACHER_PHONE).toBeUndefined();
    expect(parsed.INITIAL_TEACHER_PASSWORD).toBeUndefined();
    expect(parsed.INITIAL_TEACHER_NAME).toBeUndefined();
    expect(parsed.BASE_DOMAIN).toBeUndefined();
    expect(parsed.SUPER_ADMIN_DOMAIN).toBeUndefined();
    expect(parsed.R2_ENDPOINT_URL).toBeUndefined();
  });

  it("rejects SESSION_SECRET shorter than 32 characters", () => {
    expect(() =>
      parseEnv({
        ...validEnvInput,
        SESSION_SECRET: "too-short-secret",
      })
    ).toThrow(/SESSION_SECRET/);
  });

  it("rejects missing required fields and invalid APP_URL", () => {
    expect(() =>
      parseEnv({
        ...validEnvInput,
        DATABASE_URL: "",
      })
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      parseEnv({
        ...validEnvInput,
        APP_URL: "not-a-valid-url",
      })
    ).toThrow(/APP_URL/);

    expect(() =>
      parseEnv({
        ...validEnvInput,
        R2_BUCKET_NAME: "",
      })
    ).toThrow(/R2_BUCKET_NAME/);
  });

  it("treats empty string optional fields as undefined and preserves non-empty values", () => {
    const withEmptyOptionals = parseEnv({
      ...validEnvInput,
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "   ",
      INITIAL_TEACHER_PHONE: "",
      INITIAL_TEACHER_PASSWORD: "",
      INITIAL_TEACHER_NAME: "",
    });

    expect(withEmptyOptionals.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(withEmptyOptionals.GOOGLE_CLIENT_SECRET).toBeUndefined();
    expect(withEmptyOptionals.INITIAL_TEACHER_PHONE).toBeUndefined();
    expect(withEmptyOptionals.INITIAL_TEACHER_PASSWORD).toBeUndefined();
    expect(withEmptyOptionals.INITIAL_TEACHER_NAME).toBeUndefined();

    const withPopulatedOptionals = parseEnv({
      ...validEnvInput,
      GOOGLE_CLIENT_ID: "google-id",
      GOOGLE_CLIENT_SECRET: "google-secret",
      INITIAL_TEACHER_PHONE: "0912345678",
      INITIAL_TEACHER_PASSWORD: "TeacherPassword123",
      INITIAL_TEACHER_NAME: "Co Giao",
    });

    expect(withPopulatedOptionals.GOOGLE_CLIENT_ID).toBe("google-id");
    expect(withPopulatedOptionals.GOOGLE_CLIENT_SECRET).toBe("google-secret");
    expect(withPopulatedOptionals.INITIAL_TEACHER_PHONE).toBe("0912345678");
    expect(withPopulatedOptionals.INITIAL_TEACHER_PASSWORD).toBe("TeacherPassword123");
    expect(withPopulatedOptionals.INITIAL_TEACHER_NAME).toBe("Co Giao");
  });

  it("getEnv() reads and validates process.env dynamically", () => {
    Object.assign(process.env, validEnvInput);
    expect(getEnv().R2_BUCKET_NAME).toBe("webchambai-bucket");

    process.env.R2_BUCKET_NAME = "updated-bucket";
    expect(getEnv().R2_BUCKET_NAME).toBe("updated-bucket");
  });

  it("handles optional BASE_DOMAIN presence, normalization, and omission", () => {
    const omitted = parseEnv({ ...validEnvInput });
    expect(omitted.BASE_DOMAIN).toBeUndefined();

    const empty = parseEnv({
      ...validEnvInput,
      BASE_DOMAIN: "   ",
    });
    expect(empty.BASE_DOMAIN).toBeUndefined();

    const trailingDotOnly = parseEnv({
      ...validEnvInput,
      BASE_DOMAIN: ".",
    });
    expect(trailingDotOnly.BASE_DOMAIN).toBeUndefined();

    const normalized = parseEnv({
      ...validEnvInput,
      BASE_DOMAIN: "  WebChamBai.VN. ",
      SUPER_ADMIN_DOMAIN: "  WDH-Admin.NVHL.ID.VN. ",
    });
    expect(normalized.BASE_DOMAIN).toBe("webchambai.vn");
    expect(normalized.SUPER_ADMIN_DOMAIN).toBe("wdh-admin.nvhl.id.vn");
  });

  it("validates optional R2_ENDPOINT_URL presence, blank handling, and protocol", () => {
    const withLocalEndpoint = parseEnv({
      ...validEnvInput,
      R2_ENDPOINT_URL: "http://127.0.0.1:4566",
    });
    expect(withLocalEndpoint.R2_ENDPOINT_URL).toBe("http://127.0.0.1:4566");

    const withHttpsEndpoint = parseEnv({
      ...validEnvInput,
      R2_ENDPOINT_URL: "  https://mock-r2.local:8443 ",
    });
    expect(withHttpsEndpoint.R2_ENDPOINT_URL).toBe("https://mock-r2.local:8443");

    expect(
      parseEnv({ ...validEnvInput, R2_ENDPOINT_URL: "" }).R2_ENDPOINT_URL
    ).toBeUndefined();
    expect(
      parseEnv({ ...validEnvInput, R2_ENDPOINT_URL: "   " }).R2_ENDPOINT_URL
    ).toBeUndefined();

    expect(() =>
      parseEnv({
        ...validEnvInput,
        R2_ENDPOINT_URL: "not-a-url",
      })
    ).toThrow(/Invalid environment variables/);

    expect(() =>
      parseEnv({
        ...validEnvInput,
        R2_ENDPOINT_URL: "ftp://127.0.0.1:4566",
      })
    ).toThrow(/Invalid environment variables/);
  });
});
