import {
  BankRoutingMode,
  BillingMode,
  InvoiceStatus,
  Prisma,
  type PrismaClient,
} from "@prisma/client";
import {
  TuitionNotFoundError,
  TuitionValidationError,
} from "./domain-errors";

export const QR_PIN_TTL_MS = 72 * 60 * 60 * 1000;

const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const BANK_BIN_REGEX = /^\d{6}$/;
const ACCOUNT_NUMBER_REGEX = /^[A-Za-z0-9]{1,32}$/;
const MAX_MONTHLY_CAP_VND = 2_000_000_000;
const MAX_PRIORITY_ORDER = 10_000;

export type TuitionDbClient = PrismaClient | Prisma.TransactionClient;

const BANK_ACCOUNT_SELECT = {
  id: true,
  tenantId: true,
  bankBin: true,
  bankShortName: true,
  accountNumber: true,
  accountHolder: true,
  monthlyTargetCap: true,
  priorityOrder: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface BankAccountRecord {
  id: string;
  tenantId: string;
  bankBin: string;
  bankShortName: string;
  accountNumber: string;
  accountHolder: string;
  monthlyTargetCap: number | null;
  priorityOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface BankAccountMonthlyLoad {
  approvedAmount: number;
  pendingAmount: number;
  activePinnedUnpaidAmount: number;
  totalTrackedLoad: number;
}

export interface BankAccountWithLoad extends BankAccountRecord, BankAccountMonthlyLoad {}

export interface PinnedBankHistoryEntry {
  bankAccountId: string;
  bankShortName: string;
  accountNumber: string;
  accountHolder: string;
  pinnedAt: string;
}

export interface CreateBankAccountInput {
  tenantId: string;
  bankBin: string;
  bankShortName: string;
  accountNumber: string;
  accountHolder: string;
  monthlyTargetCap?: number | null;
  priorityOrder?: number;
  isActive?: boolean;
}

export interface UpdateBankAccountInput {
  tenantId: string;
  bankAccountId: string;
  bankBin?: string;
  bankShortName?: string;
  accountNumber?: string;
  accountHolder?: string;
  monthlyTargetCap?: number | null;
  priorityOrder?: number;
  isActive?: boolean;
}

export interface RotateByCapCandidate {
  id: string;
  monthlyTargetCap: number | null;
  priorityOrder: number;
  currentLoad: number;
}

export interface PinBankAccountResult {
  invoiceId: string;
  bankAccount: BankAccountRecord;
  qrPinnedAt: Date;
  pinnedHistory: PinnedBankHistoryEntry[];
  wasReused: boolean;
}

function requireTenantId(rawTenantId: string): string {
  if (typeof rawTenantId !== "string" || !rawTenantId.trim()) {
    throw new TuitionValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT"
    );
  }
  const trimmed = rawTenantId.trim();
  if (!TENANT_ID_PATTERN.test(trimmed)) {
    throw new TuitionValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT"
    );
  }
  return trimmed;
}

function requireBankBin(raw: string): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!BANK_BIN_REGEX.test(trimmed)) {
    throw new TuitionValidationError(
      "Mã BIN ngân hàng phải gồm đúng 6 chữ số theo chuẩn Napas.",
      "INVALID_BANK_BIN"
    );
  }
  return trimmed;
}

function requireBankShortName(raw: string): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (trimmed.length < 2 || trimmed.length > 50) {
    throw new TuitionValidationError(
      "Tên viết tắt ngân hàng phải từ 2 đến 50 ký tự.",
      "INVALID_BANK_SHORT_NAME"
    );
  }
  return trimmed;
}

function requireAccountNumber(raw: string): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!ACCOUNT_NUMBER_REGEX.test(trimmed)) {
    throw new TuitionValidationError(
      "Số tài khoản ngân hàng chỉ được gồm chữ và số (1–32 ký tự).",
      "INVALID_ACCOUNT_NUMBER"
    );
  }
  return trimmed;
}

function requireAccountHolder(raw: string): string {
  const trimmed = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (trimmed.length < 2 || trimmed.length > 100) {
    throw new TuitionValidationError(
      "Tên chủ tài khoản phải từ 2 đến 100 ký tự.",
      "INVALID_ACCOUNT_HOLDER"
    );
  }
  return trimmed;
}

function validateMonthlyTargetCap(raw: number | null | undefined): number | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw <= 0 ||
    raw > MAX_MONTHLY_CAP_VND
  ) {
    throw new TuitionValidationError(
      "Trần thu mong muốn mỗi tháng phải là số nguyên dương hợp lệ (VND).",
      "INVALID_MONTHLY_CAP"
    );
  }
  return raw;
}

