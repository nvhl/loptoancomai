import { deflateSync } from "node:zlib";
import type { BrowserContext, Download, Page } from "@playwright/test";
import { PrismaClient, UserRole } from "@prisma/client";
import ExcelJS from "exceljs";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { createSession } from "@/modules/auth/session";
import { readQaRuntimeMetadata } from "./global-setup";
import type { QaRuntimeMetadata } from "./qa-seed";
import type { R2MockObjectSummary } from "./r2-mock-server";

export interface RosterImportRowInput {
  fullName: string;
  phone: string;
  schoolGrade?: string;
  initialPassword?: string;
  parentPhone?: string;
}

export interface R2ObjectsSnapshot {
  count: number;
  keys: string[];
  objects: R2MockObjectSummary[];
}

export function getQaRuntime(): QaRuntimeMetadata {
  return readQaRuntimeMetadata();
}

export function createQaDbClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
      },
    },
  });
}

export async function withQaDb<T>(
  databaseUrl: string,
  fn: (db: PrismaClient) => Promise<T>
): Promise<T> {
  const db = createQaDbClient(databaseUrl);
  try {
    return await fn(db);
  } finally {
    await db.$disconnect();
  }
}

export async function clearQaRateLimits(databaseUrl: string): Promise<void> {
  await withQaDb(databaseUrl, async (db) => {
    await db.publicRateLimitBucket.deleteMany({});
  });
}

export async function listR2Objects(
  r2BaseUrl: string
): Promise<R2ObjectsSnapshot> {
  const response = await fetch(`${r2BaseUrl}/__qa/objects`);
  if (!response.ok) {
    throw new Error(`Failed to fetch R2 mock objects: ${response.status}`);
  }
  return (await response.json()) as R2ObjectsSnapshot;
}

export async function resetR2Mock(r2BaseUrl: string): Promise<void> {
  const response = await fetch(`${r2BaseUrl}/__qa/reset`, { method: "POST" });
  if (!response.ok) {
    throw new Error(`Failed to reset R2 mock objects: ${response.status}`);
  }
}

/**
 * Select a tenant workspace via `/t/[slug]` so `wdh_tenant` cookie is stored on the browser context.
 */
export async function visitTenantEntry(
  page: Page,
  tenantSlug: string,
  nextPath = "/login"
): Promise<void> {
  const encodedNext = encodeURIComponent(nextPath);
  await page.goto(`/t/${tenantSlug}?next=${encodedNext}`);
  await page.waitForLoadState("networkidle");
}

export async function loginSuperAdminViaUi(
  page: Page,
  phone: string,
  password: string
): Promise<void> {
  await page.goto("/login?mode=super-admin");
  await page.locator("#login-phone").fill(phone);
  await page.locator("#login-password").fill(password);
  await Promise.all([
    page.waitForURL(/\/super-admin/),
    page.getByRole("button", { name: "Đăng nhập", exact: true }).click(),
  ]);
  await page.waitForLoadState("networkidle");
}

export async function loginTenantUserViaUi(
  page: Page,
  input: {
    tenantSlug: string;
    phone: string;
    password: string;
    expectedUrl?: RegExp;
  }
): Promise<void> {
  await visitTenantEntry(page, input.tenantSlug, "/login");
  await page.locator("#login-phone").fill(input.phone);
  await page.locator("#login-password").fill(input.password);
  await Promise.all([
    input.expectedUrl
      ? page.waitForURL(input.expectedUrl)
      : page.waitForURL(/\/(admin|student|change-password)/),
    page.getByRole("button", { name: "Đăng nhập", exact: true }).click(),
  ]);
  await page.waitForLoadState("networkidle");
}

/**
 * Create a genuine database Session for the passwordless Google OAuth student
 * and inject `wdh_session_<slug>` after setting `wdh_tenant=<slug>`.
 */
export async function authenticateGoogleStudentContext(
  context: BrowserContext,
  runtime: QaRuntimeMetadata
): Promise<string> {
  const page = await context.newPage();
  await page.goto(`${runtime.appUrl}/t/${runtime.seed.tenantA.slug}?next=/login`);
  await page.waitForLoadState("domcontentloaded");
  await page.close();

  const { rawToken } = await withQaDb(runtime.databaseUrl, async (db) => {
    return createSession(db, {
      userId: runtime.seed.tenantA.students.googleStudent.userId,
      tenantId: runtime.seed.tenantA.id,
      role: UserRole.STUDENT,
      userAgent: "Playwright-QA-Google-OAuth",
      ipAddress: "127.0.0.1",
    });
  });

  await context.addCookies([
    {
      name: getTenantSessionCookieName(runtime.seed.tenantA.slug),
      value: rawToken,
      url: runtime.appUrl,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  return rawToken;
}

/**
 * Build a multi-row roster `.xlsx` file matching `parseRosterWorkbookBuffer`.
 */
export async function buildRosterExcelBuffer(
  rows: RosterImportRowInput[]
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Danh sách học sinh");
  sheet.addRow([
    "Họ tên",
    "Số điện thoại",
    "Trường / Lớp",
    "Mật khẩu ban đầu",
    "SĐT Phụ huynh (nếu khác)",
  ]);

  for (const row of rows) {
    sheet.addRow([
      row.fullName,
      row.phone,
      row.schoolGrade ?? "",
      row.initialPassword ?? "",
      row.parentPhone ?? "",
    ]);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function parseExcelBuffer(
  buffer: Buffer
): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(
    buffer as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]
  );
  return workbook;
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lengthBuf = Buffer.alloc(4);
  lengthBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lengthBuf, typeBuf, data, crcBuf]);
}

/**
 * Build a valid RGB PNG buffer (default 64x64) with crisp contrast lines
 * so browser `<canvas>.toBlob("image/webp")` produces a non-empty WebP upload.
 */
export function buildSyntheticPngBuffer(width = 64, height = 64): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3 + 1;
  const rawPixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * stride;
    rawPixels[rowOffset] = 0; // no filter
    for (let x = 0; x < width; x += 1) {
      const pixelOffset = rowOffset + 1 + x * 3;
      const isStroke = x === y || x + y === width - 1 || y % 12 === 0;
      if (isStroke) {
        rawPixels[pixelOffset] = 24;
        rawPixels[pixelOffset + 1] = 56;
        rawPixels[pixelOffset + 2] = 128;
      } else {
        rawPixels[pixelOffset] = 248;
        rawPixels[pixelOffset + 1] = 250;
        rawPixels[pixelOffset + 2] = 252;
      }
    }
  }

  const compressed = deflateSync(rawPixels);
  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Format a Date as `YYYY-MM-DDTHH:mm` in host local timezone for `<input type="datetime-local">`.
 */
export function formatDatetimeLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Return `YYYY-MM-DD` in Vietnam timezone (`Asia/Ho_Chi_Minh`) shifted by `offsetDays`.
 */
export function getVnDateIso(offsetDays = 0): string {
  const target = new Date(Date.now() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(target);

  const map = new Map(parts.map((part) => [part.type, part.value]));
  return `${map.get("year")}-${map.get("month")}-${map.get("day")}`;
}

export async function readDownloadBuffer(download: Download): Promise<Buffer> {
  const stream = await download.createReadStream();
  if (!stream) {
    throw new Error("Playwright download stream unavailable.");
  }
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
