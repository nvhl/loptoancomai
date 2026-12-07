import { describe, expect, it } from "vitest";
import { InvoiceStatus } from "@prisma/client";
import {
  formatCompactInvoicePeriod,
  groupTeacherInvoicesForDisplay,
  type GroupableTeacherInvoice,
} from "@/modules/tuition/grouping";
import type { TuitionPaymentBatchSummaryDto } from "@/modules/tuition/service";

function makeInvoice(
  overrides: Partial<GroupableTeacherInvoice> & { id: string }
): GroupableTeacherInvoice {
  const status = overrides.status ?? InvoiceStatus.UNPAID;
  const amount = overrides.amount ?? 600_000;
  const paidAmount = overrides.paidAmount ?? 0;
  const remainingAmount =
    overrides.remainingAmount ?? Math.max(0, amount - paidAmount);
  return {
    transferCode: `HP-${overrides.id}`,
    amount,
    paidAmount,
    remainingAmount,
    status,
    isDeferred: false,
    debtDueDate: null,
    debtNote: null,
    paymentBatchId: null,
    paymentBatch: null,
    paymentStatus: status === InvoiceStatus.APPROVED ? "PAID" : "UNPAID",
    reviewStatus:
      status === InvoiceStatus.APPROVED
        ? "APPROVED"
        : status === InvoiceStatus.PENDING_REVIEW
          ? "PENDING_REVIEW"
          : status === InvoiceStatus.REJECTED
            ? "REJECTED"
            : "NOT_SUBMITTED",
    cardColor:
      status === InvoiceStatus.APPROVED
        ? "GREEN"
        : status === InvoiceStatus.PENDING_REVIEW
          ? "YELLOW"
          : "WHITE",
    receiptImageUrl: null,
    rejectReason: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
    student: {
      id: "stu-1",
      fullName: "Nguyễn Văn Nợ",
      phone: "0911111111",
      schoolGrade: "Lớp 9",
    },
    classGroup: {
      id: "cg-1",
      name: "Lớp 9 T2,5",
      courseId: "course-1",
      courseTitle: "T2 : 7h - T5 : 7h",
    },
    billingCycle: {
      id: `cycle-${overrides.id}`,
      title: `Học phí ${overrides.id}`,
      periodMonth: "2026-10",
      dueDate: "2026-10-10T16:59:59.000Z",
      graceDays: 5,
    },
    bankAccount: {
      id: "bank-1",
      bankBin: "970422",
      bankShortName: "MBBank",
      accountNumber: "0983528303",
      accountHolder: "LE THI NGOC MAI",
    },
    ...overrides,
  };
}

