import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { UserRole } from "@prisma/client";
import {
  createPresignedDownloadUrlForTenant,
  createPresignedUpload,
  deleteObjectFromR2BestEffort,
} from "../src/modules/storage/r2";

const PLACEHOLDER_TOKENS = new Set([
  "dummy",
  "test",
  "placeholder",
  "changeme",
  "your-r2-account-id",
  "your-r2-access-key-id",
  "your-r2-secret-access-key",
  "qa-r2-account",
  "qa-r2-access-key",
  "qa-r2-secret-key",
]);

function loadDotEnvIfPresent(): void {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return;
  }

  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function isPlaceholderValue(raw: string | undefined): boolean {
  const val = raw?.trim().toLowerCase() ?? "";
  if (!val) return true;
  if (PLACEHOLDER_TOKENS.has(val)) return true;
  if (
    val.startsWith("your-r2-") ||
    val.startsWith("replace-with-") ||
    val.startsWith("dummy") ||
    val.startsWith("test-")
  ) {
    return true;
  }
  return false;
}

function hasLiveR2Credentials(): boolean {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = process.env.R2_BUCKET_NAME?.trim();
  const endpointUrl = process.env.R2_ENDPOINT_URL?.trim();

  // R2_ENDPOINT_URL must be empty so createR2Client targets real *.r2.cloudflarestorage.com
  if (endpointUrl && endpointUrl.length > 0) {
    return false;
  }

  return (
    !isPlaceholderValue(accountId) &&
    !isPlaceholderValue(accessKeyId) &&
    !isPlaceholderValue(secretAccessKey) &&
    !isPlaceholderValue(bucketName)
  );
}

function buildOneKilobyteWebpBuffer(): Buffer {
  // Valid minimal RIFF/WEBP container padded to exactly 1024 bytes
  const buf = Buffer.alloc(1024, 0);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(1024 - 8, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8 ", 12, "ascii");
  buf.writeUInt32LE(1024 - 20, 16);
  // Deterministic payload bytes after header for byte-for-byte comparison
  for (let i = 20; i < buf.length; i += 1) {
    buf[i] = (i * 31 + 7) & 0xff;
  }
  return buf;
}

async function main(): Promise<void> {
  loadDotEnvIfPresent();

  if (!hasLiveR2Credentials()) {
    console.log("SKIPPED (live R2 credentials not configured)");
    return;
  }

  // Ensure non-R2 getEnv() schema requirements are satisfied when running standalone R2 smoke
  if (!process.env.DATABASE_URL?.trim()) {
    process.env.DATABASE_URL =
      "postgresql://postgres:postgres@127.0.0.1:5432/webdayhoc";
  }
  if (!process.env.APP_URL?.trim()) {
    process.env.APP_URL = "http://localhost:3000";
  }
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    process.env.SESSION_SECRET =
      "qa-r2-smoke-placeholder-session-secret-0123456789";
  }

  const tenantId = "_qa_smoke";
  const payload = buildOneKilobyteWebpBuffer();

  console.log("[qa-smoke-r2] Step 1: Generating presigned PUT URL...");
  const { uploadUrl, key } = await createPresignedUpload({
    user: {
      id: "qa-smoke-teacher",
      tenantId,
      role: UserRole.TEACHER,
      fullName: "QA R2 Smoke",
      phone: null,
      mustChangePassword: false,
    },
    tenantId,
    purpose: "BRAND_ASSET",
    contentType: "image/webp",
    contentLength: payload.length,
  });

  if (!key.startsWith(`tenants/${tenantId}/`)) {
    throw new Error(`Unexpected R2 key prefix: ${key}`);
  }

  try {
    console.log(`[qa-smoke-r2] Step 2: Uploading 1KB WebP to ${key}...`);
    const putRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(payload.length),
      },
      body: new Uint8Array(payload),
    });
    if (!putRes.ok) {
      const errBody = await putRes.text().catch(() => "");
      throw new Error(
        `R2 PUT failed with status ${putRes.status}: ${errBody.slice(0, 300)}`
      );
    }

    console.log("[qa-smoke-r2] Step 3: Downloading via presigned GET URL & comparing bytes...");
    const downloadUrl = await createPresignedDownloadUrlForTenant(
      tenantId,
      key,
      300
    );
    const getRes = await fetch(downloadUrl);
    if (getRes.status !== 200) {
      throw new Error(`R2 GET failed with status ${getRes.status}`);
    }
    const downloaded = Buffer.from(await getRes.arrayBuffer());
    if (Buffer.compare(downloaded, payload) !== 0) {
      throw new Error(
        `R2 byte mismatch: uploaded ${payload.length}B, downloaded ${downloaded.length}B`
      );
    }

    console.log("[qa-smoke-r2] Step 4: Deleting object & verifying 404...");
    await deleteObjectFromR2BestEffort(tenantId, key);

    const verifyDeletedRes = await fetch(downloadUrl);
    if (verifyDeletedRes.status !== 404) {
      throw new Error(
        `Expected 404 after R2 deletion, got ${verifyDeletedRes.status}`
      );
    }

    console.log(
      `PASSED: Live R2 4-step smoke succeeded for ${key} (${payload.length} bytes).`
    );
  } finally {
    await deleteObjectFromR2BestEffort(tenantId, key);
  }
}

main().catch((err) => {
  console.error("[qa-smoke-r2] Failed:", err);
  process.exit(1);
});
