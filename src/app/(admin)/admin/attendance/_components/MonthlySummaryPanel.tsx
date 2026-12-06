"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import type { ClassMonthlySummaryDto } from "./types";

interface MonthlySummaryPanelProps {
  month: string;
  onMonthChange: (nextMonth: string) => void;
  summary: ClassMonthlySummaryDto | null;
  loading: boolean;
}

export function MonthlySummaryPanel({
  month,
  onMonthChange,
  summary,
  loading,
}: MonthlySummaryPanelProps) {
  const warningCount =
    summary?.students.filter((s) => s.hasConsecutiveAbsenceWarning).length ?? 0;

  return (
    <div className="space-y-4">
      <div className="wdh-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-[#0F172A]">
            Tổng hợp chuyên cần tháng (đối chiếu học phí)
          </h2>
          <p className="mt-0.5 text-xs text-[#475569]">
            <strong>Buổi đi học = Có mặt + Đi muộn + Học bù ca khác.</strong> Chỉ dùng để đối chiếu thu học phí theo tháng, không tự thay đổi trạng thái hóa đơn.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <label
            htmlFor="monthly-summary-month"
            className="text-xs font-semibold text-[#334155]"
          >
            Chọn tháng:
          </label>
          <input
            id="monthly-summary-month"
            type="month"
            value={month}
            onChange={(e) => onMonthChange(e.target.value)}
            className="wdh-input min-h-[44px] px-3 py-2 font-sans text-sm tabular-nums sm:min-h-[40px]"
          />
        </div>
      </div>

      {loading ? (
        <div className="wdh-card flex items-center justify-center gap-2 py-12 text-sm text-[#475569]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1D4ED8]" />
          <span>Đang tổng hợp chuyên cần tháng {month}...</span>
        </div>
      ) : !summary ? (
        <div className="wdh-card border-dashed px-6 py-10 text-center text-sm text-[#475569]">
          Chọn một lớp học để xem bảng tổng hợp chuyên cần theo tháng.
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 font-sans text-xs tabular-nums text-[#475569]">
            <span>
              Tổng số buổi đã mở trong tháng{" "}
              <strong className="text-[#0F172A]">{summary.month}</strong>:{" "}
              <strong className="font-sans tabular-nums text-[#0F172A]">
                {summary.totalSessionsInMonth} buổi
              </strong>
            </span>
            {warningCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 font-semibold text-[#B91C1C]">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>{warningCount} học sinh vắng KP liên tiếp ≥ 2 buổi</span>
              </span>
            )}
          </div>

          {/* Mobile Card List (< sm) */}
          <div className="space-y-2.5 sm:hidden">
            {summary.students.length === 0 ? (
              <div className="wdh-card px-4 py-8 text-center text-sm text-[#475569]">
                Chưa có học sinh đang học trong lớp này.
              </div>
            ) : (
              summary.students.map((row) => (
                <article
                  key={`mobile-${row.student.id}`}
                  className={`wdh-card space-y-2.5 p-3.5 ${
                    row.hasConsecutiveAbsenceWarning
                      ? "border-[#FECACA] bg-[#FEF2F2]/40"
                      : ""
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#0F172A]">
                        {row.student.fullName}
                      </p>
                      <p className="font-sans text-xs text-[#475569] tabular-nums">
                        {row.student.phone ?? "—"}
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-xs text-[#475569]">Buổi đi học</span>
                      <p className="font-sans text-base font-bold text-[#1D4ED8] tabular-nums">
                        {row.attendedCount}/{summary.totalSessionsInMonth}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2 text-center font-sans text-xs tabular-nums">
                    <div>
                      <div className="text-[#475569]">Có mặt</div>
                      <div
                        className={
                          row.presentCount > 0
                            ? "font-semibold text-[#047857]"
                            : "font-normal text-[#64748B]"
                        }
                      >
                        {row.presentCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#475569]">Muộn</div>
                      <div
                        className={
                          row.lateCount > 0
                            ? "font-semibold text-[#B45309]"
                            : "font-normal text-[#64748B]"
                        }
                      >
                        {row.lateCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#475569]">Học bù</div>
                      <div
                        className={
                          row.makeupCount > 0
                            ? "font-semibold text-[#1D4ED8]"
                            : "font-normal text-[#64748B]"
                        }
                      >
                        {row.makeupCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#475569]">CP</div>
                      <div
                        className={
                          row.excusedCount > 0
                            ? "font-semibold text-[#6D28D9]"
                            : "font-normal text-[#64748B]"
                        }
                      >
                        {row.excusedCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#475569]">KP</div>
                      <div
                        className={
                          row.absentCount > 0
                            ? "font-semibold text-[#B91C1C]"
                            : "font-normal text-[#64748B]"
                        }
                      >
                        {row.absentCount}
                      </div>
                    </div>
                  </div>

                  {row.hasConsecutiveAbsenceWarning && (
                    <div>
                      <span className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-xs font-semibold text-[#B91C1C]">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>
                          Vắng KP liên tiếp {row.currentUnexcusedStreak} buổi
                        </span>
                      </span>
                    </div>
                  )}
                </article>
              ))
            )}
          </div>

          {/* Desktop Table (>= sm) */}
          <div className="wdh-card hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3">Học sinh</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center text-[#1D4ED8]">
                    Buổi đi học
                  </th>
                  <th className="whitespace-nowrap px-3 py-3 text-center">Có mặt</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center">Đi muộn</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center">Học bù</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center">Vắng CP</th>
                  <th className="whitespace-nowrap px-3 py-3 text-center">Vắng KP</th>
                  <th className="whitespace-nowrap px-4 py-3">Cảnh báo chuyên cần</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {summary.students.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-8 text-center text-sm text-[#475569]"
                    >
                      Chưa có học sinh đang học trong lớp này.
                    </td>
                  </tr>
                ) : (
                  summary.students.map((row) => (
                    <tr
                      key={row.student.id}
                      className={
                        row.hasConsecutiveAbsenceWarning
                          ? "bg-[#FEF2F2]/50"
                          : "hover:bg-[#F8FAFC]"
                      }
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0F172A]">
                          {row.student.fullName}
                        </div>
                        <div className="font-sans text-xs text-[#475569] tabular-nums">
                          {row.student.phone ?? "—"}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-center font-sans text-base font-bold text-[#1D4ED8] tabular-nums">
                        {row.attendedCount}/{summary.totalSessionsInMonth}
                      </td>
                      <td
                        className={`px-3 py-3 text-center font-sans tabular-nums ${
                          row.presentCount > 0
                            ? "font-semibold text-[#047857]"
                            : "font-normal text-[#64748B]"
                        }`}
                      >
                        {row.presentCount}
                      </td>
                      <td
                        className={`px-3 py-3 text-center font-sans tabular-nums ${
                          row.lateCount > 0
                            ? "font-semibold text-[#B45309]"
                            : "font-normal text-[#64748B]"
                        }`}
                      >
                        {row.lateCount}
                      </td>
                      <td
                        className={`px-3 py-3 text-center font-sans tabular-nums ${
                          row.makeupCount > 0
                            ? "font-semibold text-[#1D4ED8]"
                            : "font-normal text-[#64748B]"
                        }`}
                      >
                        {row.makeupCount}
                      </td>
                      <td
                        className={`px-3 py-3 text-center font-sans tabular-nums ${
                          row.excusedCount > 0
                            ? "font-semibold text-[#6D28D9]"
                            : "font-normal text-[#64748B]"
                        }`}
                      >
                        {row.excusedCount}
                      </td>
                      <td
                        className={`px-3 py-3 text-center font-sans tabular-nums ${
                          row.absentCount > 0
                            ? "font-semibold text-[#B91C1C]"
                            : "font-normal text-[#64748B]"
                        }`}
                      >
                        {row.absentCount}
                      </td>
                      <td className="px-4 py-3">
                        {row.hasConsecutiveAbsenceWarning ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-xs font-semibold text-[#B91C1C]">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            <span>
                              Vắng KP liên tiếp {row.currentUnexcusedStreak} buổi
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569]">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" aria-hidden="true" />
                            <span>Ổn định</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
