"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { AttemptStatus, ExamMode } from "@prisma/client";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  MessageCircle,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Wallet,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { parseClassScheduleSlots } from "@/modules/branding/schedule";
import { buildZaloExternalHandoffUrl } from "@/modules/tenant/handoff-url";
import type { PaywallReason } from "@/modules/tuition/paywall";
import {
  DOC_ZOOM_STEP_PCT,
  MAX_DOC_ZOOM_PCT,
  MIN_DOC_ZOOM_PCT,
  buildLessonSyncUrl,
  clampDocumentZoomPct,
  computePresignedRefreshDelayMs,
  reconcileCourseViewerLessonSelection,
} from "@/app/(student)/student/_lib/portal-helpers";

export interface StudentDocumentDto {
  id: string;
  title: string;
  allowDownload: boolean;
  sortOrder: number;
}

export interface StudentVideoDto {
  id: string;
  title: string;
  embedUrl: string;
  sortOrder: number;
}

export interface StudentExamSummaryDto {
  id: string;
  title: string;
  mode: ExamMode;
  paywallLocked?: boolean;
  durationMinutes: number;
  maxAttempts: number;
  totalMaxScore: number;
  hasPart4: boolean;
  availability: "BEFORE_OPEN" | "OPEN" | "CLOSED";
  openAt: string | null;
  closeAt: string | null;
  attemptsUsed: number;
  hasActiveAttempt: boolean;
  latestOrBestScore: number | null;
  latestAttemptStatus: AttemptStatus | null;
}

export interface StudentLessonDto {
  id: string;
  title: string;
  contentNote: string | null;
  isFreePreview: boolean;
  paywallLocked: boolean;
  sortOrder: number;
  documents: StudentDocumentDto[];
  videos: StudentVideoDto[];
  exams: StudentExamSummaryDto[];
}

export interface StudentChapterDto {
  id: string;
  title: string;
  sortOrder: number;
  isLocked: boolean;
  isFreePreview: boolean;
  paywallLocked: boolean;
  lessons: StudentLessonDto[];
}

export interface StudentTermDto {
  id: string;
  title: string;
  sortOrder: number;
  chapters: StudentChapterDto[];
}

export interface StudentCurriculumDto {
  classGroup: {
    id: string;
    name: string;
    joinCode: string;
    scheduleText: string | null;
    zaloGroupUrl: string | null;
  };
  course: {
    id: string;
    title: string;
    slug: string;
    description: string | null;
    gradeLevel: string | null;
  };
  paywall: {
    unlocked: boolean;
    reason: PaywallReason;
    overdueInvoiceId: string | null;
    graceEndsAt: string | null;
  };
  terms: StudentTermDto[];
}

interface ActiveDocumentView {
  id: string;
  url: string;
  allowDownload: boolean;
  title: string;
  fetchedAtMs: number;
  errorRetried: boolean;
}

interface FlattenedLessonEntry {
  termTitle: string;
  chapter: StudentChapterDto;
  lesson: StudentLessonDto;
}

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".avif",
]);

