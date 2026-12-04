import { describe, expect, it } from "vitest";
import {
  ExamMode,
  SolutionRevealRule,
  TrueFalseScoringMode,
} from "@prisma/client";
import {
  extractSyncedFormFieldsFromExamDetail,
  isExamBuilderFormDirty,
  type ExamDetailDto,
} from "@/app/(admin)/admin/exams/_components/types";

function makeSampleExamDetail(overrides?: Partial<ExamDetailDto>): ExamDetailDto {
  return {
    id: "exam_1",
    courseId: "course_1",
    lessonId: "lesson_1",
    title: "Đề kiểm tra mẫu",
    mode: ExamMode.PRACTICE,
    isPublicTrial: false,
    isFreePreview: false,
    examPdfKey: "tenants/t1/exams/2026/12/sample.pdf",
    solutionPdfKey: null,
    solutionYoutubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
    passScore: null,
    openAt: null,
    closeAt: null,
    durationMinutes: 60,
    hardCutoffAtClose: true,
    essayUploadGraceMinutes: 5,
    maxAttempts: 1,
    maxTabSwitches: 5,
    autoSubmitOnMaxTab: false,
    trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
    questionsSchema: {
      part1: [{ questionNumber: 1, maxScore: 10 }],
      part2: [],
      part3: [],
      part4: [],
    },
    answerKey: {
      part1: { "1": "A" },
      part2: {},
      part3: {},
    },
    totalMaxScore: 10,
    hasPart4: false,
    isPublished: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    course: null,
    lesson: null,
    classOverrides: [],
    courseClassGroups: [],
    attemptCount: 0,
    finishedAttemptCount: 0,
    waitingEssayCount: 0,
    ...overrides,
  };
}

describe("admin exam builder helpers (Gap A1 dirty state re-sync)", () => {
  it("reports dirty when local YouTube URL is unnormalized youtu.be and clears dirty after re-sync", () => {
    const savedExam = makeSampleExamDetail({
      solutionYoutubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });
    const initialBinding = {
      courseId: savedExam.courseId ?? "",
      lessonId: savedExam.lessonId ?? "",
    };

    const synced = extractSyncedFormFieldsFromExamDetail(savedExam);
    expect(
      isExamBuilderFormDirty({
        mode: "edit",
        savedExam,
        initialBinding,
        current: {
          ...synced,
          solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
        },
      })
    ).toBe(true);

    expect(
      isExamBuilderFormDirty({
        mode: "edit",
        savedExam,
        initialBinding,
        current: synced,
      })
    ).toBe(false);
  });

  it("reports dirty when title or answerKey has un-trimmed whitespace vs server response and clears after re-sync", () => {
    const savedExam = makeSampleExamDetail({
      title: "Đề Toán 12",
      questionsSchema: {
        part1: [],
        part2: [],
        part3: [{ questionNumber: 1, maxScore: 10 }],
        part4: [],
      },
      answerKey: {
        part1: {},
        part2: {},
        part3: { "1": ["42"] },
      },
    });
    const initialBinding = {
      courseId: savedExam.courseId ?? "",
      lessonId: savedExam.lessonId ?? "",
    };

    const synced = extractSyncedFormFieldsFromExamDetail(savedExam);
    expect(
      isExamBuilderFormDirty({
        mode: "edit",
        savedExam,
        initialBinding,
        current: {
          ...synced,
          title: "  Đề Toán 12  ",
          answerKey: {
            ...synced.answerKey,
            part3: { "1": [" 42 "] },
          },
        },
      })
    ).toBe(true);

    expect(
      isExamBuilderFormDirty({
        mode: "edit",
        savedExam,
        initialBinding,
        current: synced,
      })
    ).toBe(false);
  });
});
