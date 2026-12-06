"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, ClipboardPaste, X } from "lucide-react";
import {
  parsePart1AnswerText,
  parsePart2AnswerText,
  parsePart3AnswerText,
} from "@/modules/exams/parser";
import type {
  ExamAnswerKey,
  ExamQuestionsSchema,
  Part1Choice,
  TrueFalseQuad,
} from "@/modules/exams/schema";

interface RegexAnswerPasteModalProps {
  open: boolean;
  onClose: () => void;
  currentSchema: ExamQuestionsSchema;
  currentAnswerKey: ExamAnswerKey;
  onApply: (
    nextSchema: ExamQuestionsSchema,
    nextAnswerKey: ExamAnswerKey,
    summaryText: string
  ) => void;
}

function formatQuadPreview(quad: TrueFalseQuad): string {
  return quad.map((v) => (v ? "Đ" : "S")).join("-");
}

export function RegexAnswerPasteModal({
  open,
  onClose,
  currentSchema,
  currentAnswerKey,
  onApply,
}: RegexAnswerPasteModalProps) {
  const [part1Text, setPart1Text] = useState("");
  const [part2Text, setPart2Text] = useState("");
  const [part3Text, setPart3Text] = useState("");

  const [part1DefaultScore, setPart1DefaultScore] = useState("0.25");
  const [part2DefaultScore, setPart2DefaultScore] = useState("1");
  const [part3DefaultScore, setPart3DefaultScore] = useState("0.5");
  const [replaceExistingParts, setReplaceExistingParts] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    setSubmitError(null);
    if (!open) {
      setPart1Text("");
      setPart2Text("");
      setPart3Text("");
      setPart1DefaultScore("0.25");
      setPart2DefaultScore("1");
      setPart3DefaultScore("0.5");
      setReplaceExistingParts(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const preview = useMemo(() => {
    const errors: string[] = [];
    let part1Parsed: Record<string, Part1Choice> | null = null;
    let part2Parsed: Record<string, TrueFalseQuad> | null = null;
    let part3Parsed: Record<string, string[]> | null = null;

    if (part1Text.trim()) {
      try {
        part1Parsed = parsePart1AnswerText(part1Text);
      } catch (err) {
        errors.push(
          err instanceof Error
            ? err.message
            : "Không thể phân tích đáp án Phần I."
        );
      }
    }

    if (part2Text.trim()) {
      try {
        part2Parsed = parsePart2AnswerText(part2Text);
      } catch (err) {
        errors.push(
          err instanceof Error
            ? err.message
            : "Không thể phân tích đáp án Phần II."
        );
      }
    }

    if (part3Text.trim()) {
      try {
        part3Parsed = parsePart3AnswerText(part3Text);
      } catch (err) {
        errors.push(
          err instanceof Error
            ? err.message
            : "Không thể phân tích đáp án Phần III."
        );
      }
    }

    return { part1Parsed, part2Parsed, part3Parsed, errors };
  }, [part1Text, part2Text, part3Text]);

  if (!open) {
    return null;
  }

  function mergePartQuestions<T extends { questionNumber: number; maxScore: number }>(
    existing: T[],
    parsedKeys: string[],
    defaultScore: number,
    replaceAll: boolean
  ): Array<{ questionNumber: number; maxScore: number }> {
    const scoreByNumber = new Map<number, number>();
    if (!replaceAll) {
      for (const q of existing) {
        scoreByNumber.set(q.questionNumber, q.maxScore);
      }
    }
    for (const rawKey of parsedKeys) {
      const qNum = Number(rawKey);
      if (!scoreByNumber.has(qNum)) {
        scoreByNumber.set(qNum, defaultScore);
      }
    }
    return Array.from(scoreByNumber.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([questionNumber, maxScore]) => ({ questionNumber, maxScore }));
  }

  function handleApply() {
    setSubmitError(null);

    const hasAnyInput =
      part1Text.trim() !== "" ||
      part2Text.trim() !== "" ||
      part3Text.trim() !== "";
    if (!hasAnyInput) {
      setSubmitError(
        "Vui lòng dán ít nhất một phần đáp án (Phần I, Phần II hoặc Phần III) trước khi áp dụng."
      );
      return;
    }

    if (preview.errors.length > 0) {
      setSubmitError(preview.errors[0]);
      return;
    }

    const p1Score = Number(part1DefaultScore);
    const p2Score = Number(part2DefaultScore);
    const p3Score = Number(part3DefaultScore);
    if (
      (preview.part1Parsed && (!Number.isFinite(p1Score) || p1Score <= 0 || p1Score > 100)) ||
      (preview.part2Parsed && (!Number.isFinite(p2Score) || p2Score <= 0 || p2Score > 100)) ||
      (preview.part3Parsed && (!Number.isFinite(p3Score) || p3Score <= 0 || p3Score > 100))
    ) {
      setSubmitError(
        "Điểm mặc định mỗi câu phải là số lớn hơn 0 và không quá 100."
      );
      return;
    }

    const nextSchema: ExamQuestionsSchema = {
      part1: preview.part1Parsed
        ? mergePartQuestions(
            currentSchema.part1,
            Object.keys(preview.part1Parsed),
            p1Score,
            replaceExistingParts
          )
        : currentSchema.part1,
      part2: preview.part2Parsed
        ? mergePartQuestions(
            currentSchema.part2,
            Object.keys(preview.part2Parsed),
            p2Score,
            replaceExistingParts
          )
        : currentSchema.part2,
      part3: preview.part3Parsed
        ? mergePartQuestions(
            currentSchema.part3,
            Object.keys(preview.part3Parsed),
            p3Score,
            replaceExistingParts
          )
        : currentSchema.part3,
      part4: currentSchema.part4,
    };

    const nextAnswerKey: ExamAnswerKey = {
      part1: preview.part1Parsed
        ? replaceExistingParts
          ? { ...preview.part1Parsed }
          : { ...currentAnswerKey.part1, ...preview.part1Parsed }
        : currentAnswerKey.part1,
      part2: preview.part2Parsed
        ? replaceExistingParts
          ? { ...preview.part2Parsed }
          : { ...currentAnswerKey.part2, ...preview.part2Parsed }
        : currentAnswerKey.part2,
      part3: preview.part3Parsed
        ? replaceExistingParts
          ? { ...preview.part3Parsed }
          : { ...currentAnswerKey.part3, ...preview.part3Parsed }
        : currentAnswerKey.part3,
    };

    const partsApplied: string[] = [];
    if (preview.part1Parsed) {
      partsApplied.push(
        `Phần I (${Object.keys(preview.part1Parsed).length} câu)`
      );
    }
    if (preview.part2Parsed) {
      partsApplied.push(
        `Phần II (${Object.keys(preview.part2Parsed).length} câu)`
      );
    }
    if (preview.part3Parsed) {
      partsApplied.push(
        `Phần III (${Object.keys(preview.part3Parsed).length} câu)`
      );
    }

    onApply(
      nextSchema,
      nextAnswerKey,
      `Đã cập nhật đáp án từ chuỗi dán nhanh: ${partsApplied.join(", ")}.`
    );
    onClose();
  }

  const p1Entries = preview.part1Parsed
    ? Object.entries(preview.part1Parsed).sort(
        (a, b) => Number(a[0]) - Number(b[0])
      )
    : [];
  const p2Entries = preview.part2Parsed
    ? Object.entries(preview.part2Parsed).sort(
        (a, b) => Number(a[0]) - Number(b[0])
      )
    : [];
  const p3Entries = preview.part3Parsed
    ? Object.entries(preview.part3Parsed).sort(
        (a, b) => Number(a[0]) - Number(b[0])
      )
    : [];

  return (
    <div
      className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="regex-paste-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="wdh-modal-shell flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] bg-white px-5 py-3">
          <div className="min-w-0">
            <h2
              id="regex-paste-modal-title"
              className="text-base font-bold tracking-[-0.01em] text-[#0F172A]"
            >
              Dán nhanh đáp án 3 phần GDPT 2018
            </h2>
            <p className="mt-0.5 text-xs text-[#475569]">
              Dán trực tiếp từ Word/PDF đáp án; hệ thống tự nhận diện và điền vào lưới câu hỏi.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại dán đáp án"
            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] sm:min-h-[36px] sm:min-w-[36px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="regex-p1-score"
                className="block text-xs font-semibold text-[#334155]"
              >
                Điểm mặc định Phần I
              </label>
              <input
                id="regex-p1-score"
                type="number"
                step="any"
                min="0"
                max="100"
                value={part1DefaultScore}
                onChange={(e) => {
                  setSubmitError(null);
                  setPart1DefaultScore(e.target.value);
                }}
                className="wdh-input mt-1 min-h-[44px] w-full px-3 py-1.5 text-sm tabular-nums sm:min-h-[40px]"
              />
            </div>

            <div>
              <label
                htmlFor="regex-p2-score"
                className="block text-xs font-semibold text-[#334155]"
              >
                Điểm mặc định Phần II
              </label>
              <input
                id="regex-p2-score"
                type="number"
                step="any"
                min="0"
                max="100"
                value={part2DefaultScore}
                onChange={(e) => {
                  setSubmitError(null);
                  setPart2DefaultScore(e.target.value);
                }}
                className="wdh-input mt-1 min-h-[44px] w-full px-3 py-1.5 text-sm tabular-nums sm:min-h-[40px]"
              />
            </div>

            <div>
              <label
                htmlFor="regex-p3-score"
                className="block text-xs font-semibold text-[#334155]"
              >
                Điểm mặc định Phần III
              </label>
              <input
                id="regex-p3-score"
                type="number"
                step="any"
                min="0"
                max="100"
                value={part3DefaultScore}
                onChange={(e) => {
                  setSubmitError(null);
                  setPart3DefaultScore(e.target.value);
                }}
                className="wdh-input mt-1 min-h-[44px] w-full px-3 py-1.5 text-sm tabular-nums sm:min-h-[40px]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="regex-part1-text"
              className="block text-sm font-semibold text-[#0F172A]"
            >
              Phần I — Trắc nghiệm 4 lựa chọn (A, B, C, D)
            </label>
            <p className="mt-0.5 text-xs leading-relaxed text-[#475569]">
              Ví dụ:{" "}
              <code className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A]">
                1A 2C 3D
              </code>{" "}
              hoặc{" "}
              <code className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A]">
                1. A, 2) B, Câu 3: C
              </code>
            </p>
            <textarea
              id="regex-part1-text"
              rows={2}
              value={part1Text}
              onChange={(e) => {
                setSubmitError(null);
                setPart1Text(e.target.value);
              }}
              placeholder="VD: 1A 2B 3C 4D 5A 6B 7C 8D 9A 10B 11C 12D"
              className="wdh-input mt-1 w-full px-3 py-1.5 font-mono text-xs leading-snug placeholder:text-[#64748B]/75"
            />
          </div>

          <div>
            <label
              htmlFor="regex-part2-text"
              className="block text-sm font-semibold text-[#0F172A]"
            >
              Phần II — Trắc nghiệm Đúng/Sai 4 ý (a, b, c, d)
            </label>
            <p className="mt-0.5 text-xs leading-relaxed text-[#475569]">
              Ví dụ:{" "}
              <code className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A]">
                1: ĐSĐĐ; 2: SĐSĐ
              </code>{" "}
              hoặc{" "}
              <code className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A]">
                Câu 3: a) Đ b) S c) Đ d) S
              </code>{" "}
              <span>(hỗ trợ Đ/S/D/T/F)</span>
            </p>
            <textarea
              id="regex-part2-text"
              rows={4}
              value={part2Text}
              onChange={(e) => {
                setSubmitError(null);
                setPart2Text(e.target.value);
              }}
              placeholder={"VD:\n1: ĐSĐĐ\n2: SĐSĐ\nCâu 3: a) Đ b) Đ c) S d) S"}
              className="wdh-input mt-1 w-full px-3 py-1.5 font-mono text-xs leading-snug placeholder:text-[#64748B]/75"
            />
          </div>

          <div>
            <label
              htmlFor="regex-part3-text"
              className="block text-sm font-semibold text-[#0F172A]"
            >
              Phần III — Trả lời ngắn (mỗi dòng 1 câu)
            </label>
            <p className="mt-0.5 text-xs leading-relaxed text-[#475569]">
              Nhiều đáp án đúng cách nhau bằng dấu{" "}
              <code className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A]">
                ;
              </code>{" "}
              (ví dụ{" "}
              <code className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[11px] text-[#0F172A]">
                2: 0.5; 1/2
              </code>
              ), tối đa 30 ký tự/phương án.
            </p>
            <textarea
              id="regex-part3-text"
              rows={4}
              value={part3Text}
              onChange={(e) => {
                setSubmitError(null);
                setPart3Text(e.target.value);
              }}
              placeholder={"VD:\n1: -2,5\n2: 0.5; 1/2\nCâu 3: 1200"}
              className="wdh-input mt-1 w-full px-3 py-1.5 font-mono text-xs leading-snug placeholder:text-[#64748B]/75"
            />
          </div>

          <label
            htmlFor="regex-replace-parts"
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 pt-0.5 text-xs font-medium text-[#0F172A] sm:min-h-[34px] sm:text-sm"
          >
            <input
              id="regex-replace-parts"
              type="checkbox"
              checked={replaceExistingParts}
              onChange={(e) => {
                setSubmitError(null);
                setReplaceExistingParts(e.target.checked);
              }}
              className="h-4 w-4 shrink-0 rounded border-[#CBD5E1] accent-[#1D4ED8]"
            />
            <span>
              Ghi đè toàn bộ câu ở phần vừa dán (mặc định chỉ cập nhật câu trùng và thêm câu mới)
            </span>
          </label>

          {preview.errors.length > 0 && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                {preview.errors.map((err, idx) => (
                  <p key={idx}>{err}</p>
                ))}
              </div>
            </div>
          )}

          {preview.errors.length === 0 &&
            (p1Entries.length > 0 ||
              p2Entries.length > 0 ||
              p3Entries.length > 0) && (
              <div className="space-y-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-xs text-[#047857]">
                <div className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span className="tabular-nums">
                    Xem trước kết quả phân tích: Phần I ({p1Entries.length}) · Phần II ({p2Entries.length}) · Phần III ({p3Entries.length})
                  </span>
                </div>

                {p1Entries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {p1Entries.map(([q, ans]) => (
                      <span
                        key={`p1-${q}`}
                        className="tabular-nums rounded border border-[#A7F3D0] bg-white px-1.5 py-0.5 font-mono text-[#18181B]"
                      >
                        {q}:{ans}
                      </span>
                    ))}
                  </div>
                )}

                {p2Entries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {p2Entries.map(([q, quad]) => (
                      <span
                        key={`p2-${q}`}
                        className="tabular-nums rounded border border-[#A7F3D0] bg-white px-1.5 py-0.5 font-mono text-[#18181B]"
                      >
                        II.{q}: {formatQuadPreview(quad)}
                      </span>
                    ))}
                  </div>
                )}

                {p3Entries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {p3Entries.map(([q, variants]) => (
                      <span
                        key={`p3-${q}`}
                        className="tabular-nums rounded border border-[#A7F3D0] bg-white px-1.5 py-0.5 font-mono text-[#18181B]"
                      >
                        III.{q}: {variants.join(" | ")}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

          {submitError && (
            <div
              role="alert"
              className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#B91C1C]"
            >
              {submitError}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-medium text-[#0F172A] hover:bg-[#F1F5F9] sm:min-h-[38px]"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors duration-150 hover:bg-[#1E40AF] sm:min-h-[38px]"
          >
            <ClipboardPaste className="h-4 w-4" />
            <span>Áp dụng vào lưới đáp án</span>
          </button>
        </div>
      </div>
    </div>
  );
}
