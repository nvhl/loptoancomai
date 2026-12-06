"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Award,
  ImageDown,
  MessageSquareText,
  TrendingUp,
} from "lucide-react";
import {
  BrandedScoreCardModal,
  type ScoreCardPayload,
} from "@/components/reports/BrandedScoreCardModal";
import {
  buildStudentProgressExamHref,
  getProgressChartLabelVisibility,
} from "@/app/(student)/student/_lib/portal-helpers";

export interface StudentProgressItemClientDto {
  attemptId: string;
  examId: string;
  examTitle: string;
  classGroupId?: string | null;
  classGroupName: string | null;
  status: string;
  autoScore: number | null;
  essayScore: number | null;
  totalScore: number | null;
  totalMaxScore: number;
  normalizedScore10: number | null;
  teacherComment: string | null;
  autoComment: string | null;
  submittedAt: string;
}

export interface StudentProgressReportClientDto {
  student: {
    id: string;
    fullName: string;
    schoolGrade: string | null;
  };
  brand: {
    brandName: string;
    teacherName: string;
    primaryColor: string;
  };
  summary: {
    attemptCount: number;
    averageScore10: number | null;
    highestScore10: number | null;
    trendDelta10: number | null;
  };
  attempts: StudentProgressItemClientDto[];
}

