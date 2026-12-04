"use client";

import { useEffect, useMemo, useState } from "react";
import { BillingMode } from "@prisma/client";
import { ArrowRight, CalendarPlus, Loader2, Pencil, Trash2 } from "lucide-react";
import {
  type BillingCycleDto,
  type TuitionClassOptionDto,
  extractApiError,
  formatShortViDate,
  formatVnd,
  getDefaultVnDueDate,
  getDefaultVnPeriodMonth,
  getTodayVnDateStr,
  validateBillingCycleDueDateInput,
} from "./types";

interface BillingCyclesPanelProps {
  classGroups: TuitionClassOptionDto[];
  billingCycles: BillingCycleDto[];
  onRefresh: () => Promise<void>;
  onSelectCycleToReview: (classGroupId: string, billingCycleId: string) => void;
}

function buildDefaultTitle(periodMonth: string): string {
  const [y, m] = periodMonth.split("-");
  if (!y || !m) return "Học phí tháng mới";
  return `Học phí Tháng ${Number.parseInt(m, 10)}/${y}`;
}

export function BillingCyclesPanel({
  classGroups,
  billingCycles,
  onRefresh,
  onSelectCycleToReview,
}: BillingCyclesPanelProps) {
  const monthlyClasses = useMemo(
    () => classGroups.filter((c) => c.billingMode === BillingMode.MONTHLY),
    [classGroups]
  );

  const initialPeriod = getDefaultVnPeriodMonth();
  const [classGroupId, setClassGroupId] = useState(monthlyClasses[0]?.id ?? "");
  const [periodMonth, setPeriodMonth] = useState(initialPeriod);
  const [title, setTitle] = useState(buildDefaultTitle(initialPeriod));
  const [titleCustomized, setTitleCustomized] = useState(false);
  const [amount, setAmount] = useState(
    monthlyClasses[0]?.tuitionAmount && monthlyClasses[0].tuitionAmount > 0
      ? String(monthlyClasses[0].tuitionAmount)
      : ""
  );
  const [dueDate, setDueDate] = useState(getDefaultVnDueDate(initialPeriod));
  const [graceDays, setGraceDays] = useState("5");

  const [submitting, setSubmitting] = useState(false);
  const [busyCycleId, setBusyCycleId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  // Edit / Delete states (#36)
  const [editingCycleId, setEditingCycleId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const [editGraceDays, setEditGraceDays] = useState("5");
  const [confirmDeleteCycle, setConfirmDeleteCycle] =
    useState<BillingCycleDto | null>(null);

  useEffect(() => {
    if (!confirmDeleteCycle) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && busyCycleId === null) {
        setConfirmDeleteCycle(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDeleteCycle, busyCycleId]);

  function handleClassChange(nextClassId: string) {
    setClassGroupId(nextClassId);
    const matched = monthlyClasses.find((c) => c.id === nextClassId);
    if (matched && matched.tuitionAmount > 0) {
      setAmount(String(matched.tuitionAmount));
    } else {
      setAmount("");
    }
  }

  function handlePeriodChange(nextPeriod: string) {
    const prevDefault = buildDefaultTitle(periodMonth);
    setPeriodMonth(nextPeriod);
    if (!titleCustomized || !title.trim() || title === prevDefault) {
      setTitle(buildDefaultTitle(nextPeriod));
      setTitleCustomized(false);
    }
    setDueDate(getDefaultVnDueDate(nextPeriod));
  }

  function startEditingCycle(cycle: BillingCycleDto) {
    setEditingCycleId(cycle.id);
    setEditTitle(cycle.title);
    setEditAmount(String(cycle.amount));
    const parsedDue = new Date(cycle.dueDate);
    setEditDueDate(
      Number.isNaN(parsedDue.getTime())
        ? getDefaultVnDueDate(cycle.periodMonth)
        : getTodayVnDateStr(parsedDue)
    );
    setEditGraceDays(String(cycle.graceDays));
    setErrorMessage(null);
    setFeedbackMessage(null);
  }

  async function handleSaveEditCycle(
    event: React.FormEvent<HTMLFormElement>,
    cycle: BillingCycleDto
  ) {
    event.preventDefault();
    setErrorMessage(null);
    setFeedbackMessage(null);

    const dateCheck = validateBillingCycleDueDateInput({
      dueDate: editDueDate,
      periodMonth: cycle.periodMonth,
      requireNotPast: false,
    });
    if (!dateCheck.ok) {
      setErrorMessage(dateCheck.error);
      return;
    }

    const parsedAmount = Number.parseInt(editAmount, 10);
    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      setErrorMessage("Số tiền học phí phải là số nguyên dương (VND).");
      return;
    }

    const parsedGrace = Number.parseInt(editGraceDays, 10);
    if (!Number.isInteger(parsedGrace) || parsedGrace < 0 || parsedGrace > 60) {
      setErrorMessage("Số ngày ân hạn phải từ 0 đến 60.");
      return;
    }

    setBusyCycleId(cycle.id);
    try {
      const res = await fetch(
        `/api/admin/class-groups/${cycle.classGroupId}/billing-cycles/${cycle.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: editTitle.trim(),
            amount: parsedAmount,
            dueDate: dateCheck.iso,
            graceDays: parsedGrace,
          }),
        }
      );

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể cập nhật đợt thu học phí.")
        );
        return;
      }

      setEditingCycleId(null);
      await onRefresh();
      setFeedbackMessage(
        `Đã cập nhật đợt thu "${editTitle.trim()}". Các hóa đơn chưa nộp chưa điều chỉnh riêng sẽ tự đồng bộ theo mức thu mới.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Đã xảy ra lỗi khi cập nhật đợt thu."
      );
    } finally {
      setBusyCycleId(null);
    }
  }

  async function handleDeleteCycle(cycle: BillingCycleDto) {
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyCycleId(cycle.id);

    try {
      const res = await fetch(
        `/api/admin/class-groups/${cycle.classGroupId}/billing-cycles/${cycle.id}`,
        { method: "DELETE" }
      );

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể xóa đợt thu học phí này.")
        );
        return;
      }

      setConfirmDeleteCycle(null);
      if (editingCycleId === cycle.id) {
        setEditingCycleId(null);
      }
      await onRefresh();
      setFeedbackMessage(`Đã xóa đợt thu "${cycle.title}" thành công.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Đã xảy ra lỗi khi xóa đợt thu."
      );
    } finally {
      setBusyCycleId(null);
      setConfirmDeleteCycle(null);
    }
  }

  async function handleCreateCycle(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!classGroupId) {
      setErrorMessage("Vui lòng chọn lớp học theo tháng.");
      return;
    }

    setErrorMessage(null);
    setFeedbackMessage(null);

    const dateCheck = validateBillingCycleDueDateInput({
      dueDate,
      periodMonth,
      requireNotPast: true,
    });
    if (!dateCheck.ok) {
      setErrorMessage(dateCheck.error);
      return;
    }

    const parsedAmount = Number.parseInt(amount, 10);
    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      setErrorMessage("Số tiền học phí phải là số nguyên dương (VND).");
      return;
    }

    const parsedGrace = Number.parseInt(graceDays, 10);
    setSubmitting(true);

    try {
      const res = await fetch(
        `/api/admin/class-groups/${classGroupId}/billing-cycles`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: title.trim(),
            amount: parsedAmount,
            dueDate: dateCheck.iso,
            graceDays: Number.isFinite(parsedGrace) ? parsedGrace : 5,
            periodMonth,
          }),
        }
      );

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể phát hành đợt thu học phí.")
        );
        return;
      }

      const data = (await res.json()) as {
        createdInvoiceCount: number;
        billingCycle: { title: string };
      };

      await onRefresh();
      setFeedbackMessage(
        `Đã phát hành "${data.billingCycle.title}" và khởi tạo ${data.createdInvoiceCount} hóa đơn riêng cho học sinh đang học (lịch sử các tháng trước được giữ nguyên).`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Đã xảy ra lỗi khi phát hành đợt thu."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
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

      <section className="rounded-xl border border-[#E4E3DD] bg-white p-5">
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
            Phát hành đợt thu học phí theo tháng
          </h2>
          <p className="mt-1 text-xs text-[#52525B]">
            Mỗi kỳ thu tạo bộ hóa đơn độc lập (trạng thái ban đầu màu trắng) cho toàn bộ học sinh đang học mà không ghi đè hay xóa lịch sử các tháng trước.
          </p>
        </div>

        {monthlyClasses.length === 0 ? (
          <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#B45309]">
            Chưa có lớp nào đang cấu hình chế độ <strong>Thu theo tháng (MONTHLY)</strong>. Vào mục <strong>Khóa &amp; Lớp học → Sửa ca học</strong> để bật thu phí theo tháng trước khi phát hành đợt thu.
          </div>
        ) : (
          <form
            onSubmit={handleCreateCycle}
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            <div>
              <label
                htmlFor="cycle-class-group"
                className="block text-xs font-semibold text-[#18181B]"
              >
                Lớp học (chế độ Theo tháng)
              </label>
              <select
                id="cycle-class-group"
                value={classGroupId}
                onChange={(e) => handleClassChange(e.target.value)}
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
              >
                {monthlyClasses.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.courseTitle} — {group.name} ({group.activeCount} HS)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="cycle-period-month"
                className="block text-xs font-semibold text-[#18181B]"
              >
                Kỳ tháng (YYYY-MM)
              </label>
              <input
                id="cycle-period-month"
                type="month"
                required
                value={periodMonth}
                onChange={(e) => handlePeriodChange(e.target.value)}
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono text-sm text-[#18181B]"
              />
            </div>

            <div>
              <label
                htmlFor="cycle-title"
                className="block text-xs font-semibold text-[#18181B]"
              >
                Tên khoản thu
              </label>
              <input
                id="cycle-title"
                type="text"
                required
                value={title}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setTitle(nextVal);
                  setTitleCustomized(
                    nextVal.trim() !== "" &&
                      nextVal !== buildDefaultTitle(periodMonth)
                  );
                }}
                placeholder="VD: Học phí Tháng 12/2026"
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
              />
            </div>

            <div>
              <label
                htmlFor="cycle-amount"
                className="block text-xs font-semibold text-[#18181B]"
              >
                Số tiền cần đóng (VND)
              </label>
              <input
                id="cycle-amount"
                type="number"
                required
                min={1000}
                step={1000}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="VD: 600000"
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#18181B]"
              />
            </div>

            <div>
              <label
                htmlFor="cycle-due-date"
                className="block text-xs font-semibold text-[#18181B]"
              >
                Hạn thanh toán
              </label>
              <input
                id="cycle-due-date"
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
              />
            </div>

            <div>
              <label
                htmlFor="cycle-grace-days"
                className="block text-xs font-semibold text-[#18181B]"
              >
                Số ngày ân hạn (từ tháng thứ 2)
              </label>
              <input
                id="cycle-grace-days"
                type="number"
                min={0}
                max={60}
                value={graceDays}
                onChange={(e) => setGraceDays(e.target.value)}
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#18181B]"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CalendarPlus className="h-4 w-4" />
                )}
                <span>Phát hành đợt thu &amp; Tạo hóa đơn cả lớp</span>
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-[#18181B]">
          Lịch sử các đợt thu đã phát hành ({billingCycles.length})
        </h3>

        {billingCycles.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E4E3DD] bg-white px-6 py-10 text-center text-sm text-[#52525B]">
            Chưa có đợt thu theo tháng nào được phát hành.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {billingCycles.map((cycle) => {
              const progress =
                cycle.stats.total > 0
                  ? Math.round((cycle.stats.approved / cycle.stats.total) * 100)
                  : 0;

              return (
                <article
                  key={cycle.id}
                  className="rounded-xl border border-[#E4E3DD] bg-white p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-[#E4E3DD] bg-[#F8F7F4] px-2 py-0.5 font-mono text-xs font-semibold text-[#18181B]">
                          {cycle.periodMonth}
                        </span>
                        <span className="text-xs font-medium text-[#52525B]">
                          {cycle.courseTitle} · {cycle.classGroupName}
                        </span>
                      </div>
                      <h4 className="mt-1.5 text-sm font-semibold text-[#18181B]">
                        {cycle.title}
                      </h4>
                      <p className="mt-0.5 text-xs text-[#52525B] tabular-nums">
                        Mức thu:{" "}
                        <strong className="font-mono text-[#18181B]">
                          {formatVnd(cycle.amount)}
                        </strong>{" "}
                        · Hạn {formatShortViDate(cycle.dueDate)} (+{cycle.graceDays} ngày ân hạn)
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyCycleId === cycle.id}
                        onClick={() =>
                          editingCycleId === cycle.id
                            ? setEditingCycleId(null)
                            : startEditingCycle(cycle)
                        }
                        className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5 text-[#52525B]" />
                        <span>{editingCycleId === cycle.id ? "Đóng" : "Sửa"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyCycleId === cycle.id}
                        onClick={() => {
                          setErrorMessage(null);
                          setFeedbackMessage(null);
                          setConfirmDeleteCycle(cycle);
                        }}
                        aria-label={`Xóa đợt thu ${cycle.title}`}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Xóa</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onSelectCycleToReview(cycle.classGroupId, cycle.id)
                        }
                        className="inline-flex min-h-[44px] sm:min-h-[36px] shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                      >
                        <span>Xem hóa đơn</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {editingCycleId === cycle.id && (
                    <form
                      onSubmit={(e) => void handleSaveEditCycle(e, cycle)}
                      className="mt-3 space-y-3 rounded-xl border border-[#BFDBFE] bg-[#F8F7F4] p-3.5"
                    >
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                          <label
                            htmlFor={`edit-cycle-title-${cycle.id}`}
                            className="block text-xs font-semibold text-[#18181B]"
                          >
                            Tên khoản thu
                          </label>
                          <input
                            id={`edit-cycle-title-${cycle.id}`}
                            type="text"
                            required
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="mt-1 min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs text-[#18181B]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-cycle-amount-${cycle.id}`}
                            className="block text-xs font-semibold text-[#18181B]"
                          >
                            Số tiền cần đóng (VND)
                          </label>
                          <input
                            id={`edit-cycle-amount-${cycle.id}`}
                            type="number"
                            required
                            min={1000}
                            step={1000}
                            value={editAmount}
                            onChange={(e) => setEditAmount(e.target.value)}
                            className="mt-1 min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 font-mono text-xs text-[#18181B] tabular-nums"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-cycle-due-${cycle.id}`}
                            className="block text-xs font-semibold text-[#18181B]"
                          >
                            Hạn thanh toán
                          </label>
                          <input
                            id={`edit-cycle-due-${cycle.id}`}
                            type="date"
                            required
                            value={editDueDate}
                            onChange={(e) => setEditDueDate(e.target.value)}
                            className="mt-1 min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs text-[#18181B]"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`edit-cycle-grace-${cycle.id}`}
                            className="block text-xs font-semibold text-[#18181B]"
                          >
                            Số ngày ân hạn
                          </label>
                          <input
                            id={`edit-cycle-grace-${cycle.id}`}
                            type="number"
                            min={0}
                            max={60}
                            value={editGraceDays}
                            onChange={(e) => setEditGraceDays(e.target.value)}
                            className="mt-1 min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 font-mono text-xs text-[#18181B] tabular-nums"
                          />
                        </div>
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={busyCycleId === cycle.id}
                          onClick={() => setEditingCycleId(null)}
                          className="min-h-[44px] sm:min-h-[40px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F2F0EA]"
                        >
                          Hủy
                        </button>
                        <button
                          type="submit"
                          disabled={busyCycleId === cycle.id}
                          className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
                        >
                          {busyCycleId === cycle.id && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          <span>Lưu</span>
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="mt-3 space-y-2 border-t border-[#E4E3DD] pt-3">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-[#52525B]">
                        Tiến độ xác nhận ({cycle.stats.approved}/{cycle.stats.total} HS)
                      </span>
                      <span className="font-semibold text-[#047857]">
                        {progress}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F2F0EA]">
                      <div
                        className="h-full rounded-full bg-[#047857]"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px] tabular-nums text-[#52525B]">
                      <span>Chưa đóng: {cycle.stats.unpaid}</span>
                      <span className="font-medium text-[#B45309]">
                        Chờ duyệt: {cycle.stats.pendingReview}
                      </span>
                      <span className="font-medium text-[#047857]">
                        Đã xác nhận: {cycle.stats.approved}
                      </span>
                      {cycle.stats.rejected > 0 && (
                        <span className="font-medium text-[#B91C1C]">
                          Bị từ chối: {cycle.stats.rejected}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {confirmDeleteCycle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-cycle-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (busyCycleId === null) setConfirmDeleteCycle(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E4E3DD] bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="delete-cycle-confirm-title"
              className="text-base font-bold text-[#18181B]"
            >
              Xác nhận xóa đợt thu học phí?
            </h3>
            <p className="mt-2 text-sm text-[#52525B]">
              Đợt thu{" "}
              <strong className="text-[#18181B]">
                {confirmDeleteCycle.title}
              </strong>{" "}
              ({confirmDeleteCycle.periodMonth}) và các hóa đơn chưa thanh toán thuộc đợt thu này sẽ bị xóa vĩnh viễn. Nếu đã có học sinh gửi minh chứng hoặc đã xác nhận thanh toán, hệ thống sẽ giữ lại để bảo toàn dữ liệu.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={busyCycleId !== null}
                onClick={() => setConfirmDeleteCycle(null)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyCycleId !== null}
                onClick={() => void handleDeleteCycle(confirmDeleteCycle)}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[38px]"
              >
                {busyCycleId === confirmDeleteCycle.id && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Xác nhận xóa</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
