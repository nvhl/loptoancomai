"use client";

import { useEffect, useMemo, useState } from "react";
import { BillingMode, InvoiceStatus } from "@prisma/client";
import {
  AlertTriangle,
  Banknote,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Gift,
  Image as ImageIcon,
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
  WHITE: "border-[#E4E3DD] bg-white hover:border-[#C7C5BC]",
  YELLOW: "border-[#F59E0B] bg-[#FFFBEB] hover:border-[#D97706]",
  GREEN: "border-[#34D399] bg-[#ECFDF5] hover:border-[#10B981]",
};

function isApprovable(status: InvoiceStatus): boolean {
  return status === InvoiceStatus.PENDING_REVIEW;
}

function isSettled(status: InvoiceStatus): boolean {
  return (
    status === InvoiceStatus.APPROVED ||
    status === InvoiceStatus.PAID_OFFLINE ||
    status === InvoiceStatus.WAIVED
  );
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
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [searchDraft, setSearchDraft] = useState(filters.search);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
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

  // Detail modal state
  const [activeInvoiceId, setActiveInvoiceId] = useState<string | null>(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [showReopenBox, setShowReopenBox] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [showAdjustBox, setShowAdjustBox] = useState(false);
  const [adjustAmountStr, setAdjustAmountStr] = useState("");
  const [adjustNote, setAdjustNote] = useState("");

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

  const paginatedInvoices = useMemo(
    () => paginateTuitionItems(invoices, currentPage, TUITION_PAGE_SIZE),
    [invoices, currentPage]
  );

  const activeInvoice = useMemo(
    () => invoices.find((inv) => inv.id === activeInvoiceId) ?? null,
    [invoices, activeInvoiceId]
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
      paginatedInvoices.items
        .filter((i) => isApprovable(i.status))
        .map((i) => i.id),
    [paginatedInvoices.items]
  );

  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => selectableInvoiceIds.includes(id)),
    [selectedIds, selectableInvoiceIds]
  );

  const allPageSelected =
    pageSelectableInvoiceIds.length > 0 &&
    pageSelectableInvoiceIds.every((id) => validSelectedIds.includes(id));

  function openDetailModal(invoice: AdminTuitionInvoiceDto) {
    setActiveInvoiceId(invoice.id);
    setZoomScale(1);
    setRotationDeg(0);
    setShowRejectBox(false);
    setRejectReason("");
    setShowReopenBox(false);
    setReopenReason("");
    setShowAdjustBox(false);
    setAdjustAmountStr(String(invoice.amount));
    setAdjustNote(invoice.adjustmentNote ?? "");
    setPendingConfirmAction(null);
    setModalError(null);
    setModalFeedback(null);
    setErrorMessage(null);
  }

  function closeDetailModal() {
    setActiveInvoiceId(null);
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
  }

  useEffect(() => {
    if (!activeInvoiceId && !pendingConfirmAction && !confirmBulkApprove) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busyKey !== null) return;
      if (pendingConfirmAction !== null) {
        setPendingConfirmAction(null);
        return;
      }
      if (activeInvoiceId !== null) {
        closeDetailModal();
        return;
      }
      if (confirmBulkApprove) {
        setConfirmBulkApprove(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeInvoiceId, pendingConfirmAction, confirmBulkApprove, busyKey]);

  function toggleSelect(invoiceId: string) {
    setSelectedIds((prev) =>
      prev.includes(invoiceId)
        ? prev.filter((id) => id !== invoiceId)
        : [...prev, invoiceId]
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
      | { action: "ADJUST"; amount: number; adjustmentNote: string },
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
      setModalError(null);

      const successMap: Record<typeof payload.action, string> = {
        APPROVE: "Đã xác nhận thanh toán học phí (mở khóa học liệu tự động).",
        REJECT: "Đã từ chối minh chứng và gửi lý do để học sinh tải lại.",
        PAID_OFFLINE: "Đã ghi nhận thu học phí tiền mặt / chuyển khoản ngoài.",
        WAIVED: "Đã đánh dấu miễn học phí cho khoản thu này.",
        REOPEN: "Đã điều chỉnh lại trạng thái hóa đơn kèm lý do.",
        ADJUST: "Đã điều chỉnh số tiền hóa đơn học phí.",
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
    <div className="space-y-5">
      {/* Summary KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E4E3DD] bg-white p-3.5">
          <div className="text-xs font-medium text-[#52525B]">Tổng khoản thu</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#18181B] tabular-nums">
            {summary.total}
          </div>
          <div className="mt-0.5 text-[11px] text-[#52525B] tabular-nums">
            Dự kiến {formatVnd(summary.totalAmountExpected)}
          </div>
        </div>

        <div className="rounded-xl border border-[#E4E3DD] bg-white p-3.5">
          <div className="text-xs font-medium text-[#52525B]">Chưa thanh toán</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#18181B] tabular-nums">
            {summary.unpaid}
          </div>
          <div className="mt-0.5 text-[11px] text-[#52525B]">
            Thẻ màu trắng
          </div>
        </div>

        <div
          className={`rounded-xl border p-3.5 ${
            summary.pendingReview > 0
              ? "border-[#FDE68A] bg-[#FFFBEB]"
              : "border-[#E4E3DD] bg-white"
          }`}
        >
          <div className="text-xs font-medium text-[#B45309]">Chờ duyệt minh chứng</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#B45309] tabular-nums">
            {summary.pendingReview}
          </div>
          <div className="mt-0.5 text-[11px] text-[#92400E]">
            Thẻ màu vàng · Cần kiểm tra
          </div>
        </div>

        <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3.5">
          <div className="text-xs font-medium text-[#047857]">Đã xác nhận</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#047857] tabular-nums">
            {summary.approved}
          </div>
          <div className="mt-0.5 text-[11px] text-[#065F46] tabular-nums">
            Đã thu {formatVnd(summary.totalAmountConfirmed)}
          </div>
        </div>

        <div
          className={`col-span-2 rounded-xl border p-3.5 sm:col-span-1 ${
            summary.rejected > 0
              ? "border-[#FECACA] bg-[#FEF2F2]"
              : "border-[#E4E3DD] bg-white"
          }`}
        >
          <div className="text-xs font-medium text-[#B91C1C]">Minh chứng bị từ chối</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#B91C1C] tabular-nums">
            {summary.rejected}
          </div>
          <div className="mt-0.5 text-[11px] text-[#991B1B]">
            Chờ học sinh gửi lại
          </div>
        </div>
      </div>

      {/* Color legend bar */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-[#E4E3DD] bg-white px-4 py-2.5 text-xs text-[#52525B]">
        <span className="font-semibold text-[#18181B]">Chú thích màu thẻ:</span>
        <span className="inline-flex items-center gap-2">
          <span className="h-3.5 w-3.5 rounded border border-[#C7C5BC] bg-white" />
          <span>
            <strong className="text-[#18181B]">Trắng:</strong> Chưa thanh toán / Minh chứng bị từ chối
          </span>
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-3.5 w-3.5 rounded border border-[#F59E0B] bg-[#FFFBEB]" />
          <span>
            <strong className="text-[#B45309]">Vàng:</strong> Đã gửi minh chứng – Chờ giáo viên duyệt
          </span>
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-3.5 w-3.5 rounded border border-[#10B981] bg-[#ECFDF5]" />
          <span>
            <strong className="text-[#047857]">Xanh:</strong> Đã xác nhận thanh toán
          </span>
        </span>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
        >
          {errorMessage}
        </div>
      )}

      {feedbackMessage && (
        <div
          role="status"
          className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm text-[#047857]"
        >
          {feedbackMessage}
        </div>
      )}

      {/* Filter & search bar */}
      <section className="rounded-xl border border-[#E4E3DD] bg-white p-4">
        <div className="grid min-w-0 gap-3 md:grid-cols-2 lg:grid-cols-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onFiltersChange({ ...filters, search: searchDraft.trim() });
            }}
            className="relative flex min-w-0 items-center lg:col-span-2"
          >
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#52525B]" />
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
              placeholder="Tìm tên học sinh, SĐT hoặc mã CK (VD: HP ...)"
              className="min-h-[44px] w-full min-w-0 rounded-lg border border-[#E4E3DD] bg-white pl-9 pr-3 py-2 text-sm text-[#18181B] placeholder:text-[#52525B]"
            />
          </form>

          <div className="min-w-0">
            <label htmlFor="tuition-class-filter" className="sr-only">
              Lọc theo lớp học
            </label>
            <select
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
              className="min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
            >
              <option value="">Tất cả lớp học</option>
              {classGroups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.courseTitle} — {group.name}
                  {group.billingMode === BillingMode.FREE ? " (Miễn phí)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor="tuition-cycle-filter" className="sr-only">
              Lọc theo đợt thu tháng
            </label>
            <select
              id="tuition-cycle-filter"
              value={filters.billingCycleId}
              onChange={(e) =>
                onFiltersChange({
                  ...filters,
                  billingCycleId: e.target.value,
                  search: searchDraft.trim(),
                })
              }
              className="min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
            >
              <option value="">Tất cả đợt thu / khóa</option>
              {visibleCycles.map((cycle) => (
                <option key={cycle.id} value={cycle.id}>
                  [{cycle.periodMonth}] {cycle.title}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor="tuition-status-filter" className="sr-only">
              Lọc theo trạng thái
            </label>
            <select
              id="tuition-status-filter"
              value={filters.status}
              onChange={(e) =>
                onFiltersChange({
                  ...filters,
                  status: e.target.value,
                  search: searchDraft.trim(),
                })
              }
              className="min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
            >
              <option value={InvoiceStatus.PENDING_REVIEW}>
                Chờ duyệt minh chứng (Vàng)
              </option>
              <option value="ALL">Tất cả trạng thái</option>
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
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E3DD] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[#52525B]">Hình thức:</span>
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
                className={`min-h-[44px] cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-[36px] ${
                  filters.billingMode === opt.value
                    ? "bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-[#BFDBFE]"
                    : "bg-[#F8F7F4] text-[#52525B] hover:bg-[#F2F0EA]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {validSelectedIds.length > 0 && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => {
                  setErrorMessage(null);
                  setConfirmBulkApprove(true);
                }}
                className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"
              >
                {busyKey === "bulk-approve" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" />
                )}
                <span>Duyệt hàng loạt ({validSelectedIds.length})</span>
              </button>
            )}

            <div className="inline-flex rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium sm:min-h-[36px] ${
                  viewMode === "cards"
                    ? "bg-white text-[#18181B] shadow-xs"
                    : "text-[#52525B] hover:text-[#18181B]"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Thẻ màu</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium sm:min-h-[36px] ${
                  viewMode === "table"
                    ? "bg-white text-[#18181B] shadow-xs"
                    : "text-[#52525B] hover:text-[#18181B]"
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span>Bảng duyệt</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Results list */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[#E4E3DD] bg-white py-14 text-sm text-[#52525B]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Đang tải danh sách học phí...</span>
        </div>
      ) : invoices.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E4E3DD] bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-[#18181B]">
            {filters.status === InvoiceStatus.PENDING_REVIEW && summary.total > 0
              ? "Hiện không có minh chứng nào đang chờ duyệt."
              : "Không có khoản học phí nào khớp bộ lọc hiện tại."}
          </p>
          <p className="mt-1 text-xs text-[#52525B]">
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
                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF] sm:min-h-[36px]"
              >
                Xem tất cả hóa đơn ({summary.total})
              </button>
            </div>
          )}
        </div>
      ) : viewMode === "cards" ? (
        <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
          {paginatedInvoices.items.map((inv) => {
            const approvable = isApprovable(inv.status);
            const checked = validSelectedIds.includes(inv.id);
            const rowBusy = busyKey?.endsWith(inv.id) ?? false;

            return (
              <article
                key={inv.id}
                onClick={() => openDetailModal(inv)}
                className={`group relative flex cursor-pointer flex-col justify-between rounded-xl border-2 p-4 transition-all ${
                  CARD_SURFACE_CLASS[inv.cardColor]
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {approvable && (
                          <input
                            type="checkbox"
                            aria-label={`Chọn hóa đơn của ${inv.student.fullName}`}
                            checked={checked}
                            disabled={busyKey !== null}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleSelect(inv.id)}
                            className="h-4 w-4 rounded border-[#E4E3DD] accent-[#1D4ED8] disabled:opacity-50"
                          />
                        )}
                        <h3 className="truncate text-sm font-semibold text-[#18181B]">
                          {inv.student.fullName}
                        </h3>
                      </div>
                      <p className="mt-0.5 font-mono text-xs text-[#52525B] tabular-nums">
                        {inv.student.phone ?? "Chưa có SĐT"} ·{" "}
                        <span className="font-semibold text-[#18181B]">
                          {inv.transferCode}
                        </span>
                      </p>
                    </div>

                    <div className="text-right">
                      <div className="font-mono text-sm font-bold text-[#18181B] tabular-nums">
                        {formatVnd(inv.amount)}
                      </div>
                      <div className="text-[11px] text-[#52525B]">
                        {BILLING_MODE_LABELS[inv.classGroup.billingMode]}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2.5 text-xs text-[#52525B]">
                    <div className="truncate font-medium text-[#18181B]">
                      {inv.billingCycle?.title ??
                        `Học phí khóa: ${inv.classGroup.courseTitle}`}
                    </div>
                    <div className="truncate">
                      {inv.classGroup.courseTitle} · {inv.classGroup.name}
                    </div>
                    {inv.billingCycle?.dueDate && (
                      <div className="mt-0.5 text-[11px] tabular-nums">
                        Hạn nộp: {formatShortViDate(inv.billingCycle.dueDate)}
                      </div>
                    )}
                  </div>

                  {/* Distinct status indicators */}
                  <div className="mt-3 space-y-1.5">
                    {inv.reviewStatus === "PENDING_REVIEW" && (
                      <div className="flex items-center gap-1.5 rounded-md border border-[#F59E0B]/50 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#B45309]">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>! Chưa duyệt minh chứng — Chờ xác nhận</span>
                      </div>
                    )}

                    {inv.reviewStatus === "NOT_SUBMITTED" && (
                      <div className="flex items-center gap-1.5 rounded-md border border-[#E4E3DD] bg-[#F8F7F4] px-2.5 py-1.5 text-xs font-medium text-[#52525B]">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        <span>Chưa thanh toán</span>
                      </div>
                    )}

                    {inv.reviewStatus === "REJECTED" && (
                      <div className="space-y-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1.5 text-xs text-[#B91C1C]">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>Minh chứng bị từ chối</span>
                        </div>
                        {inv.rejectReason && (
                          <p className="line-clamp-2 text-[11px] font-normal">
                            Lý do: {inv.rejectReason}
                          </p>
                        )}
                      </div>
                    )}

                    {inv.reviewStatus === "APPROVED" && (
                      <div className="flex items-center gap-1.5 rounded-md border border-[#A7F3D0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#047857]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{INVOICE_STATUS_LABELS[inv.status]}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card footer with quick 1-click approve */}
                <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-black/5 pt-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#52525B]">
                    {inv.receiptImageUrl ? (
                      <span className="inline-flex items-center gap-1 font-medium text-[#1D4ED8]">
                        <ImageIcon className="h-3.5 w-3.5" />
                        Có ảnh bill
                      </span>
                    ) : (
                      <span>Chưa có ảnh bill</span>
                    )}
                    {inv.bankAccount && (
                      <span>· {inv.bankAccount.bankShortName}</span>
                    )}
                  </div>

                  <div
                    className="flex items-center gap-1.5"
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
                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-md bg-[#047857] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[36px]"
                      >
                        {rowBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        <span>Duyệt ✓</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openDetailModal(inv)}
                      className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[36px]"
                    >
                      Chi tiết
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#E4E3DD] bg-white">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b border-[#E4E3DD] bg-[#F8F7F4] text-xs font-semibold text-[#52525B]">
              <tr>
                <th className="w-10 px-3 py-3">
                  <input
                    type="checkbox"
                    aria-label="Chọn tất cả hóa đơn có thể duyệt"
                    checked={allPageSelected}
                    disabled={busyKey !== null}
                    onChange={toggleSelectAll}
                    className="h-4 w-4 rounded border-[#E4E3DD] accent-[#1D4ED8] disabled:opacity-50"
                  />
                </th>
                <th className="px-3 py-3">Học sinh &amp; Lớp</th>
                <th className="px-3 py-3">Khoản thu &amp; Mã CK</th>
                <th className="px-3 py-3 text-right">Số tiền</th>
                <th className="px-3 py-3">Thanh toán / Duyệt minh chứng</th>
                <th className="px-3 py-3">STK ghim</th>
                <th className="px-3 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E3DD]">
              {paginatedInvoices.items.map((inv) => {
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
                          : "hover:bg-[#F8F7F4]/60"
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
                          className="h-4 w-4 rounded border-[#E4E3DD] accent-[#1D4ED8] disabled:opacity-50"
                        />
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-[#18181B]">
                        {inv.student.fullName}
                      </div>
                      <div className="font-mono text-xs text-[#52525B] tabular-nums">
                        {inv.student.phone ?? "—"} · {inv.classGroup.name}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="text-xs font-medium text-[#18181B]">
                        {inv.billingCycle?.title ??
                          `Trọn gói: ${inv.classGroup.courseTitle}`}
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-[#1D4ED8]">
                        {inv.transferCode}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-semibold text-[#18181B] tabular-nums">
                      {formatVnd(inv.amount)}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <span className="text-[11px] font-medium text-[#52525B]">
                          TT: {PAYMENT_STATUS_LABELS[inv.paymentStatus]}
                        </span>
                        <span
                          className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${
                            inv.reviewStatus === "APPROVED"
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                              : inv.reviewStatus === "PENDING_REVIEW"
                                ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                                : inv.reviewStatus === "REJECTED"
                                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                                  : "border-[#E4E3DD] bg-[#F8F7F4] text-[#52525B]"
                          }`}
                        >
                          {REVIEW_STATUS_LABELS[inv.reviewStatus]}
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
                      <div className="flex items-center justify-end gap-1.5">
                        {approvable && (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              void handleInvoiceAction(inv.id, {
                                action: "APPROVE",
                              })
                            }
                            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-md bg-[#047857] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60 sm:min-h-[36px]"
                          >
                            {rowBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            <span>Duyệt</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openDetailModal(inv)}
                          className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[36px]"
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

      {!loading && paginatedInvoices.totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4E3DD] bg-white px-4 py-3 text-xs text-[#52525B]">
          <span className="tabular-nums">
            Hiển thị{" "}
            <strong className="text-[#18181B]">
              {paginatedInvoices.startIndex + 1}–{paginatedInvoices.endIndex}
            </strong>{" "}
            / {paginatedInvoices.totalItems} hóa đơn
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={paginatedInvoices.currentPage <= 1}
              onClick={() =>
                setCurrentPage(Math.max(1, paginatedInvoices.currentPage - 1))
              }
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px]"
            >
              Trang trước
            </button>
            <span className="font-mono font-semibold text-[#18181B] tabular-nums">
              Trang {paginatedInvoices.currentPage} / {paginatedInvoices.totalPages}
            </span>
            <button
              type="button"
              disabled={paginatedInvoices.currentPage >= paginatedInvoices.totalPages}
              onClick={() =>
                setCurrentPage(
                  Math.min(
                    paginatedInvoices.totalPages,
                    paginatedInvoices.currentPage + 1
                  )
                )
              }
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px]"
            >
              Trang sau
            </button>
          </div>
        </div>
      )}

      {/* Detail & Receipt Verification Modal (Section 7) */}
      {activeInvoice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="invoice-detail-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-6"
          onClick={closeDetailModal}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E4E3DD] bg-[#F8F7F4] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[#E4E3DD] bg-white px-5 py-4">
              <div>
                <h2
                  id="invoice-detail-title"
                  className="text-base font-bold text-[#18181B]"
                >
                  Chi tiết học phí — {activeInvoice.student.fullName}
                </h2>
                <p className="mt-0.5 text-xs text-[#52525B]">
                  {activeInvoice.classGroup.courseTitle} ·{" "}
                  {activeInvoice.classGroup.name} · Mã thanh toán:{" "}
                  <strong className="font-mono text-[#1D4ED8]">
                    {activeInvoice.transferCode}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={closeDetailModal}
                aria-label="Đóng cửa sổ chi tiết"
                className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#E4E3DD] bg-white text-[#52525B] hover:bg-[#F2F0EA] hover:text-[#18181B]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="mx-5 mt-3 shrink-0 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
              >
                {modalError}
              </div>
            )}

            {modalFeedback && (
              <div
                role="status"
                className="mx-5 mt-3 shrink-0 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-medium text-[#047857]"
              >
                {modalFeedback}
              </div>
            )}

            {/* Modal Body */}
            <div className="grid flex-1 gap-5 overflow-y-auto p-5 lg:grid-cols-2">
              {/* Left column: Receipt Image Viewer */}
              <div className="flex flex-col rounded-xl border border-[#E4E3DD] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#18181B]">
                    Ảnh minh chứng chuyển khoản
                  </h3>
                  {activeInvoice.receiptImageUrl && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setZoomScale((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))
                        }
                        aria-label="Thu nhỏ ảnh"
                        className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded border border-[#E4E3DD] text-[#18181B] hover:bg-[#F2F0EA] sm:h-9 sm:w-9"
                      >
                        <ZoomOut className="h-4 w-4" />
                      </button>
                      <span className="min-w-[42px] text-center font-mono text-xs tabular-nums text-[#52525B]">
                        {Math.round(zoomScale * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setZoomScale((z) => Math.min(3, +(z + 0.25).toFixed(2)))
                        }
                        aria-label="Phóng to ảnh"
                        className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded border border-[#E4E3DD] text-[#18181B] hover:bg-[#F2F0EA] sm:h-9 sm:w-9"
                      >
                        <ZoomIn className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRotationDeg((d) => (d + 90) % 360)}
                        aria-label="Xoay ảnh 90 độ"
                        className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded border border-[#E4E3DD] text-[#18181B] hover:bg-[#F2F0EA] sm:h-9 sm:w-9"
                      >
                        <RotateCw className="h-4 w-4" />
                      </button>
                      <a
                        href={activeInvoice.receiptImageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Mở ảnh gốc trong tab mới"
                        className="inline-flex h-11 w-11 items-center justify-center rounded border border-[#E4E3DD] text-[#1D4ED8] hover:bg-[#EFF6FF] sm:h-9 sm:w-9"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    </div>
                  )}
                </div>

                {activeInvoice.receiptImageUrl ? (
                  <div className="flex min-h-[280px] flex-1 items-center justify-center overflow-auto rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] p-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activeInvoice.receiptImageUrl}
                      alt={`Ảnh minh chứng chuyển khoản của ${activeInvoice.student.fullName}`}
                      style={{
                        transform: `scale(${zoomScale}) rotate(${rotationDeg}deg)`,
                      }}
                      className="max-h-[420px] max-w-full rounded object-contain transition-transform duration-150"
                    />
                  </div>
                ) : (
                  <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-[#E4E3DD] bg-[#F8F7F4] p-6 text-center">
                    <ImageIcon className="h-9 w-9 text-[#52525B]/40" />
                    <p className="mt-2 text-sm font-medium text-[#18181B]">
                      Học sinh chưa tải ảnh minh chứng lên
                    </p>
                    <p className="mt-1 text-xs text-[#52525B]">
                      Nếu học sinh đóng tiền mặt hoặc chuyển khoản ngoài, cô có thể chọn &ldquo;Thu tiền mặt&rdquo; hoặc &ldquo;Miễn học phí&rdquo;.
                    </p>
                  </div>
                )}
              </div>

              {/* Right column: Info, Separated Statuses, History & Actions */}
              <div className="space-y-4">
                <div className="rounded-xl border border-[#E4E3DD] bg-white p-4">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-[#52525B]">Học sinh</div>
                      <div className="mt-0.5 font-semibold text-[#18181B]">
                        {activeInvoice.student.fullName}
                      </div>
                      <div className="font-mono text-[#52525B]">
                        {activeInvoice.student.phone ?? "Chưa có SĐT"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#52525B]">Số tiền cần đóng</div>
                      <div className="mt-0.5 font-mono text-base font-bold text-[#1D4ED8] tabular-nums">
                        {formatVnd(activeInvoice.amount)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#52525B]">Khoản học phí</div>
                      <div className="mt-0.5 font-medium text-[#18181B]">
                        {activeInvoice.billingCycle?.title ??
                          `Trọn gói (${BILLING_MODE_LABELS[activeInvoice.classGroup.billingMode]})`}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#52525B]">Hạn thanh toán</div>
                      <div className="mt-0.5 font-medium text-[#18181B] tabular-nums">
                        {formatShortViDate(
                          activeInvoice.billingCycle?.dueDate ?? null
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Separate Payment Status vs Review Status (Section 3) */}
                  <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-[#E4E3DD] pt-3.5 text-xs">
                    <div className="rounded-lg bg-[#F8F7F4] p-2.5">
                      <div className="text-[11px] text-[#52525B]">
                        Trạng thái thanh toán
                      </div>
                      <div className="mt-1 font-semibold text-[#18181B]">
                        {PAYMENT_STATUS_LABELS[activeInvoice.paymentStatus]}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#F8F7F4] p-2.5">
                      <div className="text-[11px] text-[#52525B]">
                        Trạng thái duyệt minh chứng
                      </div>
                      <div
                        className={`mt-1 font-semibold ${
                          activeInvoice.reviewStatus === "APPROVED"
                            ? "text-[#047857]"
                            : activeInvoice.reviewStatus === "PENDING_REVIEW"
                              ? "text-[#B45309]"
                              : activeInvoice.reviewStatus === "REJECTED"
                                ? "text-[#B91C1C]"
                                : "text-[#52525B]"
                        }`}
                      >
                        {REVIEW_STATUS_LABELS[activeInvoice.reviewStatus]}
                      </div>
                    </div>
                  </div>

                  {activeInvoice.adjustmentNote && (
                    <div className="mt-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E3A8A]">
                      <strong>Ghi chú điều chỉnh học phí:</strong>{" "}
                      {activeInvoice.adjustmentNote}
                    </div>
                  )}

                  {activeInvoice.rejectReason && (
                    <div className="mt-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                      <strong>Ghi chú / Lý do từ chối:</strong>{" "}
                      {activeInvoice.rejectReason}
                    </div>
                  )}
                </div>

                {/* Timeline & Pinned Bank History */}
                <div className="rounded-xl border border-[#E4E3DD] bg-white p-4 text-xs">
                  <h4 className="font-semibold text-[#18181B]">
                    Lịch sử giao dịch &amp; Tài khoản nhận (đối chiếu chuyển khoản muộn)
                  </h4>
                  <dl className="mt-2.5 space-y-1.5 text-[#52525B] tabular-nums">
                    <div className="flex justify-between gap-2">
                      <dt>Ngày tạo khoản thu:</dt>
                      <dd className="font-medium text-[#18181B]">
                        {formatViDateTime(activeInvoice.createdAt)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Cập nhật / gửi minh chứng:</dt>
                      <dd className="font-medium text-[#18181B]">
                        {formatViDateTime(activeInvoice.updatedAt)}
                      </dd>
                    </div>
                    {activeInvoice.approvedAt && (
                      <div className="flex justify-between gap-2">
                        <dt>Thời gian xác nhận:</dt>
                        <dd className="font-semibold text-[#047857]">
                          {formatViDateTime(activeInvoice.approvedAt)}
                        </dd>
                      </div>
                    )}
                  </dl>

                  {activeInvoice.pinnedHistory.length > 0 && (
                    <div className="mt-3 border-t border-[#E4E3DD] pt-2.5">
                      <div className="mb-1.5 font-medium text-[#18181B]">
                        Lịch sử STK đã ghim QR ({activeInvoice.pinnedHistory.length}):
                      </div>
                      <ul className="space-y-1">
                        {activeInvoice.pinnedHistory.map((entry, idx) => (
                          <li
                            key={`${entry.bankAccountId}-${entry.pinnedAt}-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-1 rounded bg-[#F8F7F4] px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-mono font-semibold text-[#18181B]">
                              {entry.bankShortName} · {entry.accountNumber}
                            </span>
                            <span className="text-[#52525B] tabular-nums">
                              {formatViDateTime(entry.pinnedAt)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Action buttons */}
                <div className="space-y-3 rounded-xl border border-[#E4E3DD] bg-white p-4">
                  <div className="flex flex-wrap gap-2">
                    {isApprovable(activeInvoice.status) && (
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
                        className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2 text-sm font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"
                      >
                        <Check className="h-4 w-4" />
                        <span>✓ Xác nhận thanh toán</span>
                      </button>
                    )}

                    {activeInvoice.status === InvoiceStatus.PENDING_REVIEW && (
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
                        className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2 text-sm font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-60"
                      >
                        <X className="h-4 w-4" />
                        <span>✕ Từ chối minh chứng</span>
                      </button>
                    )}
                  </div>

                  {showRejectBox && (
                    <div className="space-y-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2]/60 p-3">
                      <label
                        htmlFor="reject-reason-input"
                        className="block text-xs font-semibold text-[#B91C1C]"
                      >
                        Lý do từ chối minh chứng (bắt buộc)
                      </label>
                      <textarea
                        id="reject-reason-input"
                        rows={2}
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="VD: Ảnh chụp mờ không rõ số tiền / Chuyển sai nội dung mã HP..."
                        className="w-full rounded-lg border border-[#FECACA] bg-white px-3 py-2 text-sm text-[#18181B]"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowRejectBox(false)}
                          className="min-h-[44px] cursor-pointer rounded-md px-3 py-1 text-xs font-medium text-[#52525B] sm:min-h-[36px]"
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
                          className="min-h-[44px] cursor-pointer rounded-md bg-[#B91C1C] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[36px]"
                        >
                          Gửi từ chối
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 border-t border-[#E4E3DD] pt-3">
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
                          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px]"
                        >
                          <Banknote className="h-3.5 w-3.5 text-[#047857]" />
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
                          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px]"
                        >
                          <Gift className="h-3.5 w-3.5 text-[#1D4ED8]" />
                          <span>Miễn học phí</span>
                        </button>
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
                              }
                              return next;
                            });
                            setShowRejectBox(false);
                            setShowReopenBox(false);
                          }}
                          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[40px]"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          <span>Điều chỉnh số tiền</span>
                        </button>
                      </>
                    )}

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
                        }}
                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-1.5 text-xs font-medium text-[#B45309] hover:bg-[#FEF3C7] sm:min-h-[40px]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Điều chỉnh trạng thái (xác nhận nhầm)</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={closeDetailModal}
                      className="ml-auto inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px]"
                    >
                      Đóng cửa sổ
                    </button>
                  </div>

                  {showAdjustBox && !isSettled(activeInvoice.status) && (
                    <div className="space-y-3 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/60 p-3">
                      <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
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
                            min={1000}
                            max={100000000}
                            step={1000}
                            value={adjustAmountStr}
                            onChange={(e) => setAdjustAmountStr(e.target.value)}
                            className="mt-1 min-h-[44px] w-full rounded-lg border border-[#BFDBFE] bg-white px-3 text-sm font-mono font-semibold text-[#18181B] tabular-nums sm:min-h-[40px]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="adjust-note-input"
                            className="block text-xs font-semibold text-[#1E3A8A]"
                          >
                            Ghi chú điều chỉnh (học sinh sẽ nhìn thấy)
                          </label>
                          <textarea
                            id="adjust-note-input"
                            rows={2}
                            maxLength={300}
                            value={adjustNote}
                            onChange={(e) => setAdjustNote(e.target.value)}
                            placeholder="VD: Nghỉ 2 buổi có phép / Giảm học phí anh chị em..."
                            className="mt-1 w-full rounded-lg border border-[#BFDBFE] bg-white px-3 py-2 text-sm text-[#18181B]"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAdjustBox(false)}
                          className="min-h-[44px] cursor-pointer rounded-md px-3 py-1 text-xs font-medium text-[#52525B] sm:min-h-[36px]"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={
                            busyKey !== null ||
                            adjustNote.trim().length < 2 ||
                            !Number.isInteger(Number(adjustAmountStr)) ||
                            Number(adjustAmountStr) < 1000
                          }
                          onClick={() =>
                            void handleInvoiceAction(
                              activeInvoice.id,
                              {
                                action: "ADJUST",
                                amount: Number(adjustAmountStr),
                                adjustmentNote: adjustNote.trim(),
                              },
                              { inModal: true }
                            )
                          }
                          className="min-h-[44px] cursor-pointer rounded-md bg-[#1D4ED8] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 sm:min-h-[36px]"
                        >
                          Lưu điều chỉnh số tiền
                        </button>
                      </div>
                    </div>
                  )}

                  {showReopenBox && (
                    <div className="space-y-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3">
                      <label
                        htmlFor="reopen-reason-input"
                        className="block text-xs font-semibold text-[#B45309]"
                      >
                        Lý do điều chỉnh lại trạng thái (bắt buộc)
                      </label>
                      <textarea
                        id="reopen-reason-input"
                        rows={2}
                        value={reopenReason}
                        onChange={(e) => setReopenReason(e.target.value)}
                        placeholder="VD: Duyệt nhầm giao dịch của học sinh khác..."
                        className="w-full rounded-lg border border-[#FDE68A] bg-white px-3 py-2 text-sm text-[#18181B]"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowReopenBox(false)}
                          className="min-h-[44px] cursor-pointer rounded-md px-3 py-1 text-xs font-medium text-[#52525B] sm:min-h-[36px]"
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
                          className="min-h-[44px] cursor-pointer rounded-md bg-[#B45309] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#92400E] disabled:opacity-50 sm:min-h-[36px]"
                        >
                          Xác nhận điều chỉnh
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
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
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (busyKey === null) setPendingConfirmAction(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E4E3DD] bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="tuition-action-confirm-title"
              className="text-base font-bold text-[#18181B]"
            >
              {pendingConfirmAction === "PAID_OFFLINE"
                ? "Xác nhận thu tiền mặt / chuyển khoản ngoài?"
                : "Xác nhận miễn học phí cho khoản thu này?"}
            </h3>
            <p className="mt-2 text-sm text-[#52525B]">
              Hóa đơn của{" "}
              <strong className="text-[#18181B]">
                {activeInvoice.student.fullName}
              </strong>{" "}
              ({formatVnd(activeInvoice.amount)}) sẽ được đánh dấu{" "}
              {pendingConfirmAction === "PAID_OFFLINE"
                ? "đã thu ngoài hệ thống"
                : "miễn học phí"}{" "}
              và mở khóa quyền truy cập lớp học cho học sinh.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => setPendingConfirmAction(null)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50 sm:min-h-[38px]"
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
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-50 sm:min-h-[38px]"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (busyKey === null) setConfirmBulkApprove(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E4E3DD] bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="tuition-bulk-confirm-title"
              className="text-base font-bold text-[#18181B]"
            >
              Xác nhận duyệt hàng loạt {validSelectedIds.length} hóa đơn?
            </h3>
            <p className="mt-2 text-sm text-[#52525B]">
              Hệ thống sẽ xác nhận đã thanh toán cho{" "}
              <strong className="text-[#18181B]">
                {validSelectedIds.length} hóa đơn
              </strong>{" "}
              đã chọn và tự động mở khóa học liệu / đề thi cho các học sinh tương ứng.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => setConfirmBulkApprove(false)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleBulkApprove()}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-50 sm:min-h-[38px]"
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