export function StudentProgressPanel({
  report,
}: {
  report: StudentProgressReportClientDto;
}) {
  const [selectedCard, setSelectedCard] = useState<ScoreCardPayload | null>(null);

  const chartPoints = report.attempts.filter(
    (a): a is StudentProgressItemClientDto & { normalizedScore10: number } =>
      a.normalizedScore10 !== null
  );

  // Build responsive SVG polyline coordinates (viewBox 560 x 180)
  const width = 560;
  const height = 180;
  const padX = 36;
  const padY = 20;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const svgCoords = chartPoints.map((pt, idx) => {
    const x =
      chartPoints.length === 1
        ? padX + innerW / 2
        : padX + (idx / (chartPoints.length - 1)) * innerW;
    const clamped = Math.max(0, Math.min(10, pt.normalizedScore10));
    const y = padY + innerH - (clamped / 10) * innerH;
    return { x, y, pt };
  });

  const polylinePoints = svgCoords
    .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");

  return (
    <section
      aria-labelledby="student-progress-heading"
      className="wdh-card overflow-hidden"
    >
      <div className="wdh-panel-head flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-[#1D4ED8]" />
          <h2
            id="student-progress-heading"
            className="text-base font-bold tracking-[-0.01em] text-[#0F172A]"
          >
            Biểu đồ Tiến bộ &amp; Nhận xét của Giáo viên
          </h2>
        </div>
        <span className="tabular-nums rounded-md border border-[#CBD5E1] bg-white px-2.5 py-0.5 text-xs font-semibold text-[#334155]">
          {report.summary.attemptCount} bài đã nộp
        </span>
      </div>

      {report.attempts.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <Award className="mx-auto h-8 w-8 text-[#475569]" />
          <p className="mt-2.5 text-sm font-semibold text-[#0F172A]">
            Chưa có bài kiểm tra nào được chấm điểm.
          </p>
          <p className="mt-1 text-xs text-[#475569]">
            Sau khi hoàn thành bài thi, biểu đồ điểm số và nhận xét của giáo viên sẽ hiển thị tại đây.
          </p>
        </div>
      ) : (
        <div>
          {/* Unified 3-metric KPI ribbon flush under panel header */}
          <div className="grid grid-cols-3 divide-x divide-[#E2E8F0] border-b border-[#E2E8F0] bg-[#F8FAFC]">
            <div className="px-4 py-3">
              <p className="text-xs font-medium text-[#475569]">Điểm TB (hệ 10)</p>
              <p className="mt-0.5 font-sans text-lg font-bold text-[#0F172A] tabular-nums sm:text-xl">
                {report.summary.averageScore10 ?? "—"}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-xs font-medium text-[#475569]">Cao nhất</p>
              <p className="mt-0.5 font-sans text-lg font-bold text-[#047857] tabular-nums sm:text-xl">
                {report.summary.highestScore10 ?? "—"}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-xs font-medium text-[#475569]">Xu hướng</p>
              <p
                className={`mt-0.5 font-sans text-lg font-bold tabular-nums sm:text-xl ${
                  (report.summary.trendDelta10 ?? 0) >= 0
                    ? "text-[#047857]"
                    : "text-[#B45309]"
                }`}
              >
                {report.summary.trendDelta10 === null
                  ? "—"
                  : `${report.summary.trendDelta10 >= 0 ? "+" : ""}${report.summary.trendDelta10}`}
              </p>
            </div>
          </div>

          {/* Responsive SVG Progress Line Chart */}
          {svgCoords.length > 0 && (
            <div className="border-b border-[#E2E8F0] bg-white px-5 py-4">
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className={svgCoords.length === 1 ? "h-36 w-full" : "h-44 w-full"}
                role="img"
                aria-label="Biểu đồ điểm số qua các bài kiểm tra"
              >
                {[0, 2.5, 5, 7.5, 10].map((tick) => {
                  const y = padY + innerH - (tick / 10) * innerH;
                  return (
                    <g key={tick}>
                      <line
                        x1={padX}
                        y1={y}
                        x2={width - padX}
                        y2={y}
                        stroke="#CBD5E1"
                        strokeDasharray="3 3"
                      />
                      <text
                        x={padX - 8}
                        y={y + 4}
                        textAnchor="end"
                        fontSize="10"
                        fill="#475569"
                      >
                        {tick}
                      </text>
                    </g>
                  );
                })}

                {svgCoords.length > 1 && (
                  <polyline
                    fill="none"
                    stroke={report.brand.primaryColor || "#1D4ED8"}
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={polylinePoints}
                  />
                )}

                {svgCoords.map((c, idx) => {
                  const visibility = getProgressChartLabelVisibility({
                    index: idx,
                    totalCount: svgCoords.length,
                  });
                  return (
                    <g key={c.pt.attemptId}>
                      <title>
                        {`#${idx + 1}: ${c.pt.examTitle} (${c.pt.normalizedScore10}/10)`}
                      </title>
                      <circle
                        cx={c.x}
                        cy={c.y}
                        r={svgCoords.length > 12 ? "4" : "5"}
                        fill="#FFFFFF"
                        stroke={report.brand.primaryColor || "#1D4ED8"}
                        strokeWidth="2.5"
                      />
                      {visibility.showScoreLabel && (
                        <text
                          x={c.x}
                          y={c.y - 10}
                          textAnchor="middle"
                          fontSize="10"
                          fontWeight="700"
                          fill="#0F172A"
                        >
                          {c.pt.normalizedScore10}
                        </text>
                      )}
                      {visibility.showIndexLabel && (
                        <text
                          x={c.x}
                          y={height - 4}
                          textAnchor="middle"
                          fontSize="9"
                          fill="#475569"
                        >
                          #{idx + 1}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
              {svgCoords.length === 1 && (
                <p className="mt-1 text-center text-xs text-[#475569]">
                  Làm thêm bài kiểm tra để theo dõi đường xu hướng điểm số
                </p>
              )}
            </div>
          )}

          {/* Exam history & Teacher comments (flat rows, no nested outer box) */}
          <div className="divide-y divide-[#E2E8F0]">
            {[...report.attempts].reverse().map((attempt) => {
              const scoreVal = attempt.totalScore ?? attempt.autoScore;
              const examHref = buildStudentProgressExamHref({
                examId: attempt.examId,
                attemptId: attempt.attemptId,
                classGroupId: attempt.classGroupId,
              });
              const dateLabel = new Intl.DateTimeFormat("vi-VN", {
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
                timeZone: "Asia/Ho_Chi_Minh",
              }).format(new Date(attempt.submittedAt));

              return (
                <div
                  key={attempt.attemptId}
                  className="flex flex-col gap-3 px-5 py-4 hover:bg-[#F8FAFC]/80 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="max-w-full text-sm font-semibold text-[#0F172A]">
                        <Link
                          href={examHref}
                          className="inline-flex min-h-[44px] max-w-full items-center underline-offset-2 transition-colors hover:text-[#1D4ED8] hover:underline sm:min-h-0"
                        >
                          {attempt.examTitle}
                        </Link>
                      </h3>
                      <span className="text-xs text-[#475569] tabular-nums">
                        · {dateLabel}
                      </span>
                    </div>
                    {attempt.teacherComment && (
                      <div className="flex items-start gap-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/65 px-3 py-2 text-xs text-[#0F172A]">
                        <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" />
                        <p className="whitespace-pre-line">
                          <span className="font-semibold text-[#1D4ED8]">
                            Lời phê giáo viên:{" "}
                          </span>
                          {attempt.teacherComment}
                        </p>
                      </div>
                    )}
                    {attempt.autoComment && (
                      <div className="flex items-start gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-[#475569]">
                        <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#475569]" />
                        <p className="whitespace-pre-line">
                          <span className="font-semibold text-[#0F172A]">
                            Hệ thống nhận xét:{" "}
                          </span>
                          {attempt.autoComment}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                    <div className="mr-1 text-right">
                      <span className="text-lg font-bold text-[#1D4ED8] tabular-nums">
                        {scoreVal !== null ? scoreVal : "—"}
                      </span>
                      <span className="text-xs text-[#475569] tabular-nums">
                        /{attempt.totalMaxScore}
                      </span>
                    </div>
                    <Link
                      href={examHref}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#93C5FD] bg-[#EFF6FF] px-3 text-xs font-semibold text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE] sm:min-h-[34px]"
                    >
                      <span>Xem bài</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedCard({
                          brandName: report.brand.brandName,
                          teacherName: report.brand.teacherName,
                          primaryColor: report.brand.primaryColor,
                          studentName: report.student.fullName,
                          classGroupName: attempt.classGroupName,
                          examTitle: attempt.examTitle,
                          totalScore: attempt.totalScore,
                          autoScore: attempt.autoScore,
                          essayScore: attempt.essayScore,
                          totalMaxScore: attempt.totalMaxScore,
                          teacherComment: attempt.teacherComment,
                          autoComment: attempt.autoComment,
                          submittedAt: attempt.submittedAt,
                        })
                      }
                      className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] sm:min-h-[34px]"
                    >
                      <ImageDown className="h-3.5 w-3.5 text-[#1D4ED8]" />
                      Phiếu điểm
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <BrandedScoreCardModal
        payload={selectedCard}
        onClose={() => setSelectedCard(null)}
      />
    </section>
  );
}
