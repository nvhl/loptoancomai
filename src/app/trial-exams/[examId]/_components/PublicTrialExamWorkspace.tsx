"use client";

import { useState, useRef } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  Send,
  Unlock,
  XCircle,
  Youtube,
} from "lucide-react";
import type {
  ExamAnswerKey,
  ExamQuestionsSchema,
  StudentAnswersPayload,
} from "@/modules/exams/schema";
import type { ObjectiveGradingItemResult } from "@/modules/exams/grading";

type MultipleChoiceOption = "A" | "B" | "C" | "D";
type TrueFalseQuadNullable = [
  boolean | null,
  boolean | null,
  boolean | null,
  boolean | null,
];

interface PublicTrialExamProps {
  exam: {
    id: string;
    title: string;
    durationMinutes: number;
    totalMaxScore: number;
    examPdfUrl: string | null;
    questionsSchema: ExamQuestionsSchema;
    questionCount: number;
    hasSolutionMaterials: boolean;
  };
  brand: {
    brandName: string;
    teacherName: string;
    primaryColor: string;
    zaloPhone: string | null;
  };
}

interface SubmissionResultState {
  submissionId: string;
  locked: boolean;
  autoScore: number;
  maxAutoScore: number;
  totalMaxScore: number;
  part1Score: number;
  part2Score: number;
  part3Score: number;
  itemResults: ObjectiveGradingItemResult[];
  hasSolutionMaterials?: boolean;
  answerKey?: ExamAnswerKey;
  solutionPdfUrl?: string | null;
  solutionYoutubeEmbedUrl?: string | null;
}

const MCQ_OPTIONS: MultipleChoiceOption[] = ["A", "B", "C", "D"];
const TF_LABELS = ["a", "b", "c", "d"] as const;

