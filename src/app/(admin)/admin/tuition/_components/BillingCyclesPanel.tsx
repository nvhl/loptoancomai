"use client";

import { useMemo, useState } from "react";
import { BillingMode } from "@prisma/client";
import { ArrowRight, CalendarPlus, Loader2 } from "lucide-react";
import {
  type BillingCycleDto,
  type TuitionClassOptionDto,
  extractApiError,
  formatShortViDate,
  formatVnd,
} from "./types";

interface BillingCyclesPanelProps {
  classGroups: TuitionClassOptionDto[];
  billingCycles: BillingCycleDto[];
  onRefresh: () => Promise<void>;
  onSelectCycleToReview: (classGroupId: string, billingCycleId: string) => void;
}

function getDefaultPeriodMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function buildDefaultTitle(periodMonth: string): string {
  const [y, m] = periodMonth.split("-");
  if (!y || !m) return "Học phí tháng mới";
  return `Học phí Tháng ${Number.parseInt(m, 10)}/${y}`;
}

function getDefaultDueDate(periodMonth: string): string {
  const [y, m] = periodMonth.split("-");
  if (!y || !m) return new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  return `${y}-${m}-10`;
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

  const initialPeriod = getDefaultPeriodMonth();
  const [classGroupId, setClassGroupId] = useState(monthlyClasses[0]?.id ?? "");
  const [periodMonth, setPeriodMonth] = useState(initialPeriod);
  const [title, setTitle] = useState(buildDefaultTitle(initialPeriod));
  const [amount, setAmount] = useState(
    String(monthlyClasses[0]?.tuitionAmount || 600000)
  );
  const [dueDate, setDueDate] = useState(getDefaultDueDate(initialPeriod));
  const [graceDays, setGraceDays] = useState("5");

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  function handleClassChange(nextClassId: string) {
    setClassGroupId(nextClassId);
    const matched = monthlyClasses.find((c) => c.id === nextClassId);
    if (matched && matched.tuitionAmount > 0) {
      setAmount(String(matched.tuitionAmount));
    }
  }

  function handlePeriodChange(nextPeriod: string) {
    setPeriodMonth(nextPeriod);
    setTitle(buildDefaultTitle(nextPeriod));
    setDueDate(getDefaultDueDate(nextPeriod));
  }

  async function handleCreateCycle(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!classGroupId) {
      setErrorMessage("Vui lòng chọn lớp học theo tháng.");
      return;
    }

    setErrorMessage(null);
    setFeedbackMessage(null);
    setSubmitting(true);

    try {
      const parsedAmount = Number.parseInt(amount, 10);
      const parsedGrace = Number.parseInt(graceDays, 10);
      const dueIso = new Date(`${dueDate}T23:59:59+07:00`).toISOString();

      const res = await fetch(
        `/api/admin/class-groups/${classGroupId}/billing-cycles`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: title.trim(),
            amount: parsedAmount,
            dueDate: dueIso,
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
                onChange={(e) => setTitle(e.target.value)}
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
                step={10000}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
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
    </div>
  );
}
