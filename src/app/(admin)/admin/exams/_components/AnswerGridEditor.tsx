"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { TrueFalseScoringMode } from "@prisma/client";
import { ClipboardPaste, Plus, Sparkles, Trash2 } from "lucide-react";
import {
  BADGE_CLASSES,
  buildGdpt2018Preset,
} from "@/app/(admin)/admin/exams/_components/types";
import {
  MAX_QUESTION_NUMBER,
  MAX_SHORT_ANSWER_LENGTH,
  computeTotalMaxScore,
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  type Part1Choice,
  type TrueFalseQuad,
} from "@/modules/exams/schema";

interface AnswerGridEditorProps {
  questionsSchema: ExamQuestionsSchema;
  answerKey: ExamAnswerKey;
  trueFalseScoringMode: TrueFalseScoringMode;
  onChange: (
    nextSchema: ExamQuestionsSchema,
    nextAnswerKey: ExamAnswerKey
  ) => void;
  onOpenRegexModal: () => void;
}

type ActivePartFilter = "ALL" | "PART1" | "PART2" | "PART3" | "PART4";

const PART1_CHOICES: readonly Part1Choice[] = ["A", "B", "C", "D"];
const PART2_LABELS = ["a", "b", "c", "d"] as const;

function ScoreInput({
  id,
  ariaLabel,
  value,
  onCommit,
}: {
  id: string;
  ariaLabel: string;
  value: number;
  onCommit: (nextValue: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const lastCommittedRef = useRef(value);

  useEffect(() => {
    if (!focused && value !== lastCommittedRef.current) {
      lastCommittedRef.current = value;
      setText(String(value));
    }
  }, [value, focused]);

  const parsedNum = text.trim() === "" ? NaN : Number(text);
  const isInvalid =
    !Number.isFinite(parsedNum) || parsedNum <= 0 || parsedNum > 100;

  return (
    <input
      id={id}
      aria-label={ariaLabel}
      aria-invalid={isInvalid}
      type="number"
      step="any"
      min="0"
      max="100"
      value={text}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        if (next.trim() === "") {
          lastCommittedRef.current = 0;
          onCommit(0);
          return;
        }
        const parsed = Number(next);
        const committed = Number.isFinite(parsed) ? parsed : 0;
        lastCommittedRef.current = committed;
        onCommit(committed);
      }}
      onBlur={() => {
        setFocused(false);
      }}
      title={
        isInvalid
          ? "Điểm câu hỏi phải lớn hơn 0 và không vượt quá 100."
          : undefined
      }
      className={`font-sans tabular-nums w-20 min-h-[44px] sm:min-h-[38px] rounded-md border px-2 py-1 text-right text-xs font-medium text-[#18181B] ${
        isInvalid
          ? "border-[#B91C1C] bg-[#FEF2F2]/60"
          : "border-[#D5DDE8] bg-white"
      }`}
    />
  );
}

function Part3AnswerInput({
  id,
  ariaLabel,
  variants,
  onCommit,
}: {
  id: string;
  ariaLabel: string;
  variants: string[];
  onCommit: (nextVariants: string[]) => void;
}) {
  const [text, setText] = useState(variants.join("; "));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(variants.join("; "));
    }
  }, [variants, focused]);

  const parsedVariants = useMemo(
    () => text.split(";").map((item) => item.trim()),
    [text]
  );

  const hasEmptyVariant = parsedVariants.some((v) => v.length === 0);
  const tooLongVariant = parsedVariants.find(
    (v) => v.length > MAX_SHORT_ANSWER_LENGTH
  );

  return (
    <div className="min-w-0 flex-1 space-y-1">
      <input
        id={id}
        aria-label={ariaLabel}
        type="text"
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          const nextText = e.target.value;
          setText(nextText);
          onCommit(nextText.split(";").map((item) => item.trim()));
        }}
        onBlur={() => {
          setFocused(false);
          const cleaned = text
            .split(";")
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
          if (cleaned.length > 0) {
            setText(cleaned.join("; "));
            onCommit(cleaned);
          }
        }}
        placeholder="VD: -2,5 hoặc 0.5; 1/2"
        className="w-full min-h-[44px] sm:min-h-[38px] rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 font-sans tabular-nums text-xs text-[#18181B] placeholder:text-[#52525B]"
      />
      {tooLongVariant ? (
        <p className="text-xs text-[#B91C1C]">
          Phương án &ldquo;{tooLongVariant}&rdquo; vượt quá {MAX_SHORT_ANSWER_LENGTH} ký tự.
        </p>
      ) : hasEmptyVariant ? (
        <p className="text-xs text-[#B45309]">
          Nhập ít nhất 1 đáp án hợp lệ (không để trống sau dấu ;).
        </p>
      ) : null}
    </div>
  );
}