export function PublicTrialExamWorkspace({ exam, brand }: PublicTrialExamProps) {
  const [mobilePane, setMobilePane] = useState<"pdf" | "sheet">("pdf");
  const [part1, setPart1] = useState<Record<string, MultipleChoiceOption | null>>({});
  const [part2, setPart2] = useState<Record<string, TrueFalseQuadNullable>>({});
  const [part3, setPart3] = useState<Record<string, string | null>>({});

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [result, setResult] = useState<SubmissionResultState | null>(null);

  // Lead unlock form
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [schoolGrade, setSchoolGrade] = useState("");
  const [consentAccepted, setConsentAccepted] = useState(true);
  const [honeypot, setHoneypot] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  function setPart2Item(qNum: number, subIndex: number, value: boolean) {
    const key = String(qNum);
    setPart2((prev) => {
      const current: TrueFalseQuadNullable = prev[key]
        ? [...prev[key]] as TrueFalseQuadNullable
        : [null, null, null, null];
      current[subIndex] = current[subIndex] === value ? null : value;
      return { ...prev, [key]: current };
    });
  }

  async function handleSubmitTrial() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const payload: StudentAnswersPayload = { part1, part2, part3 };
      const res = await fetch(`/api/public/trial-exams/${exam.id}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: payload, website: honeypot }),
      });
      const body = (await res.json()) as {
        accessToken?: string;
        result?: SubmissionResultState;
        error?: string;
      };
      if (!res.ok || !body.result || !body.accessToken) {
        throw new Error(body.error ?? "Không thể chấm điểm bài thi thử.");
      }
      setAccessToken(body.accessToken);
      setResult(body.result);
      setMobilePane("sheet");
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Nộp bài thất bại, vui lòng thử lại."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleUnlockSolution(e: React.FormEvent) {
    e.preventDefault();
    if (!result || !accessToken || unlocking) return;

    setUnlocking(true);
    setUnlockError(null);
    try {
      const res = await fetch(
        `/api/public/trial-submissions/${result.submissionId}/unlock`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accessToken,
            fullName: fullName.trim(),
            phone: phone.trim(),
            schoolGrade: schoolGrade.trim() || null,
            consentAccepted,
            website: honeypot,
          }),
        }
      );
      const body = (await res.json()) as {
        result?: SubmissionResultState;
        error?: string;
      };
      if (!res.ok || !body.result) {
        throw new Error(body.error ?? "Không thể mở khóa đáp án chi tiết.");
      }
      setResult(body.result);
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : "Đăng ký mở khóa thất bại."
      );
    } finally {
      setUnlocking(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#18181B]">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[#E4E3DD] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]"
            >
              <ArrowLeft className="h-4 w-4" />
              Trang chủ
            </Link>
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-[#52525B]">
                {brand.brandName} · Thi thử miễn phí
              </p>
              <h1 className="truncate text-sm font-bold sm:text-base">
                {exam.title}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs font-medium text-[#52525B]">
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#F2F0EA] px-2.5 py-1 tabular-nums">
              <Clock className="h-3.5 w-3.5" />
              {exam.durationMinutes} phút
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#F2F0EA] px-2.5 py-1 tabular-nums">
              {exam.questionCount} câu
            </span>
          </div>
        </div>

        {/* Mobile pane switcher */}
        <div className="grid grid-cols-2 border-t border-[#E4E3DD] bg-[#F8F7F4] lg:hidden">
          <button
            type="button"
            onClick={() => setMobilePane("pdf")}
            className={`min-h-[44px] text-sm font-semibold ${
              mobilePane === "pdf"
                ? "border-b-2 border-[#1D4ED8] bg-white text-[#1D4ED8]"
                : "text-[#52525B]"
            }`}
          >
            Đề bài PDF
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("sheet")}
            className={`min-h-[44px] text-sm font-semibold ${
              mobilePane === "sheet"
                ? "border-b-2 border-[#1D4ED8] bg-white text-[#1D4ED8]"
                : "text-[#52525B]"
            }`}
          >
            {result ? "Kết quả & Đáp án" : "Phiếu trả lời"}
          </button>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 p-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:p-6">
        {/* Left: Exam PDF */}
        <section
          className={`${
            mobilePane === "pdf" ? "block" : "hidden lg:block"
          } overflow-hidden rounded-2xl border border-[#E4E3DD] bg-white`}
        >
          <div className="flex items-center justify-between border-b border-[#E4E3DD] px-4 py-3">
            <span className="flex items-center gap-2 text-sm font-semibold">
              <FileText className="h-4 w-4 text-[#1D4ED8]" />
              Đề thi thử (PDF)
            </span>
            {exam.examPdfUrl && (
              <a
                href={exam.examPdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline"
              >
                Mở tab mới <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
          {exam.examPdfUrl ? (
            <iframe
              src={exam.examPdfUrl}
              title={`Đề thi ${exam.title}`}
              className="h-[72vh] w-full bg-[#F2F0EA] lg:h-[calc(100vh-170px)]"
            />
          ) : (
            <div className="flex h-64 items-center justify-center p-6 text-sm text-[#52525B]">
              Đề thi chưa có tệp PDF đính kèm.
            </div>
          )}
        </section>

        {/* Right: Answer Sheet OR Graded Result */}
        <section
          className={`${
            mobilePane === "sheet" ? "block" : "hidden lg:block"
          } space-y-5`}
        >
          {!result ? (
            <div className="space-y-5 rounded-2xl border border-[#E4E3DD] bg-white p-5">
              <div>
                <h2 className="text-base font-bold text-[#18181B]">
                  Phiếu trả lời trắc nghiệm (GDPT 2018)
                </h2>
                <p className="mt-1 text-xs text-[#52525B]">
                  Chấm điểm ngay lập tức không cần tạo tài khoản trước.
                </p>
              </div>

              {/* Hidden anti-spam honeypot */}
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
                className="hidden"
                aria-hidden="true"
              />

              {/* Part 1 */}
              {exam.questionsSchema.part1.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#52525B]">
                    Phần I · Trắc nghiệm 4 lựa chọn
                  </h3>
                  <div className="space-y-2">
                    {exam.questionsSchema.part1.map((q) => {
                      const key = String(q.questionNumber);
                      const chosen = part1[key] ?? null;
                      return (
                        <div
                          key={key}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 py-2"
                        >
                          <span className="text-sm font-semibold tabular-nums">
                            Câu {q.questionNumber}
                          </span>
                          <div className="flex gap-1.5">
                            {MCQ_OPTIONS.map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() =>
                                  setPart1((prev) => ({
                                    ...prev,
                                    [key]: prev[key] === opt ? null : opt,
                                  }))
                                }
                                className={`h-10 w-10 rounded-lg border text-sm font-semibold transition ${
                                  chosen === opt
                                    ? "border-[#1D4ED8] bg-[#1D4ED8] text-white"
                                    : "border-[#E4E3DD] bg-white text-[#18181B] hover:bg-[#F2F0EA]"
                                }`}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Part 2 */}
              {exam.questionsSchema.part2.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#52525B]">
                    Phần II · Đúng / Sai (4 ý a, b, c, d)
                  </h3>
                  <div className="space-y-2.5">
                    {exam.questionsSchema.part2.map((q) => {
                      const key = String(q.questionNumber);
                      const quad = part2[key] ?? [null, null, null, null];
                      return (
                        <div
                          key={key}
                          className="rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3"
                        >
                          <p className="mb-2 text-sm font-semibold tabular-nums">
                            Câu {q.questionNumber}
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            {TF_LABELS.map((lbl, idx) => (
                              <div
                                key={lbl}
                                className="flex items-center justify-between rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5"
                              >
                                <span className="text-xs font-bold uppercase">
                                  {lbl})
                                </span>
                                <div className="flex gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPart2Item(q.questionNumber, idx, true)
                                    }
                                    className={`h-8 rounded-md px-2.5 text-xs font-semibold ${
                                      quad[idx] === true
                                        ? "bg-[#047857] text-white"
                                        : "bg-[#F8F7F4] text-[#52525B]"
                                    }`}
                                  >
                                    Đ
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPart2Item(q.questionNumber, idx, false)
                                    }
                                    className={`h-8 rounded-md px-2.5 text-xs font-semibold ${
                                      quad[idx] === false
                                        ? "bg-[#B91C1C] text-white"
                                        : "bg-[#F8F7F4] text-[#52525B]"
                                    }`}
                                  >
                                    S
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Part 3 */}
              {exam.questionsSchema.part3.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#52525B]">
                    Phần III · Trả lời ngắn
                  </h3>
                  <div className="space-y-2">
                    {exam.questionsSchema.part3.map((q) => {
                      const key = String(q.questionNumber);
                      return (
                        <div
                          key={key}
                          className="flex items-center gap-3 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 py-2"
                        >
                          <span className="w-16 shrink-0 text-sm font-semibold tabular-nums">
                            Câu {q.questionNumber}
                          </span>
                          <input
                            type="text"
                            value={part3[key] ?? ""}
                            onChange={(e) =>
                              setPart3((prev) => ({
                                ...prev,
                                [key]: e.target.value,
                              }))
                            }
                            placeholder="Nhập đáp số (VD: 12.5)"
                            maxLength={80}
                            className="min-h-[40px] flex-1 rounded-lg border border-[#E4E3DD] bg-white px-3 text-sm tabular-nums focus:border-[#1D4ED8] focus:outline-none"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {submitError && (
                <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#B91C1C]">
                  {submitError}
                </div>
              )}

              <button
                type="button"
                onClick={handleSubmitTrial}
                disabled={submitting}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 text-sm font-semibold text-white shadow-sm hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Nộp bài &amp; Xem điểm ngay
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Score Summary Card */}
              <div className="rounded-2xl border border-[#E4E3DD] bg-white p-5">
                <p className="text-xs font-semibold uppercase tracking-wide text-[#52525B]">
                  Kết quả chấm tự động
                </p>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-4xl font-extrabold text-[#1D4ED8] tabular-nums">
                    {result.autoScore}
                  </span>
                  <span className="text-base font-semibold text-[#52525B] tabular-nums">
                    / {result.maxAutoScore} điểm trắc nghiệm
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium text-[#52525B] tabular-nums">
                  <span className="rounded-lg bg-[#F2F0EA] px-2.5 py-1">
                    Phần I: {result.part1Score}đ
                  </span>
                  <span className="rounded-lg bg-[#F2F0EA] px-2.5 py-1">
                    Phần II: {result.part2Score}đ
                  </span>
                  <span className="rounded-lg bg-[#F2F0EA] px-2.5 py-1">
                    Phần III: {result.part3Score}đ
                  </span>
                </div>

                {/* Per-question right/wrong */}
                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {result.itemResults.map((item) => (
                    <div
                      key={`${item.part}-${item.questionNumber}`}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold ${
                        item.isCorrect
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                          : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                      }`}
                    >
                      <span className="tabular-nums">
                        P{item.part}·C{item.questionNumber}
                      </span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        {item.isCorrect ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {item.score}/{item.maxScore}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* LOCKED Solution Gate OR UNLOCKED Answer Key & Solutions */}
              {result.locked ? (
                <form
                  onSubmit={handleUnlockSolution}
                  className="space-y-4 rounded-2xl border-2 border-[#1D4ED8]/30 bg-white p-5 shadow-sm"
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#1D4ED8]">
                      <Lock className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#18181B]">
                        Mở khóa Đáp án chi tiết &amp; Video chữa bài
                      </h3>
                      <p className="mt-1 text-xs text-[#52525B]">
                        Để lại thông tin ngắn để xem ngay đáp án từng câu, file lời giải PDF và video chữa đề của {brand.teacherName}.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label className="text-xs font-medium text-[#52525B]">
                        Họ và tên học sinh *
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="VD: Nguyễn Minh Anh"
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="text-xs font-medium text-[#52525B]">
                          Số điện thoại (Zalo) *
                        </label>
                        <input
                          type="tel"
                          required
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="0912345678"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm tabular-nums focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-medium text-[#52525B]">
                          Khối / Lớp hiện tại
                        </label>
                        <input
                          type="text"
                          value={schoolGrade}
                          onChange={(e) => setSchoolGrade(e.target.value)}
                          placeholder="VD: Lớp 9"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                        />
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3 text-xs text-[#52525B]">
                      <input
                        type="checkbox"
                        checked={consentAccepted}
                        onChange={(e) => setConsentAccepted(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[#1D4ED8]"
                      />
                      <span>
                        Em / phụ huynh đồng ý cung cấp số điện thoại để {brand.teacherName} gửi tài liệu và tư vấn lộ trình học phù hợp.
                      </span>
                    </label>
                  </div>

                  {unlockError && (
                    <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]">
                      {unlockError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={unlocking}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] px-5 text-sm font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"
                  >
                    {unlocking ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Unlock className="h-4 w-4" />
                    )}
                    Mở khóa đáp án &amp; lời giải ngay
                  </button>
                </form>
              ) : (
                <div className="space-y-4 rounded-2xl border border-[#A7F3D0] bg-white p-5">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#047857]">
                    <Unlock className="h-4 w-4" />
                    Đã mở khóa Đáp án chi tiết &amp; Lời giải
                  </div>

                  {/* Answer key table */}
                  {result.answerKey && (
                    <div className="space-y-3 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-4 text-xs">
                      {Object.keys(result.answerKey.part1).length > 0 && (
                        <div>
                          <p className="font-bold text-[#18181B]">Đáp án Phần I:</p>
                          <div className="mt-1.5 flex flex-wrap gap-2 tabular-nums">
                            {Object.entries(result.answerKey.part1).map(([q, ans]) => (
                              <span
                                key={q}
                                className="rounded-md border border-[#E4E3DD] bg-white px-2 py-1 font-semibold"
                              >
                                Câu {q}: {ans}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {Object.keys(result.answerKey.part2).length > 0 && (
                        <div>
                          <p className="font-bold text-[#18181B]">Đáp án Phần II:</p>
                          <div className="mt-1.5 space-y-1 tabular-nums">
                            {Object.entries(result.answerKey.part2).map(([q, quad]) => (
                              <div key={q}>
                                <strong>Câu {q}:</strong>{" "}
                                {quad.map((v, i) => `${TF_LABELS[i]}-${v ? "Đ" : "S"}`).join(" · ")}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {Object.keys(result.answerKey.part3).length > 0 && (
                        <div>
                          <p className="font-bold text-[#18181B]">Đáp án Phần III:</p>
                          <div className="mt-1.5 flex flex-wrap gap-2 tabular-nums">
                            {Object.entries(result.answerKey.part3).map(([q, vals]) => (
                              <span
                                key={q}
                                className="rounded-md border border-[#E4E3DD] bg-white px-2 py-1 font-semibold"
                              >
                                Câu {q}: {vals.join(" / ")}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {result.solutionPdfUrl && (
                    <a
                      href={result.solutionPdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF]"
                    >
                      <FileText className="h-4 w-4" />
                      Xem / Tải file Lời giải chi tiết (PDF)
                    </a>
                  )}

                  {result.solutionYoutubeEmbedUrl && (
                    <div className="space-y-2">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
                        <Youtube className="h-4 w-4 text-[#B91C1C]" />
                        Video chữa đề chi tiết
                      </p>
                      <div className="aspect-video overflow-hidden rounded-xl border border-[#E4E3DD]">
                        <iframe
                          src={result.solutionYoutubeEmbedUrl}
                          title="Video chữa đề"
                          className="h-full w-full"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
