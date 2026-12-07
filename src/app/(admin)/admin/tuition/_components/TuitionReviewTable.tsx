"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { BillingMode, InvoiceStatus } from "@prisma/client";
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Gift,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  RotateCcw,
  RotateCw,
  Search,
  SlidersHorizontal,
  Table2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Select } from "@/components/ui/Select";
import {
  groupTeacherInvoicesForDisplay,
  isTuitionInvoiceSettled,
  type BatchInvoiceDisplayItem,
} from "@/modules/tuition/grouping";
import {
  type AdminTuitionInvoiceDto,
  type AdminTuitionSummaryDto,
  BILLING_MODE_LABELS,
  type BillingCycleDto,
  INVOICE_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  REVIEW_STATUS_LABELS,
  TUITION_PAGE_SIZE,
  type TuitionClassOptionDto,
  extractApiError,
  formatShortViDate,
  formatViDateTime,
  formatVnd,
  paginateTuitionItems,
} from "./types";

export interface TuitionFilterState {
  classGroupId: string;
  billingCycleId: string;
  billingMode: "" | BillingMode;
  status: string;
  search: string;
}

interface TuitionReviewTableProps {
  invoices: AdminTuitionInvoiceDto[];
  summary: AdminTuitionSummaryDto;
  classGroups: TuitionClassOptionDto[];
  billingCycles: BillingCycleDto[];
  filters: TuitionFilterState;
  loading: boolean;
  onFiltersChange: (next: TuitionFilterState) => void;
  onRefresh: () => Promise<void>;
}

const CARD_SURFACE_CLASS: Record<AdminTuitionInvoiceDto["cardColor"], string> = {
  WHITE:
    "border-[#D5DDE8] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05)] hover:border-[#94A3B8]",
  YELLOW:
    "border-[#F59E0B] bg-[#FFFDF5] shadow-[0_1px_3px_rgba(217,119,6,0.12)] hover:border-[#D97706]",
  GREEN:
    "border-[#6EE7B7] bg-[#F6FEF9] shadow-[0_1px_2px_rgba(5,150,105,0.08)] hover:border-[#10B981]",
};

function isApprovable(status: InvoiceStatus): boolean {
  return status === InvoiceStatus.PENDING_REVIEW;
}

const isSettled = isTuitionInvoiceSettled;

function toVnDateInputValue(iso: string | null): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(parsed);
}