function nextQuestionNumber(
  items: ReadonlyArray<{ questionNumber: number }>
): number | null {
  const used = new Set(items.map((item) => item.questionNumber));
  for (let n = 1; n <= MAX_QUESTION_NUMBER; n++) {
    if (!used.has(n)) {
      return n;
    }
  }
  return null;
}

export function AnswerGridEditor({
  questionsSchema,
  answerKey,
  trueFalseScoringMode,
  onChange,
  onOpenRegexModal,
}: AnswerGridEditorProps) {
  const [partFilter, setPartFilter] = useState<ActivePartFilter>("ALL");
  const [confirmPresetOverwrite, setConfirmPresetOverwrite] = useState(false);

  const totalMaxScore = useMemo(
    () => computeTotalMaxScore(questionsSchema),
    [questionsSchema]
  );

  const totalQuestions =
    questionsSchema.part1.length +
    questionsSchema.part2.length +
    questionsSchema.part3.length +
    questionsSchema.part4.length;

  function applyGdptPreset() {
    const preset = buildGdpt2018Preset();
    onChange(preset.questionsSchema, preset.answerKey);
    setConfirmPresetOverwrite(false);
  }

  function handleClickPreset() {
    if (totalQuestions === 0) {
      applyGdptPreset();
    } else {
      setConfirmPresetOverwrite(true);
    }
  }

  const nextPart1Number = useMemo(
    () => nextQuestionNumber(questionsSchema.part1),
    [questionsSchema.part1]
  );
  const nextPart2Number = useMemo(
    () => nextQuestionNumber(questionsSchema.part2),
    [questionsSchema.part2]
  );
  const nextPart3Number = useMemo(
    () => nextQuestionNumber(questionsSchema.part3),
    [questionsSchema.part3]
  );
  const nextPart4Number = useMemo(
    () => nextQuestionNumber(questionsSchema.part4),
    [questionsSchema.part4]
  );

  function addPart1Question() {
    if (nextPart1Number === null) return;
    const qNum = nextPart1Number;
    onChange(
      {
        ...questionsSchema,
        part1: [
          ...questionsSchema.part1,
          { questionNumber: qNum, maxScore: 0.25 },
        ].sort((a, b) => a.questionNumber - b.questionNumber),
      },
      {
        ...answerKey,
        part1: { ...answerKey.part1, [String(qNum)]: "A" },
      }
    );
  }

  function updatePart1Choice(qNum: number, choice: Part1Choice) {
    onChange(questionsSchema, {
      ...answerKey,
      part1: { ...answerKey.part1, [String(qNum)]: choice },
    });
  }

  function updatePart1Score(index: number, maxScore: number) {
    const nextPart1 = questionsSchema.part1.map((item, idx) =>
      idx === index ? { ...item, maxScore } : item
    );
    onChange({ ...questionsSchema, part1: nextPart1 }, answerKey);
  }

  function removePart1Question(index: number) {
    const removed = questionsSchema.part1[index];
    const nextPart1 = questionsSchema.part1.filter((_, idx) => idx !== index);
    const nextKey = { ...answerKey.part1 };
    if (
      removed &&
      !nextPart1.some((q) => q.questionNumber === removed.questionNumber)
    ) {
      delete nextKey[String(removed.questionNumber)];
    }
    onChange(
      { ...questionsSchema, part1: nextPart1 },
      { ...answerKey, part1: nextKey }
    );
  }

  function addPart2Question() {
    if (nextPart2Number === null) return;
    const qNum = nextPart2Number;
    onChange(
      {
        ...questionsSchema,
        part2: [
          ...questionsSchema.part2,
          { questionNumber: qNum, maxScore: 1.0 },
        ].sort((a, b) => a.questionNumber - b.questionNumber),
      },
      {
        ...answerKey,
        part2: {
          ...answerKey.part2,
          [String(qNum)]: [true, true, false, false],
        },
      }
    );
  }

  function updatePart2SubItem(qNum: number, subIndex: 0 | 1 | 2 | 3, val: boolean) {
    const current: TrueFalseQuad = answerKey.part2[String(qNum)] ?? [
      true,
      true,
      false,
      false,
    ];
    const nextQuad: TrueFalseQuad = [
      current[0],
      current[1],
      current[2],
      current[3],
    ];
    nextQuad[subIndex] = val;
    onChange(questionsSchema, {
      ...answerKey,
      part2: { ...answerKey.part2, [String(qNum)]: nextQuad },
    });
  }

  function updatePart2Score(index: number, maxScore: number) {
    const nextPart2 = questionsSchema.part2.map((item, idx) =>
      idx === index ? { ...item, maxScore } : item
    );
    onChange({ ...questionsSchema, part2: nextPart2 }, answerKey);
  }

  function removePart2Question(index: number) {
    const removed = questionsSchema.part2[index];
    const nextPart2 = questionsSchema.part2.filter((_, idx) => idx !== index);
    const nextKey = { ...answerKey.part2 };
    if (
      removed &&
      !nextPart2.some((q) => q.questionNumber === removed.questionNumber)
    ) {
      delete nextKey[String(removed.questionNumber)];
    }
    onChange(
      { ...questionsSchema, part2: nextPart2 },
      { ...answerKey, part2: nextKey }
    );
  }

  function addPart3Question() {
    if (nextPart3Number === null) return;
    const qNum = nextPart3Number;
    onChange(
      {
        ...questionsSchema,
        part3: [
          ...questionsSchema.part3,
          { questionNumber: qNum, maxScore: 0.5 },
        ].sort((a, b) => a.questionNumber - b.questionNumber),
      },
      {
        ...answerKey,
        part3: { ...answerKey.part3, [String(qNum)]: ["0"] },
      }
    );
  }

  function updatePart3Variants(qNum: number, variants: string[]) {
    onChange(questionsSchema, {
      ...answerKey,
      part3: { ...answerKey.part3, [String(qNum)]: variants },
    });
  }

  function updatePart3Score(index: number, maxScore: number) {
    const nextPart3 = questionsSchema.part3.map((item, idx) =>
      idx === index ? { ...item, maxScore } : item
    );
    onChange({ ...questionsSchema, part3: nextPart3 }, answerKey);
  }

  function removePart3Question(index: number) {
    const removed = questionsSchema.part3[index];
    const nextPart3 = questionsSchema.part3.filter((_, idx) => idx !== index);
    const nextKey = { ...answerKey.part3 };
    if (
      removed &&
      !nextPart3.some((q) => q.questionNumber === removed.questionNumber)
    ) {
      delete nextKey[String(removed.questionNumber)];
    }
    onChange(
      { ...questionsSchema, part3: nextPart3 },
      { ...answerKey, part3: nextKey }
    );
  }

  function addPart4Question() {
    if (nextPart4Number === null) return;
    const qNum = nextPart4Number;
    onChange(
      {
        ...questionsSchema,
        part4: [
          ...questionsSchema.part4,
          { questionNumber: qNum, maxScore: 1.0, title: "" },
        ].sort((a, b) => a.questionNumber - b.questionNumber),
      },
      answerKey
    );
  }

  function updatePart4Title(index: number, title: string) {
    const nextPart4 = questionsSchema.part4.map((item, idx) =>
      idx === index ? { ...item, title } : item
    );
    onChange({ ...questionsSchema, part4: nextPart4 }, answerKey);
  }

  function updatePart4Score(index: number, maxScore: number) {
    const nextPart4 = questionsSchema.part4.map((item, idx) =>
      idx === index ? { ...item, maxScore } : item
    );
    onChange({ ...questionsSchema, part4: nextPart4 }, answerKey);
  }

  function removePart4Question(index: number) {
    const nextPart4 = questionsSchema.part4.filter((_, idx) => idx !== index);
    onChange({ ...questionsSchema, part4: nextPart4 }, answerKey);
  }

  const showPart1 = partFilter === "ALL" || partFilter === "PART1";
  const showPart2 = partFilter === "ALL" || partFilter === "PART2";
  const showPart3 = partFilter === "ALL" || partFilter === "PART3";
  const showPart4 = partFilter === "ALL" || partFilter === "PART4";

  return (
    <section
      aria-label="Lưới đáp án và thang điểm"
      className="wdh-card space-y-4 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
              Cấu trúc câu hỏi & Đáp án
            </h2>
            <span
              className={`tabular-nums rounded-md border px-2 py-0.5 text-xs font-semibold ${BADGE_CLASSES.accent}`}
            >
              Tổng {totalMaxScore} điểm
            </span>
          </div>
          <p className="tabular-nums mt-0.5 text-xs text-[#52525B]">
            {totalQuestions} câu · Phần I: {questionsSchema.part1.length} · Phần II:{" "}
            {questionsSchema.part2.length} · Phần III:{" "}
            {questionsSchema.part3.length} · Phần IV:{" "}
            {questionsSchema.part4.length}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenRegexModal}
            className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF]"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            <span>Dán nhanh đáp án</span>
          </button>

          {confirmPresetOverwrite ? (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1">
              <span className="text-xs font-medium text-[#B45309]">
                Thay lưới hiện tại bằng mẫu 22 câu?
              </span>
              <button
                type="button"
                onClick={applyGdptPreset}
                className="min-h-[44px] sm:min-h-[32px] cursor-pointer rounded bg-[#1D4ED8] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1E40AF]"
              >
                Xác nhận
              </button>
              <button
                type="button"
                onClick={() => setConfirmPresetOverwrite(false)}
                className="min-h-[44px] sm:min-h-[32px] cursor-pointer px-2 py-1 text-xs font-medium text-[#52525B]"
              >
                Hủy
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleClickPreset}
              className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span>Mẫu GDPT 2018 (12 P1 · 4 P2 · 6 P3 = 10đ)</span>
            </button>
          )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Lọc theo phần câu hỏi"
        className="grid w-full grid-cols-6 gap-1 rounded-lg bg-[#E5EBF3] p-1 sm:inline-flex sm:w-auto sm:flex-wrap"
      >
        {(
          [
            { key: "ALL", label: `Tất cả (${totalQuestions})` },
            { key: "PART1", label: `Phần I (${questionsSchema.part1.length})` },
            { key: "PART2", label: `Phần II (${questionsSchema.part2.length})` },
            {
              key: "PART3",
              label: `Phần III (${questionsSchema.part3.length})`,
            },
            { key: "PART4", label: `Phần IV (${questionsSchema.part4.length})` },
          ] as const
        ).map((tab, index) => {
          const active = partFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setPartFilter(tab.key)}
              className={`min-h-[44px] cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-center text-xs tabular-nums transition-all duration-150 sm:min-h-[32px] sm:px-3 ${
                index < 3 ? "col-span-2 sm:col-span-1" : "col-span-3 sm:col-span-1"
              } ${
                active
                  ? "bg-white font-semibold text-[#0F172A] shadow-xs"
                  : "font-medium text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {totalQuestions === 0 && (
        <div className="rounded-lg border border-dashed border-[#D5DDE8] bg-[#F8FAFC]/70 px-4 py-6 text-center">
          <p className="text-sm font-medium text-[#18181B]">
            Chưa có câu hỏi nào trong đề thi.
          </p>
          <p className="mt-1 text-xs text-[#52525B]">
            Nhấn &ldquo;Dán nhanh đáp án&rdquo; để nhập hàng loạt từ văn bản, chọn &ldquo;Mẫu GDPT 2018&rdquo;, hoặc thêm từng câu ở bên dưới.
          </p>
        </div>
      )}

      {showPart1 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#18181B]">
                Phần I — Trắc nghiệm 4 lựa chọn
              </h3>
              <p className="text-xs text-[#52525B]">
                Chọn 1 đáp án đúng A, B, C hoặc D (mặc định 0.25 điểm/câu).
              </p>
            </div>
            <button
              type="button"
              disabled={nextPart1Number === null}
              onClick={addPart1Question}
              className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {nextPart1Number === null
                  ? "Đã đạt tối đa 500 câu"
                  : "Thêm câu Phần I"}
              </span>
            </button>
          </div>

          {questionsSchema.part1.length > 0 && (
            <div className="divide-y divide-[#E2E8F0] overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#F8FAFC]/40">
              {questionsSchema.part1.map((q, idx) => {
                const selectedChoice = answerKey.part1[String(q.questionNumber)];
                return (
                  <div
                    key={`p1-row-${idx}-${q.questionNumber}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="tabular-nums w-14 text-xs font-semibold text-[#18181B]">
                        Câu {q.questionNumber}
                      </span>
                      <div
                        role="group"
                        aria-label={`Đáp án Phần I câu ${q.questionNumber}`}
                        className="inline-flex gap-1"
                      >
                        {PART1_CHOICES.map((choice) => {
                          const isSelected = selectedChoice === choice;
                          return (
                            <button
                              key={choice}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() =>
                                updatePart1Choice(q.questionNumber, choice)
                              }
                              className={`min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] cursor-pointer rounded-md border text-xs font-semibold transition-colors duration-150 ${
                                isSelected
                                  ? "border-[#1D4ED8] bg-[#1D4ED8] text-white"
                                  : "border-[#D5DDE8] bg-white text-[#18181B] hover:bg-[#F1F5F9]"
                              }`}
                            >
                              {choice}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <label
                        htmlFor={`p1-score-${idx}`}
                        className="text-xs text-[#52525B]"
                      >
                        Điểm
                      </label>
                      <ScoreInput
                        id={`p1-score-${idx}`}
                        ariaLabel={`Điểm Phần I câu ${q.questionNumber}`}
                        value={q.maxScore}
                        onCommit={(val) => updatePart1Score(idx, val)}
                      />
                      <button
                        type="button"
                        onClick={() => removePart1Question(idx)}
                        aria-label={`Xóa câu ${q.questionNumber} Phần I`}
                        className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] cursor-pointer items-center justify-center rounded-md border border-[#D5DDE8] bg-white text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showPart2 && (
        <div className="space-y-2.5 border-t border-[#D5DDE8] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#18181B]">
                Phần II — Trắc nghiệm Đúng / Sai 4 ý
              </h3>
              <p className="text-xs text-[#52525B]">
                {trueFalseScoringMode === "PROGRESSIVE_2018"
                  ? "Chấm lũy tiến GDPT 2018: đúng 1 ý 10%, 2 ý 25%, 3 ý 50%, 4 ý 100% điểm câu."
                  : "Chấm chia đều: mỗi ý đúng nhận 25% điểm tối đa của câu."}
              </p>
            </div>
            <button
              type="button"
              disabled={nextPart2Number === null}
              onClick={addPart2Question}
              className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {nextPart2Number === null
                  ? "Đã đạt tối đa 500 câu"
                  : "Thêm câu Phần II"}
              </span>
            </button>
          </div>

          {questionsSchema.part2.length > 0 && (
            <div className="divide-y divide-[#E2E8F0] overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#F8FAFC]/40">
              {questionsSchema.part2.map((q, idx) => {
                const quad: TrueFalseQuad = answerKey.part2[
                  String(q.questionNumber)
                ] ?? [true, true, false, false];
                return (
                  <div
                    key={`p2-row-${idx}-${q.questionNumber}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="tabular-nums w-14 text-xs font-semibold text-[#18181B]">
                        Câu {q.questionNumber}
                      </span>

                      <div className="flex flex-wrap items-center gap-2.5">
                        {PART2_LABELS.map((subLabel, subIdx) => {
                          const typedSubIdx = subIdx as 0 | 1 | 2 | 3;
                          const val = quad[typedSubIdx];
                          return (
                            <div
                              key={subLabel}
                              className="inline-flex items-center gap-1 rounded-md border border-[#D5DDE8] bg-white p-1"
                            >
                              <span className="px-1 text-xs font-semibold text-[#52525B]">
                                {subLabel})
                              </span>
                              <button
                                type="button"
                                aria-label={`Phần II câu ${q.questionNumber} ý ${subLabel} Đúng`}
                                aria-pressed={val === true}
                                onClick={() =>
                                  updatePart2SubItem(
                                    q.questionNumber,
                                    typedSubIdx,
                                    true
                                  )
                                }
                                className={`min-h-[44px] min-w-[44px] sm:min-h-[30px] sm:min-w-[30px] cursor-pointer rounded text-xs font-semibold transition-colors duration-150 ${
                                  val === true
                                    ? "bg-[#047857] text-white"
                                    : "text-[#52525B] hover:bg-[#F1F5F9]"
                                }`}
                              >
                                Đ
                              </button>
                              <button
                                type="button"
                                aria-label={`Phần II câu ${q.questionNumber} ý ${subLabel} Sai`}
                                aria-pressed={val === false}
                                onClick={() =>
                                  updatePart2SubItem(
                                    q.questionNumber,
                                    typedSubIdx,
                                    false
                                  )
                                }
                                className={`min-h-[44px] min-w-[44px] sm:min-h-[30px] sm:min-w-[30px] cursor-pointer rounded text-xs font-semibold transition-colors duration-150 ${
                                  val === false
                                    ? "bg-[#B91C1C] text-white"
                                    : "text-[#52525B] hover:bg-[#F1F5F9]"
                                }`}
                              >
                                S
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <label
                        htmlFor={`p2-score-${idx}`}
                        className="text-xs text-[#52525B]"
                      >
                        Điểm
                      </label>
                      <ScoreInput
                        id={`p2-score-${idx}`}
                        ariaLabel={`Điểm Phần II câu ${q.questionNumber}`}
                        value={q.maxScore}
                        onCommit={(val) => updatePart2Score(idx, val)}
                      />
                      <button
                        type="button"
                        onClick={() => removePart2Question(idx)}
                        aria-label={`Xóa câu ${q.questionNumber} Phần II`}
                        className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] cursor-pointer items-center justify-center rounded-md border border-[#D5DDE8] bg-white text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showPart3 && (
        <div className="space-y-2.5 border-t border-[#D5DDE8] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#18181B]">
                Phần III — Trả lời ngắn
              </h3>
              <p className="text-xs text-[#52525B]">
                Hỗ trợ nhiều phương án đúng cách nhau bởi dấu{" "}
                <code className="font-mono">;</code> (tối đa 30 ký tự/phương án; tự chuẩn hóa dấu phẩy/chấm).
              </p>
            </div>
            <button
              type="button"
              disabled={nextPart3Number === null}
              onClick={addPart3Question}
              className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {nextPart3Number === null
                  ? "Đã đạt tối đa 500 câu"
                  : "Thêm câu Phần III"}
              </span>
            </button>
          </div>

          {questionsSchema.part3.length > 0 && (
            <div className="divide-y divide-[#E2E8F0] overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#F8FAFC]/40">
              {questionsSchema.part3.map((q, idx) => {
                const variants = answerKey.part3[String(q.questionNumber)] ?? [
                  "",
                ];
                return (
                  <div
                    key={`p3-row-${idx}-${q.questionNumber}`}
                    className="flex flex-col gap-2.5 px-3 py-2.5 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="flex w-full min-w-0 flex-1 items-start gap-2.5">
                      <label
                        htmlFor={`p3-ans-${idx}`}
                        className="tabular-nums mt-2 w-14 shrink-0 text-xs font-semibold text-[#18181B]"
                      >
                        Câu {q.questionNumber}
                      </label>
                      <Part3AnswerInput
                        id={`p3-ans-${idx}`}
                        ariaLabel={`Đáp án Phần III câu ${q.questionNumber}`}
                        variants={variants}
                        onCommit={(nextVariants) =>
                          updatePart3Variants(q.questionNumber, nextVariants)
                        }
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2 sm:shrink-0">
                      <label
                        htmlFor={`p3-score-${idx}`}
                        className="text-xs text-[#52525B]"
                      >
                        Điểm
                      </label>
                      <ScoreInput
                        id={`p3-score-${idx}`}
                        ariaLabel={`Điểm Phần III câu ${q.questionNumber}`}
                        value={q.maxScore}
                        onCommit={(val) => updatePart3Score(idx, val)}
                      />
                      <button
                        type="button"
                        onClick={() => removePart3Question(idx)}
                        aria-label={`Xóa câu ${q.questionNumber} Phần III`}
                        className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] cursor-pointer items-center justify-center rounded-md border border-[#D5DDE8] bg-white text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showPart4 && (
        <div className="space-y-2.5 border-t border-[#D5DDE8] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#18181B]">
                Phần IV — Tự luận chụp ảnh
              </h3>
              <p className="text-xs text-[#52525B]">
                Khai báo thang điểm từng câu tự luận để cộng vào tổng điểm và kích hoạt bù giờ chụp ảnh bài làm.
              </p>
            </div>
            <button
              type="button"
              disabled={nextPart4Number === null}
              onClick={addPart4Question}
              className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {nextPart4Number === null
                  ? "Đã đạt tối đa 500 câu"
                  : "Thêm câu Tự luận"}
              </span>
            </button>
          </div>

          {questionsSchema.part4.length > 0 && (
            <div className="divide-y divide-[#E2E8F0] overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#F8FAFC]/40">
              {questionsSchema.part4.map((q, idx) => (
                <div
                  key={`p4-row-${idx}-${q.questionNumber}`}
                  className="flex flex-col gap-2.5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex w-full min-w-0 flex-1 items-center gap-2.5">
                    <label
                      htmlFor={`p4-title-${idx}`}
                      className="tabular-nums w-14 shrink-0 text-xs font-semibold text-[#18181B]"
                    >
                      Câu {q.questionNumber}
                    </label>
                    <input
                      id={`p4-title-${idx}`}
                      type="text"
                      maxLength={200}
                      value={q.title ?? ""}
                      onChange={(e) => updatePart4Title(idx, e.target.value)}
                      placeholder="Mô tả ngắn câu tự luận"
                      className="w-full min-h-[44px] sm:min-h-[38px] min-w-0 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs text-[#18181B] placeholder:text-[#52525B]"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2 sm:shrink-0">
                    <label
                      htmlFor={`p4-score-${idx}`}
                      className="text-xs text-[#52525B]"
                    >
                      Điểm
                    </label>
                    <ScoreInput
                      id={`p4-score-${idx}`}
                      ariaLabel={`Điểm Phần IV câu ${q.questionNumber}`}
                      value={q.maxScore}
                      onCommit={(val) => updatePart4Score(idx, val)}
                    />
                    <button
                      type="button"
                      onClick={() => removePart4Question(idx)}
                      aria-label={`Xóa câu ${q.questionNumber} Phần IV`}
                      className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] cursor-pointer items-center justify-center rounded-md border border-[#D5DDE8] bg-white text-[#B91C1C] hover:bg-[#FEF2F2]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