function validatePriorityOrder(raw: number | undefined, fallback = 0): number {
  if (raw === undefined) {
    return fallback;
  }
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 0 ||
    raw > MAX_PRIORITY_ORDER
  ) {
    throw new TuitionValidationError(
      "Thứ tự ưu tiên phải là số nguyên không âm.",
      "INVALID_PRIORITY_ORDER"
    );
  }
  return raw;
}

/**
 * Safely parse persisted `pinnedHistoryJson` from PostgreSQL into a typed array.
 */
export function normalizePinnedHistoryFromDb(
  raw: unknown
): PinnedBankHistoryEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const entries: PinnedBankHistoryEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const obj = item as Record<string, unknown>;
    if (
      typeof obj.bankAccountId === "string" &&
      typeof obj.bankShortName === "string" &&
      typeof obj.accountNumber === "string" &&
      typeof obj.accountHolder === "string" &&
      typeof obj.pinnedAt === "string"
    ) {
      entries.push({
        bankAccountId: obj.bankAccountId,
        bankShortName: obj.bankShortName,
        accountNumber: obj.accountNumber,
        accountHolder: obj.accountHolder,
        pinnedAt: obj.pinnedAt,
      });
    }
  }
  return entries;
}

/**
 * Return the start (inclusive) and end (exclusive) UTC instants of the current
 * Vietnam (+07:00) calendar month.
 */
export function getVnCalendarMonthRange(now: Date = new Date()): {
  start: Date;
  end: Date;
} {
  const vnShifted = new Date(now.getTime() + VN_UTC_OFFSET_MS);
  const year = vnShifted.getUTCFullYear();
  const month = vnShifted.getUTCMonth();

  const startUtcMs = Date.UTC(year, month, 1, 0, 0, 0, 0) - VN_UTC_OFFSET_MS;
  const endUtcMs = Date.UTC(year, month + 1, 1, 0, 0, 0, 0) - VN_UTC_OFFSET_MS;

  return {
    start: new Date(startUtcMs),
    end: new Date(endUtcMs),
  };
}

/**
 * Format a UTC Date into the Vietnam (+07:00) calendar month string (`YYYY-MM`).
 */
