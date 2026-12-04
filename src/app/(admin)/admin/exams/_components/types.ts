import type {
  ExamMode,
  SolutionRevealRule,
  TrueFalseScoringMode,
} from "@prisma/client";
import {
  BADGE_CLASSES,
  extractApiError,
} from "@/app/(admin)/admin/courses/_components/types";
import type {
  ExamAnswerKey,
  ExamQuestionsSchema,
} from "@/modules/exams/schema";

export { BADGE_CLASSES, extractApiError };

export interface ExamCoursePickerDto {
  id: string;
  title: string;
  sortOrder: number;
  terms: Array<{
    id: string;
    title: string;
    sortOrder: number;
    chapters: Array<{
      id: string;
      title: string;
      sortOrder: number;
      lessons: Array<{
        id: string;
        title: string;
        sortOrder: number;
      }>;
    }>;
  }>;
}

export interface ExamCourseSummaryDto {
  id: string;
  title: string;
  slug: string;
  isPublished: boolean;
}

export interface ExamLessonSummaryDto {
  id: string;
  title: string;
  chapter: {
    id: string;
    title: string;
    term: {
      id: string;
      title: string;
      courseId: string;
    };
  };
}

export interface ExamSummaryDto {
  id: string;
  courseId: string | null;
  lessonId: string | null;
  title: string;
  mode: ExamMode;
  isPublicTrial: boolean;
  isFreePreview: boolean;
  solutionRevealRule: SolutionRevealRule;
  passScore: number | null;
  openAt: string | null;
  closeAt: string | null;
  durationMinutes: number;
  maxAttempts: number;
  totalMaxScore: number;
  hasPart4: boolean;
  questionCounts: {
    part1: number;
    part2: number;
    part3: number;
    part4: number;
    total: number;
  };
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
  course: ExamCourseSummaryDto | null;
  lesson: ExamLessonSummaryDto | null;
  overrideCount: number;
  attemptCount: number;
  waitingEssayCount: number;
}

export interface ClassExamOverrideDto {
  id: string;
  examId: string;
  classGroupId: string;
  openAt: string | null;
  closeAt: string | null;
  isHidden: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CourseClassGroupOptionDto {
  id: string;
  courseId: string;
  name: string;
  joinCode: string;
  isActive: boolean;
  createdAt: string;
}

export interface ExamDetailDto {
  id: string;
  courseId: string | null;
  lessonId: string | null;
  title: string;
  mode: ExamMode;
  isPublicTrial: boolean;
  isFreePreview: boolean;
  examPdfKey: string;
  solutionPdfKey: string | null;
  solutionYoutubeUrl: string | null;
  solutionRevealRule: SolutionRevealRule;
  passScore: number | null;
  openAt: string | null;
  closeAt: string | null;
  durationMinutes: number;
  hardCutoffAtClose: boolean;
  essayUploadGraceMinutes: number;
  maxAttempts: number;
  maxTabSwitches: number;
  autoSubmitOnMaxTab: boolean;
  trueFalseScoringMode: TrueFalseScoringMode;
  questionsSchema: ExamQuestionsSchema;
  answerKey: ExamAnswerKey;
  totalMaxScore: number;
  hasPart4: boolean;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
  course: ExamCourseSummaryDto | null;
  lesson: ExamLessonSummaryDto | null;
  classOverrides: ClassExamOverrideDto[];
  courseClassGroups: CourseClassGroupOptionDto[];
  attemptCount: number;
  finishedAttemptCount: number;
  waitingEssayCount: number;
}

export interface ExamAssetUrlsDto {
  examPdfUrl: string;
  solutionPdfUrl: string | null;
  solutionYoutubeEmbedUrl: string | null;
}

export const EXAM_MODE_LABELS: Record<ExamMode, string> = {
  PRACTICE: "Luyện tập",
  TIMED_EXAM: "Kiểm tra có giờ",
};

export const REVEAL_RULE_OPTIONS: ReadonlyArray<{
  value: SolutionRevealRule;
  label: string;
  description: string;
}> = [
  {
    value: "IMMEDIATELY",
    label: "Mở ngay sau khi nộp",
    description:
      "Học sinh xem được đáp án và lời giải ngay sau khi hoàn tất bài làm (khi đề đã mở).",
  },
  {
    value: "AFTER_ALL_GROUPS_CLOSE",
    label: "Mở sau khi tất cả các ca đóng",
    description:
      "Chống lộ đề chéo giữa các ca: chỉ mở khi ca muộn nhất đã đóng (tự cộng bù giờ tự luận nếu có Phần IV).",
  },
  {
    value: "AFTER_OWN_GROUP_CLOSE",
    label: "Mở sau khi ca của học sinh đóng",
    description:
      "Mỗi lớp mở đáp án riêng sau giờ đóng của lớp đó (tự cộng bù giờ tự luận nếu có Phần IV).",
  },
  {
    value: "ON_PASS_OR_MAX_ATTEMPTS",
    label: "Mở khi đạt điểm chuẩn hoặc hết lượt",
    description:
      "Chỉ áp dụng cho chế độ Luyện tập: học sinh phải đạt điểm chuẩn hoặc làm hết số lượt tối đa.",
  },
  {
    value: "MANUAL",
    label: "Khóa thủ công (cô tự mở sau)",
    description:
      "Giữ kín đáp án và lời giải cho đến khi cô chủ động đổi quy tắc mở.",
  },
];

export const TF_SCORING_OPTIONS: ReadonlyArray<{
  value: TrueFalseScoringMode;
  label: string;
}> = [
  {
    value: "PROGRESSIVE_2018",
    label: "Lũy tiến GDPT 2018 (1ý: 10% · 2ý: 25% · 3ý: 50% · 4ý: 100%)",
  },
  {
    value: "EQUAL_SPLIT",
    label: "Chia đều 4 ý (mỗi ý đúng 25% điểm câu)",
  },
];

const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_SHORT_HOSTS = new Set(["youtu.be", "www.youtu.be"]);
const YOUTUBE_STANDARD_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/**
 * Pure client-safe YouTube URL parser for live embed preview in the builder.
 */
export function tryBuildYoutubeEmbedPreviewUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password || parsed.port !== "") {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  const normalizedPathname = parsed.pathname.replace(/\/$/, "");
  const segments =
    normalizedPathname === "" ? [] : normalizedPathname.slice(1).split("/");
  if (segments.some((seg) => seg === "")) {
    return null;
  }

  let candidate: string | null = null;
  if (YOUTUBE_SHORT_HOSTS.has(hostname)) {
    if (segments.length === 1) {
      candidate = segments[0] ?? null;
    }
  } else if (YOUTUBE_STANDARD_HOSTS.has(hostname)) {
    if (segments.length === 1 && segments[0] === "watch") {
      const vValues = parsed.searchParams.getAll("v");
      if (vValues.length === 1) {
        candidate = vValues[0] ?? null;
      }
    } else if (
      segments.length === 2 &&
      (segments[0] === "embed" || segments[0] === "shorts")
    ) {
      candidate = segments[1] ?? null;
    }
  }

  if (!candidate || !YOUTUBE_VIDEO_ID_REGEX.test(candidate)) {
    return null;
  }

  return `https://www.youtube-nocookie.com/embed/${candidate}?rel=0`;
}

