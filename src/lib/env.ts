import { z } from "zod";

const optionalNonEmptyString = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
  z.string().trim().optional()
);

const optionalNormalizedDomain = optionalNonEmptyString.transform((val) => {
  if (val === undefined) {
    return undefined;
  }
  const normalized = val.toLowerCase().replace(/\.+$/, "");
  return normalized === "" ? undefined : normalized;
});

const optionalHttpUrl = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
  z
    .string()
    .trim()
    .url("R2_ENDPOINT_URL must be a valid URL")
    .refine(
      (u) => u.startsWith("http://") || u.startsWith("https://"),
      "R2_ENDPOINT_URL must use http:// or https://"
    )
    .optional()
);

const envSchema = z.object({
  DATABASE_URL: z.string().trim().min(1, "DATABASE_URL is required"),
  APP_URL: z.string().trim().url("APP_URL must be a valid URL"),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters"),
  R2_ACCOUNT_ID: z.string().trim().min(1, "R2_ACCOUNT_ID is required"),
  R2_ACCESS_KEY_ID: z.string().trim().min(1, "R2_ACCESS_KEY_ID is required"),
  R2_SECRET_ACCESS_KEY: z
    .string()
    .trim()
    .min(1, "R2_SECRET_ACCESS_KEY is required"),
  R2_BUCKET_NAME: z.string().trim().min(1, "R2_BUCKET_NAME is required"),
  R2_ENDPOINT_URL: optionalHttpUrl,
  BASE_DOMAIN: optionalNormalizedDomain,
  SUPER_ADMIN_DOMAIN: optionalNormalizedDomain,
  GOOGLE_CLIENT_ID: optionalNonEmptyString,
  GOOGLE_CLIENT_SECRET: optionalNonEmptyString,
  SUPER_ADMIN_PHONE: optionalNonEmptyString,
  SUPER_ADMIN_PASSWORD: optionalNonEmptyString,
  SUPER_ADMIN_NAME: optionalNonEmptyString,
  INITIAL_TENANT_SLUG: optionalNonEmptyString,
  INITIAL_TENANT_NAME: optionalNonEmptyString,
  INITIAL_TEACHER_PHONE: optionalNonEmptyString,
  INITIAL_TEACHER_PASSWORD: optionalNonEmptyString,
  INITIAL_TEACHER_NAME: optionalNonEmptyString,
  INITIAL_BRAND_NAME: optionalNonEmptyString,
});

export type AppEnv = z.infer<typeof envSchema>;

export function parseEnv(input: Record<string, string | undefined>): AppEnv {
  const result = envSchema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment variables: ${details}`);
  }
  return result.data;
}

export function getEnv(): AppEnv {
  return parseEnv(process.env);
}
