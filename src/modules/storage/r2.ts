import { randomUUID } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { UserRole } from "@prisma/client";
import { getEnv } from "@/lib/env";
import type { AuthenticatedUser } from "@/modules/auth/session";

export const UPLOAD_PURPOSES = [
  "EXAM_PDF",
  "SOLUTION_PDF",
  "LESSON_ASSET",
  "ESSAY_PHOTO",
  "TUITION_RECEIPT",
  "BRAND_ASSET",
] as const;

export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

export class StorageValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "StorageValidationError";
    this.status = status;
    Object.setPrototypeOf(this, StorageValidationError.prototype);
  }
}

export interface UploadSpec {
  key: string;
  contentType: string;
  maxBytes: number;
}

const MIME_EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
};

const PDF_AND_IMAGE_MIMES = new Set([
  "application/pdf",
  "image/webp",
  "image/jpeg",
  "image/png",
]);

const IMAGE_ONLY_MIMES = new Set(["image/webp", "image/jpeg", "image/png"]);

interface PurposePolicy {
  roles: ReadonlySet<UserRole>;
  prefix: string;
  allowedMimes: ReadonlySet<string>;
  maxBytes: number;
}

const PURPOSE_POLICIES: Record<UploadPurpose, PurposePolicy> = {
  EXAM_PDF: {
    roles: new Set([UserRole.TEACHER]),
    prefix: "exams",
    allowedMimes: PDF_AND_IMAGE_MIMES,
    maxBytes: 25 * 1024 * 1024,
  },
  SOLUTION_PDF: {
    roles: new Set([UserRole.TEACHER]),
    prefix: "solutions",
    allowedMimes: PDF_AND_IMAGE_MIMES,
    maxBytes: 25 * 1024 * 1024,
  },
  LESSON_ASSET: {
    roles: new Set([UserRole.TEACHER]),
    prefix: "lessons",
    allowedMimes: PDF_AND_IMAGE_MIMES,
    maxBytes: 25 * 1024 * 1024,
  },
  BRAND_ASSET: {
    roles: new Set([UserRole.TEACHER]),
    prefix: "branding",
    allowedMimes: IMAGE_ONLY_MIMES,
    maxBytes: 5 * 1024 * 1024,
  },
  ESSAY_PHOTO: {
    roles: new Set([UserRole.TEACHER, UserRole.STUDENT]),
    prefix: "essays",
    allowedMimes: IMAGE_ONLY_MIMES,
    maxBytes: 2 * 1024 * 1024,
  },
  TUITION_RECEIPT: {
    roles: new Set([UserRole.TEACHER, UserRole.STUDENT]),
    prefix: "receipts",
    allowedMimes: IMAGE_ONLY_MIMES,
    maxBytes: 2 * 1024 * 1024,
  },
};

const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function normalizeContentType(raw: string): string {
  return raw.split(";")[0]?.trim().toLowerCase() ?? "";
}

function validateTenantId(tenantId: string): string {
  if (typeof tenantId !== "string" || !TENANT_ID_PATTERN.test(tenantId)) {
    throw new StorageValidationError("Không gian giáo viên không hợp lệ.", 400);
  }
  return tenantId;
}

function validateSafeObjectKey(key: string): void {
  if (
    typeof key !== "string" ||
    key.length === 0 ||
    key !== key.trim() ||
    key.includes("\\") ||
    key.includes("\0") ||
    key.includes("%")
  ) {
    throw new StorageValidationError("Khóa tệp không hợp lệ.", 400);
  }

  const segments = key.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new StorageValidationError("Khóa tệp không hợp lệ.", 400);
  }
}