export function isoToDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function datetimeLocalToIso(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (!trimmed) {
    return null;
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}

export function formatViDateTime(
  input: string | Date | null | undefined
): string {
  if (!input) {
    return "";
  }
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function isImageAsset(
  keyOrUrl: string | null | undefined,
  mimeType?: string | null
): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith("image/")) {
    return true;
  }
  if (!keyOrUrl) {
    return false;
  }
  const pathOnly = keyOrUrl.split("?")[0]?.toLowerCase() ?? "";
  return (
    pathOnly.endsWith(".png") ||
    pathOnly.endsWith(".jpg") ||
    pathOnly.endsWith(".jpeg") ||
    pathOnly.endsWith(".webp")
  );
}

/**
 * Create the standard GDPT 2018 10-point exam template (12 Part I + 4 Part II + 6 Part III).
 */
export function buildGdpt2018Preset(): {
  questionsSchema: ExamQuestionsSchema;
  answerKey: ExamAnswerKey;
} {
  const part1: ExamQuestionsSchema["part1"] = [];
  const part1Key: ExamAnswerKey["part1"] = {};
  for (let i = 1; i <= 12; i++) {
    part1.push({ questionNumber: i, maxScore: 0.25 });
    part1Key[String(i)] = "A";
  }

  const part2: ExamQuestionsSchema["part2"] = [];
  const part2Key: ExamAnswerKey["part2"] = {};
  for (let i = 1; i <= 4; i++) {
    part2.push({ questionNumber: i, maxScore: 1.0 });
    part2Key[String(i)] = [true, true, false, false];
  }

  const part3: ExamQuestionsSchema["part3"] = [];
  const part3Key: ExamAnswerKey["part3"] = {};
  for (let i = 1; i <= 6; i++) {
    part3.push({ questionNumber: i, maxScore: 0.5 });
    part3Key[String(i)] = ["0"];
  }

  return {
    questionsSchema: {
      part1,
      part2,
      part3,
      part4: [],
    },
    answerKey: {
      part1: part1Key,
      part2: part2Key,
      part3: part3Key,
    },
  };
}

export interface ExamBuilderFormStateSnapshot {
  title: string;
  courseId: string;
  lessonId: string;
  isPublicTrial: boolean;
  isFreePreview: boolean;
  isPublished: boolean;
  examMode: ExamMode;
  durationMinutes: string;
  maxAttempts: string;
  openAtLocal: string;
  closeAtLocal: string;
  hardCutoffAtClose: boolean;
  essayUploadGraceMinutes: string;
  maxTabSwitches: string;
  autoSubmitOnMaxTab: boolean;
  trueFalseScoringMode: TrueFalseScoringMode;
  solutionRevealRule: SolutionRevealRule;
  passScoreInput: string;
  examPdfKey: string;
  solutionPdfKey: string | null;
  solutionYoutubeUrl: string;
  questionsSchema: ExamQuestionsSchema;
  answerKey: ExamAnswerKey;
}

