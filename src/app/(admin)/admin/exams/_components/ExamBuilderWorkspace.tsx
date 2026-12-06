"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  ExamMode,
  SolutionRevealRule,
  TrueFalseScoringMode,
} from "@prisma/client";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Film,
  Loader2,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { AnswerGridEditor } from "@/app/(admin)/admin/exams/_components/AnswerGridEditor";
import { Select } from "@/components/ui/Select";
import { ClassOverridesPanel } from "@/app/(admin)/admin/exams/_components/ClassOverridesPanel";
import { RegexAnswerPasteModal } from "@/app/(admin)/admin/exams/_components/RegexAnswerPasteModal";
import {
  BADGE_CLASSES,
  type ClassExamOverrideDto,
  type ExamAssetUrlsDto,
  type ExamCoursePickerDto,
  type ExamDetailDto,
  REVEAL_RULE_OPTIONS,
  TF_SCORING_OPTIONS,
  datetimeLocalToIso,
  extractApiError,
  extractSyncedFormFieldsFromExamDetail,
  isExamBuilderFormDirty,
  isImageAsset,
  isoToDatetimeLocal,
  tryBuildYoutubeEmbedPreviewUrl,
} from "@/app/(admin)/admin/exams/_components/types";
import {
  MAX_SHORT_ANSWER_LENGTH,
  computeTotalMaxScore,
  hasPart4Questions,
  type ExamAnswerKey,
  type ExamQuestionsSchema,
} from "@/modules/exams/schema";

interface ExamBuilderWorkspaceProps {
  mode: "create" | "edit";
  initialExam?: ExamDetailDto;
  initialAssetUrls?: ExamAssetUrlsDto;
  coursePicker: ExamCoursePickerDto[];
  initialCourseId?: string | null;
  initialLessonId?: string | null;
  justCreated?: boolean;
}

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const ALLOWED_UPLOAD_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

function resolveInitialBinding(
  coursePicker: ExamCoursePickerDto[],
  initialCourseId?: string | null,
  initialLessonId?: string | null
): { courseId: string; lessonId: string } {
  if (initialLessonId) {
    for (const course of coursePicker) {
      for (const term of course.terms) {
        for (const chapter of term.chapters) {
          if (chapter.lessons.some((lesson) => lesson.id === initialLessonId)) {
            return { courseId: course.id, lessonId: initialLessonId };
          }
        }
      }
    }
  }
  if (
    initialCourseId &&
    coursePicker.some((course) => course.id === initialCourseId)
  ) {
    return { courseId: initialCourseId, lessonId: "" };
  }
  return { courseId: "", lessonId: "" };
}

function findDuplicateQuestionNumber(
  items: ReadonlyArray<{ questionNumber: number }>
): number | null {
  const seen = new Set<number>();
  for (const item of items) {
    if (seen.has(item.questionNumber)) {
      return item.questionNumber;
    }
    seen.add(item.questionNumber);
  }
  return null;
}

