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
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4E3DD] bg-white p-4">
        <div>
          <h2 className="text-base font-semibold text-[#18181B]">
            Tổng hợp chuyên cần tháng (đối chiếu học phí)
          </h2>
          <p className="mt-0.5 text-xs text-[#52525B]">
            <strong>Buổi đi học = Có mặt + Đi muộn + Học bù ca khác.</strong> Chỉ dùng để đối chiếu thu học phí theo tháng, không tự thay đổi trạng thái hóa đơn.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="monthly-summary-month"
            className="text-xs font-semibold text-[#18181B]"
          >
            Chọn tháng:
          </label>
          <input
            id="monthly-summary-month"
            type="month"
            value={month}
            onChange={(e) => onMonthChange(e.target.value)}
            className="min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono text-sm text-[#18181B]"
          />
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[#E4E3DD] bg-white py-12 text-sm text-[#52525B]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Đang tổng hợp chuyên cần tháng {month}...</span>
        </div>
      ) : !summary ? (
        <div className="rounded-xl border border-dashed border-[#E4E3DD] bg-white px-6 py-10 text-center text-sm text-[#52525B]">
          Chọn một lớp học để xem bảng tổng hợp chuyên cần theo tháng.
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#52525B] tabular-nums">
            <span>
              Tổng số buổi đã mở trong tháng{" "}
              <strong className="text-[#18181B]">{summary.month}</strong>:{" "}
              <strong className="font-mono text-[#18181B]">
                {summary.totalSessionsInMonth} buổi
              </strong>
            </span>
            {warningCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 font-semibold text-[#B91C1C]">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>{warningCount} học sinh vắng KP liên tiếp ≥ 2 buổi</span>
              </span>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#E4E3DD] bg-white">
            <table className="w-full min-w-[740px] text-left text-sm">
              <thead className="border-b border-[#E4E3DD] bg-[#F8F7F4] text-xs font-semibold text-[#52525B]">
                <tr>
                  <th className="px-4 py-3">Học sinh</th>
                  <th className="px-3 py-3 text-center text-[#1D4ED8]">
                    Buổi đi học
                  </th>
                  <th className="px-3 py-3 text-center">Có mặt</th>
                  <th className="px-3 py-3 text-center">Đi muộn</th>
                  <th className="px-3 py-3 text-center">Học bù</th>
                  <th className="px-3 py-3 text-center">Vắng CP</th>
                  <th className="px-3 py-3 text-center">Vắng KP</th>
                  <th className="px-4 py-3">Cảnh báo chuyên cần</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E3DD]">
                {summary.students.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-8 text-center text-sm text-[#52525B]"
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
                          : "hover:bg-[#F8F7F4]/60"
                      }
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#18181B]">
                          {row.student.fullName}
                        </div>
                        <div className="font-mono text-xs text-[#52525B] tabular-nums">
                          {row.student.phone ?? "—"}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-base font-bold text-[#1D4ED8] tabular-nums">
                        {row.attendedCount}/{summary.totalSessionsInMonth}
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-[#047857] tabular-nums">
                        {row.presentCount}
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-[#B45309] tabular-nums">
                        {row.lateCount}
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-[#1D4ED8] tabular-nums">
                        {row.makeupCount}
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-[#B45309] tabular-nums">
                        {row.excusedCount}
                      </td>
                      <td className="px-3 py-3 text-center font-mono font-semibold text-[#B91C1C] tabular-nums">
                        {row.absentCount}
                      </td>
                      <td className="px-4 py-3">
                        {row.hasConsecutiveAbsenceWarning ? (
                          <span className="inline-flex items-center gap-1 rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-xs font-semibold text-[#B91C1C]">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            <span>
                              Vắng KP liên tiếp {row.currentUnexcusedStreak} buổi
                            </span>
                          </span>
                        ) : (
                          <span className="text-xs text-[#52525B]">Ổn định</span>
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