export function extractSyncedFormFieldsFromExamDetail(
  exam: ExamDetailDto
): ExamBuilderFormStateSnapshot {
  return {
    title: exam.title,
    courseId: exam.courseId ?? "",
    lessonId: exam.lessonId ?? "",
    isPublicTrial: exam.isPublicTrial,
    isFreePreview: exam.isFreePreview,
    isPublished: exam.isPublished,
    examMode: exam.mode,
    durationMinutes: String(exam.durationMinutes),
    maxAttempts: String(exam.maxAttempts),
    openAtLocal: isoToDatetimeLocal(exam.openAt),
    closeAtLocal: isoToDatetimeLocal(exam.closeAt),
    hardCutoffAtClose: exam.hardCutoffAtClose,
    essayUploadGraceMinutes: String(exam.essayUploadGraceMinutes),
    maxTabSwitches: String(exam.maxTabSwitches),
    autoSubmitOnMaxTab: exam.autoSubmitOnMaxTab,
    trueFalseScoringMode: exam.trueFalseScoringMode,
    solutionRevealRule: exam.solutionRevealRule,
    passScoreInput:
      exam.passScore !== null && exam.passScore !== undefined
        ? String(exam.passScore)
        : "",
    examPdfKey: exam.examPdfKey,
    solutionPdfKey: exam.solutionPdfKey,
    solutionYoutubeUrl: exam.solutionYoutubeUrl ?? "",
    questionsSchema: exam.questionsSchema,
    answerKey: exam.answerKey,
  };
}

export function isExamBuilderFormDirty(input: {
  mode: "create" | "edit";
  savedExam: ExamDetailDto | undefined;
  initialBinding: { courseId: string; lessonId: string };
  current: ExamBuilderFormStateSnapshot;
}): boolean {
  const { mode, savedExam, initialBinding, current } = input;
  if (mode === "create" || !savedExam) {
    return (
      current.title !== "" ||
      current.courseId !== initialBinding.courseId ||
      current.lessonId !== initialBinding.lessonId ||
      current.isPublicTrial !== false ||
      current.isFreePreview !== false ||
      current.isPublished !== false ||
      current.examMode !== "PRACTICE" ||
      current.durationMinutes !== "60" ||
      current.maxAttempts !== "1" ||
      current.openAtLocal !== "" ||
      current.closeAtLocal !== "" ||
      current.hardCutoffAtClose !== true ||
      current.essayUploadGraceMinutes !== "5" ||
      current.maxTabSwitches !== "5" ||
      current.autoSubmitOnMaxTab !== false ||
      current.trueFalseScoringMode !== "PROGRESSIVE_2018" ||
      current.solutionRevealRule !== "IMMEDIATELY" ||
      current.passScoreInput !== "" ||
      current.examPdfKey !== "" ||
      current.solutionPdfKey !== null ||
      current.solutionYoutubeUrl !== "" ||
      current.questionsSchema.part1.length > 0 ||
      current.questionsSchema.part2.length > 0 ||
      current.questionsSchema.part3.length > 0 ||
      current.questionsSchema.part4.length > 0
    );
  }

  const savedPass =
    savedExam.passScore !== null && savedExam.passScore !== undefined
      ? String(savedExam.passScore)
      : "";
  return (
    current.title !== savedExam.title ||
    (current.courseId || null) !== savedExam.courseId ||
    (current.lessonId || null) !== savedExam.lessonId ||
    current.isPublicTrial !== savedExam.isPublicTrial ||
    current.isFreePreview !== savedExam.isFreePreview ||
    current.isPublished !== savedExam.isPublished ||
    current.examMode !== savedExam.mode ||
    current.durationMinutes !== String(savedExam.durationMinutes) ||
    current.maxAttempts !== String(savedExam.maxAttempts) ||
    current.openAtLocal !== isoToDatetimeLocal(savedExam.openAt) ||
    current.closeAtLocal !== isoToDatetimeLocal(savedExam.closeAt) ||
    current.hardCutoffAtClose !== savedExam.hardCutoffAtClose ||
    current.essayUploadGraceMinutes !==
      String(savedExam.essayUploadGraceMinutes) ||
    current.maxTabSwitches !== String(savedExam.maxTabSwitches) ||
    current.autoSubmitOnMaxTab !== savedExam.autoSubmitOnMaxTab ||
    current.trueFalseScoringMode !== savedExam.trueFalseScoringMode ||
    current.solutionRevealRule !== savedExam.solutionRevealRule ||
    current.passScoreInput !== savedPass ||
    current.examPdfKey !== savedExam.examPdfKey ||
    current.solutionPdfKey !== savedExam.solutionPdfKey ||
    current.solutionYoutubeUrl !== (savedExam.solutionYoutubeUrl ?? "") ||
    JSON.stringify(current.questionsSchema) !==
      JSON.stringify(savedExam.questionsSchema) ||
    JSON.stringify(current.answerKey) !== JSON.stringify(savedExam.answerKey)
  );
}