export function ExamBuilderWorkspace({
  mode,
  initialExam,
  initialAssetUrls,
  coursePicker,
  initialCourseId,
  initialLessonId,
  justCreated = false,
}: ExamBuilderWorkspaceProps) {
  const router = useRouter();

  const [savedExam, setSavedExam] = useState<ExamDetailDto | undefined>(
    initialExam
  );
  const [serverAssetUrls, setServerAssetUrls] = useState<ExamAssetUrlsDto>(
    initialAssetUrls ?? {
      examPdfUrl: "",
      solutionPdfUrl: null,
      solutionYoutubeEmbedUrl: null,
    }
  );

  const initialBinding = useMemo(() => {
    if (initialExam) {
      return {
        courseId: initialExam.courseId ?? "",
        lessonId: initialExam.lessonId ?? "",
      };
    }
    return resolveInitialBinding(coursePicker, initialCourseId, initialLessonId);
  }, [initialExam, coursePicker, initialCourseId, initialLessonId]);

  // Basic info & curriculum binding
  const [title, setTitle] = useState(initialExam?.title ?? "");
  const [courseId, setCourseId] = useState(initialBinding.courseId);
  const [lessonId, setLessonId] = useState(initialBinding.lessonId);
  const [isPublicTrial, setIsPublicTrial] = useState(
    initialExam?.isPublicTrial ?? false
  );
  const [isFreePreview, setIsFreePreview] = useState(
    initialExam?.isFreePreview ?? false
  );
  const [isPublished, setIsPublished] = useState(
    initialExam?.isPublished ?? false
  );

  // Mode & timing & anti-cheat
  const [examMode, setExamMode] = useState<ExamMode>(
    initialExam?.mode ?? "PRACTICE"
  );
  const [durationMinutes, setDurationMinutes] = useState(
    String(initialExam?.durationMinutes ?? 60)
  );
  const [maxAttempts, setMaxAttempts] = useState(
    String(initialExam?.maxAttempts ?? 1)
  );
  const [openAtLocal, setOpenAtLocal] = useState(() =>
    isoToDatetimeLocal(initialExam?.openAt)
  );
  const [closeAtLocal, setCloseAtLocal] = useState(() =>
    isoToDatetimeLocal(initialExam?.closeAt)
  );
  const [hardCutoffAtClose, setHardCutoffAtClose] = useState(
    initialExam?.hardCutoffAtClose ?? true
  );
  const [essayUploadGraceMinutes, setEssayUploadGraceMinutes] = useState(
    String(initialExam?.essayUploadGraceMinutes ?? 5)
  );
  const [maxTabSwitches, setMaxTabSwitches] = useState(
    String(initialExam?.maxTabSwitches ?? 5)
  );
  const [autoSubmitOnMaxTab, setAutoSubmitOnMaxTab] = useState(
    initialExam?.autoSubmitOnMaxTab ?? false
  );
  const [trueFalseScoringMode, setTrueFalseScoringMode] =
    useState<TrueFalseScoringMode>(
      initialExam?.trueFalseScoringMode ?? "PROGRESSIVE_2018"
    );

  // Solution reveal & passScore
  const [solutionRevealRule, setSolutionRevealRule] =
    useState<SolutionRevealRule>(
      initialExam?.solutionRevealRule ?? "IMMEDIATELY"
    );
  const [passScoreInput, setPassScoreInput] = useState(
    initialExam?.passScore !== null && initialExam?.passScore !== undefined
      ? String(initialExam.passScore)
      : ""
  );

  // Questions & answer key
  const [questionsSchema, setQuestionsSchema] = useState<ExamQuestionsSchema>(
    initialExam?.questionsSchema ?? {
      part1: [],
      part2: [],
      part3: [],
      part4: [],
    }
  );
  const [answerKey, setAnswerKey] = useState<ExamAnswerKey>(
    initialExam?.answerKey ?? {
      part1: {},
      part2: {},
      part3: {},
    }
  );

  // R2 assets & local object URLs
  const [examPdfKey, setExamPdfKey] = useState(initialExam?.examPdfKey ?? "");
  const [solutionPdfKey, setSolutionPdfKey] = useState<string | null>(
    initialExam?.solutionPdfKey ?? null
  );
  const [solutionYoutubeUrl, setSolutionYoutubeUrl] = useState(
    initialExam?.solutionYoutubeUrl ?? ""
  );

  const [localExamPreviewUrl, setLocalExamPreviewUrl] = useState<string | null>(
    null
  );
  const [localExamMime, setLocalExamMime] = useState<string | null>(null);
  const [localExamName, setLocalExamName] = useState<string | null>(null);

  const [localSolutionPreviewUrl, setLocalSolutionPreviewUrl] = useState<
    string | null
  >(null);
  const [localSolutionMime, setLocalSolutionMime] = useState<string | null>(
    null
  );
  const [localSolutionName, setLocalSolutionName] = useState<string | null>(
    null
  );
  const [showSolutionPreview, setShowSolutionPreview] = useState(false);

  const localExamBlobRef = useRef<string | null>(null);
  const localSolutionBlobRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);
  const examPdfKeyRef = useRef(examPdfKey);
  examPdfKeyRef.current = examPdfKey;
  const solutionPdfKeyRef = useRef(solutionPdfKey);
  solutionPdfKeyRef.current = solutionPdfKey;
  const savedKeysRef = useRef<Set<string>>(
    new Set(
      [initialExam?.examPdfKey, initialExam?.solutionPdfKey].filter(
        (k): k is string => Boolean(k && k.trim())
      )
    )
  );
  const unsavedUploadedKeysRef = useRef<Set<string>>(new Set());

  function cleanupOrphanExamAsset(key: string, keepalive = false) {
    if (!key || savedKeysRef.current.has(key)) return;
    unsavedUploadedKeysRef.current.delete(key);
    void fetch("/api/admin/exams/assets", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
      keepalive,
    }).catch(() => undefined);
  }

  function flushAllUnsavedExamAssets(keepalive = true) {
    if (isRedirectingRef.current) return;
    const keys = Array.from(unsavedUploadedKeysRef.current);
    for (const key of keys) {
      if (savedKeysRef.current.has(key)) {
        unsavedUploadedKeysRef.current.delete(key);
        continue;
      }
      unsavedUploadedKeysRef.current.delete(key);
      void fetch("/api/admin/exams/assets", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
        keepalive,
      }).catch(() => undefined);
    }
  }

  useEffect(() => {
    isMountedRef.current = true;
    const handlePageHide = () => {
      flushAllUnsavedExamAssets(true);
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      isMountedRef.current = false;
      window.removeEventListener("pagehide", handlePageHide);
      flushAllUnsavedExamAssets(true);
      if (localExamBlobRef.current) {
        URL.revokeObjectURL(localExamBlobRef.current);
      }
      if (localSolutionBlobRef.current) {
        URL.revokeObjectURL(localSolutionBlobRef.current);
      }
    };
  }, []);

  // Upload & form status
  const [uploadingExamPdf, setUploadingExamPdf] = useState(false);
  const [examUploadStep, setExamUploadStep] = useState<string | null>(null);
  const [examUploadError, setExamUploadError] = useState<string | null>(null);

  const [uploadingSolutionPdf, setUploadingSolutionPdf] = useState(false);
  const [solutionUploadStep, setSolutionUploadStep] = useState<string | null>(
    null
  );
  const [solutionUploadError, setSolutionUploadError] = useState<string | null>(
    null
  );

  const [regexModalOpen, setRegexModalOpen] = useState(false);
  const [regradeExistingAttempts, setRegradeExistingAttempts] = useState(false);
  const [pendingCourseId, setPendingCourseId] = useState<string | null>(null);
  const isRedirectingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formStatus, setFormStatus] = useState<string | null>(
    justCreated
      ? "Đã tạo đề thi thành công. Bạn có thể tiếp tục cấu hình lịch thi riêng theo từng ca học bên dưới."
      : null
  );

  const selectedCourse = useMemo(
    () => coursePicker.find((course) => course.id === courseId) ?? null,
    [coursePicker, courseId]
  );

  const lessonOptions = useMemo(() => {
    if (!selectedCourse) return [];
    const options: Array<{
      id: string;
      label: string;
      groupLabel: string;
    }> = [];
    for (const term of selectedCourse.terms) {
      for (const chapter of term.chapters) {
        for (const lesson of chapter.lessons) {
          options.push({
            id: lesson.id,
            label: lesson.title,
            groupLabel: `${term.title} · ${chapter.title}`,
          });
        }
      }
    }
    return options;
  }, [selectedCourse]);

  const totalMaxScore = useMemo(
    () => computeTotalMaxScore(questionsSchema),
    [questionsSchema]
  );
  const hasPart4 = useMemo(
    () => hasPart4Questions(questionsSchema),
    [questionsSchema]
  );

  const youtubeEmbedPreview = useMemo(
    () => tryBuildYoutubeEmbedPreviewUrl(solutionYoutubeUrl),
    [solutionYoutubeUrl]
  );

  const activeRevealRuleOption = useMemo(
    () =>
      REVEAL_RULE_OPTIONS.find((opt) => opt.value === solutionRevealRule) ??
      REVEAL_RULE_OPTIONS[0],
    [solutionRevealRule]
  );

  const examPreviewSrc = localExamPreviewUrl || serverAssetUrls.examPdfUrl || "";
  const examPreviewIsImage = localExamPreviewUrl
    ? isImageAsset(localExamName, localExamMime)
    : isImageAsset(examPdfKey || serverAssetUrls.examPdfUrl, null);

  const solutionPreviewSrc =
    localSolutionPreviewUrl || serverAssetUrls.solutionPdfUrl || "";
  const solutionPreviewIsImage = localSolutionPreviewUrl
    ? isImageAsset(localSolutionName, localSolutionMime)
    : isImageAsset(
        solutionPdfKey || serverAssetUrls.solutionPdfUrl,
        null
      );

  const hasObjectiveScoringChanges = useMemo(() => {
    if (!savedExam) return false;
    if (
      savedExam.trueFalseScoringMode !== trueFalseScoringMode ||
      savedExam.hasPart4 !== hasPart4
    ) {
      return true;
    }
    const currentObjSchema = JSON.stringify({
      part1: questionsSchema.part1,
      part2: questionsSchema.part2,
      part3: questionsSchema.part3,
    });
    const savedObjSchema = JSON.stringify({
      part1: savedExam.questionsSchema.part1,
      part2: savedExam.questionsSchema.part2,
      part3: savedExam.questionsSchema.part3,
    });
    if (currentObjSchema !== savedObjSchema) {
      return true;
    }
    return (
      JSON.stringify(answerKey) !== JSON.stringify(savedExam.answerKey)
    );
  }, [savedExam, trueFalseScoringMode, hasPart4, questionsSchema, answerKey]);

  const isFormDirty = useMemo(
    () =>
      isExamBuilderFormDirty({
        mode,
        savedExam,
        initialBinding,
        current: {
          title,
          courseId,
          lessonId,
          isPublicTrial,
          isFreePreview,
          isPublished,
          examMode,
          durationMinutes,
          maxAttempts,
          openAtLocal,
          closeAtLocal,
          hardCutoffAtClose,
          essayUploadGraceMinutes,
          maxTabSwitches,
          autoSubmitOnMaxTab,
          trueFalseScoringMode,
          solutionRevealRule,
          passScoreInput,
          examPdfKey,
          solutionPdfKey,
          solutionYoutubeUrl,
          questionsSchema,
          answerKey,
        },
      }),
    [
    mode,
    savedExam,
    initialBinding,
    title,
    courseId,
    lessonId,
    isPublicTrial,
    isFreePreview,
    isPublished,
    examMode,
    durationMinutes,
    maxAttempts,
    openAtLocal,
    closeAtLocal,
    hardCutoffAtClose,
    essayUploadGraceMinutes,
    maxTabSwitches,
    autoSubmitOnMaxTab,
    trueFalseScoringMode,
    solutionRevealRule,
    passScoreInput,
    examPdfKey,
    solutionPdfKey,
    solutionYoutubeUrl,
    questionsSchema,
    answerKey,
  ]);

  useEffect(() => {
    if (!isFormDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (isRedirectingRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isFormDirty]);

  useEffect(() => {
    if (pendingCourseId === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPendingCourseId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pendingCourseId]);

  const hasUnsavedScheduleChanges = useMemo(() => {
    if (!savedExam) return false;
    const parsedGrace =
      essayUploadGraceMinutes.trim() === ""
        ? null
        : Number(essayUploadGraceMinutes);
    const parsedMaxAttempts =
      maxAttempts.trim() === "" ? null : Number(maxAttempts);
    const passScoreChanged =
      solutionRevealRule === "ON_PASS_OR_MAX_ATTEMPTS" &&
      savedExam.passScore !==
        (passScoreInput.trim() === "" ? null : Number(passScoreInput));
    return (
      savedExam.courseId !== (courseId || null) ||
      savedExam.isPublished !== isPublished ||
      savedExam.mode !== examMode ||
      isoToDatetimeLocal(savedExam.openAt) !== openAtLocal ||
      isoToDatetimeLocal(savedExam.closeAt) !== closeAtLocal ||
      savedExam.essayUploadGraceMinutes !== parsedGrace ||
      savedExam.hasPart4 !== hasPart4 ||
      savedExam.solutionRevealRule !== solutionRevealRule ||
      passScoreChanged ||
      savedExam.maxAttempts !== parsedMaxAttempts
    );
  }, [
    savedExam,
    courseId,
    isPublished,
    examMode,
    openAtLocal,
    closeAtLocal,
    essayUploadGraceMinutes,
    hasPart4,
    solutionRevealRule,
    passScoreInput,
    maxAttempts,
  ]);

  async function uploadAssetToR2(
    file: File,
    purpose: "EXAM_PDF" | "SOLUTION_PDF"
  ) {
    const isExam = purpose === "EXAM_PDF";
    const setUploading = isExam ? setUploadingExamPdf : setUploadingSolutionPdf;
    const setStep = isExam ? setExamUploadStep : setSolutionUploadStep;
    const setErr = isExam ? setExamUploadError : setSolutionUploadError;

    setErr(null);
    setStep(null);

    if (!ALLOWED_UPLOAD_MIMES.has(file.type)) {
      setErr(
        "Chỉ hỗ trợ tệp PDF hoặc ảnh PNG, JPG, WEBP. Vui lòng chọn tệp khác."
      );
      return;
    }
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      setErr("Dung lượng tệp không hợp lệ hoặc vượt quá giới hạn 25MB.");
      return;
    }

    setUploading(true);
    try {
      setStep("Đang tạo liên kết tải lên R2...");
      const presignRes = await fetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose,
          contentType: file.type,
          contentLength: file.size,
        }),
      });
      if (!presignRes.ok) {
        setErr(
          await extractApiError(
            presignRes,
            "Không thể khởi tạo liên kết tải lên Cloudflare R2."
          )
        );
        setStep(null);
        return;
      }

      const { uploadUrl, key } = (await presignRes.json()) as {
        uploadUrl: string;
        key: string;
      };

      setStep("Đang tải tệp trực tiếp lên R2...");
      const putRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!putRes.ok) {
        setErr(
          `Tải tệp lên kho lưu trữ thất bại (HTTP ${putRes.status}). Vui lòng kiểm tra kết nối hoặc cấu hình CORS của R2.`
        );
        setStep(null);
        return;
      }

      if (!isMountedRef.current) {
        cleanupOrphanExamAsset(key, true);
        return;
      }

      const prevKey = isExam
        ? examPdfKeyRef.current
        : solutionPdfKeyRef.current;
      unsavedUploadedKeysRef.current.add(key);
      if (
        prevKey &&
        prevKey !== key &&
        unsavedUploadedKeysRef.current.has(prevKey)
      ) {
        cleanupOrphanExamAsset(prevKey, false);
      }

      const nextBlobUrl = URL.createObjectURL(file);
      if (isExam) {
        if (localExamBlobRef.current) {
          URL.revokeObjectURL(localExamBlobRef.current);
        }
        localExamBlobRef.current = nextBlobUrl;
        setLocalExamPreviewUrl(nextBlobUrl);
        setLocalExamMime(file.type);
        setLocalExamName(file.name);
        setExamPdfKey(key);
        setExamUploadStep(`Đã tải lên R2 (${file.name})`);
      } else {
        if (localSolutionBlobRef.current) {
          URL.revokeObjectURL(localSolutionBlobRef.current);
        }
        localSolutionBlobRef.current = nextBlobUrl;
        setLocalSolutionPreviewUrl(nextBlobUrl);
        setLocalSolutionMime(file.type);
        setLocalSolutionName(file.name);
        setSolutionPdfKey(key);
        setSolutionUploadStep(`Đã tải lên R2 (${file.name})`);
      }
    } catch (err) {
      setErr(
        err instanceof Error
          ? err.message
          : "Không thể tải tệp lên Cloudflare R2. Vui lòng thử lại."
      );
      setStep(null);
    } finally {
      setUploading(false);
    }
  }

  function handleClearSolutionPdf() {
    const prevKey = solutionPdfKeyRef.current;
    if (prevKey && unsavedUploadedKeysRef.current.has(prevKey)) {
      cleanupOrphanExamAsset(prevKey, false);
    }
    setSolutionPdfKey(null);
    setSolutionUploadStep(null);
    setSolutionUploadError(null);
    setShowSolutionPreview(false);
    if (localSolutionBlobRef.current) {
      URL.revokeObjectURL(localSolutionBlobRef.current);
      localSolutionBlobRef.current = null;
    }
    setLocalSolutionPreviewUrl(null);
    setLocalSolutionMime(null);
    setLocalSolutionName(null);
    setServerAssetUrls((prev) => ({ ...prev, solutionPdfUrl: null }));
  }

  function handleRevealRuleChange(nextRule: SolutionRevealRule) {
    setSolutionRevealRule(nextRule);
    setFormError(null);
    if (nextRule === "ON_PASS_OR_MAX_ATTEMPTS" && examMode !== "PRACTICE") {
      setExamMode("PRACTICE");
      setFormStatus(
        "Đã tự động chuyển sang chế độ Luyện tập vì quy tắc mở lời giải theo điểm đạt chỉ áp dụng cho Luyện tập."
      );
    }
  }

  function validateBeforeSubmit(): string | null {
    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 2 || trimmedTitle.length > 200) {
      return "Tên đề thi phải có từ 2 đến 200 ký tự.";
    }
    if (!examPdfKey.trim()) {
      return "Vui lòng tải lên tệp PDF hoặc ảnh đề gốc ở khung bên trái trước khi lưu.";
    }
    if (uploadingExamPdf || uploadingSolutionPdf) {
      return "Hệ thống đang tải tệp lên R2. Vui lòng chờ hoàn tất rồi nhấn lưu.";
    }

    const totalQuestions =
      questionsSchema.part1.length +
      questionsSchema.part2.length +
      questionsSchema.part3.length +
      questionsSchema.part4.length;
    if (totalQuestions < 1) {
      return "Đề thi cần ít nhất 1 câu hỏi. Bạn có thể bấm 'Dán nhanh đáp án' hoặc 'Mẫu GDPT 2018'.";
    }

    for (const [label, list] of [
      ["Phần I", questionsSchema.part1],
      ["Phần II", questionsSchema.part2],
      ["Phần III", questionsSchema.part3],
      ["Phần IV", questionsSchema.part4],
    ] as const) {
      const dup = findDuplicateQuestionNumber(list);
      if (dup !== null) {
        return `${label} đang bị trùng số câu ${dup}.`;
      }
      for (const q of list) {
        if (!Number.isFinite(q.maxScore) || q.maxScore <= 0 || q.maxScore > 100) {
          return `${label} câu ${q.questionNumber} có điểm tối đa không hợp lệ.`;
        }
      }
    }

    for (const q of questionsSchema.part1) {
      if (!answerKey.part1[String(q.questionNumber)]) {
        return `Phần I câu ${q.questionNumber} chưa chọn đáp án đúng.`;
      }
    }

    for (const q of questionsSchema.part2) {
      const quad = answerKey.part2[String(q.questionNumber)];
      if (!quad || quad.length !== 4) {
        return `Phần II câu ${q.questionNumber} cần đủ 4 đáp án Đúng/Sai.`;
      }
    }

    for (const q of questionsSchema.part3) {
      const variants = answerKey.part3[String(q.questionNumber)] ?? [];
      if (variants.length === 0 || variants.some((v) => v.trim() === "")) {
        return `Phần III câu ${q.questionNumber} chưa có đáp án hợp lệ.`;
      }
      if (variants.some((v) => v.trim().length > MAX_SHORT_ANSWER_LENGTH)) {
        return `Phần III câu ${q.questionNumber} có phương án vượt quá ${MAX_SHORT_ANSWER_LENGTH} ký tự.`;
      }
    }

    const durationNum = Number(durationMinutes);
    if (!Number.isInteger(durationNum) || durationNum < 1 || durationNum > 600) {
      return "Thời gian làm bài phải là số nguyên từ 1 đến 600 phút.";
    }
    const attemptsNum = Number(maxAttempts);
    if (!Number.isInteger(attemptsNum) || attemptsNum < 1 || attemptsNum > 100) {
      return "Số lượt làm tối đa phải là số nguyên từ 1 đến 100.";
    }
    if (essayUploadGraceMinutes.trim() === "") {
      return "Vui lòng nhập thời gian bù nộp tự luận (số nguyên từ 0 đến 60 phút).";
    }
    const graceNum = Number(essayUploadGraceMinutes);
    if (!Number.isInteger(graceNum) || graceNum < 0 || graceNum > 60) {
      return "Thời gian bù nộp tự luận phải là số nguyên từ 0 đến 60 phút.";
    }
    if (maxTabSwitches.trim() === "") {
      return "Vui lòng nhập số lần chuyển tab tối đa (số nguyên từ 0 đến 100).";
    }
    const tabNum = Number(maxTabSwitches);
    if (!Number.isInteger(tabNum) || tabNum < 0 || tabNum > 100) {
      return "Số lần chuyển tab tối đa phải là số nguyên từ 0 đến 100.";
    }

    const openIso = datetimeLocalToIso(openAtLocal);
    const closeIso = datetimeLocalToIso(closeAtLocal);
    if (openAtLocal.trim() !== "" && openIso === null) {
      return "Thời gian mở đề không hợp lệ.";
    }
    if (closeAtLocal.trim() !== "" && closeIso === null) {
      return "Thời gian đóng đề không hợp lệ.";
    }
    if (
      openIso &&
      closeIso &&
      new Date(openIso).getTime() >= new Date(closeIso).getTime()
    ) {
      return "Thời gian mở đề phải sớm hơn thời gian đóng đề.";
    }

    if (solutionYoutubeUrl.trim() !== "" && youtubeEmbedPreview === null) {
      return "Đường dẫn YouTube video chữa đề không hợp lệ. Vui lòng nhập URL youtube.com hoặc youtu.be.";
    }

    if (solutionRevealRule === "ON_PASS_OR_MAX_ATTEMPTS") {
      if (examMode !== "PRACTICE") {
        return "Quy tắc mở lời giải theo điểm đạt chỉ áp dụng cho đề ở chế độ Luyện tập.";
      }
      const rawPass = passScoreInput.trim();
      const passScoreNum = rawPass === "" ? null : Number(rawPass);
      if (
        passScoreNum === null ||
        !Number.isFinite(passScoreNum) ||
        passScoreNum <= 0 ||
        passScoreNum > totalMaxScore
      ) {
        return `Vui lòng nhập điểm đạt hợp lệ (0 < điểm đạt <= ${totalMaxScore}).`;
      }
    }

    return null;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    setFormError(null);
    setFormStatus(null);

    const validationError = validateBeforeSubmit();
    if (validationError) {
      setFormError(validationError);
      return;
    }

    const openIso = datetimeLocalToIso(openAtLocal);
    const closeIso = datetimeLocalToIso(closeAtLocal);
    const passScoreNum =
      solutionRevealRule === "ON_PASS_OR_MAX_ATTEMPTS" &&
      passScoreInput.trim() !== ""
        ? Number(passScoreInput.trim())
        : null;

    const payload = {
      title: title.trim(),
      courseId: courseId || null,
      lessonId: courseId && lessonId ? lessonId : null,
      mode: examMode,
      isPublicTrial,
      isFreePreview,
      examPdfKey,
      solutionPdfKey: solutionPdfKey || null,
      solutionYoutubeUrl: solutionYoutubeUrl.trim() || null,
      solutionRevealRule,
      passScore: passScoreNum,
      openAt: openIso,
      closeAt: closeIso,
      durationMinutes: Number(durationMinutes),
      hardCutoffAtClose,
      essayUploadGraceMinutes: Number(essayUploadGraceMinutes),
      maxAttempts: Number(maxAttempts),
      maxTabSwitches: Number(maxTabSwitches),
      autoSubmitOnMaxTab,
      trueFalseScoringMode,
      questionsSchema,
      answerKey: {
        part1: answerKey.part1,
        part2: answerKey.part2,
        part3: Object.fromEntries(
          Object.entries(answerKey.part3).map(([k, variants]) => [
            k,
            variants.map((v) => v.trim()),
          ])
        ),
      },
      isPublished,
    };

    setSaving(true);
    try {
      if (mode === "create") {
        const res = await fetch("/api/admin/exams", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          setFormError(
            await extractApiError(
              res,
              "Không thể tạo đề thi. Vui lòng kiểm tra lại các thông tin."
            )
          );
          return;
        }
        const data = (await res.json()) as { exam: { id: string } };
        savedKeysRef.current = new Set(
          [examPdfKey, solutionPdfKey].filter((k): k is string => Boolean(k))
        );
        unsavedUploadedKeysRef.current.delete(examPdfKey);
        if (solutionPdfKey) {
          unsavedUploadedKeysRef.current.delete(solutionPdfKey);
        }
        isRedirectingRef.current = true;
        router.push(`/admin/exams/${data.exam.id}?created=1`);
        router.refresh();
        return;
      }

      const examId = savedExam?.id;
      if (!examId) {
        setFormError("Không xác định được mã đề thi để cập nhật.");
        return;
      }

      const res = await fetch(`/api/admin/exams/${examId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          ...(regradeExistingAttempts ? { regradeExistingAttempts: true } : {}),
        }),
      });
      if (!res.ok) {
        setFormError(
          await extractApiError(res, "Không thể cập nhật đề thi.")
        );
        return;
      }

      const patchJson = (await res.json()) as {
        regradedAttemptCount?: number;
      };

      const [detailRes, assetsRes] = await Promise.all([
        fetch(`/api/admin/exams/${examId}`, { cache: "no-store" }),
        fetch(`/api/admin/exams/${examId}/assets`, { cache: "no-store" }),
      ]);
      const nextSavedKeys = new Set<string>();
      if (detailRes.ok) {
        const detailJson = (await detailRes.json()) as { exam: ExamDetailDto };
        if (detailJson.exam.examPdfKey) nextSavedKeys.add(detailJson.exam.examPdfKey);
        if (detailJson.exam.solutionPdfKey) {
          nextSavedKeys.add(detailJson.exam.solutionPdfKey);
        }
        const synced = extractSyncedFormFieldsFromExamDetail(detailJson.exam);
        setSavedExam(detailJson.exam);
        setTitle(synced.title);
        setCourseId(synced.courseId);
        setLessonId(synced.lessonId);
        setIsPublicTrial(synced.isPublicTrial);
        setIsFreePreview(synced.isFreePreview);
        setIsPublished(synced.isPublished);
        setExamMode(synced.examMode);
        setDurationMinutes(synced.durationMinutes);
        setMaxAttempts(synced.maxAttempts);
        setOpenAtLocal(synced.openAtLocal);
        setCloseAtLocal(synced.closeAtLocal);
        setHardCutoffAtClose(synced.hardCutoffAtClose);
        setEssayUploadGraceMinutes(synced.essayUploadGraceMinutes);
        setMaxTabSwitches(synced.maxTabSwitches);
        setAutoSubmitOnMaxTab(synced.autoSubmitOnMaxTab);
        setTrueFalseScoringMode(synced.trueFalseScoringMode);
        setSolutionRevealRule(synced.solutionRevealRule);
        setPassScoreInput(synced.passScoreInput);
        setExamPdfKey(synced.examPdfKey);
        setSolutionPdfKey(synced.solutionPdfKey);
        setSolutionYoutubeUrl(synced.solutionYoutubeUrl);
        setQuestionsSchema(synced.questionsSchema);
        setAnswerKey(synced.answerKey);
      } else {
        if (examPdfKey) nextSavedKeys.add(examPdfKey);
        if (solutionPdfKey) nextSavedKeys.add(solutionPdfKey);
      }
      savedKeysRef.current = nextSavedKeys;
      for (const savedKey of nextSavedKeys) {
        unsavedUploadedKeysRef.current.delete(savedKey);
      }
      if (assetsRes.ok) {
        const assetsJson = (await assetsRes.json()) as ExamAssetUrlsDto;
        setServerAssetUrls(assetsJson);
      }

      setRegradeExistingAttempts(false);
      const regradedCount = patchJson.regradedAttemptCount ?? 0;
      setFormStatus(
        regradedCount > 0
          ? `Đã lưu thay đổi đề thi và chấm lại Phần I–III cho ${regradedCount} lượt làm bài.`
          : "Đã lưu thay đổi đề thi thành công."
      );
      router.refresh();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Không thể kết nối máy chủ khi lưu đề thi."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-sm text-[#52525B]">
          <Link
            href="/admin/exams"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap font-medium text-[#1D4ED8] hover:text-[#1E40AF] sm:min-h-[36px]"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" />
            <span>Ngân hàng đề</span>
          </Link>
          <span aria-hidden="true" className="shrink-0">/</span>
          <span className="min-w-0 truncate font-medium text-[#18181B]">
            {mode === "create"
              ? "Tạo đề thi mới"
              : savedExam?.title ?? "Chỉnh sửa đề thi"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {savedExam && (
            <Link
              href={`/admin/exams/${savedExam.id}/grading`}
              className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                savedExam.waitingEssayCount > 0
                  ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE]"
                  : "border-[#D5DDE8] bg-white text-[#18181B] hover:bg-[#F1F5F9]"
              }`}
            >
              <ClipboardCheck
                className={`h-3.5 w-3.5 ${
                  savedExam.waitingEssayCount > 0
                    ? "text-[#1D4ED8]"
                    : "text-[#52525B]"
                }`}
              />
              <span>
                {savedExam.hasPart4 ? "Chấm bài & Tự luận" : "Xem bài & Nhận xét"}
              </span>
              {savedExam.waitingEssayCount > 0 && (
                <span
                  className={`font-sans tabular-nums rounded border px-1.5 py-0.5 text-xs font-semibold ${BADGE_CLASSES.pending}`}
                >
                  {savedExam.waitingEssayCount} chờ
                </span>
              )}
            </Link>
          )}
          {savedExam && (
            <span
              className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                isPublished ? BADGE_CLASSES.active : BADGE_CLASSES.draft
              }`}
            >
              {isPublished ? "Đang phát hành" : "Bản nháp"}
            </span>
          )}
          <span
            className={`tabular-nums rounded-md border px-2.5 py-1 text-xs font-semibold ${BADGE_CLASSES.accent}`}
          >
            Tổng {totalMaxScore} điểm
          </span>
        </div>
      </div>

      <div>
        <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#18181B] sm:text-2xl">
          {mode === "create"
            ? "Tạo đề thi & Bảng đáp án GDPT 2018"
            : savedExam?.title ?? "Cập nhật đề thi"}
        </h1>
        <p className="mt-1 text-sm text-[#52525B]">
          Tải đề PDF hoặc ảnh ở khung trái; cấu hình đáp án 4 phần và lịch theo ca ở khung phải.
        </p>
      </div>

      {formError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      {formStatus && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm text-[#047857]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formStatus}</span>
        </div>
      )}

      {mode === "edit" && savedExam && savedExam.attemptCount > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs text-[#B45309]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-0.5">
            <p className="font-semibold">
              Cảnh báo: Đề thi đã có {savedExam.attemptCount} lượt làm bài (
              {savedExam.finishedAttemptCount} bài đã nộp)
            </p>
            <p>
              Việc chỉnh sửa đáp án, thang điểm hoặc cách chấm Đúng/Sai sẽ không tự động thay đổi điểm các bài đã nộp trừ khi bạn tick chọn &ldquo;Chấm lại điểm Phần I–III&rdquo; ở thanh lưu bên dưới.
            </p>
          </div>
        </div>
      )}

      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* Left Column: Original Exam PDF/Image + Solution PDF + YouTube */}
        <div className="min-w-0 space-y-4 xl:sticky xl:top-20 xl:self-start">
          <section
            aria-label="Tệp đề thi gốc"
            className="wdh-card overflow-hidden"
          >
            <div className="wdh-panel-head flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A]">
                  1. Đề thi gốc (PDF hoặc ảnh){" "}
                  <span className="text-[#B91C1C]">*</span>
                </h2>
                <p className="mt-0.5 text-xs text-[#475569]">
                  Giữ nguyên công thức Toán/Lý/Hóa/Sinh; lưu riêng tư trên R2 (tối đa 25MB).
                </p>
              </div>
              {examPdfKey && (
                <span
                  className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${BADGE_CLASSES.active}`}
                >
                  Đã sẵn sàng
                </span>
              )}
            </div>
            <div className="space-y-3 p-4">

            <div>
              <label
                htmlFor="exam-pdf-file"
                className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[#BFDBFE] bg-[#EFF6FF]/60 px-4 py-2.5 text-sm font-medium text-[#1D4ED8] transition-colors duration-150 hover:bg-[#EFF6FF]"
              >
                {uploadingExamPdf ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                <span>
                  {uploadingExamPdf
                    ? "Đang tải tệp đề lên R2..."
                    : examPdfKey
                      ? "Thay đổi tệp đề gốc (PDF / Ảnh)"
                      : "Chọn tệp đề thi gốc (PDF, PNG, JPG, WEBP)"}
                </span>
              </label>
              <input
                id="exam-pdf-file"
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                disabled={uploadingExamPdf}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void uploadAssetToR2(file, "EXAM_PDF");
                  }
                  e.target.value = "";
                }}
                className="sr-only"
              />
              {examUploadStep && (
                <p className="mt-1.5 text-xs font-medium text-[#1D4ED8]">
                  {examUploadStep}
                </p>
              )}
              {examUploadError && (
                <p role="alert" className="mt-1.5 text-xs text-[#B91C1C]">
                  {examUploadError}
                </p>
              )}
            </div>

            {examPreviewSrc ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-[#52525B]">
                  <span className="truncate font-medium text-[#18181B]">
                    {localExamName ?? "Xem trước đề gốc"}
                  </span>
                  <a
                    href={examPreviewSrc}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] sm:min-h-[32px] shrink-0 items-center gap-1 font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
                  >
                    <span>Mở tab mới</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                <div className="h-[340px] overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#F1F5F9]/60 lg:h-[420px]">
                  {examPreviewIsImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={examPreviewSrc}
                      alt="Xem trước ảnh đề thi"
                      className="h-full w-full object-contain bg-white"
                    />
                  ) : (
                    <iframe
                      title="Xem trước đề thi PDF"
                      src={examPreviewSrc}
                      className="h-full w-full bg-white"
                    />
                  )}
                </div>
              </div>
            ) : (
              <div className="flex min-h-[168px] flex-col items-center justify-center rounded-lg border border-dashed border-[#D5DDE8] bg-[#F8FAFC] px-4 py-8 text-center">
                <FileText className="h-7 w-7 text-[#52525B]" />
                <p className="mt-2 text-sm font-medium text-[#18181B]">
                  {examPdfKey
                    ? "Đã gắn tệp đề trên R2 (không tạo được URL xem trước cục bộ)."
                    : "Chưa có đề thi gốc."}
                </p>
                <p className="mt-1 max-w-[36ch] text-xs text-[#52525B]">
                  Chọn file PDF hoặc ảnh chụp trang đề để xem trước trực tiếp trong khi nhập đáp án ở bên phải.
                </p>
              </div>
            )}
            </div>
          </section>

          <section
            aria-label="Tài liệu và video lời giải"
            className="wdh-card overflow-hidden"
          >
            <div className="wdh-panel-head px-4 py-3">
              <h2 className="text-sm font-bold text-[#0F172A]">
                2. Lời giải chi tiết &amp; Video chữa đề (tùy chọn)
              </h2>
              <p className="mt-0.5 text-xs text-[#475569]">
                Tự động khóa an toàn và chỉ mở cho học sinh đúng theo quy tắc công bố đáp án.
              </p>
            </div>
            <div className="space-y-3.5 p-4">

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="solution-pdf-file"
                  className="text-xs font-medium text-[#18181B]"
                >
                  File PDF / ảnh lời giải chi tiết
                </label>
                {solutionPdfKey && (
                  <button
                    type="button"
                    onClick={handleClearSolutionPdf}
                    className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded px-2 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Gỡ lời giải</span>
                  </button>
                )}
              </div>

              <label
                htmlFor="solution-pdf-file"
                className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9]"
              >
                {uploadingSolutionPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" />
                ) : (
                  <Upload className="h-3.5 w-3.5 text-[#1D4ED8]" />
                )}
                <span>
                  {uploadingSolutionPdf
                    ? "Đang tải lời giải lên R2..."
                    : solutionPdfKey
                      ? "Thay đổi file lời giải PDF/ảnh"
                      : "Tải lên file PDF/ảnh lời giải"}
                </span>
              </label>
              <input
                id="solution-pdf-file"
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                disabled={uploadingSolutionPdf}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void uploadAssetToR2(file, "SOLUTION_PDF");
                  }
                  e.target.value = "";
                }}
                className="sr-only"
              />
              {solutionUploadStep && (
                <p className="text-xs font-medium text-[#047857]">
                  {solutionUploadStep}
                </p>
              )}
              {solutionUploadError && (
                <p role="alert" className="text-xs text-[#B91C1C]">
                  {solutionUploadError}
                </p>
              )}

              {solutionPreviewSrc && (
                <div className="space-y-2 rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-[#18181B]">
                      {localSolutionName ?? "Tài liệu lời giải đã gắn"}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowSolutionPreview((prev) => !prev)}
                        className="min-h-[44px] sm:min-h-[30px] cursor-pointer font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
                      >
                        {showSolutionPreview ? "Ẩn xem trước" : "Xem trước"}
                      </button>
                      <a
                        href={solutionPreviewSrc}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] sm:min-h-[32px] items-center gap-1 font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
                      >
                        <span>Tab mới</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>

                  {showSolutionPreview && (
                    <div className="h-64 overflow-hidden rounded border border-[#D5DDE8] bg-white">
                      {solutionPreviewIsImage ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={solutionPreviewSrc}
                          alt="Xem trước ảnh lời giải"
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <iframe
                          title="Xem trước PDF lời giải"
                          src={solutionPreviewSrc}
                          className="h-full w-full"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-[#D5DDE8] pt-3">
              <label
                htmlFor="solution-youtube-url"
                className="flex items-center gap-1.5 text-xs font-medium text-[#18181B]"
              >
                <Film className="h-3.5 w-3.5 text-[#1D4ED8]" />
                <span>Link video YouTube chữa đề (Unlisted / Công khai)</span>
              </label>
              <input
                id="solution-youtube-url"
                form="exam-builder-form"
                type="url"
                value={solutionYoutubeUrl}
                onChange={(e) => setSolutionYoutubeUrl(e.target.value)}
                placeholder="VD: https://youtu.be/..."
                className="w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B] placeholder:text-[#52525B]"
              />
              {solutionYoutubeUrl.trim() !== "" && !youtubeEmbedPreview && (
                <p className="text-xs text-[#B45309]">
                  Đường dẫn YouTube chưa đúng định dạng (hỗ trợ youtube.com/watch?v=..., youtu.be/..., shorts/...).
                </p>
              )}
              {youtubeEmbedPreview && (
                <div className="aspect-video overflow-hidden rounded-lg border border-[#D5DDE8] bg-black">
                  <iframe
                    src={youtubeEmbedPreview}
                    title="Xem trước video chữa đề YouTube"
                    className="h-full w-full"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                </div>
              )}
            </div>
            </div>
          </section>
        </div>

        {/* Right Column: Config, Rules, Answer Grid & Class Overrides */}
        <div className="min-w-0 space-y-5">
          <form
            id="exam-builder-form"
            noValidate
            onSubmit={handleSubmit}
            className="space-y-5"
          >
          {/* Basic Info & Curriculum Binding */}
          <section
            aria-label="Thông tin chung và gắn khóa học"
            className="wdh-card overflow-hidden"
          >
            <div className="wdh-panel-head">
              <h2 className="text-base font-bold tracking-[-0.01em] text-[#0F172A]">
                Thông tin đề thi &amp; Phạm vi học liệu
              </h2>
            </div>
            <div className="space-y-4 p-5">

            <div>
              <label
                htmlFor="exam-title"
                className="block text-sm font-medium text-[#18181B]"
              >
                Tên đề thi <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                id="exam-title"
                type="text"
                required
                minLength={2}
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="VD: Đề thi thử THPT QG 2026"
                className="mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B] placeholder:text-[#52525B]"
              />
            </div>

            <div className="grid min-w-0 gap-4">
              <div className="min-w-0">
                <label
                  htmlFor="exam-course"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Gắn vào Khóa học
                </label>
                <Select
                  id="exam-course"
                  value={courseId}
                  onChange={(e) => {
                    const nextCourseId = e.target.value;
                    if (
                      mode === "edit" &&
                      savedExam &&
                      savedExam.classOverrides.length > 0 &&
                      (nextCourseId || null) !== savedExam.courseId &&
                      (courseId || null) === savedExam.courseId
                    ) {
                      setPendingCourseId(nextCourseId);
                      return;
                    }
                    setCourseId(nextCourseId);
                    setLessonId("");
                  }}
                  className="mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                >
                  <option value="">Độc lập (không gắn khóa học)</option>
                  {coursePicker.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.title}
                    </option>
                  ))}
                </Select>
                {mode === "edit" &&
                  savedExam &&
                  savedExam.classOverrides.length > 0 &&
                  (courseId || null) !== savedExam.courseId && (
                    <p className="mt-1.5 text-xs font-medium text-[#B45309]">
                      Lưu ý: Khi bấm &ldquo;Lưu thay đổi&rdquo;, toàn bộ{" "}
                      {savedExam.classOverrides.length} cấu hình lịch riêng theo ca của khóa học cũ sẽ bị xóa.
                    </p>
                  )}
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="exam-lesson"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Gắn vào Bài học (tùy chọn)
                </label>
                <Select
                  id="exam-lesson"
                  value={lessonId}
                  disabled={!courseId}
                  onChange={(e) => setLessonId(e.target.value)}
                  className="mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                >
                  <option value="">
                    {courseId
                      ? "Áp dụng chung cho cả khóa học"
                      : "Chọn khóa học trước để gắn bài học"}
                  </option>
                  {lessonOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.groupLabel} — {item.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {!courseId && (
              <div className="flex items-start gap-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs text-[#1D4ED8]">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Đề độc lập phù hợp làm <strong>Đề thi thử Freemium công khai</strong> trên trang giới thiệu để thu hút học sinh mới. Bật tùy chọn thi thử công khai bên dưới nếu muốn mở tự do.
                </span>
              </div>
            )}

            <div className="space-y-1.5 border-t border-[#E2E8F0] pt-3">
              <label
                htmlFor="exam-public-trial"
                className="flex min-h-[44px] cursor-pointer items-start gap-2.5 py-1.5 text-sm text-[#0F172A] sm:min-h-[36px]"
              >
                <input
                  id="exam-public-trial"
                  type="checkbox"
                  checked={isPublicTrial}
                  onChange={(e) => setIsPublicTrial(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#CBD5E1] accent-[#1D4ED8]"
                />
                <span>
                  Đề thi thử Freemium công khai (học sinh chưa ghi danh khóa vẫn làm thử được)
                </span>
              </label>

              <label
                htmlFor="exam-free-preview"
                className="flex min-h-[44px] cursor-pointer items-start gap-2.5 py-1.5 text-sm text-[#0F172A] sm:min-h-[36px]"
              >
                <input
                  id="exam-free-preview"
                  type="checkbox"
                  checked={isFreePreview}
                  onChange={(e) => setIsFreePreview(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#CBD5E1] accent-[#1D4ED8]"
                />
                <span>
                  Cho phép học thử miễn phí (bỏ qua khóa học phí trong khóa học)
                </span>
              </label>

              <label
                htmlFor="exam-published"
                className="flex min-h-[44px] cursor-pointer items-start gap-2.5 py-1.5 text-sm font-medium text-[#0F172A] sm:min-h-[36px]"
              >
                <input
                  id="exam-published"
                  type="checkbox"
                  checked={isPublished}
                  onChange={(e) => setIsPublished(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#CBD5E1] accent-[#1D4ED8]"
                />
                <span>Phát hành đề thi (hiển thị cho học sinh)</span>
              </label>
            </div>
            </div>
          </section>

          {/* Timing, Anti-Cheat, Scoring & Reveal Rules */}
          <section
            aria-label="Chế độ thi, thời gian và quy tắc mở lời giải"
            className="space-y-4 rounded-xl border border-[#D5DDE8] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05)] p-5"
          >
            <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
              Thời gian, Chống gian lận & Quy tắc mở lời giải
            </h2>

            <div className="grid min-w-0 items-end gap-4 sm:grid-cols-[minmax(165px,1.4fr)_1fr_1fr]">
              <div className="min-w-0">
                <label
                  htmlFor="exam-mode"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Chế độ làm bài
                </label>
                <Select
                  id="exam-mode"
                  value={examMode}
                  onChange={(e) => setExamMode(e.target.value as ExamMode)}
                  className="mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                >
                  <option value="PRACTICE">Luyện tập</option>
                  <option value="TIMED_EXAM">Kiểm tra có giờ</option>
                </Select>
              </div>

              <div>
                <label
                  htmlFor="exam-duration"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Thời lượng (phút)
                </label>
                <input
                  id="exam-duration"
                  type="number"
                  min={1}
                  max={600}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(e.target.value)}
                  className="font-sans tabular-nums mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                />
              </div>

              <div>
                <label
                  htmlFor="exam-max-attempts"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Số lượt tối đa
                </label>
                <input
                  id="exam-max-attempts"
                  type="number"
                  min={1}
                  max={100}
                  value={maxAttempts}
                  onChange={(e) => setMaxAttempts(e.target.value)}
                  className="font-sans tabular-nums mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                />
              </div>
            </div>

            <div className="grid items-end gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="exam-open-at"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Thời gian mở đề (mặc định)
                </label>
                <input
                  id="exam-open-at"
                  type="datetime-local"
                  value={openAtLocal}
                  onChange={(e) => setOpenAtLocal(e.target.value)}
                  className="font-sans tabular-nums mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                />
              </div>

              <div>
                <label
                  htmlFor="exam-close-at"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Thời gian đóng đề (mặc định)
                </label>
                <input
                  id="exam-close-at"
                  type="datetime-local"
                  value={closeAtLocal}
                  onChange={(e) => setCloseAtLocal(e.target.value)}
                  className="font-sans tabular-nums mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                />
              </div>
            </div>

            <div
              className={`rounded-lg border p-3.5 transition-colors duration-150 ${
                hasPart4
                  ? "border-[#BFDBFE] bg-[#EFF6FF]/60"
                  : "border-[#D5DDE8] bg-[#F8FAFC]/60"
              }`}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="exam-grace-minutes"
                    className="block text-sm font-medium text-[#18181B]"
                  >
                    Bù giờ nộp ảnh Tự luận (phút)
                  </label>
                  <input
                    id="exam-grace-minutes"
                    type="number"
                    min={0}
                    max={60}
                    value={essayUploadGraceMinutes}
                    onChange={(e) => setEssayUploadGraceMinutes(e.target.value)}
                    className="font-sans tabular-nums mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                  />
                  <p className="mt-1 text-xs text-[#52525B]">
                    {hasPart4
                      ? "Đề đang có Phần IV: ở 00:00 hệ thống sẽ khóa Phần I–III và mở thêm cửa sổ bù giờ này để HS chụp ảnh vở."
                      : "Chỉ áp dụng khi đề có câu tự luận Phần IV (mặc định 5 phút)."}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="exam-max-tab"
                    className="block text-sm font-medium text-[#18181B]"
                  >
                    Số lần rời tab cảnh báo tối đa
                  </label>
                  <input
                    id="exam-max-tab"
                    type="number"
                    min={0}
                    max={100}
                    value={maxTabSwitches}
                    onChange={(e) => setMaxTabSwitches(e.target.value)}
                    className="font-sans tabular-nums mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                  />
                  <p className="mt-1 text-xs text-[#52525B]">
                    Tự động miễn trừ đếm rời tab khi học sinh mở camera chụp ảnh bài tự luận.
                  </p>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
                <label
                  htmlFor="exam-hard-cutoff"
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-xs text-[#18181B]"
                >
                  <input
                    id="exam-hard-cutoff"
                    type="checkbox"
                    checked={hardCutoffAtClose}
                    onChange={(e) => setHardCutoffAtClose(e.target.checked)}
                    className="h-4 w-4 rounded border-[#D5DDE8] accent-[#1D4ED8]"
                  />
                  <span>Chặn nộp bài sau giờ đóng đề</span>
                </label>

                <label
                  htmlFor="exam-auto-submit-tab"
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-xs text-[#18181B]"
                >
                  <input
                    id="exam-auto-submit-tab"
                    type="checkbox"
                    checked={autoSubmitOnMaxTab}
                    onChange={(e) => setAutoSubmitOnMaxTab(e.target.checked)}
                    className="h-4 w-4 rounded border-[#D5DDE8] accent-[#1D4ED8]"
                  />
                  <span>Tự thu bài nếu vượt quá số lần rời tab</span>
                </label>
              </div>
            </div>

            <div className="grid min-w-0 gap-4 border-t border-[#D5DDE8] pt-4">
              <div className="min-w-0">
                <label
                  htmlFor="exam-tf-mode"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Cách chấm Phần II (Đúng/Sai 4 ý)
                </label>
                <Select
                  id="exam-tf-mode"
                  value={trueFalseScoringMode}
                  onChange={(e) =>
                    setTrueFalseScoringMode(
                      e.target.value as TrueFalseScoringMode
                    )
                  }
                  className="mt-1.5 w-full min-h-[44px] sm:min-h-[40px] min-w-0 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                >
                  {TF_SCORING_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="exam-reveal-rule"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Quy tắc mở đáp án &amp; lời giải
                </label>
                <Select
                  id="exam-reveal-rule"
                  value={solutionRevealRule}
                  onChange={(e) =>
                    handleRevealRuleChange(
                      e.target.value as SolutionRevealRule
                    )
                  }
                  className="mt-1.5 w-full min-h-[44px] sm:min-h-[40px] min-w-0 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                >
                  {REVEAL_RULE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <p className="rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-3.5 py-2 text-xs text-[#52525B]">
              {activeRevealRuleOption.description}
            </p>

            {solutionRevealRule === "ON_PASS_OR_MAX_ATTEMPTS" && (
              <div className="space-y-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/70 p-3.5">
                <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
                  <div>
                    <label
                      htmlFor="exam-pass-score"
                      className="block text-sm font-medium text-[#18181B]"
                    >
                      Điểm đạt chuẩn để mở lời giải{" "}
                      <span className="text-[#B91C1C]">*</span>
                    </label>
                    <input
                      id="exam-pass-score"
                      type="number"
                      step="any"
                      min="0"
                      max={totalMaxScore > 0 ? totalMaxScore : undefined}
                      value={passScoreInput}
                      onChange={(e) => setPassScoreInput(e.target.value)}
                      placeholder={`Ví dụ: ${
                        totalMaxScore > 0
                          ? Math.max(0.5, Math.round(totalMaxScore * 8) / 10)
                          : 8
                      }`}
                      className="font-sans tabular-nums mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
                    />
                  </div>
                  <p className="tabular-nums text-xs text-[#52525B]">
                    Hợp lệ trong khoảng{" "}
                    <strong className="text-[#18181B]">
                      0 &lt; Điểm đạt &le; {totalMaxScore} điểm
                    </strong>
                    . Học sinh đạt ngưỡng này hoặc làm hết {maxAttempts} lượt sẽ được xem lời giải.
                  </p>
                </div>

                {examMode !== "PRACTICE" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                    <span>
                      Quy tắc này chỉ hỗ trợ chế độ Luyện tập (hiện đang chọn Kiểm tra có giờ).
                    </span>
                    <button
                      type="button"
                      onClick={() => setExamMode("PRACTICE")}
                      className="min-h-[44px] sm:min-h-[30px] cursor-pointer rounded bg-[#1D4ED8] px-2.5 py-1 font-medium text-white hover:bg-[#1E40AF]"
                    >
                      Chuyển sang Luyện tập
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Interactive 4-Part Answer Grid */}
          <AnswerGridEditor
            questionsSchema={questionsSchema}
            answerKey={answerKey}
            trueFalseScoringMode={trueFalseScoringMode}
            onChange={(nextSchema, nextKey) => {
              setQuestionsSchema(nextSchema);
              setAnswerKey(nextKey);
            }}
            onOpenRegexModal={() => setRegexModalOpen(true)}
          />

          {/* Submit Action Bar */}
          <div className="space-y-3 rounded-xl border border-[#D5DDE8] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05)] px-5 py-4">
            {mode === "edit" &&
              savedExam &&
              savedExam.finishedAttemptCount > 0 && (
                <label
                  htmlFor="exam-regrade-existing"
                  className={`flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs ${
                    hasObjectiveScoringChanges
                      ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                      : "border-[#D5DDE8] bg-[#F8FAFC] text-[#18181B]"
                  }`}
                >
                  <input
                    id="exam-regrade-existing"
                    type="checkbox"
                    checked={regradeExistingAttempts}
                    onChange={(e) =>
                      setRegradeExistingAttempts(e.target.checked)
                    }
                    className="mt-0.5 h-4 w-4 rounded border-[#D5DDE8] accent-[#1D4ED8]"
                  />
                  <span>
                    <strong>
                      Chấm lại điểm Phần I–III cho{" "}
                      {savedExam.finishedAttemptCount} bài đã nộp
                    </strong>{" "}
                    (giữ nguyên bài làm học sinh và điểm Tự luận Phần IV đã chấm)
                  </span>
                </label>
              )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 text-xs text-[#52525B]">
                {examPdfKey ? (
                  <span>
                    Tổng điểm hiện tại:{" "}
                    <strong className="tabular-nums text-[#18181B]">
                      {totalMaxScore} điểm
                    </strong>
                    {" · "}
                    {questionsSchema.part1.length +
                      questionsSchema.part2.length +
                      questionsSchema.part3.length +
                      questionsSchema.part4.length}{" "}
                    câu hỏi
                  </span>
                ) : (
                  <span>
                    Hãy tải tệp PDF/ảnh đề gốc ở khung trái trước khi lưu đề.
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Link
                  href="/admin/exams"
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-[#D5DDE8] bg-white px-4 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9]"
                >
                  Quay lại
                </Link>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  <span>
                    {mode === "create" ? "Tạo đề thi" : "Lưu thay đổi"}
                  </span>
                </button>
              </div>
            </div>
          </div>
          </form>

          {/* Per-Class Schedule Overrides */}
          {mode === "edit" && savedExam && savedExam.courseId ? (
            <ClassOverridesPanel
              examId={savedExam.id}
              examState={{
                isPublished,
                mode: examMode,
                openAt: savedExam.openAt,
                closeAt: savedExam.closeAt,
                essayUploadGraceMinutes: Number(essayUploadGraceMinutes) || 0,
                hasPart4,
                solutionRevealRule,
                passScore:
                  solutionRevealRule === "ON_PASS_OR_MAX_ATTEMPTS" &&
                  passScoreInput.trim() !== ""
                    ? Number(passScoreInput.trim())
                    : null,
                maxAttempts: Number(maxAttempts) || 1,
              }}
              courseClassGroups={savedExam.courseClassGroups}
              initialOverrides={savedExam.classOverrides}
              hasUnsavedExamChanges={hasUnsavedScheduleChanges}
              hasUnsavedSchedule={hasUnsavedScheduleChanges}
              onOverridesSaved={(savedOverrides: ClassExamOverrideDto[]) => {
                setSavedExam((prev) =>
                  prev ? { ...prev, classOverrides: savedOverrides } : prev
                );
              }}
            />
          ) : (
            <section className="rounded-xl border border-[#D5DDE8] bg-[#F1F5F9]/60 px-5 py-4 text-xs text-[#52525B]">
              <p className="font-semibold text-[#18181B]">
                Lịch mở/đóng riêng theo từng Ca học
              </p>
              <p className="mt-1">
                {mode === "create"
                  ? "Sau khi gắn Khóa học và nhấn Tạo đề thi, bảng cấu hình lịch mở/đóng riêng cho từng ca học (và mốc mở đáp án chung AFTER_ALL_GROUPS_CLOSE) sẽ xuất hiện ngay tại đây."
                  : "Đề thi này hiện là đề độc lập (chưa gắn khóa học) nên không sử dụng lịch ghi đè theo lớp."}
              </p>
            </section>
          )}
        </div>
      </div>

      <RegexAnswerPasteModal
        open={regexModalOpen}
        onClose={() => setRegexModalOpen(false)}
        currentSchema={questionsSchema}
        currentAnswerKey={answerKey}
        onApply={(nextSchema, nextKey, summaryText) => {
          setQuestionsSchema(nextSchema);
          setAnswerKey(nextKey);
          setFormError(null);
          setFormStatus(summaryText);
        }}
      />

      {pendingCourseId !== null && savedExam && (
        <div
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setPendingCourseId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="course-switch-dialog-title"
            onClick={(e) => e.stopPropagation()}
            className="wdh-modal-shell w-full max-w-md overflow-hidden"
          >
            <div className="flex items-start gap-3 border-b border-[#E2E8F0] px-5 py-4">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
              <h2
                id="course-switch-dialog-title"
                className="text-base font-bold text-[#0F172A]"
              >
                Xác nhận đổi khóa học
              </h2>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm leading-relaxed text-[#475569]">
                Đề thi này đang có{" "}
                <strong className="font-semibold text-[#0F172A]">{savedExam.classOverrides.length}</strong> lịch mở/đóng riêng theo ca học. Khi chuyển sang khóa học khác và lưu đề thi, toàn bộ lịch riêng cũ sẽ bị xóa.
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
              <button
                type="button"
                onClick={() => setPendingCourseId(null)}
                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#F1F5F9] sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  setCourseId(pendingCourseId);
                  setLessonId("");
                  setPendingCourseId(null);
                }}
                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg bg-[#B45309] px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-[#92400E] sm:min-h-[38px]"
              >
                Xác nhận đổi khóa học
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