describe("groupTeacherInvoicesForDisplay", () => {
  it("formats compact period labels cleanly", () => {
    const inv = makeInvoice({
      id: "1",
      billingCycle: {
        id: "c1",
        title: "Học phí Tháng 01/2027",
        periodMonth: "2027-01",
        dueDate: "2027-01-10T00:00:00Z",
        graceDays: 5,
      },
    });
    expect(formatCompactInvoicePeriod(inv)).toBe("T1/2027");
  });

  it("collapses a 4-month pending bundle into one unified YELLOW item with exact total and chronological months", () => {
    const batch: TuitionPaymentBatchSummaryDto = {
      id: "batch-4m",
      transferCode: "HP GOP ABCD1234",
      totalAmount: 2_200_000, // 400k (partial) + 600k + 600k + 600k
      status: InvoiceStatus.PENDING_REVIEW,
      invoiceCount: 4,
      invoiceIds: ["i1", "i2", "i3", "i4"],
      itemLabels: [
        "Học phí Tháng 10/2026",
        "Học phí Tháng 11/2026",
        "Học phí Tháng 12/2026",
        "Học phí Tháng 01/2027",
      ],
      receiptImageKey: "tenants/t1/tuition/receipt.jpg",
      receiptImageUrl: "https://r2.local/receipt.jpg",
      rejectReason: null,
    };

    // Unsorted order (newest first, as returned by DB) + another standalone student
    const standalone = makeInvoice({
      id: "normal-dec",
      student: {
        id: "stu-2",
        fullName: "Trần Thị Bình",
        phone: "0922222222",
        schoolGrade: "Lớp 9",
      },
      billingCycle: {
        id: "c-dec",
        title: "Học phí Tháng 12/2026",
        periodMonth: "2026-12",
        dueDate: "2026-12-10T00:00:00Z",
        graceDays: 5,
      },
    });

    const items = groupTeacherInvoicesForDisplay([
      makeInvoice({
        id: "i4",
        status: InvoiceStatus.PENDING_REVIEW,
        paymentBatchId: batch.id,
        paymentBatch: batch,
        billingCycle: {
          id: "c-jan",
          title: "Học phí Tháng 01/2027",
          periodMonth: "2027-01",
          dueDate: "2027-01-10T00:00:00Z",
          graceDays: 5,
        },
      }),
      standalone,
      makeInvoice({
        id: "i2",
        status: InvoiceStatus.PENDING_REVIEW,
        paymentBatchId: batch.id,
        paymentBatch: batch,
        billingCycle: {
          id: "c-nov",
          title: "Học phí Tháng 11/2026",
          periodMonth: "2026-11",
          dueDate: "2026-11-10T00:00:00Z",
          graceDays: 5,
        },
      }),
      makeInvoice({
        id: "i1",
        status: InvoiceStatus.PENDING_REVIEW,
        paidAmount: 200_000,
        remainingAmount: 400_000,
        isDeferred: true,
        paymentBatchId: batch.id,
        paymentBatch: batch,
        billingCycle: {
          id: "c-oct",
          title: "Học phí Tháng 10/2026",
          periodMonth: "2026-10",
          dueDate: "2026-10-10T00:00:00Z",
          graceDays: 5,
        },
      }),
      makeInvoice({
        id: "i3",
        status: InvoiceStatus.PENDING_REVIEW,
        paymentBatchId: batch.id,
        paymentBatch: batch,
        billingCycle: {
          id: "c-dec",
          title: "Học phí Tháng 12/2026",
          periodMonth: "2026-12",
          dueDate: "2026-12-10T00:00:00Z",
          graceDays: 5,
        },
      }),
    ]);

    expect(items).toHaveLength(2);
    expect(items[0]?.kind).toBe("batch");
    expect(items[1]?.kind).toBe("single");

    const grouped = items[0]!;
    if (grouped.kind !== "batch") throw new Error("Expected batch item");
    expect(grouped.monthCount).toBe(4);
    expect(grouped.totalAmount).toBe(2_200_000);
    expect(grouped.cardColor).toBe("YELLOW");
    expect(grouped.reviewStatus).toBe("PENDING_REVIEW");
    expect(grouped.isFullySettled).toBe(false);
    expect(grouped.hasDeferred).toBe(true);
    expect(grouped.isPartialView).toBe(false);
    expect(grouped.compactPeriodLabels).toEqual([
      "T10/2026",
      "T11/2026",
      "T12/2026",
      "T1/2027",
    ]);
    expect(grouped.compactPeriodsText).toBe(
      "T10/2026 · T11/2026 · T12/2026 · T1/2027"
    );
    expect(grouped.approvableInvoiceIds).toEqual(["i1", "i2", "i3", "i4"]);
    expect(grouped.receiptImageUrl).toBe("https://r2.local/receipt.jpg");
  });

  it("keeps a single filtered member from a batch as kind='single'", () => {
    const batch: TuitionPaymentBatchSummaryDto = {
      id: "batch-3m",
      transferCode: "HP GOP 1111",
      totalAmount: 1_600_000,
      status: InvoiceStatus.PENDING_REVIEW,
      invoiceCount: 3,
      invoiceIds: ["a", "b", "c"],
      itemLabels: ["Tháng 10", "Tháng 11", "Tháng 12"],
      receiptImageKey: null,
      receiptImageUrl: null,
      rejectReason: null,
    };

    const items = groupTeacherInvoicesForDisplay([
      makeInvoice({
        id: "a",
        status: InvoiceStatus.PENDING_REVIEW,
        paymentBatchId: batch.id,
        paymentBatch: batch,
      }),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe("single");
  });

  it("marks an approved multi-month batch as GREEN and fully settled", () => {
    const batch: TuitionPaymentBatchSummaryDto = {
      id: "batch-ok",
      transferCode: "HP GOP DONE",
      totalAmount: 1_200_000,
      status: InvoiceStatus.APPROVED,
      invoiceCount: 2,
      invoiceIds: ["x1", "x2"],
      itemLabels: ["Tháng 10", "Tháng 11"],
      receiptImageKey: "k",
      receiptImageUrl: "https://r2.local/k.jpg",
      rejectReason: null,
    };

    const items = groupTeacherInvoicesForDisplay([
      makeInvoice({
        id: "x1",
        status: InvoiceStatus.APPROVED,
        paidAmount: 600_000,
        remainingAmount: 0,
        paymentBatchId: batch.id,
        paymentBatch: batch,
      }),
      makeInvoice({
        id: "x2",
        status: InvoiceStatus.APPROVED,
        paidAmount: 600_000,
        remainingAmount: 0,
        paymentBatchId: batch.id,
        paymentBatch: batch,
      }),
    ]);

    expect(items).toHaveLength(1);
    const item = items[0]!;
    if (item.kind !== "batch") throw new Error("Expected batch item");
    expect(item.cardColor).toBe("GREEN");
    expect(item.reviewStatus).toBe("APPROVED");
    expect(item.paymentStatus).toBe("PAID");
    expect(item.isFullySettled).toBe(true);
    expect(item.approvableInvoiceIds).toEqual([]);
  });
});