export function validateAndBuildUploadSpec(params: {
  user: AuthenticatedUser;
  tenantId: string;
  purpose: UploadPurpose;
  contentType: string;
  contentLength: number;
  now?: Date;
}): UploadSpec {
  const tenantId = validateTenantId(params.tenantId);

  if (params.user.tenantId === null || params.user.tenantId !== tenantId) {
    throw new StorageValidationError(
      "Bạn không có quyền tải tệp vào không gian khác.",
      403
    );
  }

  const policy = PURPOSE_POLICIES[params.purpose];
  if (!policy) {
    throw new StorageValidationError("Mục đích tải tệp không hợp lệ.", 400);
  }

  if (!policy.roles.has(params.user.role)) {
    throw new StorageValidationError(
      "Bạn không có quyền tải tệp cho mục đích này.",
      403
    );
  }

  if (
    !Number.isFinite(params.contentLength) ||
    !Number.isInteger(params.contentLength) ||
    params.contentLength <= 0
  ) {
    throw new StorageValidationError("Kích thước tệp không hợp lệ.", 400);
  }

  if (params.contentLength > policy.maxBytes) {
    const maxMb = Math.round(policy.maxBytes / (1024 * 1024));
    throw new StorageValidationError(
      `Tệp vượt quá dung lượng tối đa ${maxMb}MB.`,
      400
    );
  }

  const normalizedMime = normalizeContentType(params.contentType);
  const ext = MIME_EXTENSIONS[normalizedMime];
  if (!ext || !policy.allowedMimes.has(normalizedMime)) {
    throw new StorageValidationError("Định dạng tệp không được hỗ trợ.", 400);
  }

  const now = params.now ?? new Date();
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const key = `tenants/${tenantId}/${policy.prefix}/${year}/${month}/${randomUUID()}.${ext}`;

  return {
    key,
    contentType: normalizedMime,
    maxBytes: policy.maxBytes,
  };
}

export function createR2Client(): S3Client {
  const env = getEnv();
  return new S3Client({
    region: "auto",
    endpoint:
      env.R2_ENDPOINT_URL ??
      `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    forcePathStyle: Boolean(env.R2_ENDPOINT_URL),
    credentials: {
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    },
  });
}

export async function createPresignedUpload(params: {
  user: AuthenticatedUser;
  tenantId: string;
  purpose: UploadPurpose;
  contentType: string;
  contentLength: number;
  now?: Date;
}): Promise<{ uploadUrl: string; key: string; expiresIn: number }> {
  const spec = validateAndBuildUploadSpec(params);
  const env = getEnv();
  const client = createR2Client();
  const expiresIn = 900;

  const command = new PutObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: spec.key,
    ContentType: spec.contentType,
    ContentLength: params.contentLength,
  });

  const uploadUrl = await getSignedUrl(client, command, { expiresIn });

  return {
    uploadUrl,
    key: spec.key,
    expiresIn,
  };
}

async function createPresignedDownloadUrl(
  key: string,
  expiresInSeconds = 7200
): Promise<string> {
  validateSafeObjectKey(key);

  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds <= 0) {
    throw new StorageValidationError("Thời hạn URL không hợp lệ.", 400);
  }

  const env = getEnv();
  const client = createR2Client();
  const command = new GetObjectCommand({
    Bucket: env.R2_BUCKET_NAME,
    Key: key,
  });

  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}

export async function createPresignedDownloadUrlForTenant(
  tenantId: string,
  key: string,
  expiresInSeconds = 7200
): Promise<string> {
  const validTenantId = validateTenantId(tenantId);
  validateSafeObjectKey(key);

  if (!key.startsWith(`tenants/${validTenantId}/`)) {
    throw new StorageValidationError(
      "Bạn không có quyền truy cập tệp của không gian khác.",
      403
    );
  }

  return createPresignedDownloadUrl(key, expiresInSeconds);
}

/**
 * Best-effort tenant-scoped R2 object deletion after DB references are removed/replaced.
 * Never throws so DB transactions or tests without live R2 credentials stay reliable.
 */
export async function deleteObjectFromR2BestEffort(
  tenantId: string,
  key: string | null | undefined
): Promise<void> {
  if (!key || typeof key !== "string") {
    return;
  }

  try {
    const validTenantId = validateTenantId(tenantId);
    validateSafeObjectKey(key);
    if (!key.startsWith(`tenants/${validTenantId}/`)) {
      return;
    }

    const env = getEnv();
    const client = createR2Client();
    await client.send(
      new DeleteObjectCommand({
        Bucket: env.R2_BUCKET_NAME,
        Key: key,
      })
    );
  } catch {
    // Best-effort cleanup only; ignore missing R2 config or transient network errors
  }
}
