"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Info, Lock } from "lucide-react";
import {
  MAX_SHORT_ANSWER_LENGTH,
  type ExamQuestionsSchema,
  type Part1Choice,
  type StudentAnswersPayload,
} from "@/modules/exams/schema";
import {
  formatExamScore,
  toggleShortAnswerSign,
} from "@/app/(student)/student/exams/[examId]/_components/types";

interface AnswerSheetPaneProps {
  questionsSchema: ExamQuestionsSchema;
  answers: StudentAnswersPayload;
  isMcqLocked: boolean;
  onChangePart1: (questionNumber: number, choice: Part1Choice | null) => void;
  onChangePart2: (
    questionNumber: number,
    subIndex: 0 | 1 | 2 | 3,
    value: boolean | null
  ) => void;
  onChangePart3: (questionNumber: number, value: string) => void;
  part4Slot?: ReactNode;
}

type PartTabKey = "ALL" | "PART1" | "PART2" | "PART3" | "PART4";

const PART1_CHOICES: readonly Part1Choice[] = ["A", "B", "C", "D"];
const PART2_SUB_LABELS = ["a", "b", "c", "d"] as const;

export function AnswerSheetPane({
  questionsSchema,
  answers,
  isMcqLocked,
  onChangePart1,
  onChangePart2,
  onChangePart3,
  part4Slot,
}: AnswerSheetPaneProps) {
  const hasPart4 = questionsSchema.part4.length > 0;
  const shouldFocusPart4 = isMcqLocked && hasPart4;
  const [activeTab, setActiveTab] = useState<PartTabKey>(() =>
    shouldFocusPart4 ? "PART4" : "ALL"
  );
  const prevShouldFocusPart4Ref = useRef(shouldFocusPart4);

  useEffect(() => {
    if (shouldFocusPart4 && !prevShouldFocusPart4Ref.current) {
      setActiveTab("PART4");
    } else if (
      !shouldFocusPart4 &&
      prevShouldFocusPart4Ref.current &&
      activeTab === "PART4" &&
      !hasPart4
    ) {
      setActiveTab("ALL");
    }
    prevShouldFocusPart4Ref.current = shouldFocusPart4;
  }, [shouldFocusPart4, hasPart4, activeTab]);

  const availableTabs = useMemo(() => {
    const part4Tab =
      questionsSchema.part4.length > 0
        ? {
            key: "PART4" as const,
            label: `Phần IV (${questionsSchema.part4.length})`,
          }
        : null;

    const tabs: Array<{ key: PartTabKey; label: string }> = [];
    if (shouldFocusPart4 && part4Tab) {
      tabs.push(part4Tab);
    }
    tabs.push({ key: "ALL", label: "Tất cả" });
    if (questionsSchema.part1.length > 0) {
      tabs.push({
        key: "PART1",
        label: `Phần I (${questionsSchema.part1.length})`,
      });
    }
    if (questionsSchema.part2.length > 0) {
      tabs.push({
        key: "PART2",
        label: `Phần II (${questionsSchema.part2.length})`,
      });
    }
    if (questionsSchema.part3.length > 0) {
      tabs.push({
        key: "PART3",
        label: `Phần III (${questionsSchema.part3.length})`,
      });
    }
    if (!shouldFocusPart4 && part4Tab) {
      tabs.push(part4Tab);
    }
    return tabs;
  }, [questionsSchema, shouldFocusPart4]);

  const showPart1 =
    questionsSchema.part1.length > 0 &&
    (activeTab === "ALL" || activeTab === "PART1");
  const showPart2 =
    questionsSchema.part2.length > 0 &&
    (activeTab === "ALL" || activeTab === "PART2");
  const showPart3 =
    questionsSchema.part3.length > 0 &&
    (activeTab === "ALL" || activeTab === "PART3");
  const showPart4 =
    questionsSchema.part4.length > 0 &&
    (activeTab === "ALL" || activeTab === "PART4");

  return (
    <section
      aria-label="Phiếu trả lời"
      className="wdh-card overflow-hidden"
    >
      <div className="wdh-panel-head space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#0F172A]">
            Phiếu trả lời
          </h2>
          {isMcqLocked ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-[#FCD34D] bg-[#FFFBEB] px-2 py-0.5 text-xs font-semibold text-[#B45309]">
              <Lock className="h-3 w-3" />
              <span>Đã khóa Phần I–III</span>
            </span>
          ) : null}
        </div>

        <div
          role="tablist"
          aria-label="Lọc theo phần thi"
          className={`grid w-full gap-1 rounded-lg bg-[#E5EBF3] p-1 sm:inline-flex sm:w-auto sm:flex-wrap ${
            availableTabs.length === 5
              ? "grid-cols-6"
              : availableTabs.length === 3
                ? "grid-cols-3"
                : "grid-cols-2"
          }`}
        >
          {availableTabs.map((tab, index) => {
            const selected = activeTab === tab.key;
            const spanClass =
              availableTabs.length === 5
                ? index < 3
                  ? "col-span-2 sm:col-span-1"
                  : "col-span-3 sm:col-span-1"
                : "";
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.key)}
                className={`tabular-nums min-h-[44px] cursor-pointer rounded-md px-2 py-1.5 text-center text-xs font-semibold transition-colors duration-150 sm:px-3 lg:min-h-[32px] ${spanClass} ${
                  selected
                    ? "bg-white text-[#1D4ED8] shadow-xs"
                    : "text-[#475569] hover:text-[#0F172A]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {isMcqLocked ? (
        <div className="border-b border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs font-medium text-[#B45309]">
          {hasPart4
            ? "Phần Trắc nghiệm (Phần I–III) đã khóa. Vui lòng chụp và tải ảnh bài làm Phần IV bên dưới trước khi hoàn tất nộp bài."
            : "Phần Trắc nghiệm (Phần I–III) đã khóa. Mọi nút chọn và ô nhập đều không thể chỉnh sửa."}
        </div>
      ) : null}

      <div className="divide-y divide-[#E2E8F0] lg:max-h-[calc(100vh-19.5rem)] lg:overflow-y-auto">
        {showPart1 && (
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#18181B]">
                Phần I · Trắc nghiệm nhiều lựa chọn
              </h3>
              <span className="tabular-nums text-xs text-[#52525B]">
                {questionsSchema.part1.length} câu
              </span>
            </div>

            <div className="divide-y divide-[#E2E8F0] border-t border-[#D5DDE8]">
              {questionsSchema.part1.map((question) => {
                const key = String(question.questionNumber);
                const selectedChoice = answers.part1?.[key] ?? null;

                return (
                  <div
                    key={key}
                    className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="tabular-nums flex items-baseline gap-2">
                      <span className="text-sm font-semibold text-[#18181B]">
                        Câu {question.questionNumber}
                      </span>
                      <span className="text-xs text-[#52525B]">
                        ({formatExamScore(question.maxScore)}đ)
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-2 sm:flex sm:items-center">
                      {PART1_CHOICES.map((choice) => {
                        const isSelected = selectedChoice === choice;
                        return (
                          <button
                            key={choice}
                            type="button"
                            disabled={isMcqLocked}
                            aria-pressed={isSelected}
                            aria-label={`Câu ${question.questionNumber} Phần I chọn ${choice}`}
                            onClick={() =>
                              onChangePart1(
                                question.questionNumber,
                                isSelected ? null : choice
                              )
                            }
                            className={`min-h-[44px] min-w-[44px] rounded-lg border px-3 text-sm font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55 lg:min-h-[38px] sm:w-11 sm:px-0 ${
                              isSelected
                                ? "border-[#1D4ED8] bg-[#1D4ED8] text-white"
                                : "border-[#D5DDE8] bg-white text-[#18181B] hover:border-[#BFDBFE] hover:bg-[#EFF6FF]"
                            }`}
                          >
                            {choice}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {showPart2 && (
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#18181B]">
                Phần II · Trắc nghiệm Đúng / Sai
              </h3>
              <span className="tabular-nums text-xs text-[#52525B]">
                {questionsSchema.part2.length} câu
              </span>
            </div>

            <div className="divide-y divide-[#E2E8F0] border-t border-[#D5DDE8]">
              {questionsSchema.part2.map((question) => {
                const key = String(question.questionNumber);
                const tuple = answers.part2?.[key] ?? [null, null, null, null];

                return (
                  <div key={key} className="space-y-2.5 py-3">
                    <div className="tabular-nums flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-[#18181B]">
                        Câu {question.questionNumber}
                      </span>
                      <span className="text-xs text-[#52525B]">
                        Tối đa {formatExamScore(question.maxScore)}đ
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {PART2_SUB_LABELS.map((subLabel, subIdx) => {
                        const typedIdx = subIdx as 0 | 1 | 2 | 3;
                        const currentVal = tuple[typedIdx] ?? null;

                        return (
                          <div
                            key={subLabel}
                            className="flex items-center justify-between gap-2 rounded-lg bg-[#F8FAFC] px-3 py-1.5"
                          >
                            <span className="font-sans text-sm font-semibold text-[#18181B]">
                              {subLabel})
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isMcqLocked}
                                aria-pressed={currentVal === true}
                                aria-label={`Câu ${question.questionNumber} ý ${subLabel} Đúng`}
                                onClick={() =>
                                  onChangePart2(
                                    question.questionNumber,
                                    typedIdx,
                                    currentVal === true ? null : true
                                  )
                                }
                                className={`min-h-[44px] min-w-[58px] rounded-md border px-2.5 text-xs font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55 lg:min-h-[36px] ${
                                  currentVal === true
                                    ? "border-[#1D4ED8] bg-[#1D4ED8] text-white"
                                    : "border-[#D5DDE8] bg-white text-[#18181B] hover:border-[#BFDBFE] hover:bg-[#EFF6FF]"
                                }`}
                              >
                                Đúng
                              </button>
                              <button
                                type="button"
                                disabled={isMcqLocked}
                                aria-pressed={currentVal === false}
                                aria-label={`Câu ${question.questionNumber} ý ${subLabel} Sai`}
                                onClick={() =>
                                  onChangePart2(
                                    question.questionNumber,
                                    typedIdx,
                                    currentVal === false ? null : false
                                  )
                                }
                                className={`min-h-[44px] min-w-[58px] rounded-md border px-2.5 text-xs font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55 lg:min-h-[36px] ${
                                  currentVal === false
                                    ? "border-[#18181B] bg-[#18181B] text-white"
                                    : "border-[#D5DDE8] bg-white text-[#18181B] hover:border-[#BFDBFE] hover:bg-[#EFF6FF]"
                                }`}
                              >
                                Sai
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {showPart3 && (
          <div className="space-y-3 p-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#18181B]">
                  Phần III · Trả lời ngắn
                </h3>
                <span className="tabular-nums text-xs text-[#52525B]">
                  {questionsSchema.part3.length} câu
                </span>
              </div>
              <p className="text-xs text-[#52525B]">
                Nhập số thập phân bằng dấu , hoặc . (tối đa 30 ký tự)
              </p>
            </div>

            <div className="divide-y divide-[#E2E8F0] border-t border-[#D5DDE8]">
              {questionsSchema.part3.map((question) => {
                const key = String(question.questionNumber);
                const currentValue = answers.part3?.[key] ?? "";

                return (
                  <div
                    key={key}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <label
                      htmlFor={`part3-q-${key}`}
                      className="tabular-nums shrink-0 text-sm font-semibold text-[#18181B]"
                    >
                      Câu {question.questionNumber}{" "}
                      <span className="text-xs font-normal text-[#52525B]">
                        ({formatExamScore(question.maxScore)}đ)
                      </span>
                    </label>

                    <div className="flex w-full items-center gap-2 sm:max-w-[260px]">
                      <button
                        type="button"
                        disabled={isMcqLocked}
                        aria-label={`Đổi dấu âm dương câu ${question.questionNumber} Phần III`}
                        title="Đổi dấu âm/dương (±)"
                        onClick={() =>
                          onChangePart3(
                            question.questionNumber,
                            toggleShortAnswerSign(currentValue)
                          )
                        }
                        className="min-h-[44px] min-w-[44px] shrink-0 rounded-lg border border-[#D5DDE8] bg-[#F1F5F9] font-sans text-base font-semibold text-[#18181B] transition-colors duration-150 hover:bg-[#D5DDE8] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        ±
                      </button>

                      <input
                        id={`part3-q-${key}`}
                        type="text"
                        inputMode="decimal"
                        maxLength={MAX_SHORT_ANSWER_LENGTH}
                        disabled={isMcqLocked}
                        value={currentValue}
                        onChange={(event) =>
                          onChangePart3(
                            question.questionNumber,
                            event.target.value
                          )
                        }
                        placeholder="Nhập đáp án..."
                        className="min-h-[44px] min-w-0 w-full flex-1 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 font-sans tabular-nums text-base text-[#18181B] placeholder:font-sans placeholder:text-sm placeholder:text-[#52525B] focus:border-[#1D4ED8] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F4F4F0] disabled:text-[#52525B]"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {showPart4 && (
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#18181B]">
                Phần IV · Tự luận
              </h3>
              <span className="tabular-nums text-xs text-[#52525B]">
                {questionsSchema.part4.length} câu
              </span>
            </div>

            <div className="divide-y divide-[#E2E8F0] border-t border-[#D5DDE8]">
              {questionsSchema.part4.map((question) => (
                <div
                  key={question.questionNumber}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#18181B]">
                      Câu {question.questionNumber}
                      {question.title ? `: ${question.title}` : ""}
                    </p>
                  </div>
                  <span className="tabular-nums shrink-0 text-xs font-medium text-[#52525B]">
                    {formatExamScore(question.maxScore)} điểm
                  </span>
                </div>
              ))}
            </div>

            {part4Slot ?? (
              <div className="flex items-start gap-2.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-3 text-xs leading-relaxed text-[#1E3A8A]">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" />
                <p>
                  Tính năng chụp và tải ảnh bài làm Tự luận trực tiếp sẽ được bổ sung ở bước cập nhật tiếp theo. Bạn vẫn có thể làm bài trên giấy và bấm hoàn tất nộp bài bình thường.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