function parseVnDateEndIso(dateStr: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const parsed = new Date(`${dateStr}T23:59:59+07:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function TuitionReviewTable({
  invoices,
  summary,
  classGroups,
  billingCycles,
  filters,
  loading,
  onFiltersChange,
  onRefresh,
}: TuitionReviewTableProps) {
  const [viewMode, setViewMode] = useState<"cards" | "table">("table");
  const [searchDraft, setSearchDraft] = useState(filters.search);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedBatchIds, setExpandedBatchIds] = useState<string[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalFeedback, setModalFeedback] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  // Confirmations (#37)
  const [confirmBulkApprove, setConfirmBulkApprove] = useState(false);
  const [pendingConfirmAction, setPendingConfirmAction] = useState<
    "PAID_OFFLINE" | "WAIVED" | null
  >(null);

  // Detail modal state (single invoice or bundled batch)
  const [activeInvoiceId, setActiveInvoiceId] = useState<string | null>(null);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [returnToBatchId, setReturnToBatchId] = useState<string | null>(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [showReopenBox, setShowReopenBox] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [showAdjustBox, setShowAdjustBox] = useState(false);
  const [adjustAmountStr, setAdjustAmountStr] = useState("");
  const [adjustNote, setAdjustNote] = useState("");
  const [applyToFutureMonths, setApplyToFutureMonths] = useState(false);
  const [showDebtBox, setShowDebtBox] = useState(false);
  const [debtDeferred, setDebtDeferred] = useState(true);
  const [debtDueDateStr, setDebtDueDateStr] = useState("");
  const [debtPaidAmountStr, setDebtPaidAmountStr] = useState("0");
  const [debtNote, setDebtNote] = useState("");
  const [showBatchRejectBox, setShowBatchRejectBox] = useState(false);
  const [batchRejectReason, setBatchRejectReason] = useState("");

  useEffect(() => {
    setSearchDraft(filters.search);
  }, [filters.search]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    filters.classGroupId,
    filters.billingCycleId,
    filters.billingMode,
    filters.status,
    filters.search,
  ]);

  const displayItems = useMemo(
    () => groupTeacherInvoicesForDisplay(invoices),
    [invoices]
  );

  const paginatedDisplayItems = useMemo(
    () => paginateTuitionItems(displayItems, currentPage, TUITION_PAGE_SIZE),
    [displayItems, currentPage]
  );

  const activeInvoice = useMemo(
    () => invoices.find((inv) => inv.id === activeInvoiceId) ?? null,
    [invoices, activeInvoiceId]
  );

  const activeBatch = useMemo(
    () =>
      displayItems.find(
        (
          item
        ): item is BatchInvoiceDisplayItem<AdminTuitionInvoiceDto> =>
          item.kind === "batch" && item.batch.id === activeBatchId
      ) ?? null,
    [displayItems, activeBatchId]
  );

  const canReturnToBatch = useMemo(
    () =>
      Boolean(
        returnToBatchId &&
          displayItems.some(
            (item) =>
              item.kind === "batch" && item.batch.id === returnToBatchId
          )
      ),
    [displayItems, returnToBatchId]
  );

  const visibleCycles = useMemo(() => {
    if (!filters.classGroupId) return billingCycles;
    return billingCycles.filter((c) => c.classGroupId === filters.classGroupId);
  }, [billingCycles, filters.classGroupId]);

  const selectableInvoiceIds = useMemo(
    () => invoices.filter((i) => isApprovable(i.status)).map((i) => i.id),
    [invoices]
  );

  const pageSelectableInvoiceIds = useMemo(
    () =>
      paginatedDisplayItems.items.flatMap((item) =>
        item.kind === "batch"
          ? item.invoices
              .filter((m) => isApprovable(m.status))
              .map((m) => m.id)
          : isApprovable(item.invoice.status)
            ? [item.invoice.id]
            : []
      ),
    [paginatedDisplayItems.items]
  );

  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => selectableInvoiceIds.includes(id)),
    [selectedIds, selectableInvoiceIds]
  );

  const allPageSelected =
    pageSelectableInvoiceIds.length > 0 &&
    pageSelectableInvoiceIds.every((id) => validSelectedIds.includes(id));

  function openDetailModal(
    invoice: AdminTuitionInvoiceDto,
    options?: {
      openAdjust?: boolean;
      openDebt?: boolean;
      fromBatchId?: string;
    }
  ) {
    setActiveBatchId(null);
    setActiveInvoiceId(invoice.id);
    setReturnToBatchId(options?.fromBatchId ?? null);
    setZoomScale(1);
    setRotationDeg(0);
    setShowRejectBox(false);
    setRejectReason("");
    setShowReopenBox(false);
    setReopenReason("");
    setShowAdjustBox(Boolean(options?.openAdjust));
    setAdjustAmountStr(String(invoice.amount));
    setAdjustNote(invoice.adjustmentNote ?? "");
    setPendingConfirmAction(null);
    setModalError(null);
    setModalFeedback(null);
    setApplyToFutureMonths(false);
    setShowDebtBox(Boolean(options?.openDebt));
    setDebtDeferred(invoice.isDeferred || (invoice.paidAmount ?? 0) === 0);
    setDebtDueDateStr(toVnDateInputValue(invoice.debtDueDate));
    setDebtPaidAmountStr(String(invoice.paidAmount ?? 0));
    setDebtNote(invoice.debtNote ?? "");
    setShowBatchRejectBox(false);
    setBatchRejectReason("");
    setErrorMessage(null);
  }

  function openBatchModal(batchId: string) {
    setActiveInvoiceId(null);
    setReturnToBatchId(null);
    setActiveBatchId(batchId);
    setZoomScale(1);
    setRotationDeg(0);
    setShowRejectBox(false);
    setRejectReason("");
    setShowReopenBox(false);
    setReopenReason("");
    setShowAdjustBox(false);
    setShowDebtBox(false);
    setPendingConfirmAction(null);
    setModalError(null);
    setModalFeedback(null);
    setShowBatchRejectBox(false);
    setBatchRejectReason("");
    setErrorMessage(null);
  }

  function closeDetailModal() {
    setActiveInvoiceId(null);
    setActiveBatchId(null);
    setReturnToBatchId(null);
    setShowRejectBox(false);
    setRejectReason("");
    setShowReopenBox(false);
    setReopenReason("");
    setShowAdjustBox(false);
    setAdjustAmountStr("");
    setAdjustNote("");
    setPendingConfirmAction(null);
    setModalError(null);
    setModalFeedback(null);
    setApplyToFutureMonths(false);
    setShowDebtBox(false);
    setDebtDueDateStr("");
    setDebtPaidAmountStr("0");
    setDebtNote("");
    setShowBatchRejectBox(false);
    setBatchRejectReason("");
  }

  useEffect(() => {
    if (
      !activeInvoiceId &&
      !activeBatchId &&
      !pendingConfirmAction &&
      !confirmBulkApprove
    ) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busyKey !== null) return;
      if (pendingConfirmAction !== null) {
        setPendingConfirmAction(null);
        return;
      }
      if (activeInvoiceId !== null || activeBatchId !== null) {
        closeDetailModal();
        return;
      }
      if (confirmBulkApprove) {
        setConfirmBulkApprove(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeInvoiceId,
    activeBatchId,
    pendingConfirmAction,
    confirmBulkApprove,
    busyKey,
  ]);

  function toggleSelect(invoiceId: string) {
    setSelectedIds((prev) =>
      prev.includes(invoiceId)
        ? prev.filter((id) => id !== invoiceId)
        : [...prev, invoiceId]
    );
  }

  function toggleBatchSelect(invoiceIds: string[]) {
    if (invoiceIds.length === 0) return;
    setSelectedIds((prev) => {
      const allSelected = invoiceIds.every((id) => prev.includes(id));
      if (allSelected) {
        return prev.filter((id) => !invoiceIds.includes(id));
      }
      return Array.from(new Set([...prev, ...invoiceIds]));
    });
  }

  function toggleExpandBatch(batchId: string) {
    setExpandedBatchIds((prev) =>
      prev.includes(batchId)
        ? prev.filter((id) => id !== batchId)
        : [...prev, batchId]
    );
  }

  function toggleSelectAll() {
    if (allPageSelected) {
      const pageSet = new Set(pageSelectableInvoiceIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) =>
        Array.from(new Set([...prev, ...pageSelectableInvoiceIds]))
      );
    }
  }

  async function handleInvoiceAction(
    invoiceId: string,
    payload:
      | { action: "APPROVE" }
      | { action: "REJECT"; rejectReason: string }
      | { action: "PAID_OFFLINE" }
      | { action: "WAIVED" }
      | { action: "REOPEN"; reason: string }
      | {
          action: "ADJUST";
          amount: number;
          adjustmentNote?: string | null;
          applyToFutureMonths?: boolean;
        }
      | {
          action: "DEFER_DEBT";
          isDeferred: boolean;
          debtDueDate?: string | null;
          debtNote?: string | null;
          paidAmount?: number;
        },
    options?: { inModal?: boolean }
  ) {
    const inModal = options?.inModal ?? false;
    if (busyKey !== null) return;
    if (inModal) {
      setModalError(null);
      setModalFeedback(null);
    } else {
      setErrorMessage(null);
    }
    setFeedbackMessage(null);
    setBusyKey(`${payload.action}-${invoiceId}`);

    try {
      const res = await fetch(`/api/admin/tuition/invoices/${invoiceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const message = await extractApiError(
          res,
          "Không thể cập nhật trạng thái hóa đơn."
        );
        if (inModal) {
          setModalError(message);
        } else {
          setErrorMessage(message);
        }
        if (res.status === 409) {
          await onRefresh();
        }
        return;
      }

      if (payload.action === "APPROVE") {
        const approveData = (await res.json()) as { approvedCount?: number };
        if (approveData.approvedCount === 0) {
          await onRefresh();
          const conflictMsg =
            "Hóa đơn này đã được xác nhận hoặc trạng thái đã thay đổi, vui lòng tải lại.";
          if (inModal) {
            setModalError(conflictMsg);
          } else {
            setErrorMessage(conflictMsg);
          }
          return;
        }
      }

      await onRefresh();
      setSelectedIds((prev) => prev.filter((id) => id !== invoiceId));
      setShowRejectBox(false);
      setRejectReason("");
      setShowReopenBox(false);
      setReopenReason("");
      setShowAdjustBox(false);
      setShowDebtBox(false);
      setModalError(null);

      const successMap: Record<typeof payload.action, string> = {
        APPROVE: "Đã xác nhận thanh toán học phí (mở khóa học liệu tự động).",
        REJECT: "Đã từ chối minh chứng và gửi lý do để học sinh tải lại.",
        PAID_OFFLINE: "Đã ghi nhận thu học phí tiền mặt / chuyển khoản ngoài.",
        WAIVED: "Đã đánh dấu miễn học phí cho khoản thu này.",
        REOPEN: "Đã điều chỉnh lại trạng thái hóa đơn kèm lý do.",
        ADJUST: "Đã cập nhật số tiền học phí thành công.",
        DEFER_DEBT: "Đã cập nhật thông tin ghi nợ / đóng một phần học phí.",
      };
      if (inModal) {
        setModalFeedback(successMap[payload.action]);
      } else {
        setFeedbackMessage(successMap[payload.action]);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Đã xảy ra lỗi khi xử lý hóa đơn.";
      if (inModal) {
        setModalError(message);
      } else {
        setErrorMessage(message);
      }
    } finally {
      setBusyKey(null);
      if (
        inModal ||
        payload.action === "PAID_OFFLINE" ||
        payload.action === "WAIVED"
      ) {
        setPendingConfirmAction(null);
      }
    }
  }

  async function handleBatchAction(
    batchId: string,
    payload: { action: "APPROVE" } | { action: "REJECT"; rejectReason: string },
    options?: { inModal?: boolean }
  ) {
    const inModal = options?.inModal ?? false;
    if (busyKey !== null) return;
    if (inModal) {
      setModalError(null);
      setModalFeedback(null);
    } else {
      setErrorMessage(null);
    }
    setFeedbackMessage(null);
    setBusyKey(`BATCH-${payload.action}-${batchId}`);

    try {
      const res = await fetch(`/api/admin/tuition/batches/${batchId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const message = await extractApiError(
          res,
          "Không thể xử lý gói nộp gộp học phí."
        );
        if (inModal) {
          setModalError(message);
        } else {
          setErrorMessage(message);
        }
        return;
      }

      const data = (await res.json()) as {
        approvedCount?: number;
        rejectedCount?: number;
      };
      await onRefresh();
      setShowBatchRejectBox(false);
      setBatchRejectReason("");
      const msg =
        payload.action === "APPROVE"
          ? `Đã xác nhận cả gói nộp gộp (${data.approvedCount ?? 0} tháng) và mở khóa học liệu tự động.`
          : `Đã từ chối minh chứng cho cả gói nộp gộp (${data.rejectedCount ?? 0} tháng).`;
      if (inModal) {
        setModalFeedback(msg);
      } else {
        setFeedbackMessage(msg);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Lỗi xử lý gói nộp gộp.";
      if (inModal) {
        setModalError(message);
      } else {
        setErrorMessage(message);
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBulkApprove() {
    if (validSelectedIds.length === 0 || busyKey !== null) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyKey("bulk-approve");

    try {
      const res = await fetch("/api/admin/tuition/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceIds: validSelectedIds }),
      });

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể duyệt hàng loạt hóa đơn.")
        );
        return;
      }

      const data = (await res.json()) as { approvedCount: number };
      setSelectedIds([]);
      setConfirmBulkApprove(false);
      await onRefresh();
      if (data.approvedCount === 0) {
        setErrorMessage(
          "Không có hóa đơn nào được duyệt (các hóa đơn đã được xử lý trước đó hoặc không còn ở trạng thái chờ duyệt)."
        );
        return;
      }
      setFeedbackMessage(
        `Đã duyệt nhanh ${data.approvedCount} hóa đơn học phí thành công.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi duyệt hàng loạt hóa đơn."
      );
    } finally {
      setBusyKey(null);
      setConfirmBulkApprove(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Unified interactive 6-metric KPI ribbon (click any metric to filter immediately) */}
      <div className="wdh-card grid grid-cols-2 gap-px overflow-hidden bg-[#E2E8F0] sm:grid-cols-3 xl:grid-cols-6">
        {(
          [
            {
              key: "ALL",
              label: "Tổng khoản thu",
              value: summary.total,
              sub: `Dự kiến ${formatVnd(summary.totalAmountExpected)}`,
              dot: "bg-[#64748B]",
              valueClass: "text-[#0F172A]",
              activeBg: "bg-[#F8FAFC] ring-2 ring-inset ring-[#1D4ED8]/30",
            },
            {
              key: InvoiceStatus.UNPAID,
              label: "Chưa thanh toán",
              value: summary.unpaid,
              sub: "Thẻ trắng · Chưa nộp",
              dot: "bg-[#94A3B8]",
              valueClass: "text-[#0F172A]",
              activeBg: "bg-[#F8FAFC] ring-2 ring-inset ring-[#1D4ED8]/30",
            },
            {
              key: "DEBT",
              label: "Đang nợ / Ghi nợ",
              value: summary.debtCount,
              sub: `Còn nợ ${formatVnd(summary.totalDebtAmount)}`,
              dot: "bg-[#7C3AED]",
              valueClass: "text-[#6D28D9]",
              activeBg: "bg-[#F5F3FF] ring-2 ring-inset ring-[#7C3AED]/40",
            },
            {
              key: InvoiceStatus.PENDING_REVIEW,
              label: "Chờ duyệt bill",
              value: summary.pendingReview,
              sub: "Thẻ vàng · Cần kiểm tra",
              dot: "bg-[#F59E0B]",
              valueClass: "text-[#B45309]",
              activeBg: "bg-[#FFFBEB] ring-2 ring-inset ring-[#F59E0B]/60",
            },
            {
              key: "SETTLED",
              label: "Đã xác nhận",
              value: summary.approved,
              sub: `Đã thu ${formatVnd(summary.totalAmountConfirmed)}`,
              dot: "bg-[#10B981]",
              valueClass: "text-[#047857]",
              activeBg: "bg-[#ECFDF5] ring-2 ring-inset ring-[#10B981]/50",
            },
            {
              key: InvoiceStatus.REJECTED,
              label: "Bị từ chối",
              value: summary.rejected,
              sub: "Chờ học sinh gửi lại",
              dot: "bg-[#EF4444]",
              valueClass: "text-[#B91C1C]",
              activeBg: "bg-[#FEF2F2] ring-2 ring-inset ring-[#EF4444]/50",
            },
          ] as const
        ).map((item) => {
          const isActive = filters.status === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() =>
                onFiltersChange({
                  ...filters,
                  status: item.key,
                  search: searchDraft.trim(),
                })
              }
              className={`flex min-h-[84px] cursor-pointer flex-col justify-between p-3.5 text-left transition-colors ${
                isActive
                  ? item.activeBg
                  : "bg-white hover:bg-[#F8FAFC]"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#475569]">
                <span className={`h-2 w-2 shrink-0 rounded-full ${item.dot}`} />
                <span className="truncate">{item.label}</span>
              </div>
              <div
                className={`mt-1.5 font-sans text-2xl font-bold leading-none tabular-nums ${item.valueClass}`}
              >
                {item.value}
              </div>
              <div className="mt-1.5 truncate text-[11px] font-medium text-[#475569] tabular-nums">
                {item.sub}
              </div>
            </button>
          );
        })}
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-medium text-[#B91C1C]"
        >
          {errorMessage}
        </div>
      )}

      {feedbackMessage && (
        <div
          role="status"
          className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm font-medium text-[#047857]"
        >
          {feedbackMessage}
        </div>
      )}

      {/* Filter & search toolbar */}
      <section className="wdh-card overflow-hidden">
        <div className="grid min-w-0 gap-3 p-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[minmax(190px,1.15fr)_minmax(0,0.95fr)_minmax(0,1.05fr)_minmax(240px,1.3fr)]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onFiltersChange({ ...filters, search: searchDraft.trim() });
            }}
            className="relative flex min-w-0 items-center sm:col-span-2 lg:col-span-3 xl:col-span-1"
          >
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#475569]" />
            <label htmlFor="tuition-search" className="sr-only">
              Tìm học sinh hoặc mã thanh toán
            </label>
            <input
              id="tuition-search"
              type="search"
              value={searchDraft}
              onChange={(e) => {
                const next = e.target.value;
                setSearchDraft(next);
                if (next === "") {
                  onFiltersChange({ ...filters, search: "" });
                }
              }}
              placeholder="Tìm tên, SĐT, mã CK..."
              className="wdh-input min-h-[44px] w-full min-w-0 rounded-lg pl-9 pr-3 py-2 text-sm placeholder:text-[#64748B] sm:min-h-[38px]"
            />
          </form>

          <div className="min-w-0">
            <label htmlFor="tuition-class-filter" className="sr-only">
              Lọc theo lớp học
            </label>
            <Select
              id="tuition-class-filter"
              value={filters.classGroupId}
              onChange={(e) =>
                onFiltersChange({
                  ...filters,
                  classGroupId: e.target.value,
                  billingCycleId: "",
                  search: searchDraft.trim(),
                })
              }
              className="min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-[#C2CDD9] bg-white px-3 py-2 text-sm text-[#0F172A] sm:min-h-[38px]"
            >
              <option value="">Tất cả lớp học</option>
              {classGroups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.courseTitle} — {group.name}
                  {group.billingMode === BillingMode.FREE ? " (Miễn phí)" : ""}
                </option>
              ))}
            </Select>
          </div>

          <div className="min-w-0">
            <label htmlFor="tuition-cycle-filter" className="sr-only">
              Lọc theo đợt thu tháng
            </label>
            <Select
              id="tuition-cycle-filter"
              value={filters.billingCycleId}
              onChange={(e) =>
                onFiltersChange({
                  ...filters,
                  billingCycleId: e.target.value,
                  search: searchDraft.trim(),
                })
              }
              className="min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-[#C2CDD9] bg-white px-3 py-2 text-sm text-[#0F172A] sm:min-h-[38px]"
            >
              <option value="">Tất cả đợt thu / khóa</option>
              {visibleCycles.map((cycle) => (
                <option key={cycle.id} value={cycle.id}>
                  [{cycle.periodMonth}] {cycle.title}
                </option>
              ))}
            </Select>
          </div>

          <div className="min-w-0">
            <label htmlFor="tuition-status-filter" className="sr-only">
              Lọc theo trạng thái
            </label>
            <Select
              id="tuition-status-filter"
              value={filters.status}
              onChange={(e) =>
                onFiltersChange({
                  ...filters,
                  status: e.target.value,
                  search: searchDraft.trim(),
                })
              }
              className="min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-[#C2CDD9] bg-white px-3 py-2 text-sm text-[#0F172A] sm:min-h-[38px]"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value={InvoiceStatus.PENDING_REVIEW}>
                Chờ duyệt minh chứng (Vàng)
              </option>
              <option value="DEBT">Đang nợ / Ghi nợ học phí</option>
              <option value={InvoiceStatus.UNPAID}>
                Chưa thanh toán (Trắng)
              </option>
              <option value="SETTLED">Đã xác nhận / Hoàn tất (Xanh)</option>
              <option value={InvoiceStatus.REJECTED}>
                Minh chứng bị từ chối (Trắng)
              </option>
              <option value={InvoiceStatus.PAID_OFFLINE}>
                Thu tiền mặt / ngoài
              </option>
              <option value={InvoiceStatus.WAIVED}>Miễn học phí</option>
            </Select>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-col items-stretch gap-1.5 sm:flex-row sm:items-center sm:gap-2.5">
            <span className="text-xs font-semibold text-[#475569]">Hình thức:</span>
            <div className="grid w-full grid-cols-3 gap-1 rounded-lg bg-[#E5EBF3] p-1 sm:inline-flex sm:w-auto">
              {(
                [
                  { value: "", label: "Tất cả" },
                  { value: BillingMode.MONTHLY, label: "Theo tháng" },
                  { value: BillingMode.ONE_TIME, label: "Theo khóa học" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() =>
                    onFiltersChange({
                      ...filters,
                      billingMode: opt.value,
                      billingCycleId:
                        opt.value === BillingMode.ONE_TIME
                          ? ""
                          : filters.billingCycleId,
                      search: searchDraft.trim(),
                    })
                  }
                  className={`min-h-[44px] cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-center text-xs transition-all sm:min-h-[32px] sm:px-3 ${
                    filters.billingMode === opt.value
                      ? "bg-white font-semibold text-[#0F172A] shadow-xs"
                      : "font-medium text-[#475569] hover:text-[#0F172A]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {validSelectedIds.length > 0 && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => {
                  setErrorMessage(null);
                  setConfirmBulkApprove(true);
                }}
                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[34px]"
              >
                {busyKey === "bulk-approve" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" />
                )}
                <span>Duyệt hàng loạt ({validSelectedIds.length})</span>
              </button>
            )}

            <div className="hidden gap-1 rounded-lg bg-[#E5EBF3] p-1 sm:inline-flex sm:w-auto">
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-all sm:min-h-[32px] ${
                  viewMode === "table"
                    ? "bg-white font-semibold text-[#0F172A] shadow-xs"
                    : "font-medium text-[#475569] hover:text-[#0F172A]"
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span>Bảng duyệt</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-all sm:min-h-[32px] ${
                  viewMode === "cards"
                    ? "bg-white font-semibold text-[#0F172A] shadow-xs"
                    : "font-medium text-[#475569] hover:text-[#0F172A]"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Thẻ màu</span>
              </button>
            </div>
          </div>
        </div>

        {/* Compact single-row color legend (shown across both table & card modes for row/card surface clarity) */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#E2E8F0] bg-white px-4 py-2 text-xs text-[#475569]">
          <span className="shrink-0 whitespace-nowrap font-semibold text-[#334155]">
            Chú thích màu thẻ:
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm border border-[#94A3B8] bg-white" aria-hidden="true" />
            <span><strong className="font-semibold text-[#0F172A]">Trắng:</strong> Chưa nộp / Từ chối</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm border border-[#F59E0B] bg-[#FEF3C7]" aria-hidden="true" />
            <span><strong className="font-semibold text-[#B45309]">Vàng:</strong> Chờ duyệt</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm border border-[#10B981] bg-[#ECFDF5]" aria-hidden="true" />
            <span><strong className="font-semibold text-[#047857]">Xanh:</strong> Đã xác nhận</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm border border-[#7C3AED] bg-[#F5F3FF]" aria-hidden="true" />
            <span><strong className="font-semibold text-[#6D28D9]">Tím:</strong> Đang ghi nợ</span>
          </span>
        </div>
      </section>

      {/* Results list */}
      {loading ? (
        <div className="wdh-card flex items-center justify-center gap-2 py-14 text-sm text-[#475569]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Đang tải danh sách học phí...</span>
        </div>
      ) : invoices.length === 0 ? (
        <div className="wdh-card border-dashed px-6 py-12 text-center">
          <p className="text-sm font-semibold text-[#0F172A]">
            {filters.status === InvoiceStatus.PENDING_REVIEW && summary.total > 0
              ? "Hiện không có minh chứng nào đang chờ duyệt."
              : "Không có khoản học phí nào khớp bộ lọc hiện tại."}
          </p>
          <p className="mt-1 text-xs text-[#475569]">
            Thử đổi bộ lọc trạng thái sang &ldquo;Tất cả trạng thái&rdquo; hoặc phát hành đợt thu tháng mới.
          </p>
          {filters.status === InvoiceStatus.PENDING_REVIEW && summary.total > 0 && (
            <div className="mt-4">
              <button
                type="button"
                onClick={() =>
                  onFiltersChange({
                    ...filters,
                    status: "ALL",
                    search: searchDraft.trim(),
                  })
                }
                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF] sm:min-h-[36px]"
              >
                Xem tất cả hóa đơn ({summary.total})
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
        <div
          className={`${
            viewMode === "cards" ? "grid" : "grid sm:hidden"
          } min-w-0 gap-3.5 sm:grid-cols-2 2xl:grid-cols-3`}
        >
          {paginatedDisplayItems.items.map((item) => {
            if (item.kind === "batch") {
              const student = item.primaryInvoice.student;
              const batchSelectableIds = item.invoices
                .filter((m) => isApprovable(m.status))
                .map((m) => m.id);
              const allChecked =
                batchSelectableIds.length > 0 &&
                batchSelectableIds.every((id) => validSelectedIds.includes(id));
              const batchBusy = busyKey?.endsWith(item.batch.id) ?? false;

              return (
                <article
                  key={item.key}
                  onClick={() => openBatchModal(item.batch.id)}
                  className={`group relative flex min-w-0 cursor-pointer flex-col justify-between rounded-xl border p-4 transition-colors ${
                    CARD_SURFACE_CLASS[item.cardColor]
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {batchSelectableIds.length > 0 && (
                            <label
                              onClick={(e) => e.stopPropagation()}
                              className="-m-2.5 inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:min-h-0 sm:min-w-0"
                            >
                              <input
                                type="checkbox"
                                aria-label={`Chọn gói nộp gộp ${item.monthCount} tháng của ${student.fullName}`}
                                checked={allChecked}
                                disabled={busyKey !== null}
                                onChange={() =>
                                  toggleBatchSelect(batchSelectableIds)
                                }
                                className="h-4 w-4 shrink-0 cursor-pointer rounded border-[#CBD5E1] accent-[#1D4ED8] disabled:opacity-50"
                              />
                            </label>
                          )}
                          <h3 className="truncate text-sm font-semibold text-[#0F172A]">
                            {student.fullName}
                          </h3>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-sans text-xs text-[#475569] tabular-nums">
                            {student.phone ?? "Chưa có SĐT"}
                          </span>
                          <span className="inline-flex items-center rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#1D4ED8]">
                            {item.batch.transferCode}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <div className="whitespace-nowrap font-sans text-base font-bold text-[#1D4ED8] tabular-nums">
                          {formatVnd(item.totalAmount)}
                        </div>
                        <div className="whitespace-nowrap text-xs font-semibold text-[#1E40AF]">
                          Gộp {item.monthCount} tháng
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs text-[#52525B]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-bold text-[#1D4ED8]">
                          <Layers className="h-3 w-3" />
                          <span>
                            Gộp nộp {item.monthCount} tháng
                            {item.isPartialView
                              ? ` / ${item.batch.invoiceCount} tháng`
                              : ""}
                          </span>
                        </span>
                        {item.hasDeferred && (
                          <span className="inline-flex items-center gap-1 rounded border border-[#DDD6FE] bg-[#F5F3FF] px-2 py-0.5 text-[11px] font-semibold text-[#6D28D9]">
                            <CalendarClock className="h-3 w-3" />
                            <span>Gồm khoản ghi nợ</span>
                          </span>
                        )}
                      </div>

                      <div className="line-clamp-1 text-[#52525B]">
                        {item.courseTitlesText} · {item.classNamesText}
                      </div>

                      <div
                        className="space-y-1 rounded-lg border border-[#E2E8F0] bg-white/85 p-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {item.invoices.map((member) => {
                          const memberSettled = isSettled(member.status);
                          const displayMemberAmount =
                            !memberSettled && member.paidAmount > 0
                              ? member.remainingAmount
                              : member.amount;
                          return (
                            <button
                              key={member.id}
                              type="button"
                              onClick={() =>
                                openDetailModal(member, {
                                  fromBatchId: item.batch.id,
                                })
                              }
                              className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-[11px] transition-colors hover:bg-[#F1F5F9] sm:min-h-[28px]"
                            >
                              <span className="min-w-0 truncate text-left font-medium text-[#18181B] hover:text-[#1D4ED8]">
                                {member.billingCycle?.title ??
                                  member.classGroup.name}
                              </span>
                              <span className="shrink-0 font-mono font-semibold text-[#18181B] tabular-nums">
                                {formatVnd(displayMemberAmount)}
                                {!memberSettled && member.paidAmount > 0 && (
                                  <span className="ml-1 font-sans text-[10px] font-normal text-[#B45309]">
                                    (còn nợ)
                                  </span>
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      {item.reviewStatus === "PENDING_REVIEW" && (
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1 text-xs font-semibold text-[#B45309]">
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Chờ duyệt minh chứng gói {item.monthCount} tháng
                          </span>
                        </span>
                      )}

                      {item.reviewStatus === "NOT_SUBMITTED" && (
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-xs font-medium text-[#475569]">
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Đã tạo mã QR gộp {item.monthCount} tháng — Chưa gửi bill
                          </span>
                        </span>
                      )}

                      {item.reviewStatus === "REJECTED" && (
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#B91C1C]">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>Minh chứng gói gộp bị từ chối</span>
                          </span>
                          {item.rejectReason && (
                            <p className="line-clamp-2 text-xs text-[#B91C1C]">
                              Lý do: {item.rejectReason}
                            </p>
                          )}
                        </div>
                      )}

                      {item.reviewStatus === "APPROVED" && (
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-xs font-semibold text-[#047857]">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Đã xác nhận gói gộp ({item.monthCount} tháng)
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-[#52525B]">
                      {item.receiptImageUrl ? (
                        <span className="inline-flex items-center gap-1 font-medium text-[#1D4ED8]">
                          <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>Có ảnh bill</span>
                        </span>
                      ) : (
                        <span>Chưa có ảnh bill</span>
                      )}
                      {item.bankAccount && (
                        <span>· {item.bankAccount.bankShortName}</span>
                      )}
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {item.reviewStatus === "PENDING_REVIEW" && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handleBatchAction(item.batch.id, {
                              action: "APPROVE",
                            })
                          }
                          title={`Xác nhận cả gói gộp ${item.monthCount} tháng`}
                          className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md bg-[#047857] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[36px]"
                        >
                          {batchBusy ? (
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                          ) : (
                            <CheckCheck className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>Duyệt gói ({item.monthCount})</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => openBatchModal(item.batch.id)}
                        className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[36px]"
                      >
                        {item.receiptImageUrl ? "Xem bill" : "Chi tiết gói"}
                      </button>
                    </div>
                  </div>
                </article>
              );
            }

            const inv = item.invoice;
            const approvable = isApprovable(inv.status);
            const checked = validSelectedIds.includes(inv.id);
            const rowBusy = busyKey?.endsWith(inv.id) ?? false;

            return (
              <article
                key={inv.id}
                onClick={() => openDetailModal(inv)}
                className={`group relative flex min-w-0 cursor-pointer flex-col justify-between rounded-xl border p-4 transition-colors ${
                  CARD_SURFACE_CLASS[inv.cardColor]
                }`}
              >
                <div className="space-y-3">
                  {/* Tier 1: Identity & Amount Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {approvable && (
                          <label
                            onClick={(e) => e.stopPropagation()}
                            className="-m-2.5 inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:min-h-0 sm:min-w-0"
                          >
                            <input
                              type="checkbox"
                              aria-label={`Chọn hóa đơn của ${inv.student.fullName}`}
                              checked={checked}
                              disabled={busyKey !== null}
                              onChange={() => toggleSelect(inv.id)}
                              className="h-4 w-4 shrink-0 cursor-pointer rounded border-[#CBD5E1] accent-[#1D4ED8] disabled:opacity-50"
                            />
                          </label>
                        )}
                        <h3 className="truncate text-sm font-semibold text-[#0F172A]">
                          {inv.student.fullName}
                        </h3>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-sans text-xs text-[#475569] tabular-nums">
                          {inv.student.phone ?? "Chưa có SĐT"}
                        </span>
                        <span className="inline-flex items-center rounded border border-[#CBD5E1] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#0F172A]">
                          {inv.transferCode}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="whitespace-nowrap font-sans text-base font-bold text-[#18181B] tabular-nums">
                        {formatVnd(inv.amount)}
                      </div>
                      {inv.paidAmount > 0 && !isSettled(inv.status) && (
                        <div className="font-mono text-[11px] font-semibold text-[#B45309] tabular-nums">
                          Còn nợ {formatVnd(inv.remainingAmount)}
                        </div>
                      )}
                      <div className="whitespace-nowrap text-xs text-[#52525B]">
                        {BILLING_MODE_LABELS[inv.classGroup.billingMode]}
                      </div>
                    </div>
                  </div>

                  {/* Tier 2: Billing & Class Details */}
                  <div className="space-y-0.5 text-xs text-[#52525B]">
                    <div className="font-medium text-[#18181B]">
                      {inv.billingCycle?.title ??
                        `Học phí khóa: ${inv.classGroup.courseTitle}`}
                    </div>
                    <div className="line-clamp-2">
                      {inv.classGroup.courseTitle} · {inv.classGroup.name}
                    </div>
                    {inv.billingCycle?.dueDate && (
                      <div className="font-sans text-xs text-[#52525B] tabular-nums">
                        Hạn nộp: {formatShortViDate(inv.billingCycle.dueDate)}
                      </div>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {inv.isDeferred && !isSettled(inv.status) && (
                        <span className="inline-flex items-center gap-1 rounded border border-[#DDD6FE] bg-[#F5F3FF] px-2 py-0.5 text-[11px] font-semibold text-[#6D28D9]">
                          <CalendarClock className="h-3 w-3" />
                          <span>
                            Đang ghi nợ
                            {inv.debtDueDate
                              ? ` · Hẹn ${formatShortViDate(inv.debtDueDate)}`
                              : ""}
                          </span>
                        </span>
                      )}
                      {inv.paymentBatch && inv.paymentBatch.invoiceCount >= 2 && (
                        <span className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1D4ED8]">
                          <Layers className="h-3 w-3" />
                          <span>
                            Gộp {inv.paymentBatch.invoiceCount} tháng (
                            {inv.paymentBatch.transferCode})
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Tier 3: Clean Semantic Status Pill */}
                  <div>
                    {inv.reviewStatus === "PENDING_REVIEW" && (
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1 text-xs font-semibold text-[#B45309]">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        <span>Chờ xác nhận minh chứng</span>
                      </span>
                    )}

                    {inv.reviewStatus === "NOT_SUBMITTED" && (
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-xs font-medium text-[#475569]">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        <span>Chưa thanh toán</span>
                      </span>
                    )}

                    {inv.reviewStatus === "REJECTED" && (
                      <div className="space-y-1">
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#B91C1C]">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>Minh chứng bị từ chối</span>
                        </span>
                        {inv.rejectReason && (
                          <p className="line-clamp-2 text-xs text-[#B91C1C]">
                            Lý do: {inv.rejectReason}
                          </p>
                        )}
                      </div>
                    )}

                    {inv.reviewStatus === "APPROVED" && (
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-xs font-semibold text-[#047857]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{INVOICE_STATUS_LABELS[inv.status]}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Card footer with quick 1-click approve */}
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-[#52525B]">
                    {inv.receiptImageUrl ? (
                      <span className="inline-flex items-center gap-1 font-medium text-[#1D4ED8]">
                        <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                        <span>Có ảnh bill</span>
                      </span>
                    ) : (
                      <span>Chưa có ảnh bill</span>
                    )}
                    {inv.bankAccount && (
                      <span>· {inv.bankAccount.bankShortName}</span>
                    )}
                  </div>

                  <div
                    className="flex flex-wrap items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {inv.reviewStatus === "PENDING_REVIEW" && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void handleInvoiceAction(inv.id, { action: "APPROVE" })
                        }
                        title="Xác nhận thanh toán nhanh"
                        className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md bg-[#047857] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[36px]"
                      >
                        {rowBusy ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>Duyệt</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openDetailModal(inv, { openAdjust: true })}
                      title="Sửa số tiền học phí cho học sinh này"
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[36px]"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                      <span>Sửa tiền</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openDetailModal(inv)}
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[36px]"
                    >
                      Chi tiết
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {viewMode === "table" && (
        <div className="wdh-card hidden overflow-x-auto sm:block">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-[0.04em] text-[#475569]">
              <tr>
                <th className="w-10 px-3 py-3">
                  <input
                    type="checkbox"
                    aria-label="Chọn tất cả hóa đơn có thể duyệt"
                    checked={allPageSelected}
                    disabled={busyKey !== null}
                    onChange={toggleSelectAll}
                    className="h-4 w-4 rounded border-[#CBD5E1] accent-[#1D4ED8] disabled:opacity-50"
                  />
                </th>
                <th className="whitespace-nowrap px-3 py-3">Học sinh &amp; Lớp</th>
                <th className="min-w-[180px] whitespace-nowrap px-3 py-3">
                  Khoản thu &amp; Mã CK
                </th>
                <th className="whitespace-nowrap px-3 py-3 text-right">Số tiền</th>
                <th className="whitespace-nowrap px-3 py-3">Trạng thái duyệt</th>
                <th className="whitespace-nowrap px-3 py-3">STK ghim</th>
                <th className="whitespace-nowrap px-3 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {paginatedDisplayItems.items.map((item) => {
                if (item.kind === "batch") {
                  const student = item.primaryInvoice.student;
                  const batchSelectableIds = item.invoices
                    .filter((m) => isApprovable(m.status))
                    .map((m) => m.id);
                  const allChecked =
                    batchSelectableIds.length > 0 &&
                    batchSelectableIds.every((id) =>
                      validSelectedIds.includes(id)
                    );
                  const batchBusy = busyKey?.endsWith(item.batch.id) ?? false;
                  const isExpanded = expandedBatchIds.includes(item.batch.id);

                  return (
                    <Fragment key={item.key}>
                      <tr
                        className={
                          item.cardColor === "YELLOW"
                            ? "bg-[#FFFBEB]/70 hover:bg-[#FFFBEB]"
                            : item.cardColor === "GREEN"
                              ? "bg-[#ECFDF5]/45 hover:bg-[#ECFDF5]/85"
                              : "hover:bg-[#F8FAFC]"
                        }
                      >
                        <td className="px-3 py-3">
                          {batchSelectableIds.length > 0 && (
                            <input
                              type="checkbox"
                              aria-label={`Chọn gói nộp gộp ${item.monthCount} tháng của ${student.fullName}`}
                              checked={allChecked}
                              disabled={busyKey !== null}
                              onChange={() =>
                                toggleBatchSelect(batchSelectableIds)
                              }
                              className="h-4 w-4 rounded border-[#CBD5E1] accent-[#1D4ED8] disabled:opacity-50"
                            />
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-semibold text-[#18181B]">
                            {student.fullName}
                          </div>
                          <div className="font-sans text-xs text-[#52525B] tabular-nums">
                            {student.phone ?? "—"} · {item.classNamesText}
                          </div>
                        </td>
                        <td className="min-w-[180px] px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-bold text-[#1D4ED8]">
                              <Layers className="h-3.5 w-3.5" />
                              <span>
                                Gộp nộp {item.monthCount} tháng
                                {item.isPartialView
                                  ? ` / ${item.batch.invoiceCount} tháng`
                                  : ""}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleExpandBatch(item.batch.id)}
                              className="inline-flex min-h-[44px] cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-[#475569] hover:bg-black/5 hover:text-[#0F172A] sm:min-h-[28px]"
                            >
                              <span>
                                {isExpanded
                                  ? "Thu gọn"
                                  : `Xem ${item.monthCount} tháng`}
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                          <div className="mt-1 text-xs font-medium text-[#18181B]">
                            {item.compactPeriodsText}
                          </div>
                          <div className="mt-0.5 font-mono text-xs font-semibold text-[#1D4ED8]">
                            {item.batch.transferCode}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right font-sans tabular-nums">
                          <div className="text-sm font-bold text-[#1D4ED8]">
                            {formatVnd(item.totalAmount)}
                          </div>
                          <div className="text-[11px] font-medium text-[#52525B]">
                            Tổng gộp {item.monthCount} tháng
                          </div>
                          {item.hasDeferred && (
                            <div className="text-[10px] font-semibold text-[#6D28D9]">
                              Gồm khoản ghi nợ
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-xs font-semibold ${
                                item.reviewStatus === "APPROVED"
                                  ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                                  : item.reviewStatus === "PENDING_REVIEW"
                                    ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                                    : item.reviewStatus === "REJECTED"
                                      ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                                      : "border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]"
                              }`}
                            >
                              {REVIEW_STATUS_LABELS[item.reviewStatus]}
                            </span>
                            <span className="whitespace-nowrap text-xs text-[#475569]">
                              {item.status === InvoiceStatus.PENDING_REVIEW
                                ? "Đã chuyển · Chờ đối soát"
                                : PAYMENT_STATUS_LABELS[item.paymentStatus]}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs text-[#52525B]">
                          {item.bankAccount ? (
                            <div>
                              <div className="font-semibold text-[#18181B]">
                                {item.bankAccount.bankShortName}
                              </div>
                              <div className="font-mono tabular-nums">
                                {item.bankAccount.accountNumber}
                              </div>
                            </div>
                          ) : (
                            <span>Chưa ghim</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-nowrap items-center justify-end gap-1.5">
                            {item.reviewStatus === "PENDING_REVIEW" && (
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  void handleBatchAction(item.batch.id, {
                                    action: "APPROVE",
                                  })
                                }
                                className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md bg-[#047857] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[36px]"
                              >
                                {batchBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                                ) : (
                                  <CheckCheck className="h-3.5 w-3.5 shrink-0" />
                                )}
                                <span>Duyệt gói ({item.monthCount})</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openBatchModal(item.batch.id)}
                              className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[36px]"
                            >
                              {item.receiptImageUrl ? "Xem bill" : "Chi tiết gói"}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isExpanded &&
                        item.invoices.map((member) => {
                          const memberSettled = isSettled(member.status);
                          return (
                            <tr
                              key={member.id}
                              className="bg-[#F8FAFC] text-xs hover:bg-[#F1F5F9]/80"
                            >
                              <td className="px-3 py-2" />
                              <td className="px-3 py-2 pl-6 text-[#475569]">
                                ↳ {member.classGroup.name}
                              </td>
                              <td className="px-3 py-2">
                                <div className="font-medium text-[#0F172A]">
                                  {member.billingCycle?.title ??
                                    `Trọn gói: ${member.classGroup.courseTitle}`}
                                </div>
                                <div className="font-mono text-[11px] text-[#475569]">
                                  {member.transferCode}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                                <div className="font-semibold text-[#0F172A]">
                                  {formatVnd(member.amount)}
                                </div>
                                {!memberSettled && member.paidAmount > 0 && (
                                  <div className="text-[11px] font-medium text-[#B45309]">
                                    Nộp đợt này {formatVnd(member.remainingAmount)}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                    member.reviewStatus === "APPROVED"
                                      ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                                      : member.reviewStatus === "PENDING_REVIEW"
                                        ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                                        : member.reviewStatus === "REJECTED"
                                          ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                                          : "border-[#CBD5E1] bg-white text-[#475569]"
                                  }`}
                                >
                                  {REVIEW_STATUS_LABELS[member.reviewStatus]}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-[11px] text-[#475569]">
                                {member.billingCycle?.dueDate
                                  ? `Hạn ${formatShortViDate(member.billingCycle.dueDate)}`
                                  : "—"}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openDetailModal(member, {
                                        openAdjust: true,
                                        fromBatchId: item.batch.id,
                                      })
                                    }
                                    className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-1 text-[11px] font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[36px]"
                                  >
                                    <SlidersHorizontal className="h-3 w-3 shrink-0" />
                                    <span>Sửa tiền</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openDetailModal(member, {
                                        fromBatchId: item.batch.id,
                                      })
                                    }
                                    className="inline-flex min-h-[44px] cursor-pointer items-center whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] font-medium text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[36px]"
                                  >
                                    Chi tiết lẻ
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </Fragment>
                  );
                }

                const inv = item.invoice;
                const approvable = isApprovable(inv.status);
                const checked = validSelectedIds.includes(inv.id);
                const rowBusy = busyKey?.endsWith(inv.id) ?? false;

                return (
                  <tr
                    key={inv.id}
                    className={
                      inv.cardColor === "YELLOW"
                        ? "bg-[#FFFBEB]/60 hover:bg-[#FFFBEB]"
                        : inv.cardColor === "GREEN"
                          ? "bg-[#ECFDF5]/40 hover:bg-[#ECFDF5]/80"
                          : "hover:bg-[#F8FAFC]"
                    }
                  >
                    <td className="px-3 py-3">
                      {approvable && (
                        <input
                          type="checkbox"
                          aria-label={`Chọn ${inv.student.fullName}`}
                          checked={checked}
                          disabled={busyKey !== null}
                          onChange={() => toggleSelect(inv.id)}
                          className="h-4 w-4 rounded border-[#CBD5E1] accent-[#1D4ED8] disabled:opacity-50"
                        />
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-[#18181B]">
                        {inv.student.fullName}
                      </div>
                      <div className="font-sans text-xs text-[#52525B] tabular-nums">
                        {inv.student.phone ?? "—"} · {inv.classGroup.name}
                      </div>
                    </td>
                    <td className="min-w-[180px] px-3 py-3">
                      <div className="whitespace-nowrap text-xs font-medium text-[#18181B]">
                        {inv.billingCycle?.title ??
                          `Trọn gói: ${inv.classGroup.courseTitle}`}
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-[#1D4ED8]">
                        {inv.transferCode}
                      </div>
                      {inv.paymentBatch && inv.paymentBatch.invoiceCount >= 2 && (
                        <div className="mt-0.5 inline-flex items-center gap-1 rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1D4ED8]">
                          <Layers className="h-3 w-3" />
                          Gộp {inv.paymentBatch.invoiceCount} tháng (
                          {inv.paymentBatch.transferCode})
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-sans font-semibold text-[#18181B] tabular-nums">
                      <div>{formatVnd(inv.amount)}</div>
                      {inv.paidAmount > 0 && !isSettled(inv.status) && (
                        <div className="font-mono text-[11px] font-medium text-[#B45309]">
                          Còn nợ {formatVnd(inv.remainingAmount)}
                        </div>
                      )}
                      {inv.isDeferred && !isSettled(inv.status) && (
                        <div className="text-[10px] font-semibold text-[#6D28D9]">
                          Đang ghi nợ
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span
                          className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-xs font-semibold ${
                            inv.reviewStatus === "APPROVED"
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                              : inv.reviewStatus === "PENDING_REVIEW"
                                ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                                : inv.reviewStatus === "REJECTED"
                                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                                  : "border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]"
                          }`}
                        >
                          {REVIEW_STATUS_LABELS[inv.reviewStatus]}
                        </span>
                        <span className="whitespace-nowrap text-xs text-[#475569]">
                          {inv.status === InvoiceStatus.PENDING_REVIEW
                            ? "Đã chuyển · Chờ đối soát"
                            : PAYMENT_STATUS_LABELS[inv.paymentStatus]}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#52525B]">
                      {inv.bankAccount ? (
                        <div>
                          <div className="font-semibold text-[#18181B]">
                            {inv.bankAccount.bankShortName}
                          </div>
                          <div className="font-mono tabular-nums">
                            {inv.bankAccount.accountNumber}
                          </div>
                        </div>
                      ) : (
                        <span>Chưa ghim</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-nowrap items-center justify-end gap-1.5">
                        {approvable && (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              void handleInvoiceAction(inv.id, {
                                action: "APPROVE",
                              })
                            }
                            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md bg-[#047857] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[36px]"
                          >
                            {rowBusy ? (
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>Duyệt</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            openDetailModal(inv, { openAdjust: true })
                          }
                          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[36px]"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          <span>Sửa tiền</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openDetailModal(inv)}
                          className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[36px]"
                        >
                          {inv.receiptImageUrl ? "Xem bill" : "Chi tiết"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}
        </>
      )}

      {!loading && paginatedDisplayItems.totalPages > 1 && (
        <div className="wdh-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-[#475569]">
          <span className="tabular-nums">
            Hiển thị{" "}
            <strong className="text-[#0F172A]">
              {paginatedDisplayItems.startIndex + 1}–
              {paginatedDisplayItems.endIndex}
            </strong>{" "}
            / {paginatedDisplayItems.totalItems} mục ({invoices.length} hóa đơn)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={paginatedDisplayItems.currentPage <= 1}
              onClick={() =>
                setCurrentPage(
                  Math.max(1, paginatedDisplayItems.currentPage - 1)
                )
              }
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px]"
            >
              Trang trước
            </button>
            <span className="font-sans font-semibold text-[#0F172A] tabular-nums">
              Trang {paginatedDisplayItems.currentPage} /{" "}
              {paginatedDisplayItems.totalPages}
            </span>
            <button
              type="button"
              disabled={
                paginatedDisplayItems.currentPage >=
                paginatedDisplayItems.totalPages
              }
              onClick={() =>
                setCurrentPage(
                  Math.min(
                    paginatedDisplayItems.totalPages,
                    paginatedDisplayItems.currentPage + 1
                  )
                )
              }
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px]"
            >
              Trang sau
            </button>
          </div>
        </div>
      )}

      {/* Bundled Multi-Month Batch Detail Modal */}
      {activeBatch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="batch-detail-title"
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
          onClick={closeDetailModal}
        >
          <div
            className="wdh-modal-shell flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white px-5 py-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-bold text-[#1D4ED8]">
                    <Layers className="h-3.5 w-3.5" />
                    <span>Gộp nộp {activeBatch.monthCount} tháng</span>
                  </span>
                  <h2
                    id="batch-detail-title"
                    className="truncate text-base font-bold text-[#0F172A]"
                  >
                    {activeBatch.primaryInvoice.student.fullName}
                  </h2>
                  <span className="inline-flex items-center rounded-md bg-[#EFF6FF] px-2 py-0.5 font-mono text-xs font-semibold text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]">
                    {activeBatch.batch.transferCode}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-[#475569]">
                  {activeBatch.courseTitlesText} · {activeBatch.classNamesText}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDetailModal}
                aria-label="Đóng cửa sổ chi tiết gói nộp gộp"
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#475569] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] sm:min-h-[36px] sm:min-w-[36px]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="shrink-0 border-b border-[#FECACA] bg-[#FEF2F2] px-5 py-2.5 text-xs font-medium text-[#B91C1C]"
              >
                {modalError}
              </div>
            )}

            {modalFeedback && (
              <div
                role="status"
                className="shrink-0 border-b border-[#A7F3D0] bg-[#ECFDF5] px-5 py-2.5 text-xs font-medium text-[#047857]"
              >
                {modalFeedback}
              </div>
            )}

            {/* Modal Split Body */}
            <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[1.08fr_1fr] lg:overflow-hidden">
              {/* Left Stage: Shared Receipt Viewer */}
              <div className="flex min-h-[300px] flex-col border-b border-[#E2E8F0] bg-[#EEF2F7] lg:min-h-0 lg:border-b-0 lg:border-r">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-[0.04em] text-[#475569]">
                    Ảnh minh chứng chuyển khoản gộp
                  </h3>
                  {activeBatch.receiptImageUrl && (
                    <div className="flex items-center gap-1">
                      <div className="inline-flex items-center rounded-lg border border-[#CBD5E1] bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            setZoomScale((z) =>
                              Math.max(0.75, +(z - 0.25).toFixed(2))
                            )
                          }
                          aria-label="Thu nhỏ ảnh"
                          className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-md text-[#334155] hover:bg-[#F1F5F9] sm:h-7 sm:w-7"
                        >
                          <ZoomOut className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-[44px] text-center font-sans text-xs font-semibold text-[#0F172A] tabular-nums">
                          {Math.round(zoomScale * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setZoomScale((z) =>
                              Math.min(3, +(z + 0.25).toFixed(2))
                            )
                          }
                          aria-label="Phóng to ảnh"
                          className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-md text-[#334155] hover:bg-[#F1F5F9] sm:h-7 sm:w-7"
                        >
                          <ZoomIn className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRotationDeg((d) => (d + 90) % 360)}
                        aria-label="Xoay ảnh 90 độ"
                        className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F1F5F9] sm:h-8 sm:w-8"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                      <a
                        href={activeBatch.receiptImageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Mở ảnh gốc trong tab mới"
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#1D4ED8] hover:bg-[#EFF6FF] sm:h-8 sm:w-8"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  )}
                </div>

                {activeBatch.receiptImageUrl ? (
                  <div className="flex flex-1 items-center justify-center overflow-auto p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activeBatch.receiptImageUrl}
                      alt={`Ảnh minh chứng nộp gộp của ${activeBatch.primaryInvoice.student.fullName}`}
                      style={{
                        transform: `scale(${zoomScale}) rotate(${rotationDeg}deg)`,
                      }}
                      className="max-h-[460px] max-w-full rounded-lg bg-white object-contain shadow-sm transition-transform duration-150"
                    />
                  </div>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
                    <ImageIcon className="h-9 w-9 text-[#475569]/40" />
                    <p className="mt-2 text-sm font-medium text-[#0F172A]">
                      Học sinh mới tạo mã QR gộp, chưa tải ảnh minh chứng lên
                    </p>
                    <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#475569]">
                      Khi học sinh gửi ảnh biên lai, nút duyệt cả gói ({formatVnd(activeBatch.totalAmount)}) sẽ mở ở cột bên phải. Nếu thu tiền mặt hoặc miễn giảm riêng, hãy bấm &ldquo;Chi tiết&rdquo; từng tháng.
                    </p>
                  </div>
                )}
              </div>

              {/* Right Column: Batch Summary, Actions & Month Breakdown */}
              <div className="flex flex-col divide-y divide-[#E2E8F0] overflow-y-auto bg-white">
                <div className="px-5 py-4">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-[#475569]">Học sinh</div>
                      <div className="mt-0.5 font-semibold text-[#0F172A]">
                        {activeBatch.primaryInvoice.student.fullName}
                      </div>
                      <div className="font-mono text-[#475569]">
                        {activeBatch.primaryInvoice.student.phone ??
                          "Chưa có SĐT"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#475569]">Tổng số tiền nộp gộp</div>
                      <div className="mt-0.5 font-sans text-lg font-bold text-[#1D4ED8] tabular-nums">
                        {formatVnd(activeBatch.totalAmount)}
                      </div>
                      <div className="text-[11px] font-medium text-[#1E40AF]">
                        Gộp {activeBatch.monthCount} tháng
                      </div>
                    </div>
                    <div>
                      <div className="text-[#475569]">Các tháng gộp</div>
                      <div className="mt-0.5 font-medium text-[#0F172A]">
                        {activeBatch.compactPeriodsText}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#475569]">Tài khoản nhận</div>
                      <div className="mt-0.5 font-medium text-[#0F172A]">
                        {activeBatch.bankAccount ? (
                          <span className="font-mono tabular-nums">
                            {activeBatch.bankAccount.bankShortName} ·{" "}
                            {activeBatch.bankAccount.accountNumber}
                          </span>
                        ) : (
                          "Chưa ghim"
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3.5 grid grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded-lg bg-[#F8FAFC] p-2.5">
                      <div className="text-[11px] text-[#475569]">
                        Trạng thái thanh toán
                      </div>
                      <div className="mt-1 font-semibold text-[#0F172A]">
                        {activeBatch.status === InvoiceStatus.PENDING_REVIEW
                          ? "Đã chuyển · Chờ đối soát"
                          : PAYMENT_STATUS_LABELS[activeBatch.paymentStatus]}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#F8FAFC] p-2.5">
                      <div className="text-[11px] text-[#475569]">
                        Trạng thái duyệt minh chứng
                      </div>
                      <div
                        className={`mt-1 font-semibold ${
                          activeBatch.reviewStatus === "APPROVED"
                            ? "text-[#047857]"
                            : activeBatch.reviewStatus === "PENDING_REVIEW"
                              ? "text-[#B45309]"
                              : activeBatch.reviewStatus === "REJECTED"
                                ? "text-[#B91C1C]"
                                : "text-[#475569]"
                        }`}
                      >
                        {REVIEW_STATUS_LABELS[activeBatch.reviewStatus]}
                      </div>
                    </div>
                  </div>

                  {activeBatch.rejectReason && (
                    <div className="mt-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                      <strong>Lý do từ chối:</strong> {activeBatch.rejectReason}
                    </div>
                  )}
                </div>

                {/* Primary Batch Approve / Reject Actions */}
                <div className="space-y-3 px-5 py-3.5">
                  <div className="flex flex-wrap gap-2">
                    {activeBatch.reviewStatus === "PENDING_REVIEW" && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void handleBatchAction(
                            activeBatch.batch.id,
                            { action: "APPROVE" },
                            { inModal: true }
                          )
                        }
                        className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[38px]"
                      >
                        {busyKey ===
                        `BATCH-APPROVE-${activeBatch.batch.id}` ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCheck className="h-4 w-4" />
                        )}
                        <span>
                          Duyệt cả gói gộp ({activeBatch.monthCount} tháng)
                        </span>
                      </button>
                    )}

                    {activeBatch.status === InvoiceStatus.PENDING_REVIEW && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          setShowBatchRejectBox((prev) => !prev)
                        }
                        className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#FECACA] bg-white px-4 py-2 text-sm font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-60 sm:min-h-[38px]"
                      >
                        <X className="h-4 w-4" />
                        <span>Từ chối cả gói</span>
                      </button>
                    )}

                    {activeBatch.isFullySettled && (
                      <div className="flex flex-1 items-center gap-1.5 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs font-semibold text-[#047857]">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>
                          Đã xác nhận đủ {activeBatch.monthCount} tháng trong gói
                          này.
                        </span>
                      </div>
                    )}

                    {!activeBatch.isFullySettled &&
                      activeBatch.reviewStatus !== "PENDING_REVIEW" && (
                        <div className="flex flex-1 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#475569]">
                          <Clock className="h-4 w-4 shrink-0" />
                          <span>
                            Gói gộp chưa có minh chứng hợp lệ chờ duyệt. Bạn có thể bấm &ldquo;Chi tiết&rdquo; từng tháng bên dưới để xử lý ngoại lệ.
                          </span>
                        </div>
                      )}
                  </div>

                  {showBatchRejectBox && (
                    <div className="space-y-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3">
                      <label
                        htmlFor="batch-modal-reject-reason-input"
                        className="block text-xs font-semibold text-[#991B1B]"
                      >
                        Lý do từ chối cả gói nộp gộp (bắt buộc)
                      </label>
                      <textarea
                        id="batch-modal-reject-reason-input"
                        rows={2}
                        value={batchRejectReason}
                        onChange={(e) => setBatchRejectReason(e.target.value)}
                        placeholder="VD: Số tiền chuyển khoản chưa đủ tổng các tháng gộp..."
                        className="w-full rounded-lg border border-[#FCA5A5] bg-white px-3 py-2 text-sm text-[#0F172A]"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowBatchRejectBox(false)}
                          className="min-h-[44px] cursor-pointer rounded-md px-3 py-1 text-xs font-medium text-[#475569] sm:min-h-[36px]"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={
                            busyKey !== null ||
                            batchRejectReason.trim().length < 2
                          }
                          onClick={() =>
                            void handleBatchAction(
                              activeBatch.batch.id,
                              {
                                action: "REJECT",
                                rejectReason: batchRejectReason.trim(),
                              },
                              { inModal: true }
                            )
                          }
                          className="min-h-[44px] cursor-pointer rounded-md bg-[#B91C1C] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[36px]"
                        >
                          Gửi từ chối cả gói
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Month-by-Month Breakdown Inside Batch */}
                <div className="px-5 py-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-[0.04em] text-[#475569]">
                      Chi tiết {activeBatch.monthCount} tháng trong gói
                    </h4>
                    <span className="text-[11px] text-[#475569]">
                      Bấm &ldquo;Sửa tiền&rdquo; để chỉnh riêng từng tháng
                    </span>
                  </div>
                  <ul className="divide-y divide-[#E2E8F0]">
                    {activeBatch.invoices.map((member) => {
                      const memberSettled = isSettled(member.status);
                      return (
                        <li
                          key={member.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#0F172A]">
                              {member.billingCycle?.title ??
                                `Trọn gói: ${member.classGroup.courseTitle}`}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#475569]">
                              <span>{member.classGroup.name}</span>
                              <span>·</span>
                              <span className="font-mono">
                                {formatVnd(member.amount)}
                              </span>
                              {!memberSettled && member.paidAmount > 0 && (
                                <span className="font-semibold text-[#B45309]">
                                  (đã đóng {formatVnd(member.paidAmount)}, nộp
                                  đợt này {formatVnd(member.remainingAmount)})
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                openDetailModal(member, {
                                  openAdjust: true,
                                  fromBatchId: activeBatch.batch.id,
                                })
                              }
                              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[36px]"
                            >
                              <SlidersHorizontal className="h-3 w-3 shrink-0" />
                              <span>Sửa tiền</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openDetailModal(member, {
                                  fromBatchId: activeBatch.batch.id,
                                })
                              }
                              className="inline-flex min-h-[44px] cursor-pointer items-center whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-[11px] font-medium text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[36px]"
                            >
                              Chi tiết
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Detail & Receipt Verification Modal (Structured 2-Column Inspector — Zero Nested Boxes) */}
      {activeInvoice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="invoice-detail-title"
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
          onClick={closeDetailModal}
        >
          <div
            className="wdh-modal-shell flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white px-5 py-2.5">
              <div className="min-w-0">
                {canReturnToBatch && returnToBatchId && (
                  <button
                    type="button"
                    onClick={() => openBatchModal(returnToBatchId)}
                    className="mb-1 inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-md text-xs font-semibold text-[#1D4ED8] hover:underline sm:min-h-[32px]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Quay lại gói nộp gộp</span>
                  </button>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="invoice-detail-title"
                    className="truncate text-base font-bold text-[#0F172A]"
                  >
                    Chi tiết học phí — {activeInvoice.student.fullName}
                  </h2>
                  <span className="inline-flex items-center rounded-md bg-[#EFF6FF] px-2 py-0.5 font-mono text-xs font-semibold text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]">
                    {activeInvoice.transferCode}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-[#475569]">
                  {activeInvoice.classGroup.courseTitle} · {activeInvoice.classGroup.name}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDetailModal}
                aria-label="Đóng cửa sổ chi tiết"
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#475569] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A] sm:min-h-[36px] sm:min-w-[36px]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="shrink-0 border-b border-[#FECACA] bg-[#FEF2F2] px-5 py-2.5 text-xs font-medium text-[#B91C1C]"
              >
                {modalError}
              </div>
            )}

            {modalFeedback && (
              <div
                role="status"
                className="shrink-0 border-b border-[#A7F3D0] bg-[#ECFDF5] px-5 py-2.5 text-xs font-medium text-[#047857]"
              >
                {modalFeedback}
              </div>
            )}

            {/* Modal Split Body */}
            <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[1.08fr_1fr] lg:overflow-hidden">
              {/* Left Stage: Dedicated Receipt Viewer */}
              <div className="flex min-h-[300px] flex-col border-b border-[#E2E8F0] bg-[#EEF2F7] lg:min-h-0 lg:border-b-0 lg:border-r">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-[0.04em] text-[#475569]">
                    Ảnh minh chứng chuyển khoản
                  </h3>
                  {activeInvoice.receiptImageUrl && (
                    <div className="flex items-center gap-1">
                      <div className="inline-flex items-center rounded-lg border border-[#CBD5E1] bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            setZoomScale((z) =>
                              Math.max(0.75, +(z - 0.25).toFixed(2))
                            )
                          }
                          aria-label="Thu nhỏ ảnh"
                          title="Thu nhỏ"
                          className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-md text-[#334155] hover:bg-[#F1F5F9] sm:h-7 sm:w-7"
                        >
                          <ZoomOut className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-[44px] text-center font-sans text-xs font-semibold text-[#0F172A] tabular-nums">
                          {Math.round(zoomScale * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setZoomScale((z) => Math.min(3, +(z + 0.25).toFixed(2)))
                          }
                          aria-label="Phóng to ảnh"
                          title="Phóng to"
                          className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-md text-[#334155] hover:bg-[#F1F5F9] sm:h-7 sm:w-7"
                        >
                          <ZoomIn className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRotationDeg((d) => (d + 90) % 360)}
                        aria-label="Xoay ảnh 90 độ"
                        title="Xoay 90°"
                        className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F1F5F9] sm:h-8 sm:w-8"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                      <a
                        href={activeInvoice.receiptImageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Mở ảnh gốc trong tab mới"
                        title="Mở ảnh gốc"
                        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#1D4ED8] hover:bg-[#EFF6FF] sm:h-8 sm:w-8"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  )}
                </div>

                {activeInvoice.receiptImageUrl ? (
                  <div className="flex flex-1 items-center justify-center overflow-auto p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activeInvoice.receiptImageUrl}
                      alt={`Ảnh minh chứng chuyển khoản của ${activeInvoice.student.fullName}`}
                      style={{
                        transform: `scale(${zoomScale}) rotate(${rotationDeg}deg)`,
                      }}
                      className="max-h-[440px] max-w-full rounded-lg bg-white object-contain shadow-[0_8px_24px_rgba(15,23,42,0.12)] transition-transform duration-150"
                    />
                  </div>
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-[#94A3B8] shadow-xs">
                      <ImageIcon className="h-6 w-6" />
                    </div>
                    <p className="mt-3 text-sm font-semibold text-[#0F172A]">
                      Học sinh chưa tải ảnh minh chứng lên
                    </p>
                    <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#475569]">
                      Nếu học sinh đóng tiền mặt hoặc chuyển khoản ngoài, chọn &ldquo;Thu tiền mặt / ngoài&rdquo; hoặc &ldquo;Miễn học phí&rdquo; ở cột bên phải.
                    </p>
                  </div>
                )}
              </div>

              {/* Right Inspector: Scrollable Clean Sections Separated by Hairlines */}
              <div className="divide-y divide-[#E2E8F0] bg-white lg:overflow-y-auto">
                {/* Section 1: Amount & Clear Status Summary */}
                <div className="px-5 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#475569]">
                        Số tiền cần đóng
                      </div>
                      <div className="mt-0.5 whitespace-nowrap font-sans text-2xl font-bold tracking-tight text-[#0F172A] tabular-nums">
                        {formatVnd(activeInvoice.amount)}
                      </div>
                      {activeInvoice.paidAmount > 0 &&
                        !isSettled(activeInvoice.status) && (
                          <div className="mt-0.5 font-mono text-[11px] font-semibold text-[#B45309] tabular-nums">
                            Đã đóng {formatVnd(activeInvoice.paidAmount)} · Còn nợ{" "}
                            {formatVnd(activeInvoice.remainingAmount)}
                          </div>
                        )}
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                        activeInvoice.reviewStatus === "APPROVED"
                          ? "bg-[#ECFDF5] text-[#047857]"
                          : activeInvoice.reviewStatus === "PENDING_REVIEW"
                            ? "bg-[#FEF3C7] text-[#B45309]"
                            : activeInvoice.reviewStatus === "REJECTED"
                              ? "bg-[#FEE2E2] text-[#B91C1C]"
                              : "bg-[#F1F5F9] text-[#475569]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          activeInvoice.reviewStatus === "APPROVED"
                            ? "bg-[#10B981]"
                            : activeInvoice.reviewStatus === "PENDING_REVIEW"
                              ? "bg-[#F59E0B]"
                              : activeInvoice.reviewStatus === "REJECTED"
                                ? "bg-[#EF4444]"
                                : "bg-[#94A3B8]"
                        }`}
                      />
                      <span>{REVIEW_STATUS_LABELS[activeInvoice.reviewStatus]}</span>
                    </span>
                  </div>

                  <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                    <div>
                      <dt className="text-[#475569]">Học sinh</dt>
                      <dd className="mt-0.5 font-semibold text-[#0F172A]">
                        {activeInvoice.student.fullName}
                      </dd>
                      <dd className="text-[#475569] tabular-nums">
                        {activeInvoice.student.phone ?? "Chưa có SĐT"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#475569]">Khoản học phí</dt>
                      <dd className="mt-0.5 font-semibold text-[#0F172A]">
                        {activeInvoice.billingCycle?.title ??
                          `Trọn gói (${BILLING_MODE_LABELS[activeInvoice.classGroup.billingMode]})`}
                      </dd>
                      <dd className="text-[#475569] tabular-nums">
                        Hạn: {formatShortViDate(activeInvoice.billingCycle?.dueDate ?? null)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#475569]">Trạng thái học sinh báo</dt>
                      <dd className="mt-0.5 font-semibold text-[#0F172A]">
                        {activeInvoice.status === InvoiceStatus.PENDING_REVIEW
                          ? "Đã chuyển · Chờ đối soát"
                          : PAYMENT_STATUS_LABELS[activeInvoice.paymentStatus]}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#475569]">Trạng thái duyệt</dt>
                      <dd
                        className={`mt-0.5 font-semibold ${
                          activeInvoice.reviewStatus === "APPROVED"
                            ? "text-[#047857]"
                            : activeInvoice.reviewStatus === "PENDING_REVIEW"
                              ? "text-[#B45309]"
                              : activeInvoice.reviewStatus === "REJECTED"
                                ? "text-[#B91C1C]"
                                : "text-[#475569]"
                        }`}
                      >
                        {REVIEW_STATUS_LABELS[activeInvoice.reviewStatus]}
                      </dd>
                    </div>
                  </dl>

                  {activeInvoice.isDeferred && !isSettled(activeInvoice.status) && (
                    <div className="mt-3 rounded-lg border border-[#DDD6FE] bg-[#F5F3FF] px-3 py-2 text-xs text-[#5B21B6]">
                      <strong>Đang ghi nợ học phí (không khóa bài học)</strong>
                      {activeInvoice.debtDueDate && (
                        <span>
                          {" "}
                          · Hẹn trả: {formatShortViDate(activeInvoice.debtDueDate)}
                        </span>
                      )}
                      {activeInvoice.debtNote && (
                        <p className="mt-0.5">{activeInvoice.debtNote}</p>
                      )}
                    </div>
                  )}

                  {activeInvoice.adjustmentNote && (
                    <div className="mt-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E3A8A]">
                      <strong>Ghi chú điều chỉnh:</strong> {activeInvoice.adjustmentNote}
                    </div>
                  )}

                  {activeInvoice.rejectReason && (
                    <div className="mt-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                      <strong>Lý do từ chối:</strong> {activeInvoice.rejectReason}
                    </div>
                  )}
                </div>

                {/* Section 2: Transaction & Bank Audit Timeline */}
                <div className="px-5 py-2.5 text-xs">
                  <h4 className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#475569]">
                    Đối chiếu giao dịch &amp; Tài khoản nhận
                  </h4>
                  <dl className="mt-1.5 space-y-1 text-[#475569] tabular-nums">
                    <div className="flex items-start justify-between gap-2">
                      <dt className="shrink-0">Tài khoản nhận</dt>
                      <dd className="text-right font-medium text-[#0F172A]">
                        {activeInvoice.bankAccount ? (
                          <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[11px] font-bold text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]">
                              {activeInvoice.bankAccount.bankShortName}
                            </span>
                            <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                              {activeInvoice.bankAccount.accountNumber}
                            </span>
                            <span className="text-[#475569]">
                              · {activeInvoice.bankAccount.accountHolder}
                            </span>
                          </span>
                        ) : (
                          <span className="text-[#475569]">Chưa ghim tài khoản</span>
                        )}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Ngày tạo khoản thu</dt>
                      <dd className="font-medium text-[#0F172A]">
                        {formatViDateTime(activeInvoice.createdAt)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Cập nhật / gửi minh chứng</dt>
                      <dd className="font-medium text-[#0F172A]">
                        {formatViDateTime(activeInvoice.updatedAt)}
                      </dd>
                    </div>
                    {activeInvoice.approvedAt && (
                      <div className="flex justify-between gap-2">
                        <dt>Thời gian xác nhận</dt>
                        <dd className="font-semibold text-[#047857]">
                          {formatViDateTime(activeInvoice.approvedAt)}
                        </dd>
                      </div>
                    )}
                  </dl>

                  {activeInvoice.pinnedHistory.length > 0 && (
                    <div className="mt-2.5 border-t border-[#F1F5F9] pt-2">
                      <div className="mb-1.5 font-medium text-[#334155]">
                        Lịch sử STK ghim QR ({activeInvoice.pinnedHistory.length})
                      </div>
                      <ul className="space-y-1">
                        {activeInvoice.pinnedHistory.map((entry, idx) => (
                          <li
                            key={`${entry.bankAccountId}-${entry.pinnedAt}-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-1 rounded-md bg-[#F8FAFC] px-2.5 py-1.5 text-[11px] ring-1 ring-inset ring-[#E2E8F0]"
                          >
                            <span className="font-mono font-semibold text-[#0F172A]">
                              {entry.bankShortName} · {entry.accountNumber}
                            </span>
                            <span className="text-[#475569] tabular-nums">
                              {formatViDateTime(entry.pinnedAt)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Bundled multi-month batch banner & 1-click batch actions */}
                {activeInvoice.paymentBatch &&
                  activeInvoice.paymentBatch.invoiceCount >= 2 && (
                    <div className="space-y-2.5 border-b border-[#BFDBFE] bg-[#EFF6FF] px-5 py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-bold text-[#1E3A8A]">
                          <Layers className="h-4 w-4 text-[#1D4ED8]" />
                          <span>
                            Giao dịch nộp gộp{" "}
                            {activeInvoice.paymentBatch.invoiceCount} tháng (
                            {activeInvoice.paymentBatch.transferCode})
                          </span>
                        </div>
                        <span className="font-mono text-sm font-bold text-[#1D4ED8] tabular-nums">
                          Tổng {formatVnd(activeInvoice.paymentBatch.totalAmount)}
                        </span>
                      </div>
                      <p className="text-[#1E40AF]">
                        Gồm các khoản:{" "}
                        <strong>
                          {activeInvoice.paymentBatch.itemLabels.join(" + ")}
                        </strong>
                      </p>

                      {activeInvoice.paymentBatch.status ===
                        InvoiceStatus.PENDING_REVIEW && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              void handleBatchAction(
                                activeInvoice.paymentBatch!.id,
                                { action: "APPROVE" },
                                { inModal: true }
                              )
                            }
                            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[38px]"
                          >
                            <CheckCheck className="h-4 w-4" />
                            <span>
                              Duyệt cả gói gộp (
                              {activeInvoice.paymentBatch.invoiceCount} tháng)
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              setShowBatchRejectBox((prev) => !prev)
                            }
                            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#FECACA] bg-white px-3 py-1.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-60 sm:min-h-[38px]"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>Từ chối cả gói gộp</span>
                          </button>
                        </div>
                      )}

                      {showBatchRejectBox && (
                        <div className="space-y-2 rounded-lg border border-[#FECACA] bg-white p-3">
                          <label
                            htmlFor="batch-reject-reason-input"
                            className="block text-xs font-semibold text-[#B91C1C]"
                          >
                            Lý do từ chối cả gói nộp gộp (bắt buộc)
                          </label>
                          <textarea
                            id="batch-reject-reason-input"
                            rows={2}
                            value={batchRejectReason}
                            onChange={(e) =>
                              setBatchRejectReason(e.target.value)
                            }
                            placeholder="VD: Số tiền chuyển khoản chưa đủ tổng các tháng gộp..."
                            className="w-full rounded-lg border border-[#FECACA] bg-white px-3 py-2 text-sm text-[#18181B]"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setShowBatchRejectBox(false)}
                              className="min-h-[44px] cursor-pointer rounded-md px-3 py-1 text-xs font-medium text-[#52525B] sm:min-h-[36px]"
                            >
                              Hủy
                            </button>
                            <button
                              type="button"
                              disabled={
                                busyKey !== null ||
                                batchRejectReason.trim().length < 2
                              }
                              onClick={() =>
                                void handleBatchAction(
                                  activeInvoice.paymentBatch!.id,
                                  {
                                    action: "REJECT",
                                    rejectReason: batchRejectReason.trim(),
                                  },
                                  { inModal: true }
                                )
                              }
                              className="min-h-[44px] cursor-pointer rounded-md bg-[#B91C1C] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[36px]"
                            >
                              Gửi từ chối cả gói
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                {/* Section 3: Clear Primary Decision vs Exception Controls */}
                <div className="space-y-2.5 px-5 py-3">
                  {isApprovable(activeInvoice.status) && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#475569]">
                        Quyết định duyệt minh chứng
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handleInvoiceAction(
                              activeInvoice.id,
                              { action: "APPROVE" },
                              { inModal: true }
                            )
                          }
                          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#047857] px-3.5 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[38px]"
                        >
                          <Check className="h-4 w-4 shrink-0" />
                          <span>Xác nhận thanh toán</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => {
                            setModalError(null);
                            setPendingConfirmAction(null);
                            setShowRejectBox((prev) => !prev);
                            setShowReopenBox(false);
                            setShowAdjustBox(false);
                          }}
                          className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors disabled:opacity-60 sm:min-h-[38px] ${
                            showRejectBox
                              ? "border-[#DC2626] bg-[#FEE2E2] text-[#991B1B]"
                              : "border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEF2F2]"
                          }`}
                        >
                          <X className="h-4 w-4 shrink-0" />
                          <span>Từ chối minh chứng</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {showRejectBox && (
                    <div
                      ref={(el) => el?.scrollIntoView({ behavior: "smooth", block: "nearest" })}
                      className="space-y-1.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-2.5"
                    >
                      <label
                        htmlFor="reject-reason-input"
                        className="block text-xs font-semibold text-[#991B1B]"
                      >
                        Lý do từ chối minh chứng (bắt buộc)
                      </label>
                      <textarea
                        id="reject-reason-input"
                        rows={2}
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="VD: Ảnh chụp mờ không rõ số tiền / Chuyển sai nội dung mã HP..."
                        className="w-full rounded-lg border border-[#FCA5A5] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#DC2626] focus:outline-none focus:ring-2 focus:ring-[#DC2626]/15 sm:text-sm"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowRejectBox(false)}
                          className="min-h-[44px] cursor-pointer rounded-lg px-3 py-1 text-xs font-medium text-[#475569] hover:bg-white sm:min-h-[30px]"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={
                            busyKey !== null || rejectReason.trim().length < 2
                          }
                          onClick={() =>
                            void handleInvoiceAction(
                              activeInvoice.id,
                              {
                                action: "REJECT",
                                rejectReason: rejectReason.trim(),
                              },
                              { inModal: true }
                            )
                          }
                          className="min-h-[44px] cursor-pointer rounded-lg bg-[#B91C1C] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[30px]"
                        >
                          Gửi từ chối
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#475569]">
                      Xử lý ngoại lệ
                    </p>
                    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-1.5">
                      {!isSettled(activeInvoice.status) && (
                        <>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => {
                              setModalError(null);
                              setShowRejectBox(false);
                              setShowAdjustBox(false);
                              setShowReopenBox(false);
                              setPendingConfirmAction("PAID_OFFLINE");
                            }}
                            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] font-medium text-[#0F172A] transition-colors hover:border-[#94A3B8] hover:bg-[#F8FAFC] sm:min-h-[32px] sm:justify-start xl:px-2.5 xl:text-xs"
                          >
                            <Banknote className="h-3.5 w-3.5 shrink-0 text-[#047857]" />
                            <span>Thu tiền mặt / ngoài</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => {
                              setModalError(null);
                              setShowRejectBox(false);
                              setShowAdjustBox(false);
                              setShowReopenBox(false);
                              setPendingConfirmAction("WAIVED");
                            }}
                            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] font-medium text-[#0F172A] transition-colors hover:border-[#94A3B8] hover:bg-[#F8FAFC] sm:min-h-[32px] sm:justify-start xl:px-2.5 xl:text-xs"
                          >
                            <Gift className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" />
                            <span>Miễn học phí</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => {
                              setModalError(null);
                              setPendingConfirmAction(null);
                              setShowDebtBox((prev) => {
                                const next = !prev;
                                if (next) {
                                  setDebtDeferred(
                                    activeInvoice.isDeferred ||
                                      (activeInvoice.paidAmount ?? 0) === 0
                                  );
                                  setDebtDueDateStr(
                                    toVnDateInputValue(
                                      activeInvoice.debtDueDate
                                    )
                                  );
                                  setDebtPaidAmountStr(
                                    String(activeInvoice.paidAmount ?? 0)
                                  );
                                  setDebtNote(activeInvoice.debtNote ?? "");
                                }
                                return next;
                              });
                              setShowAdjustBox(false);
                              setShowRejectBox(false);
                              setShowReopenBox(false);
                            }}
                            className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors sm:min-h-[32px] sm:justify-start xl:px-2.5 xl:text-xs ${
                              showDebtBox
                                ? "border-[#6D28D9] bg-[#F5F3FF] text-[#6D28D9]"
                                : "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9] hover:bg-[#EDE9FE]"
                            }`}
                          >
                            <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                            <span>Ghi nợ / Đóng 1 phần</span>
                          </button>
                        </>
                      )}

                      {/* Available across ALL statuses (including PENDING_REVIEW and APPROVED/PAID_OFFLINE) */}
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => {
                          setModalError(null);
                          setPendingConfirmAction(null);
                          setShowAdjustBox((prev) => {
                            const next = !prev;
                            if (next) {
                              setAdjustAmountStr(String(activeInvoice.amount));
                              setAdjustNote(activeInvoice.adjustmentNote ?? "");
                              setApplyToFutureMonths(false);
                            }
                            return next;
                          });
                          setShowDebtBox(false);
                          setShowRejectBox(false);
                          setShowReopenBox(false);
                        }}
                        className={`col-span-2 inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors sm:col-span-1 sm:min-h-[32px] sm:justify-start xl:px-2.5 xl:text-xs ${
                          showAdjustBox
                            ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                            : "border-[#CBD5E1] bg-white text-[#1D4ED8] hover:border-[#93C5FD] hover:bg-[#EFF6FF]"
                        }`}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                        <span>Điều chỉnh số tiền</span>
                      </button>

                      {isSettled(activeInvoice.status) && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => {
                            setModalError(null);
                            setPendingConfirmAction(null);
                            setShowReopenBox((prev) => !prev);
                            setShowRejectBox(false);
                            setShowAdjustBox(false);
                            setShowDebtBox(false);
                          }}
                          className="col-span-2 inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-3 py-1.5 text-xs font-semibold text-[#B45309] hover:bg-[#FEF3C7] sm:col-span-1 sm:min-h-[32px] sm:justify-start"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Điều chỉnh trạng thái (xác nhận nhầm)</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {showAdjustBox && (
                    <div
                      ref={(el) =>
                        el?.scrollIntoView({ behavior: "smooth", block: "nearest" })
                      }
                      className="space-y-3 rounded-xl border border-[#BFDBFE] bg-[#F8FAFF] p-3.5"
                    >
                      <div className="grid gap-3 sm:grid-cols-[150px_1fr]">
                        <div>
                          <label
                            htmlFor="adjust-amount-input"
                            className="block text-xs font-semibold text-[#1E3A8A]"
                          >
                            Số tiền mới (VNĐ)
                          </label>
                          <input
                            id="adjust-amount-input"
                            type="number"
                            min={0}
                            max={100000000}
                            step={1000}
                            value={adjustAmountStr}
                            onChange={(e) => setAdjustAmountStr(e.target.value)}
                            className="wdh-input mt-1 min-h-[44px] w-full rounded-lg px-3 font-sans text-sm font-semibold tabular-nums sm:min-h-[38px]"
                          />
                          <p className="mt-1 text-[11px] text-[#52525B]">
                            Nhập 0 đ (miễn phí) hoặc từ 1.000 đ trở lên.
                          </p>
                        </div>
                        <div>
                          <label
                            htmlFor="adjust-note-input"
                            className="block text-xs font-semibold text-[#1E3A8A]"
                          >
                            Ghi chú điều chỉnh (tùy chọn — học sinh sẽ nhìn thấy)
                          </label>
                          <textarea
                            id="adjust-note-input"
                            rows={2}
                            maxLength={300}
                            value={adjustNote}
                            onChange={(e) => setAdjustNote(e.target.value)}
                            placeholder="VD: Nghỉ 2 buổi có phép / Giảm học phí anh chị em... (có thể bỏ trống)"
                            className="wdh-input mt-1 w-full rounded-lg px-3 py-2 text-sm"
                          />
                        </div>
                      </div>

                      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs font-medium text-[#1E3A8A] sm:min-h-0">
                        <input
                          type="checkbox"
                          checked={applyToFutureMonths}
                          onChange={(e) =>
                            setApplyToFutureMonths(e.target.checked)
                          }
                          className="h-4 w-4 rounded border-[#93C5FD] accent-[#1D4ED8]"
                        />
                        <span>
                          Áp dụng làm mức học phí riêng cho các tháng sau của học sinh này
                        </span>
                      </label>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAdjustBox(false)}
                          className="min-h-[44px] cursor-pointer rounded-lg px-3 py-1 text-xs font-medium text-[#475569] hover:bg-white sm:min-h-[34px]"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={
                            busyKey !== null ||
                            adjustAmountStr.trim() === "" ||
                            !Number.isInteger(Number(adjustAmountStr)) ||
                            Number(adjustAmountStr) < 0 ||
                            (Number(adjustAmountStr) > 0 &&
                              Number(adjustAmountStr) < 1000) ||
                            Number(adjustAmountStr) > 100_000_000
                          }
                          onClick={() =>
                            void handleInvoiceAction(
                              activeInvoice.id,
                              {
                                action: "ADJUST",
                                amount: Number(adjustAmountStr),
                                adjustmentNote: adjustNote.trim() || null,
                                applyToFutureMonths,
                              },
                              { inModal: true }
                            )
                          }
                          className="min-h-[44px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 sm:min-h-[34px]"
                        >
                          Lưu điều chỉnh số tiền
                        </button>
                      </div>
                    </div>
                  )}

                  {showDebtBox && !isSettled(activeInvoice.status) && (
                    <div className="space-y-3 rounded-lg border border-[#DDD6FE] bg-[#F5F3FF]/70 p-3">
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs font-semibold text-[#5B21B6] sm:min-h-0">
                        <input
                          id="debt-deferred-checkbox"
                          type="checkbox"
                          checked={debtDeferred}
                          onChange={(e) => setDebtDeferred(e.target.checked)}
                          className="h-4 w-4 rounded border-[#C4B5FD] accent-[#6D28D9]"
                        />
                        <span>
                          Cho học sinh ghi nợ tháng này (không khóa bài học / học liệu)
                        </span>
                      </label>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="debt-paid-amount-input"
                            className="block text-xs font-semibold text-[#5B21B6]"
                          >
                            Đã đóng trước một phần (VNĐ)
                          </label>
                          <input
                            id="debt-paid-amount-input"
                            type="number"
                            min={0}
                            max={Math.max(0, activeInvoice.amount - 1)}
                            step={1000}
                            value={debtPaidAmountStr}
                            onChange={(e) =>
                              setDebtPaidAmountStr(e.target.value)
                            }
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DDD6FE] bg-white px-3 text-sm font-mono font-semibold text-[#18181B] tabular-nums sm:min-h-[40px]"
                          />
                          <p className="mt-1 text-[11px] text-[#5B21B6] tabular-nums">
                            Còn nợ:{" "}
                            <strong>
                              {formatVnd(
                                Math.max(
                                  0,
                                  activeInvoice.amount -
                                    (Number(debtPaidAmountStr) || 0)
                                )
                              )}
                            </strong>
                          </p>
                        </div>

                        <div>
                          <label
                            htmlFor="debt-due-date-input"
                            className="block text-xs font-semibold text-[#5B21B6]"
                          >
                            Ngày hẹn trả nợ (tùy chọn)
                          </label>
                          <input
                            id="debt-due-date-input"
                            type="date"
                            value={debtDueDateStr}
                            disabled={!debtDeferred}
                            onChange={(e) => setDebtDueDateStr(e.target.value)}
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DDD6FE] bg-white px-3 text-sm text-[#18181B] disabled:opacity-50 sm:min-h-[40px]"
                          />
                          <p className="mt-1 text-[11px] text-[#52525B]">
                            Bỏ trống = cho nợ đến khi học sinh đóng gộp.
                          </p>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="debt-note-input"
                          className="block text-xs font-semibold text-[#5B21B6]"
                        >
                          Ghi chú ghi nợ (tùy chọn)
                        </label>
                        <input
                          id="debt-note-input"
                          type="text"
                          maxLength={300}
                          value={debtNote}
                          onChange={(e) => setDebtNote(e.target.value)}
                          placeholder="VD: Phụ huynh xin nợ tháng này, đóng gộp cùng tháng sau..."
                          className="mt-1 min-h-[44px] w-full rounded-lg border border-[#DDD6FE] bg-white px-3 text-sm text-[#18181B] sm:min-h-[40px]"
                        />
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowDebtBox(false)}
                          className="min-h-[44px] cursor-pointer rounded-md px-3 py-1 text-xs font-medium text-[#52525B] sm:min-h-[36px]"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={
                            busyKey !== null ||
                            !Number.isInteger(Number(debtPaidAmountStr)) ||
                            Number(debtPaidAmountStr) < 0 ||
                            Number(debtPaidAmountStr) >= activeInvoice.amount ||
                            (debtDeferred &&
                              debtDueDateStr.trim() !== "" &&
                              parseVnDateEndIso(debtDueDateStr) === null)
                          }
                          onClick={() =>
                            void handleInvoiceAction(
                              activeInvoice.id,
                              {
                                action: "DEFER_DEBT",
                                isDeferred: debtDeferred,
                                debtDueDate:
                                  debtDeferred && debtDueDateStr
                                    ? parseVnDateEndIso(debtDueDateStr)
                                    : null,
                                debtNote: debtNote.trim() || null,
                                paidAmount: Number(debtPaidAmountStr) || 0,
                              },
                              { inModal: true }
                            )
                          }
                          className="min-h-[44px] cursor-pointer rounded-md bg-[#6D28D9] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#5B21B6] disabled:opacity-50 sm:min-h-[36px]"
                        >
                          Lưu thông tin ghi nợ
                        </button>
                      </div>
                    </div>
                  )}

                  {showReopenBox && (
                    <div
                      ref={(el) => el?.scrollIntoView({ behavior: "smooth", block: "nearest" })}
                      className="space-y-2.5 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] p-3.5"
                    >
                      <label
                        htmlFor="reopen-reason-input"
                        className="block text-xs font-semibold text-[#92400E]"
                      >
                        Lý do điều chỉnh lại trạng thái (bắt buộc)
                      </label>
                      <textarea
                        id="reopen-reason-input"
                        rows={2}
                        value={reopenReason}
                        onChange={(e) => setReopenReason(e.target.value)}
                        placeholder="VD: Duyệt nhầm giao dịch của học sinh khác..."
                        className="wdh-input w-full rounded-lg px-3 py-2 text-sm"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowReopenBox(false)}
                          className="min-h-[44px] cursor-pointer rounded-lg px-3 py-1 text-xs font-medium text-[#475569] hover:bg-white sm:min-h-[34px]"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={
                            busyKey !== null || reopenReason.trim().length < 2
                          }
                          onClick={() =>
                            void handleInvoiceAction(
                              activeInvoice.id,
                              {
                                action: "REOPEN",
                                reason: reopenReason.trim(),
                              },
                              { inModal: true }
                            )
                          }
                          className="min-h-[44px] cursor-pointer rounded-lg bg-[#B45309] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#92400E] disabled:opacity-50 sm:min-h-[34px]"
                        >
                          Xác nhận điều chỉnh
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Dedicated Modal Footer Bar */}
            <div className="flex items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-2">
              <span className="hidden truncate text-xs text-[#475569] sm:inline">
                Nhấn <kbd className="rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#334155]">Esc</kbd> để đóng nhanh
              </span>
              <button
                type="button"
                onClick={closeDetailModal}
                className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] bg-white px-4 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#94A3B8] hover:bg-[#F1F5F9] sm:min-h-[36px] sm:w-auto"
              >
                Đóng cửa sổ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Nested confirmation dialog for PAID_OFFLINE / WAIVED (#37) */}
      {activeInvoice && pendingConfirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tuition-action-confirm-title"
          className="wdh-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center p-4"
          onClick={() => {
            if (busyKey === null) setPendingConfirmAction(null);
          }}
        >
          <div
            className="wdh-modal-shell w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#E2E8F0] px-5 py-4">
              <h3
                id="tuition-action-confirm-title"
                className="text-base font-bold text-[#0F172A]"
              >
                {pendingConfirmAction === "PAID_OFFLINE"
                  ? "Xác nhận thu tiền mặt / chuyển khoản ngoài?"
                  : "Xác nhận miễn học phí cho khoản thu này?"}
              </h3>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm leading-relaxed text-[#475569]">
                Hóa đơn của{" "}
                <strong className="font-semibold text-[#0F172A]">
                  {activeInvoice.student.fullName}
                </strong>{" "}
                ({formatVnd(activeInvoice.amount)}) sẽ được đánh dấu{" "}
                {pendingConfirmAction === "PAID_OFFLINE"
                  ? "đã thu ngoài hệ thống"
                  : "miễn học phí"}{" "}
                và mở khóa quyền truy cập lớp học cho học sinh.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => setPendingConfirmAction(null)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() =>
                  void handleInvoiceAction(
                    activeInvoice.id,
                    { action: pendingConfirmAction },
                    { inModal: true }
                  )
                }
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#065F46] disabled:opacity-50 sm:min-h-[38px]"
              >
                {busyKey !== null && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Xác nhận</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation dialog for Bulk Approve (#37) */}
      {confirmBulkApprove && validSelectedIds.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tuition-bulk-confirm-title"
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => {
            if (busyKey === null) setConfirmBulkApprove(false);
          }}
        >
          <div
            className="wdh-modal-shell w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#E2E8F0] px-5 py-4">
              <h3
                id="tuition-bulk-confirm-title"
                className="text-base font-bold text-[#0F172A]"
              >
                Xác nhận duyệt hàng loạt {validSelectedIds.length} hóa đơn?
              </h3>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm leading-relaxed text-[#475569]">
                Hệ thống sẽ xác nhận đã thanh toán cho{" "}
                <strong className="font-semibold text-[#0F172A]">
                  {validSelectedIds.length} hóa đơn
                </strong>{" "}
                đã chọn và tự động mở khóa học liệu / đề thi cho các học sinh tương ứng.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => setConfirmBulkApprove(false)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleBulkApprove()}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#065F46] disabled:opacity-50 sm:min-h-[38px]"
              >
                {busyKey === "bulk-approve" && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Xác nhận duyệt</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