function isImageDocumentUrl(rawUrl: string): boolean {
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    for (const ext of IMAGE_EXTENSIONS) {
      if (pathname.endsWith(ext)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function formatScoreValue(score: number): string {
  const rounded = Math.round(score * 10000) / 10000;
  return String(rounded === 0 ? 0 : rounded);
}

function formatShortViDateTime(iso: string | null): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const AVAILABILITY_BADGE_UI: Record<
  StudentExamSummaryDto["availability"],
  { label: string; badgeClass: string }
> = {
  OPEN: {
    label: "Đang mở",
    badgeClass: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
  },
  BEFORE_OPEN: {
    label: "Chưa mở",
    badgeClass: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
  },
  CLOSED: {
    label: "Đã đóng",
    badgeClass: "border-[#D5DDE8] bg-[#F4F4F0] text-[#52525B]",
  },
};

const PAYWALL_REASON_COPY: Record<
  PaywallReason,
  { title: string; description: string }
> = {
  FREE_CLASS: { title: "", description: "" },
  MANUAL_ACCESS: { title: "", description: "" },
  SETTLED_ALL: { title: "", description: "" },
  WITHIN_GRACE: {
    title: "Bạn có khoản học phí tháng mới đang trong thời gian ân hạn",
    description:
      "Bạn vẫn học tập bình thường trong thời gian ân hạn. Hãy sớm hoàn tất học phí để tránh gián đoạn quyền truy cập bài giảng và đề thi mới.",
  },
  DEFERRED_DEBT: {
    title: "Giáo viên đang cho phép bạn ghi nợ học phí",
    description:
      "Bạn vẫn học tập và làm bài bình thường. Khi thuận tiện, hãy vào trang Học phí & VietQR để đóng từng tháng hoặc nộp gộp nhiều tháng cùng lúc.",
  },
  FIRST_PAYMENT_REQUIRED: {
    title: "Hoàn tất học phí kỳ đầu để mở khóa toàn bộ lớp học",
    description:
      "Hiện bạn đang xem được các bài học thử miễn phí. Sau khi chuyển khoản VietQR và giáo viên xác nhận, toàn bộ bài giảng, tài liệu và đề thi sẽ tự động mở khóa.",
  },
  ONE_TIME_UNPAID: {
    title: "Lớp học yêu cầu hoàn tất học phí trọn gói",
    description:
      "Bạn vẫn có thể xem các mục Học thử miễn phí. Hãy mở trang Học phí & VietQR để hoàn tất khoản thu khóa học.",
  },
  MONTHLY_PAST_DUE: {
    title: "Học phí tháng đã quá thời gian ân hạn",
    description:
      "Các bài học và đề thi mới đang tạm khóa mềm cho tới khi giáo viên xác nhận khoản học phí còn thiếu. Bạn vẫn xem được bài học thử và lịch sử điểm cũ.",
  },
};

export function StudentCourseViewer({
  curriculum,
  initialLessonId = null,
  tenantSlug = null,
  isCookieTenant = false,
}: {
  curriculum: StudentCurriculumDto;
  initialLessonId?: string | null;
  tenantSlug?: string | null;
  isCookieTenant?: boolean;
}) {
  const flattenedLessons = useMemo<FlattenedLessonEntry[]>(() => {
    const entries: FlattenedLessonEntry[] = [];
    for (const term of curriculum.terms) {
      for (const chapter of term.chapters) {
        for (const lesson of chapter.lessons) {
          entries.push({ termTitle: term.title, chapter, lesson });
        }
      }
    }
    return entries;
  }, [curriculum]);

  const initialSelection = useMemo(() => {
    if (initialLessonId) {
      const requested = flattenedLessons.find(
        (entry) =>
          entry.lesson.id === initialLessonId &&
          !entry.chapter.isLocked &&
          !entry.lesson.paywallLocked
      );
      if (requested) {
        return requested.lesson.id;
      }
    }
    const firstUnlocked = flattenedLessons.find(
      (entry) => !entry.chapter.isLocked && !entry.lesson.paywallLocked
    );
    return (firstUnlocked ?? flattenedLessons[0])?.lesson.id ?? null;
  }, [flattenedLessons, initialLessonId]);

  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(
    initialSelection
  );
  const [syllabusOpen, setSyllabusOpen] = useState(false);

  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);
  const [lastDocId, setLastDocId] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [activeDocument, setActiveDocument] =
    useState<ActiveDocumentView | null>(null);
  const [docZoomPct, setDocZoomPct] = useState(100);
  const [pageHref, setPageHref] = useState<string>("");
  const [isZaloWebView, setIsZaloWebView] = useState(false);
  const [copiedPageLink, setCopiedPageLink] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const prevInitialLessonIdRef = useRef(initialLessonId);
  const docRequestSeqRef = useRef(0);
  const docAbortControllerRef = useRef<AbortController | null>(null);
  const docViewerRef = useRef<HTMLDivElement | null>(null);
  const handleOpenDocumentRef = useRef<
    (
      documentId: string,
      options?: { preserveView?: boolean; fromError?: boolean }
    ) => Promise<void>
  >(async () => {});

  useEffect(() => {
    setIsZaloWebView(/Zalo/i.test(navigator.userAgent));
  }, []);

  // Reconcile selectedLessonId cleanly when RSC refreshes curriculum or initialLessonId changes
  useEffect(() => {
    const previousInitialLessonId = prevInitialLessonIdRef.current;
    prevInitialLessonIdRef.current = initialLessonId;

    const lessonStates = flattenedLessons.map((entry) => ({
      id: entry.lesson.id,
      chapterLocked: entry.chapter.isLocked,
      paywallLocked: entry.lesson.paywallLocked,
    }));

    setSelectedLessonId((currentSelectedLessonId) => {
      const nextSelected = reconcileCourseViewerLessonSelection({
        currentSelectedLessonId,
        previousInitialLessonId,
        nextInitialLessonId: initialLessonId,
        fallbackSelection: initialSelection,
        lessons: lessonStates,
      });

      if (nextSelected !== currentSelectedLessonId) {
        docRequestSeqRef.current += 1;
        docAbortControllerRef.current?.abort();
        docAbortControllerRef.current = null;
        setLoadingDocId(null);
        setActiveDocument(null);
        setDocZoomPct(100);
        setDocError(null);
      }

      return nextSelected;
    });
  }, [flattenedLessons, initialLessonId, initialSelection]);

  useEffect(() => {
    const nextHref = buildLessonSyncUrl(
      window.location.pathname,
      window.location.search,
      selectedLessonId
    );
    const currentHref = `${window.location.pathname}${window.location.search}`;
    if (nextHref !== currentHref) {
      window.history.replaceState(window.history.state, "", nextHref);
    }
    setPageHref(window.location.href);
    setCopyError(null);
  }, [selectedLessonId]);

  const externalHandoffHref = useMemo(() => {
    if (!pageHref) {
      return "";
    }
    return buildZaloExternalHandoffUrl(pageHref, {
      tenantSlug,
      isCookieTenant,
    });
  }, [pageHref, tenantSlug, isCookieTenant]);

  useEffect(() => {
    if (!activeDocument?.id) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      docViewerRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeDocument?.id]);

  async function handleCopyPageLink() {
    setCopyError(null);
    const targetUrl =
      externalHandoffHref ||
      buildZaloExternalHandoffUrl(pageHref || window.location.href, {
        tenantSlug,
        isCookieTenant,
      });
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopiedPageLink(true);
      setTimeout(() => setCopiedPageLink(false), 2000);
    } catch {
      setCopiedPageLink(false);
      setCopyError(
        "Không thể tự động sao chép. Vui lòng nhấn giữ và sao chép đường dẫn bên dưới."
      );
    }
  }

  useEffect(() => {
    return () => {
      docRequestSeqRef.current += 1;
      docAbortControllerRef.current?.abort();
      docAbortControllerRef.current = null;
    };
  }, []);

  const selectedEntry = useMemo(
    () =>
      flattenedLessons.find(
        (entry) => entry.lesson.id === selectedLessonId
      ) ?? null,
    [flattenedLessons, selectedLessonId]
  );

  function handleSelectLesson(lessonId: string) {
    docRequestSeqRef.current += 1;
    docAbortControllerRef.current?.abort();
    docAbortControllerRef.current = null;
    setLoadingDocId(null);
    setLastDocId(null);
    setSelectedLessonId(lessonId);
    setActiveDocument(null);
    setDocZoomPct(100);
    setDocError(null);
    setCopyError(null);
    setSyllabusOpen(false);
  }

  async function handleOpenDocument(
    documentId: string,
    options?: { preserveView?: boolean; fromError?: boolean }
  ) {
    const preserveView = Boolean(options?.preserveView);
    const fromError = Boolean(options?.fromError);
    const requestSeq = ++docRequestSeqRef.current;
    docAbortControllerRef.current?.abort();
    const controller = new AbortController();
    docAbortControllerRef.current = controller;

    setLastDocId(documentId);
    if (!preserveView) {
      setDocError(null);
      setLoadingDocId(documentId);
    }

    try {
      const response = await fetch(`/api/student/documents/${documentId}/url`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (requestSeq !== docRequestSeqRef.current) {
        return;
      }

      const payload = (await response.json().catch(() => null)) as
        | { url?: string; allowDownload?: boolean; title?: string; error?: string }
        | null;
      if (requestSeq !== docRequestSeqRef.current) {
        return;
      }

      if (!response.ok || !payload?.url) {
        setDocError(
          payload && typeof payload.error === "string" && payload.error.trim()
            ? payload.error
            : "Không thể mở tài liệu này. Vui lòng thử lại."
        );
        return;
      }

      setDocError(null);
      if (!preserveView) {
        setDocZoomPct(100);
      }
      setActiveDocument({
        id: documentId,
        url: payload.url,
        allowDownload: Boolean(payload.allowDownload),
        title: payload.title ?? "Tài liệu bài học",
        fetchedAtMs: Date.now(),
        errorRetried: fromError,
      });
    } catch (err) {
      if (
        (err instanceof Error && err.name === "AbortError") ||
        requestSeq !== docRequestSeqRef.current
      ) {
        return;
      }
      setDocError(
        fromError
          ? "Không thể hiển thị tài liệu (liên kết có thể đã hết hạn). Vui lòng bấm Thử tải lại."
          : "Không thể kết nối máy chủ để tải tài liệu."
      );
    } finally {
      if (docAbortControllerRef.current === controller) {
        docAbortControllerRef.current = null;
      }
      if (requestSeq === docRequestSeqRef.current) {
        setLoadingDocId(null);
      }
    }
  }

  handleOpenDocumentRef.current = handleOpenDocument;

  // Proactive ~90m presigned URL refresh while visible
  useEffect(() => {
    if (!activeDocument) {
      return;
    }
    const docId = activeDocument.id;
    const fetchedAtMs = activeDocument.fetchedAtMs;
    let timeoutId: number | null = null;

    const clearScheduled = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const scheduleRefresh = () => {
      clearScheduled();
      if (document.visibilityState === "hidden") {
        return;
      }
      const delayMs = computePresignedRefreshDelayMs(fetchedAtMs);
      timeoutId = window.setTimeout(() => {
        if (document.visibilityState !== "hidden") {
          void handleOpenDocumentRef.current(docId, { preserveView: true });
        }
      }, delayMs);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (computePresignedRefreshDelayMs(fetchedAtMs) === 0) {
          void handleOpenDocumentRef.current(docId, { preserveView: true });
        } else {
          scheduleRefresh();
        }
      } else {
        clearScheduled();
      }
    };

    scheduleRefresh();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      clearScheduled();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeDocument?.id, activeDocument?.fetchedAtMs]);

  const totalLessons = flattenedLessons.length;
  const activeDocumentIsImage = activeDocument
    ? isImageDocumentUrl(activeDocument.url)
    : false;
  const iframeDocumentSrc = useMemo(() => {
    if (!activeDocument) return "";
    if (activeDocument.allowDownload || activeDocument.url.includes("#")) {
      return activeDocument.url;
    }
    return `${activeDocument.url}#toolbar=0`;
  }, [activeDocument]);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Link
          href="/student"
          className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[#52525B] transition-colors duration-150 hover:text-[#18181B] sm:min-h-[36px]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Quay lại lớp học của tôi</span>
        </Link>

        <div className="wdh-card px-5 py-4">
          <h1 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A] sm:text-2xl">
            {curriculum.course.title}
          </h1>
          <p className="tabular-nums mt-1 text-sm text-[#475569]">
            <span className="font-medium text-[#334155]">{curriculum.classGroup.name}</span>
            {curriculum.course.gradeLevel ? (
              <span> · {curriculum.course.gradeLevel}</span>
            ) : null}
            <span>
              {" · Mã lớp "}
              <span className="font-mono text-xs font-semibold text-[#0F172A]">
                {curriculum.classGroup.joinCode}
              </span>
            </span>
            <span> · {totalLessons} bài học</span>
          </p>
          {curriculum.course.description && (
            <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-[#475569]">
              {curriculum.course.description}
            </p>
          )}

          {(() => {
            const slots = parseClassScheduleSlots(
              curriculum.classGroup.scheduleText
            );
            return (
              <div className="mt-4 flex flex-col gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#334155]">
                    <CalendarClock className="h-4 w-4 text-[#1D4ED8]" />
                    <span>Thời khóa biểu lớp học</span>
                  </div>
                  {slots.session1 ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-white px-2.5 py-1 font-medium text-[#0F172A] tabular-nums">
                        <span className="font-semibold text-[#1D4ED8]">
                          Buổi 1:
                        </span>
                        {slots.session1}
                      </span>
                      {slots.session2 && (
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-white px-2.5 py-1 font-medium text-[#0F172A] tabular-nums">
                          <span className="font-semibold text-[#1D4ED8]">
                            Buổi 2:
                          </span>
                          {slots.session2}
                        </span>
                      )}
                      {slots.extra.map((extraSlot, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 font-medium text-[#475569] tabular-nums"
                        >
                          {extraSlot}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#475569]">
                      {curriculum.classGroup.scheduleText ||
                        "Liên hệ giáo viên để xem lịch học tuần."}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {curriculum.classGroup.zaloGroupUrl && (
                    <a
                      href={curriculum.classGroup.zaloGroupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] sm:min-h-[36px]"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span>Nhóm Zalo lớp</span>
                    </a>
                  )}
                  <Link
                    href="/lich-hoc"
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F8FAFC] sm:min-h-[36px]"
                  >
                    <CalendarClock className="h-4 w-4 text-[#475569]" />
                    <span>Xem TKB tất cả lớp</span>
                  </Link>
                </div>
              </div>
            );
          })()}
        </div>

        {!curriculum.paywall.unlocked && (
          <div className="flex flex-col gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#B45309] ring-1 ring-[#FDE68A]">
                <Wallet className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#92400E]">
                  {PAYWALL_REASON_COPY[curriculum.paywall.reason].title}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-[#B45309]">
                  {PAYWALL_REASON_COPY[curriculum.paywall.reason].description}
                </p>
              </div>
            </div>
            <Link
              href="/student/tuition"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] sm:min-h-[36px]"
            >
              <Wallet className="h-4 w-4" />
              <span>Mở trang Học phí &amp; VietQR</span>
            </Link>
          </div>
        )}

        {curriculum.paywall.unlocked &&
          (curriculum.paywall.reason === "WITHIN_GRACE" ||
            curriculum.paywall.reason === "DEFERRED_DEBT") && (
            <div className="flex flex-col gap-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-[#1E40AF]">
                <strong>
                  {curriculum.paywall.reason === "DEFERRED_DEBT"
                    ? "Học phí đang ghi nợ:"
                    : "Nhắc học phí:"}
                </strong>{" "}
                {PAYWALL_REASON_COPY[curriculum.paywall.reason].description}
              </p>
              <Link
                href="/student/tuition"
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] ring-1 ring-[#BFDBFE] hover:bg-[#DBEAFE] sm:min-h-[36px]"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>Đóng học phí / Nộp gộp</span>
              </Link>
            </div>
          )}
      </div>

      {curriculum.terms.length === 0 || totalLessons === 0 ? (
        <section className="rounded-xl border border-[#D5DDE8] bg-white px-5 py-10 text-center">
          <BookOpen className="mx-auto h-8 w-8 text-[#52525B]" />
          <p className="mt-3 text-sm font-medium text-[#18181B]">
            Khóa học này chưa có bài học nào được mở.
          </p>
          <p className="mt-1 text-sm text-[#52525B]">
            Giáo viên sẽ cập nhật học kỳ, chương và tài liệu trong thời gian tới.
          </p>
        </section>
      ) : (
        <div className="space-y-4 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:gap-6 lg:space-y-0">
          <div className="lg:hidden">
            <button
              type="button"
              onClick={() => setSyllabusOpen((prev) => !prev)}
              aria-expanded={syllabusOpen}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl border border-[#D5DDE8] bg-white px-4 py-2.5 text-left text-sm font-medium text-[#18181B]"
            >
              <span className="min-w-0 truncate">
                {syllabusOpen
                  ? "Ẩn danh sách bài học"
                  : "Mở danh sách bài học"}
              </span>
              {syllabusOpen ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-[#52525B]" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-[#52525B]" />
              )}
            </button>
          </div>

          <aside
            aria-label="Cây học liệu khóa học"
            className={`${
              syllabusOpen ? "block" : "hidden"
            } wdh-card p-3.5 lg:sticky lg:top-20 lg:block`}
          >
            <div className="space-y-4">
              {curriculum.terms.map((term) => (
                <div key={term.id} className="space-y-2">
                  <p className="rounded-md bg-[#F1F5F9] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.05em] text-[#475569]">
                    {term.title}
                  </p>

                  <div className="space-y-2.5">
                    {term.chapters.map((chapter) => (
                      <div key={chapter.id} className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1">
                          <span className="text-sm font-semibold text-[#18181B]">
                            {chapter.title}
                          </span>
                          {chapter.isLocked ? (
                            <span className="inline-flex items-center gap-1 rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#B45309]">
                              <Lock className="h-3 w-3" />
                              <span>Chương đang khóa</span>
                            </span>
                          ) : chapter.isFreePreview && !curriculum.paywall.unlocked ? (
                            <span className="inline-flex items-center rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-xs font-medium text-[#047857]">
                              Học thử
                            </span>
                          ) : null}
                        </div>

                        <div className="flex flex-col gap-2">
                          {chapter.lessons.map((lesson) => {
                            const isSelected = lesson.id === selectedLessonId;
                            const isLessonPreview =
                              (chapter.isFreePreview || lesson.isFreePreview) &&
                              !curriculum.paywall.unlocked &&
                              !chapter.isLocked;
                            const isDimmed =
                              chapter.isLocked || lesson.paywallLocked;
                            return (
                              <button
                                key={lesson.id}
                                type="button"
                                onClick={() => handleSelectLesson(lesson.id)}
                                aria-current={isSelected ? "true" : undefined}
                                className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors duration-150 ${
                                  isSelected
                                    ? "border border-[#BFDBFE] bg-[#EFF6FF] font-semibold text-[#1D4ED8]"
                                    : isDimmed
                                      ? "border border-transparent bg-white/60 text-[#52525B] hover:bg-white"
                                      : "border border-transparent bg-white text-[#18181B] hover:border-[#D5DDE8]"
                                }`}
                              >
                                <span className="min-w-0 flex-1 line-clamp-2 leading-snug">
                                  {lesson.title}
                                </span>
                                {chapter.isLocked || lesson.paywallLocked ? (
                                  <Lock className="h-3.5 w-3.5 shrink-0 text-[#B45309]" />
                                ) : isLessonPreview ? (
                                  <span className="shrink-0 rounded bg-[#ECFDF5] px-1.5 py-0.5 text-xs font-semibold text-[#047857]">
                                    Học thử
                                  </span>
                                ) : lesson.videos.length > 0 ? (
                                  <PlayCircle
                                    className={`h-4 w-4 shrink-0 ${
                                      isSelected
                                        ? "text-[#1D4ED8]"
                                        : "text-[#52525B]"
                                    }`}
                                  />
                                ) : lesson.exams.length > 0 ? (
                                  <ClipboardList
                                    className={`h-4 w-4 shrink-0 ${
                                      isSelected
                                        ? "text-[#1D4ED8]"
                                        : "text-[#52525B]"
                                    }`}
                                  />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </aside>

          <section aria-live="polite" className="min-w-0 space-y-5">
            {!selectedEntry ? (
              <div className="rounded-xl border border-[#D5DDE8] bg-white p-6 text-sm text-[#52525B]">
                Chọn một bài học từ danh sách bên cạnh để xem nội dung.
              </div>
            ) : selectedEntry.chapter.isLocked ? (
              <div className="rounded-xl border border-[#D5DDE8] bg-white p-6">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
                    <Lock className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-semibold text-[#18181B]">
                        {selectedEntry.chapter.title}
                      </h2>
                      <span className="inline-flex items-center gap-1 rounded border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#B45309]">
                        Chương đang khóa
                      </span>
                    </div>
                    <p className="max-w-[70ch] text-sm leading-relaxed text-[#52525B]">
                      Nội dung bài học, video và tài liệu của chương này hiện chưa được giáo viên mở khóa. Vui lòng chọn bài học thuộc chương khác hoặc quay lại sau.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <article className="rounded-xl border border-[#D5DDE8] bg-white p-5 sm:p-6">
                  <p className="text-xs font-medium text-[#52525B]">
                    {selectedEntry.termTitle} · {selectedEntry.chapter.title}
                  </p>
                  <h2 className="mt-1 text-lg font-semibold tracking-[-0.01em] text-[#18181B] sm:text-xl">
                    {selectedEntry.lesson.title}
                  </h2>

                  {selectedEntry.lesson.paywallLocked ? (
                    <div className="mt-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-5">
                      <div className="flex items-start gap-3">
                        <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
                        <div className="space-y-2">
                          <h3 className="text-sm font-semibold text-[#92400E]">
                            Bài học này đang chờ hoàn tất học phí
                          </h3>
                          <p className="text-xs leading-relaxed text-[#B45309]">
                            Hoàn tất thanh toán học phí qua VietQR và chờ giáo viên xác nhận để xem video bài giảng, tải tài liệu lý thuyết và làm bài tập của bài học này.
                          </p>
                          <div className="pt-1">
                            <Link
                              href="/student/tuition"
                              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] sm:min-h-[36px]"
                            >
                              <Wallet className="h-4 w-4" />
                              <span>Mở trang Học phí &amp; VietQR</span>
                            </Link>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : selectedEntry.lesson.contentNote ? (
                    <div className="mt-4 border-t border-[#D5DDE8] pt-4">
                      <p className="max-w-[70ch] whitespace-pre-line text-sm leading-relaxed text-[#18181B]">
                        {selectedEntry.lesson.contentNote}
                      </p>
                    </div>
                  ) : null}
                </article>

                {selectedEntry.lesson.videos.length > 0 && (
                  <div className="overflow-hidden rounded-xl border border-[#D5DDE8] bg-white">
                    <div className="flex items-center justify-between border-b border-[#D5DDE8] px-5 py-3.5">
                      <h3 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
                        Video bài giảng
                      </h3>
                      <span className="tabular-nums text-xs font-medium text-[#52525B]">
                        {selectedEntry.lesson.videos.length} video
                      </span>
                    </div>

                    <div className="divide-y divide-[#E2E8F0]">
                      {selectedEntry.lesson.videos.map((video) => (
                        <div key={video.id} className="space-y-3 p-5">
                          <p className="text-sm font-semibold text-[#18181B]">
                            {video.title}
                          </p>
                          <div className="aspect-video w-full overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#18181B]">
                            <iframe
                              src={video.embedUrl}
                              title={video.title}
                              className="h-full w-full"
                              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                              allowFullScreen
                              referrerPolicy="strict-origin-when-cross-origin"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedEntry.lesson.documents.length > 0 && (
                  <div className="overflow-hidden rounded-xl border border-[#D5DDE8] bg-white">
                    <div className="flex items-center justify-between border-b border-[#D5DDE8] px-5 py-3.5">
                      <h3 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
                        Tài liệu bài học
                      </h3>
                      <span className="tabular-nums text-xs font-medium text-[#52525B]">
                        {selectedEntry.lesson.documents.length} tài liệu
                      </span>
                    </div>

                    <div className="divide-y divide-[#E2E8F0]">
                      {selectedEntry.lesson.documents.map((doc) => {
                        const isLoading = loadingDocId === doc.id;
                        const isViewing = activeDocument?.id === doc.id;

                        return (
                          <div
                            key={doc.id}
                            className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="flex min-w-0 items-start gap-2.5">
                              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#52525B]" />
                              <div className="min-w-0">
                                <p className="line-clamp-2 text-sm font-medium text-[#18181B]">
                                  {doc.title}
                                </p>
                                <p className="text-xs text-[#52525B]">
                                  {doc.allowDownload
                                    ? "Cho phép xem trực tuyến và tải xuống"
                                    : "Chỉ xem trực tuyến, không cho phép tải xuống"}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleOpenDocument(doc.id)}
                              disabled={isLoading}
                              className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors duration-150 disabled:opacity-60 sm:min-h-[36px] ${
                                isViewing
                                  ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                                  : "border-[#D5DDE8] bg-white text-[#18181B] hover:bg-[#F1F5F9]"
                              }`}
                            >
                              {isLoading ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <FileText className="h-4 w-4" />
                              )}
                              <span>
                                {isLoading ? "Đang mở..." : "Xem tài liệu"}
                              </span>
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {docError && (
                      <div className="border-t border-[#D5DDE8] p-4">
                        <div
                          role="alert"
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#B91C1C]"
                        >
                          <span>{docError}</span>
                          {lastDocId && (
                            <button
                              type="button"
                              disabled={loadingDocId === lastDocId}
                              onClick={() =>
                                void handleOpenDocument(lastDocId, {
                                  preserveView: Boolean(activeDocument),
                                })
                              }
                              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#991B1B] disabled:opacity-60 sm:min-h-[36px]"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${
                                  loadingDocId === lastDocId ? "animate-spin" : ""
                                }`}
                              />
                              <span>Thử tải lại</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {activeDocument && (
                      <div
                        ref={docViewerRef}
                        className="scroll-mt-20 border-t border-[#D5DDE8] bg-[#F8FAFC] p-4 sm:p-5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[#18181B]">
                              {activeDocument.title}
                            </p>
                            {!activeDocument.allowDownload && (
                              <p className="text-xs font-medium text-[#B45309]">
                                Tài liệu chỉ xem trực tuyến, không cho phép tải xuống.
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {activeDocument.allowDownload && (
                              <a
                                href={activeDocument.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] sm:min-h-[36px]"
                              >
                                <ExternalLink className="h-4 w-4" />
                                <span>Mở hoặc tải tài liệu</span>
                              </a>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                void handleOpenDocument(activeDocument.id, {
                                  preserveView: true,
                                })
                              }
                              disabled={loadingDocId === activeDocument.id}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9] disabled:opacity-60 sm:min-h-[36px]"
                            >
                              <RefreshCw
                                className={`h-4 w-4 ${
                                  loadingDocId === activeDocument.id
                                    ? "animate-spin"
                                    : ""
                                }`}
                              />
                              <span>Làm mới liên kết</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setActiveDocument(null);
                                setDocZoomPct(100);
                              }}
                              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9] sm:min-h-[36px]"
                            >
                              <X className="h-4 w-4" />
                              <span>Đóng trình xem</span>
                            </button>
                          </div>
                        </div>

                        {!activeDocumentIsImage && (
                          <div
                            className={`mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E] ${
                              isZaloWebView ? "" : "lg:hidden"
                            }`}
                          >
                            <span>
                              {activeDocument.allowDownload
                                ? "Nếu mở từ Zalo không xem được PDF trực tiếp, hãy Mở bằng Safari / Chrome hoặc bấm “Mở hoặc tải tài liệu” ở trên."
                                : "Tài liệu chỉ xem trực tuyến. Nếu trình duyệt Zalo không hiển thị rõ PDF, hãy Mở bằng Safari / Chrome."}
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              <a
                                href={externalHandoffHref || pageHref || "#"}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] sm:min-h-[36px]"
                              >
                                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                                <span>Mở bằng Safari / Chrome</span>
                              </a>
                              <button
                                type="button"
                                onClick={() => void handleCopyPageLink()}
                                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] sm:min-h-[36px]"
                              >
                                {copiedPageLink ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 shrink-0 text-[#047857]" />
                                    <span>Đã sao chép</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5 shrink-0" />
                                    <span>Sao chép link trang</span>
                                  </>
                                )}
                              </button>
                            </div>
                            {copyError && (
                              <div className="w-full space-y-1.5 pt-1">
                                <p className="text-xs font-medium text-[#B91C1C]">
                                  {copyError}
                                </p>
                                <input
                                  type="text"
                                  readOnly
                                  value={externalHandoffHref || pageHref}
                                  aria-label="Đường dẫn mở trong trình duyệt ngoài"
                                  onFocus={(e) => e.currentTarget.select()}
                                  className="min-h-[44px] w-full rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-2 font-mono text-xs text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 sm:min-h-[36px]"
                                />
                              </div>
                            )}
                          </div>
                        )}

                        <div className="mt-3">
                          {activeDocumentIsImage ? (
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5">
                                <span className="text-xs font-medium text-[#52525B]">
                                  Thu phóng ảnh tài liệu
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={docZoomPct <= MIN_DOC_ZOOM_PCT}
                                    onClick={() =>
                                      setDocZoomPct((prev) =>
                                        clampDocumentZoomPct(
                                          prev - DOC_ZOOM_STEP_PCT
                                        )
                                      )
                                    }
                                    aria-label="Thu nhỏ ảnh tài liệu"
                                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-[#D5DDE8] bg-[#F8FAFC] text-[#18181B] transition-colors hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[32px] sm:min-w-[32px]"
                                  >
                                    <ZoomOut className="h-3.5 w-3.5" />
                                  </button>
                                  <span className="tabular-nums min-w-[3rem] text-center font-sans text-xs font-semibold text-[#18181B]">
                                    {docZoomPct}%
                                  </span>
                                  <button
                                    type="button"
                                    disabled={docZoomPct >= MAX_DOC_ZOOM_PCT}
                                    onClick={() =>
                                      setDocZoomPct((prev) =>
                                        clampDocumentZoomPct(
                                          prev + DOC_ZOOM_STEP_PCT
                                        )
                                      )
                                    }
                                    aria-label="Phóng to ảnh tài liệu"
                                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-[#D5DDE8] bg-[#F8FAFC] text-[#18181B] transition-colors hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[32px] sm:min-w-[32px]"
                                  >
                                    <ZoomIn className="h-3.5 w-3.5" />
                                  </button>
                                  {docZoomPct !== 100 ? (
                                    <button
                                      type="button"
                                      onClick={() => setDocZoomPct(100)}
                                      aria-label="Đặt lại tỷ lệ 100%"
                                      className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[#D5DDE8] bg-[#F8FAFC] px-2 text-xs font-medium text-[#52525B] transition-colors hover:bg-[#F1F5F9] sm:min-h-[32px]"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      <span>100%</span>
                                    </button>
                                  ) : null}
                                </div>
                              </div>

                              <div className="max-h-[75vh] overflow-auto overscroll-contain rounded-lg border border-[#D5DDE8] bg-white p-2">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={activeDocument.url}
                                  alt={activeDocument.title}
                                  draggable={activeDocument.allowDownload}
                                  onError={() => {
                                    if (!activeDocument.errorRetried) {
                                      void handleOpenDocument(activeDocument.id, {
                                        preserveView: true,
                                        fromError: true,
                                      });
                                    } else {
                                      setDocError(
                                        "Không thể hiển thị ảnh tài liệu (liên kết có thể đã hết hạn). Vui lòng bấm Thử tải lại."
                                      );
                                    }
                                  }}
                                  onContextMenu={
                                    activeDocument.allowDownload
                                      ? undefined
                                      : (event) => event.preventDefault()
                                  }
                                  style={{
                                    width: `${docZoomPct}%`,
                                    maxWidth: "none",
                                  }}
                                  className="rounded object-contain"
                                />
                              </div>
                            </div>
                          ) : (
                            <iframe
                              src={iframeDocumentSrc}
                              title={activeDocument.title}
                              className="h-[70vh] w-full rounded-lg border border-[#D5DDE8] bg-white"
                            />
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {selectedEntry.lesson.exams.length > 0 && (
                  <div className="overflow-hidden rounded-xl border border-[#D5DDE8] bg-white">
                    <div className="flex items-center justify-between border-b border-[#D5DDE8] px-5 py-3.5">
                      <h3 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
                        Đề luyện tập &amp; Kiểm tra
                      </h3>
                      <span className="tabular-nums text-xs font-medium text-[#52525B]">
                        {selectedEntry.lesson.exams.length} đề
                      </span>
                    </div>

                    <div className="divide-y divide-[#E2E8F0]">
                      {selectedEntry.lesson.exams.map((exam) => {
                        const availabilityUi =
                          AVAILABILITY_BADGE_UI[exam.availability];
                        const isExamPaywallLocked = Boolean(exam.paywallLocked);
                        const canStartNew =
                          !isExamPaywallLocked &&
                          exam.availability === "OPEN" &&
                          exam.attemptsUsed < exam.maxAttempts;
                        const ctaLabel = isExamPaywallLocked
                          ? "Xem lại kết quả"
                          : exam.hasActiveAttempt
                            ? "Tiếp tục làm"
                            : canStartNew
                              ? "Làm bài"
                              : exam.attemptsUsed > 0
                                ? "Xem kết quả"
                                : "Xem chi tiết";
                        const isPrimaryCta =
                          !isExamPaywallLocked &&
                          (exam.hasActiveAttempt || canStartNew);

                        return (
                          <div
                            key={exam.id}
                            className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <ClipboardList className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                                <p className="text-sm font-semibold text-[#18181B]">
                                  {exam.title}
                                </p>
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                                    exam.mode === "TIMED_EXAM"
                                      ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                                      : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                                  }`}
                                >
                                  {exam.mode === "TIMED_EXAM"
                                    ? "Tính giờ"
                                    : "Luyện tập"}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${availabilityUi.badgeClass}`}
                                >
                                  {availabilityUi.label}
                                </span>
                                {isExamPaywallLocked && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#B45309]">
                                    <Lock className="h-3 w-3" />
                                    <span>Chỉ xem lại điểm cũ</span>
                                  </span>
                                )}
                              </div>

                              <p className="tabular-nums text-xs text-[#52525B]">
                                <span>{exam.durationMinutes} phút</span>
                                <span>
                                  {" · "}
                                  {formatScoreValue(exam.totalMaxScore)} điểm
                                </span>
                                {exam.hasPart4 ? (
                                  <span> · Có Tự luận</span>
                                ) : null}
                                <span>
                                  {" · "}
                                  {exam.attemptsUsed}/{exam.maxAttempts} lượt
                                </span>
                                {exam.latestAttemptStatus ===
                                "WAITING_ESSAY" ? (
                                  <span className="font-medium text-[#B45309]">
                                    {" · "}Chờ chấm Tự luận
                                  </span>
                                ) : exam.latestOrBestScore !== null ? (
                                  <span className="font-medium text-[#18181B]">
                                    {" · "}
                                    Điểm:{" "}
                                    {formatScoreValue(exam.latestOrBestScore)}/
                                    {formatScoreValue(exam.totalMaxScore)}
                                  </span>
                                ) : null}
                              </p>

                              {exam.openAt || exam.closeAt ? (
                                <p className="tabular-nums text-xs text-[#52525B]">
                                  {exam.openAt
                                    ? `Mở: ${formatShortViDateTime(exam.openAt)}`
                                    : null}
                                  {exam.openAt && exam.closeAt ? " · " : null}
                                  {exam.closeAt
                                    ? `Đóng: ${formatShortViDateTime(exam.closeAt)}`
                                    : null}
                                </p>
                              ) : null}
                            </div>

                            <Link
                              href={`/student/exams/${exam.id}?classGroupId=${curriculum.classGroup.id}`}
                              className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors duration-150 sm:min-h-[36px] ${
                                isPrimaryCta
                                  ? "bg-[#1D4ED8] text-white hover:bg-[#1E40AF]"
                                  : "border border-[#D5DDE8] bg-white text-[#18181B] hover:bg-[#F1F5F9]"
                              }`}
                            >
                              <span>{ctaLabel}</span>
                              <ArrowRight className="h-4 w-4" />
                            </Link>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {selectedEntry.lesson.videos.length === 0 &&
                  selectedEntry.lesson.documents.length === 0 &&
                  selectedEntry.lesson.exams.length === 0 &&
                  !selectedEntry.lesson.contentNote && (
                    <div className="rounded-xl border border-[#D5DDE8] bg-white px-5 py-8 text-center text-sm text-[#52525B]">
                      Bài học này chưa có video, tài liệu hoặc đề thi đính kèm.
                    </div>
                  )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