export function getVnPeriodMonth(now: Date = new Date()): string {
  const vnShifted = new Date(now.getTime() + VN_UTC_OFFSET_MS);
  const year = vnShifted.getUTCFullYear();
  const month = String(vnShifted.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

/**
 * Compute per-bank-account tracked load for the current VN calendar month:
 *   approvedAmount (APPROVED in month)
 * + pendingAmount (PENDING_REVIEW in month)
 * + activePinnedUnpaidAmount (UNPAID/REJECTED pinned within < 72h).
 */
export async function getMonthlyBankLoads(
  database: TuitionDbClient,
  rawTenantId: string,
  now: Date = new Date(),
  options?: { excludeInvoiceId?: string; excludeBatchId?: string }
): Promise<Map<string, BankAccountMonthlyLoad>> {
  const tenantId = requireTenantId(rawTenantId);
  const { start, end } = getVnCalendarMonthRange(now);
  const pinCutoff = new Date(now.getTime() - QR_PIN_TTL_MS);

  const excludeInvoiceClause = options?.excludeInvoiceId
    ? Prisma.sql`AND "id" <> ${options.excludeInvoiceId}`
    : Prisma.empty;
  const excludeBatchInvoicesClause = options?.excludeBatchId
    ? Prisma.sql`AND ("paymentBatchId" IS NULL OR "paymentBatchId" <> ${options.excludeBatchId})`
    : Prisma.empty;
  const excludeBatchClause = options?.excludeBatchId
    ? Prisma.sql`AND "id" <> ${options.excludeBatchId}`
    : Prisma.empty;

  const [rows, batchRows] = await Promise.all([
    database.$queryRaw<
      Array<{
        bankAccountId: string;
        approvedAmount: bigint | number | string | null;
        pendingAmount: bigint | number | string | null;
        activePinnedUnpaidAmount: bigint | number | string | null;
      }>
    >`
      SELECT
        "bankAccountId",
        COALESCE(SUM("amount") FILTER (
          WHERE "status" = 'APPROVED'::"InvoiceStatus"
            AND "approvedAt" >= ${start}
            AND "approvedAt" < ${end}
        ), 0) AS "approvedAmount",
        COALESCE(SUM(GREATEST("amount" - GREATEST("paidAmount", 0), 0)) FILTER (
          WHERE "status" = 'PENDING_REVIEW'::"InvoiceStatus"
            AND "updatedAt" >= ${start}
            AND "updatedAt" < ${end}
        ), 0) AS "pendingAmount",
        COALESCE(SUM(GREATEST("amount" - GREATEST("paidAmount", 0), 0)) FILTER (
          WHERE "status" IN ('UNPAID'::"InvoiceStatus", 'REJECTED'::"InvoiceStatus")
            AND "qrPinnedAt" > ${pinCutoff}
            AND "paymentBatchId" IS NULL
        ), 0) AS "activePinnedUnpaidAmount"
      FROM "TuitionInvoice"
      WHERE "tenantId" = ${tenantId}
        AND "bankAccountId" IS NOT NULL
        ${excludeInvoiceClause}
        ${excludeBatchInvoicesClause}
      GROUP BY "bankAccountId"
    `,
    database.$queryRaw<
      Array<{
        bankAccountId: string;
        activePinnedBatchAmount: bigint | number | string | null;
      }>
    >`
      SELECT
        "bankAccountId",
        COALESCE(SUM("totalAmount"), 0) AS "activePinnedBatchAmount"
      FROM "TuitionPaymentBatch"
      WHERE "tenantId" = ${tenantId}
        AND "bankAccountId" IS NOT NULL
        AND "status" IN ('UNPAID'::"InvoiceStatus", 'REJECTED'::"InvoiceStatus")
        AND "qrPinnedAt" > ${pinCutoff}
        ${excludeBatchClause}
      GROUP BY "bankAccountId"
    `,
  ]);

  const loadMap = new Map<string, BankAccountMonthlyLoad>();
  for (const row of rows) {
    if (!row.bankAccountId) continue;
    const approvedAmount = Number(row.approvedAmount ?? 0);
    const pendingAmount = Number(row.pendingAmount ?? 0);
    const activePinnedUnpaidAmount = Number(row.activePinnedUnpaidAmount ?? 0);
    loadMap.set(row.bankAccountId, {
      approvedAmount,
      pendingAmount,
      activePinnedUnpaidAmount,
      totalTrackedLoad:
        approvedAmount + pendingAmount + activePinnedUnpaidAmount,
    });
  }

  for (const batchRow of batchRows) {
    if (!batchRow.bankAccountId) continue;
    const batchPinned = Number(batchRow.activePinnedBatchAmount ?? 0);
    if (batchPinned <= 0) continue;
    const existing = loadMap.get(batchRow.bankAccountId);
    if (existing) {
      const nextPinned = existing.activePinnedUnpaidAmount + batchPinned;
      loadMap.set(batchRow.bankAccountId, {
        ...existing,
        activePinnedUnpaidAmount: nextPinned,
        totalTrackedLoad:
          existing.approvedAmount + existing.pendingAmount + nextPinned,
      });
    } else {
      loadMap.set(batchRow.bankAccountId, {
        approvedAmount: 0,
        pendingAmount: 0,
        activePinnedUnpaidAmount: batchPinned,
        totalTrackedLoad: batchPinned,
      });
    }
  }

  return loadMap;
}

/**
 * Pure selection algorithm for `ROTATE_BY_CAP`:
 * 1. First account (by priorityOrder) that has no cap or fits `currentLoad + invoiceAmount <= cap`.
 * 2. Fallback: first account with `currentLoad < cap`.
 * 3. If all accounts have reached/exceeded cap: lowest `currentLoad / cap` ratio (tie-break priorityOrder).
 */
export function selectBankAccountForRotateByCap(
  candidates: ReadonlyArray<RotateByCapCandidate>,
  invoiceAmount: number
): string {
  if (candidates.length === 0) {
    throw new TuitionValidationError(
      "Chưa có tài khoản ngân hàng nào đang hoạt động để nhận học phí.",
      "NO_ACTIVE_BANK_ACCOUNT"
    );
  }

  const ordered = candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => {
      if (a.candidate.priorityOrder !== b.candidate.priorityOrder) {
        return a.candidate.priorityOrder - b.candidate.priorityOrder;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.candidate);

  // Pass 1: Fits completely within cap (or uncapped)
  const fitCandidate = ordered.find(
    (item) =>
      item.monthlyTargetCap === null ||
      item.currentLoad + invoiceAmount <= item.monthlyTargetCap
  );
  if (fitCandidate) {
    return fitCandidate.id;
  }

  // Pass 2: Still strictly below cap
  const underCapCandidate = ordered.find(
    (item) =>
      item.monthlyTargetCap !== null && item.currentLoad < item.monthlyTargetCap
  );
  if (underCapCandidate) {
    return underCapCandidate.id;
  }

  // Pass 3: All accounts are at or above cap -> distribute by lowest load/cap ratio
  let best = ordered[0];
  let bestRatio =
    best.monthlyTargetCap && best.monthlyTargetCap > 0
      ? best.currentLoad / best.monthlyTargetCap
      : 0;

  for (let i = 1; i < ordered.length; i++) {
    const item = ordered[i];
    const ratio =
      item.monthlyTargetCap && item.monthlyTargetCap > 0
        ? item.currentLoad / item.monthlyTargetCap
        : 0;
    if (ratio < bestRatio) {
      best = item;
      bestRatio = ratio;
    }
  }

  return best.id;
}

/**
 * Create a tenant-scoped BankAccount.
 */
export async function createBankAccount(
  database: PrismaClient,
  input: CreateBankAccountInput
): Promise<BankAccountRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const bankBin = requireBankBin(input.bankBin);
  const bankShortName = requireBankShortName(input.bankShortName);
  const accountNumber = requireAccountNumber(input.accountNumber);
  const accountHolder = requireAccountHolder(input.accountHolder);
  const monthlyTargetCap = validateMonthlyTargetCap(input.monthlyTargetCap);
  const priorityOrder = validatePriorityOrder(input.priorityOrder, 0);
  const isActive = input.isActive ?? true;

  return database.bankAccount.create({
    data: {
      tenantId,
      bankBin,
      bankShortName,
      accountNumber,
      accountHolder,
      monthlyTargetCap,
      priorityOrder,
      isActive,
    },
    select: BANK_ACCOUNT_SELECT,
  });
}

/**
 * List all BankAccounts in `tenantId` enriched with current VN calendar month load stats.
 */
export async function listBankAccounts(
  database: PrismaClient,
  rawTenantId: string,
  now: Date = new Date()
): Promise<BankAccountWithLoad[]> {
  const tenantId = requireTenantId(rawTenantId);

  const [accounts, loads] = await Promise.all([
    database.bankAccount.findMany({
      where: { tenantId },
      orderBy: [{ priorityOrder: "asc" }, { createdAt: "asc" }],
      select: BANK_ACCOUNT_SELECT,
    }),
    getMonthlyBankLoads(database, tenantId, now),
  ]);

  return accounts.map((account) => {
    const stats = loads.get(account.id) ?? {
      approvedAmount: 0,
      pendingAmount: 0,
      activePinnedUnpaidAmount: 0,
      totalTrackedLoad: 0,
    };
    return {
      ...account,
      ...stats,
    };
  });
}

/**
 * Update a tenant-scoped BankAccount.
 */
export async function updateBankAccount(
  database: PrismaClient,
  input: UpdateBankAccountInput
): Promise<BankAccountRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const bankAccountId =
    typeof input.bankAccountId === "string" ? input.bankAccountId.trim() : "";
  if (!bankAccountId) {
    throw new TuitionNotFoundError(
      "Không tìm thấy tài khoản ngân hàng trong không gian của bạn."
    );
  }

  const updates: Prisma.BankAccountUpdateManyMutationInput = {};
  if (input.bankBin !== undefined) {
    updates.bankBin = requireBankBin(input.bankBin);
  }
  if (input.bankShortName !== undefined) {
    updates.bankShortName = requireBankShortName(input.bankShortName);
  }
  if (input.accountNumber !== undefined) {
    updates.accountNumber = requireAccountNumber(input.accountNumber);
  }
  if (input.accountHolder !== undefined) {
    updates.accountHolder = requireAccountHolder(input.accountHolder);
  }
  if (input.monthlyTargetCap !== undefined) {
    updates.monthlyTargetCap = validateMonthlyTargetCap(input.monthlyTargetCap);
  }
  if (input.priorityOrder !== undefined) {
    updates.priorityOrder = validatePriorityOrder(input.priorityOrder);
  }
  if (input.isActive !== undefined) {
    if (typeof input.isActive !== "boolean") {
      throw new TuitionValidationError("Trạng thái hoạt động không hợp lệ.");
    }
    if (input.isActive === false) {
      const fixedClasses = await database.classGroup.findMany({
        where: {
          tenantId,
          fixedBankAccountId: bankAccountId,
          isActive: true,
          billingMode: { not: BillingMode.FREE },
          bankRoutingMode: BankRoutingMode.FIXED,
        },
        select: { name: true },
        orderBy: [{ name: "asc" }],
      });
      if (fixedClasses.length > 0) {
        const names = fixedClasses.map((c) => c.name).join(", ");
        throw new TuitionValidationError(
          `Tài khoản đang được gắn cố định (FIXED) cho lớp: ${names}. Vui lòng chuyển lớp sang tài khoản khác hoặc chế độ xoay vòng trước khi tạm dừng.`,
          "BANK_ACCOUNT_IN_FIXED_USE",
          409
        );
      }
    }
    updates.isActive = input.isActive;
  }

  if (Object.keys(updates).length === 0) {
    const existing = await database.bankAccount.findFirst({
      where: { id: bankAccountId, tenantId },
      select: BANK_ACCOUNT_SELECT,
    });
    if (!existing) {
      throw new TuitionNotFoundError(
        "Không tìm thấy tài khoản ngân hàng trong không gian của bạn."
      );
    }
    return existing;
  }

  const [updated] = await database.bankAccount.updateManyAndReturn({
    where: { id: bankAccountId, tenantId },
    data: updates,
    select: BANK_ACCOUNT_SELECT,
  });

  if (!updated) {
    throw new TuitionNotFoundError(
      "Không tìm thấy tài khoản ngân hàng trong không gian của bạn."
    );
  }

  return updated;
}

/**
 * Delete an unused tenant-scoped BankAccount. Rejects deletion if referenced by
 * any ClassGroup or TuitionInvoice, instructing the teacher to toggle `isActive`.
 */
export async function deleteBankAccount(
  database: PrismaClient,
  input: { tenantId: string; bankAccountId: string }
): Promise<{ id: string; deleted: true }> {
  const tenantId = requireTenantId(input.tenantId);
  const bankAccountId =
    typeof input.bankAccountId === "string" ? input.bankAccountId.trim() : "";
  if (!bankAccountId) {
    throw new TuitionNotFoundError(
      "Không tìm thấy tài khoản ngân hàng trong không gian của bạn."
    );
  }

  return database.$transaction(async (tx) => {
    const existing = await tx.bankAccount.findFirst({
      where: { id: bankAccountId, tenantId },
      select: { id: true },
    });
    if (!existing) {
      throw new TuitionNotFoundError(
        "Không tìm thấy tài khoản ngân hàng trong không gian của bạn."
      );
    }

    const [classRefCount, invoiceRefCount, batchRefCount] = await Promise.all([
      tx.classGroup.count({
        where: { tenantId, fixedBankAccountId: bankAccountId },
      }),
      tx.tuitionInvoice.count({
        where: { tenantId, bankAccountId },
      }),
      tx.tuitionPaymentBatch.count({
        where: { tenantId, bankAccountId },
      }),
    ]);

    if (classRefCount > 0 || invoiceRefCount > 0 || batchRefCount > 0) {
      throw new TuitionValidationError(
        "Tài khoản ngân hàng đang được gắn với lớp học hoặc hóa đơn. Vui lòng tắt trạng thái hoạt động thay vì xóa.",
        "BANK_ACCOUNT_IN_USE",
        409
      );
    }

    await tx.bankAccount.deleteMany({
      where: { id: bankAccountId, tenantId },
    });

    return { id: bankAccountId, deleted: true };
  });
}

export interface PinBatchBankAccountResult {
  batchId: string;
  bankAccount: BankAccountRecord;
  qrPinnedAt: Date;
  pinnedHistory: PinnedBankHistoryEntry[];
  wasReused: boolean;
}

/**
 * Atomically pin (or reuse a valid <72h pin for) a BankAccount on a bundled
 * multi-month TuitionPaymentBatch using the tenant-scoped advisory lock.
 */
export async function pinBankAccountForBatch(
  database: PrismaClient,
  input: {
    tenantId: string;
    batchId: string;
    now?: Date;
  }
): Promise<PinBatchBankAccountResult> {
  const tenantId = requireTenantId(input.tenantId);
  const batchId =
    typeof input.batchId === "string" ? input.batchId.trim() : "";
  if (!batchId) {
    throw new TuitionNotFoundError("Không tìm thấy gói nộp gộp học phí.");
  }

  const now = input.now ?? new Date();
  const lockKey = `tuition-pin:${tenantId}`;

  return database.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

      const batch = await tx.tuitionPaymentBatch.findFirst({
        where: { id: batchId, tenantId },
        select: {
          id: true,
          totalAmount: true,
          status: true,
          bankAccountId: true,
          qrPinnedAt: true,
          pinnedHistoryJson: true,
          bankAccount: { select: BANK_ACCOUNT_SELECT },
          invoices: {
            where: { tenantId },
            select: {
              id: true,
              classGroup: {
                select: {
                  bankRoutingMode: true,
                  fixedBankAccountId: true,
                },
              },
            },
          },
        },
      });

      if (!batch) {
        throw new TuitionNotFoundError("Không tìm thấy gói nộp gộp học phí.");
      }

      if (
        batch.status === InvoiceStatus.APPROVED ||
        batch.status === InvoiceStatus.PAID_OFFLINE ||
        batch.status === InvoiceStatus.WAIVED
      ) {
        throw new TuitionValidationError(
          "Gói nộp gộp này đã được xác nhận thanh toán.",
          "INVOICE_ALREADY_SETTLED"
        );
      }

      const existingHistory = normalizePinnedHistoryFromDb(
        batch.pinnedHistoryJson
      );

      if (
        batch.status === InvoiceStatus.PENDING_REVIEW &&
        batch.bankAccount &&
        batch.qrPinnedAt
      ) {
        return {
          batchId: batch.id,
          bankAccount: batch.bankAccount,
          qrPinnedAt: batch.qrPinnedAt,
          pinnedHistory: existingHistory,
          wasReused: true,
        };
      }

      // If every invoice in the bundle points to the exact same FIXED bank account, honor it.
      const fixedBankIds = Array.from(
        new Set(
          batch.invoices
            .map((inv) =>
              inv.classGroup.bankRoutingMode === BankRoutingMode.FIXED
                ? inv.classGroup.fixedBankAccountId
                : null
            )
            .filter((id): id is string => id !== null)
        )
      );
      const allSameFixed =
        batch.invoices.length > 0 &&
        batch.invoices.every(
          (inv) =>
            inv.classGroup.bankRoutingMode === BankRoutingMode.FIXED &&
            inv.classGroup.fixedBankAccountId === fixedBankIds[0]
        ) &&
        fixedBankIds.length === 1;

      if (allSameFixed) {
        const fixedBank = await tx.bankAccount.findFirst({
          where: { id: fixedBankIds[0], tenantId, isActive: true },
          select: BANK_ACCOUNT_SELECT,
        });
        if (!fixedBank) {
          throw new TuitionValidationError(
            "Tài khoản ngân hàng cố định của lớp hiện không hoạt động.",
            "FIXED_BANK_ACCOUNT_UNAVAILABLE"
          );
        }

        if (batch.bankAccountId === fixedBank.id && batch.qrPinnedAt) {
          return {
            batchId: batch.id,
            bankAccount: fixedBank,
            qrPinnedAt: batch.qrPinnedAt,
            pinnedHistory: existingHistory,
            wasReused: true,
          };
        }

        const nextHistory: PinnedBankHistoryEntry[] = [
          ...existingHistory,
          {
            bankAccountId: fixedBank.id,
            bankShortName: fixedBank.bankShortName,
            accountNumber: fixedBank.accountNumber,
            accountHolder: fixedBank.accountHolder,
            pinnedAt: now.toISOString(),
          },
        ];

        await tx.tuitionPaymentBatch.updateMany({
          where: { id: batch.id, tenantId },
          data: {
            bankAccountId: fixedBank.id,
            qrPinnedAt: now,
            pinnedHistoryJson: nextHistory as unknown as Prisma.InputJsonValue,
          },
        });

        return {
          batchId: batch.id,
          bankAccount: fixedBank,
          qrPinnedAt: now,
          pinnedHistory: nextHistory,
          wasReused: false,
        };
      }

      // Reuse active < 72h bank pin when still valid
      if (
        batch.bankAccount &&
        batch.qrPinnedAt &&
        batch.bankAccount.isActive &&
        now.getTime() - batch.qrPinnedAt.getTime() < QR_PIN_TTL_MS
      ) {
        return {
          batchId: batch.id,
          bankAccount: batch.bankAccount,
          qrPinnedAt: batch.qrPinnedAt,
          pinnedHistory: existingHistory,
          wasReused: true,
        };
      }

      const [activeAccounts, loads] = await Promise.all([
        tx.bankAccount.findMany({
          where: { tenantId, isActive: true },
          orderBy: [{ priorityOrder: "asc" }, { createdAt: "asc" }],
          select: BANK_ACCOUNT_SELECT,
        }),
        getMonthlyBankLoads(tx, tenantId, now, {
          excludeBatchId: batch.id,
        }),
      ]);

      if (activeAccounts.length === 0) {
        throw new TuitionValidationError(
          "Chưa có tài khoản ngân hàng nào đang hoạt động để nhận học phí.",
          "NO_ACTIVE_BANK_ACCOUNT"
        );
      }

      const selectedId = selectBankAccountForRotateByCap(
        activeAccounts.map((account) => ({
          id: account.id,
          monthlyTargetCap: account.monthlyTargetCap,
          priorityOrder: account.priorityOrder,
          currentLoad: loads.get(account.id)?.totalTrackedLoad ?? 0,
        })),
        batch.totalAmount
      );

      const selectedBank = activeAccounts.find((a) => a.id === selectedId);
      if (!selectedBank) {
        throw new TuitionValidationError(
          "Không thể chọn tài khoản ngân hàng nhận học phí.",
          "NO_ACTIVE_BANK_ACCOUNT"
        );
      }

      const nextHistory: PinnedBankHistoryEntry[] = [
        ...existingHistory,
        {
          bankAccountId: selectedBank.id,
          bankShortName: selectedBank.bankShortName,
          accountNumber: selectedBank.accountNumber,
          accountHolder: selectedBank.accountHolder,
          pinnedAt: now.toISOString(),
        },
      ];

      await tx.tuitionPaymentBatch.updateMany({
        where: { id: batch.id, tenantId },
        data: {
          bankAccountId: selectedBank.id,
          qrPinnedAt: now,
          pinnedHistoryJson: nextHistory as unknown as Prisma.InputJsonValue,
        },
      });

      return {
        batchId: batch.id,
        bankAccount: selectedBank,
        qrPinnedAt: now,
        pinnedHistory: nextHistory,
        wasReused: false,
      };
    },
    { maxWait: 20_000, timeout: 30_000 }
  );
}

/**
 * Atomically pin (or reuse a valid <72h pin for) a BankAccount on a TuitionInvoice
 * using a tenant-scoped PostgreSQL advisory lock so concurrent students do not
 * all stampede into Bank #1.
 */
export async function pinBankAccountForInvoice(
  database: PrismaClient,
  input: {
    tenantId: string;
    invoiceId: string;
    now?: Date;
  }
): Promise<PinBankAccountResult> {
  const tenantId = requireTenantId(input.tenantId);
  const invoiceId =
    typeof input.invoiceId === "string" ? input.invoiceId.trim() : "";
  if (!invoiceId) {
    throw new TuitionNotFoundError("Không tìm thấy hóa đơn học phí.");
  }

  const now = input.now ?? new Date();
  const lockKey = `tuition-pin:${tenantId}`;

  return database.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

    const invoice = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: {
        id: true,
        tenantId: true,
        amount: true,
        paidAmount: true,
        status: true,
        paymentBatchId: true,
        bankAccountId: true,
        qrPinnedAt: true,
        pinnedHistoryJson: true,
        bankAccount: { select: BANK_ACCOUNT_SELECT },
        classGroup: {
          select: {
            id: true,
            bankRoutingMode: true,
            fixedBankAccountId: true,
          },
        },
      },
    });

    if (!invoice) {
      throw new TuitionNotFoundError("Không tìm thấy hóa đơn học phí.");
    }

    if (
      invoice.status === InvoiceStatus.APPROVED ||
      invoice.status === InvoiceStatus.PAID_OFFLINE ||
      invoice.status === InvoiceStatus.WAIVED
    ) {
      throw new TuitionValidationError(
        "Hóa đơn này đã được xác nhận hoàn tất thanh toán.",
        "INVOICE_ALREADY_SETTLED"
      );
    }

    // If student previously generated an UNPAID multi-month bundle QR containing this invoice
    // and is now switching back to single-invoice payment, detach and remove the unsubmitted
    // bundle so its <72h batch pin does not double-count against monthlyTargetCap.
    if (invoice.paymentBatchId && invoice.status !== InvoiceStatus.PENDING_REVIEW) {
      const linkedBatch = await tx.tuitionPaymentBatch.findFirst({
        where: { id: invoice.paymentBatchId, tenantId },
        select: { id: true, status: true },
      });
      if (linkedBatch && linkedBatch.status === InvoiceStatus.UNPAID) {
        await tx.tuitionInvoice.updateMany({
          where: { tenantId, paymentBatchId: linkedBatch.id },
          data: { paymentBatchId: null },
        });
        await tx.tuitionPaymentBatch.deleteMany({
          where: { id: linkedBatch.id, tenantId },
        });
      }
    }

    const existingHistory = normalizePinnedHistoryFromDb(
      invoice.pinnedHistoryJson
    );

    // If receipt is already submitted and waiting review, keep the pinned account intact
    if (
      invoice.status === InvoiceStatus.PENDING_REVIEW &&
      invoice.bankAccount &&
      invoice.qrPinnedAt
    ) {
      return {
        invoiceId: invoice.id,
        bankAccount: invoice.bankAccount,
        qrPinnedAt: invoice.qrPinnedAt,
        pinnedHistory: existingHistory,
        wasReused: true,
      };
    }

    if (invoice.classGroup.bankRoutingMode === BankRoutingMode.FIXED) {
      if (!invoice.classGroup.fixedBankAccountId) {
        throw new TuitionValidationError(
          "Lớp học chưa được gán tài khoản ngân hàng cố định.",
          "FIXED_BANK_ACCOUNT_UNAVAILABLE"
        );
      }

      const fixedBank = await tx.bankAccount.findFirst({
        where: {
          id: invoice.classGroup.fixedBankAccountId,
          tenantId,
          isActive: true,
        },
        select: BANK_ACCOUNT_SELECT,
      });

      if (!fixedBank) {
        throw new TuitionValidationError(
          "Tài khoản ngân hàng cố định của lớp hiện không hoạt động.",
          "FIXED_BANK_ACCOUNT_UNAVAILABLE"
        );
      }

      if (invoice.bankAccountId === fixedBank.id && invoice.qrPinnedAt) {
        return {
          invoiceId: invoice.id,
          bankAccount: fixedBank,
          qrPinnedAt: invoice.qrPinnedAt,
          pinnedHistory: existingHistory,
          wasReused: true,
        };
      }

      const nextHistory: PinnedBankHistoryEntry[] = [
        ...existingHistory,
        {
          bankAccountId: fixedBank.id,
          bankShortName: fixedBank.bankShortName,
          accountNumber: fixedBank.accountNumber,
          accountHolder: fixedBank.accountHolder,
          pinnedAt: now.toISOString(),
        },
      ];

      await tx.tuitionInvoice.updateMany({
        where: { id: invoice.id, tenantId },
        data: {
          bankAccountId: fixedBank.id,
          qrPinnedAt: now,
          pinnedHistoryJson: nextHistory as unknown as Prisma.InputJsonValue,
        },
      });

      return {
        invoiceId: invoice.id,
        bankAccount: fixedBank,
        qrPinnedAt: now,
        pinnedHistory: nextHistory,
        wasReused: false,
      };
    }

    // ROTATE_BY_CAP: reuse existing pin if still within < 72h and bank account is still active
    if (
      invoice.bankAccount &&
      invoice.qrPinnedAt &&
      invoice.bankAccount.isActive &&
      now.getTime() - invoice.qrPinnedAt.getTime() < QR_PIN_TTL_MS
    ) {
      return {
        invoiceId: invoice.id,
        bankAccount: invoice.bankAccount,
        qrPinnedAt: invoice.qrPinnedAt,
        pinnedHistory: existingHistory,
        wasReused: true,
      };
    }

    const [activeAccounts, loads] = await Promise.all([
      tx.bankAccount.findMany({
        where: { tenantId, isActive: true },
        orderBy: [{ priorityOrder: "asc" }, { createdAt: "asc" }],
        select: BANK_ACCOUNT_SELECT,
      }),
      getMonthlyBankLoads(tx, tenantId, now, {
        excludeInvoiceId: invoice.id,
      }),
    ]);

    if (activeAccounts.length === 0) {
      throw new TuitionValidationError(
        "Chưa có tài khoản ngân hàng nào đang hoạt động để nhận học phí.",
        "NO_ACTIVE_BANK_ACCOUNT"
      );
    }

    const remainingAmount = Math.max(
      0,
      invoice.amount - Math.max(0, invoice.paidAmount)
    );

    const selectedId = selectBankAccountForRotateByCap(
      activeAccounts.map((account) => ({
        id: account.id,
        monthlyTargetCap: account.monthlyTargetCap,
        priorityOrder: account.priorityOrder,
        currentLoad: loads.get(account.id)?.totalTrackedLoad ?? 0,
      })),
      remainingAmount
    );

    const selectedBank = activeAccounts.find((a) => a.id === selectedId);
    if (!selectedBank) {
      throw new TuitionValidationError(
        "Không thể chọn tài khoản ngân hàng nhận học phí.",
        "NO_ACTIVE_BANK_ACCOUNT"
      );
    }

    const nextHistory: PinnedBankHistoryEntry[] = [
      ...existingHistory,
      {
        bankAccountId: selectedBank.id,
        bankShortName: selectedBank.bankShortName,
        accountNumber: selectedBank.accountNumber,
        accountHolder: selectedBank.accountHolder,
        pinnedAt: now.toISOString(),
      },
    ];

    await tx.tuitionInvoice.updateMany({
      where: { id: invoice.id, tenantId },
      data: {
        bankAccountId: selectedBank.id,
        qrPinnedAt: now,
        pinnedHistoryJson: nextHistory as unknown as Prisma.InputJsonValue,
      },
    });

    return {
      invoiceId: invoice.id,
      bankAccount: selectedBank,
      qrPinnedAt: now,
      pinnedHistory: nextHistory,
      wasReused: false,
    };
    },
    { maxWait: 20_000, timeout: 30_000 }
  );
}
