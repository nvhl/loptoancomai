"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ExternalLink,
  FileCheck2,
  FileText,
  Film,
  Loader2,
  Lock,
  LockOpen,
  Pencil,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  BADGE_CLASSES,
  type ChapterDto,
  type LessonDto,
  type TermDto,
  extractApiError,
} from "@/app/(admin)/admin/courses/_components/types";

interface CurriculumTreePanelProps {
  courseId: string;
  terms: TermDto[];
  onCourseRefresh: () => Promise<void>;
}

type ConfirmDeleteTarget =
  | { type: "term" | "chapter" | "lesson" | "document" | "video"; id: string }
  | null;

type ReorderParentType = "TERM" | "CHAPTER" | "LESSON" | "DOCUMENT" | "VIDEO";

function countTermDescendants(term: TermDto): string {
  const chapterCount = term.chapters.length;
  let lessonCount = 0;
  let docCount = 0;
  let videoCount = 0;
  let examCount = 0;
  for (const chapter of term.chapters) {
    lessonCount += chapter.lessons.length;
    for (const lesson of chapter.lessons) {
      docCount += lesson.documents.length;
      videoCount += lesson.videos.length;
      examCount += lesson.exams.length;
    }
  }
  return `${chapterCount} chương, ${lessonCount} bài học, ${docCount} tài liệu, ${videoCount} video, ${examCount} đề thi sẽ gỡ liên kết`;
}

function countChapterDescendants(chapter: ChapterDto): string {
  const lessonCount = chapter.lessons.length;
  let docCount = 0;
  let videoCount = 0;
  let examCount = 0;
  for (const lesson of chapter.lessons) {
    docCount += lesson.documents.length;
    videoCount += lesson.videos.length;
    examCount += lesson.exams.length;
  }
  return `${lessonCount} bài học, ${docCount} tài liệu, ${videoCount} video, ${examCount} đề thi sẽ gỡ liên kết`;
}

function countLessonDescendants(lesson: LessonDto): string {
  return `${lesson.documents.length} tài liệu, ${lesson.videos.length} video, ${lesson.exams.length} đề thi sẽ gỡ liên kết`;
}

export function CurriculumTreePanel({
  courseId,
  terms,
  onCourseRefresh,
}: CurriculumTreePanelProps) {
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] =
    useState<ConfirmDeleteTarget>(null);

  // Add Term
  const [showAddTerm, setShowAddTerm] = useState(false);
  const [newTermTitle, setNewTermTitle] = useState("");
  const [newTermPublished, setNewTermPublished] = useState(true);

  // Edit Term
  const [editingTermId, setEditingTermId] = useState<string | null>(null);
  const [editTermTitle, setEditTermTitle] = useState("");
  const [editTermPublished, setEditTermPublished] = useState(true);

  // Add Chapter under termId
  const [addChapterTermId, setAddChapterTermId] = useState<string | null>(null);
  const [newChapterTitle, setNewChapterTitle] = useState("");
  const [newChapterLocked, setNewChapterLocked] = useState(false);
  const [newChapterFree, setNewChapterFree] = useState(false);

  // Edit Chapter
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [editChapterTitle, setEditChapterTitle] = useState("");
  const [editChapterLocked, setEditChapterLocked] = useState(false);
  const [editChapterFree, setEditChapterFree] = useState(false);
  const [editChapterPublished, setEditChapterPublished] = useState(true);

  // Add Lesson under chapterId
  const [addLessonChapterId, setAddLessonChapterId] = useState<string | null>(
    null
  );
  const [newLessonTitle, setNewLessonTitle] = useState("");
  const [newLessonNote, setNewLessonNote] = useState("");
  const [newLessonFree, setNewLessonFree] = useState(false);

  // Edit Lesson
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [editLessonTitle, setEditLessonTitle] = useState("");
  const [editLessonNote, setEditLessonNote] = useState("");
  const [editLessonFree, setEditLessonFree] = useState(false);
  const [editLessonPublished, setEditLessonPublished] = useState(true);

  // Add Document under lessonId (Direct R2 Presigned Upload)
  const [docLessonId, setDocLessonId] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docAllowDownload, setDocAllowDownload] = useState(true);
  const [uploadStepText, setUploadStepText] = useState<string | null>(null);

  // Edit Document metadata
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editDocTitle, setEditDocTitle] = useState("");
  const [editDocAllowDownload, setEditDocAllowDownload] = useState(true);

  // Add Video under lessonId
  const [videoLessonId, setVideoLessonId] = useState<string | null>(null);
  const [videoTitle, setVideoTitle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [previewVideoId, setPreviewVideoId] = useState<string | null>(null);

  // Edit Video metadata
  const [editingVideoId, setEditingVideoId] = useState<string | null>(null);
  const [editVideoTitle, setEditVideoTitle] = useState("");
  const [editVideoUrl, setEditVideoUrl] = useState("");

  async function mutateJson(
    url: string,
    method: "POST" | "PATCH" | "DELETE",
    body: unknown,
    key: string,
    fallbackError: string
  ): Promise<boolean> {
    if (busyKey !== null) return false;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyKey(key);
    try {
      const res = await fetch(url, {
        method,
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) {
        setErrorMessage(await extractApiError(res, fallbackError));
        return false;
      }
      await onCourseRefresh();
      return true;
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : fallbackError
      );
      return false;
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCreateTerm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/courses/${courseId}/terms`,
      "POST",
      {
        title: newTermTitle,
        sortOrder: terms.length,
        isPublished: newTermPublished,
      },
      "create-term",
      "Không thể tạo học kỳ."
    );
    if (ok) {
      setNewTermTitle("");
      setNewTermPublished(true);
      setShowAddTerm(false);
      setFeedbackMessage("Đã thêm học kỳ mới.");
    }
  }

  async function handleSaveTerm(
    event: React.FormEvent<HTMLFormElement>,
    termId: string
  ) {
    event.preventDefault();
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/curriculum/terms/${termId}`,
      "PATCH",
      { title: editTermTitle, isPublished: editTermPublished },
      `save-term-${termId}`,
      "Không thể cập nhật học kỳ."
    );
    if (ok) {
      setEditingTermId(null);
      setFeedbackMessage("Đã cập nhật học kỳ.");
    }
  }

  async function handleCreateChapter(
    event: React.FormEvent<HTMLFormElement>,
    term: TermDto
  ) {
    event.preventDefault();
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/curriculum/terms/${term.id}/chapters`,
      "POST",
      {
        title: newChapterTitle,
        sortOrder: term.chapters.length,
        unlockLocked: newChapterLocked,
        isFreePreview: newChapterFree,
      },
      `create-chapter-${term.id}`,
      "Không thể thêm chương mới."
    );
    if (ok) {
      setNewChapterTitle("");
      setNewChapterLocked(false);
      setNewChapterFree(false);
      setAddChapterTermId(null);
      setFeedbackMessage("Đã thêm chương mới.");
    }
  }

  async function handleSaveChapter(
    event: React.FormEvent<HTMLFormElement>,
    chapterId: string
  ) {
    event.preventDefault();
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/curriculum/chapters/${chapterId}`,
      "PATCH",
      {
        title: editChapterTitle,
        unlockLocked: editChapterLocked,
        isFreePreview: editChapterFree,
        isPublished: editChapterPublished,
      },
      `save-chapter-${chapterId}`,
      "Không thể cập nhật chương học."
    );
    if (ok) {
      setEditingChapterId(null);
      setFeedbackMessage("Đã cập nhật chương học.");
    }
  }

  async function handleToggleChapterLock(chapter: ChapterDto) {
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/curriculum/chapters/${chapter.id}`,
      "PATCH",
      { unlockLocked: !chapter.unlockLocked },
      `lock-chapter-${chapter.id}`,
      "Không thể đổi trạng thái khóa chương."
    );
    if (ok) {
      setFeedbackMessage(
        !chapter.unlockLocked ? "Đã khóa chương học." : "Đã mở khóa chương học."
      );
    }
  }

  async function handleCreateLesson(
    event: React.FormEvent<HTMLFormElement>,
    chapter: ChapterDto
  ) {
    event.preventDefault();
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/curriculum/chapters/${chapter.id}/lessons`,
      "POST",
      {
        title: newLessonTitle,
        contentNote: newLessonNote.trim() || null,
        isFreePreview: newLessonFree,
        sortOrder: chapter.lessons.length,
      },
      `create-lesson-${chapter.id}`,
      "Không thể thêm bài học mới."
    );
    if (ok) {
      setNewLessonTitle("");
      setNewLessonNote("");
      setNewLessonFree(false);
      setAddLessonChapterId(null);
      setFeedbackMessage("Đã thêm bài học mới.");
    }
  }

  async function handleSaveLesson(
    event: React.FormEvent<HTMLFormElement>,
    lessonId: string
  ) {
    event.preventDefault();
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/curriculum/lessons/${lessonId}`,
      "PATCH",
      {
        title: editLessonTitle,
        contentNote: editLessonNote.trim() || null,
        isFreePreview: editLessonFree,
        isPublished: editLessonPublished,
      },
      `save-lesson-${lessonId}`,
      "Không thể cập nhật bài học."
    );
    if (ok) {
      setEditingLessonId(null);
      setFeedbackMessage("Đã cập nhật bài học.");
    }
  }

  async function cleanupOrphanLessonDocument(lessonId: string, r2Key: string) {
    try {
      await fetch(`/api/admin/curriculum/lessons/${lessonId}/documents`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ r2Key }),
        keepalive: true,
      });
    } catch {
      // Best-effort orphan R2 cleanup
    }
  }

  async function handleReorderSiblings(
    parentType: ReorderParentType,
    parentId: string,
    siblingIds: string[],
    index: number,
    direction: -1 | 1
  ) {
    if (busyKey !== null) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= siblingIds.length) {
      return;
    }
    const nextOrder = [...siblingIds];
    const [moved] = nextOrder.splice(index, 1);
    if (!moved) return;
    nextOrder.splice(targetIndex, 0, moved);

    const ok = await mutateJson(
      "/api/admin/curriculum/reorder",
      "POST",
      {
        parentType,
        parentId,
        orderedIds: nextOrder,
      },
      `reorder-${parentType}-${parentId}-${moved}`,
      "Không thể thay đổi thứ tự mục."
    );
    if (ok) {
      setFeedbackMessage("Đã cập nhật thứ tự hiển thị.");
    }
  }

  async function handleUploadLessonDocument(
    event: React.FormEvent<HTMLFormElement>,
    lesson: LessonDto
  ) {
    event.preventDefault();
    if (busyKey !== null) return;
    if (!docFile) {
      setErrorMessage("Vui lòng chọn file PDF hoặc ảnh cần tải lên.");
      return;
    }

    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyKey(`upload-doc-${lesson.id}`);
    let uploadedR2Key: string | null = null;

    try {
      setUploadStepText("Đang tạo liên kết tải lên...");
      const presignRes = await fetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "LESSON_ASSET",
          contentType: docFile.type,
          contentLength: docFile.size,
        }),
      });
      if (!presignRes.ok) {
        setErrorMessage(
          await extractApiError(
            presignRes,
            "Không thể tạo liên kết tải tệp lên kho lưu trữ."
          )
        );
        return;
      }

      const { uploadUrl, key } = (await presignRes.json()) as {
        uploadUrl: string;
        key: string;
      };

      setUploadStepText("Đang tải tệp trực tiếp lên R2...");
      const putRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": docFile.type,
        },
        body: docFile,
      });
      if (!putRes.ok) {
        setErrorMessage(
          `Tải tệp lên kho lưu trữ thất bại (HTTP ${putRes.status}).`
        );
        return;
      }
      uploadedR2Key = key;

      setUploadStepText("Đang lưu thông tin tài liệu...");
      const saveRes = await fetch(
        `/api/admin/curriculum/lessons/${lesson.id}/documents`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: docTitle.trim() || docFile.name,
            r2Key: key,
            allowDownload: docAllowDownload,
            sortOrder: lesson.documents.length,
          }),
        }
      );
      if (!saveRes.ok) {
        await cleanupOrphanLessonDocument(lesson.id, uploadedR2Key);
        uploadedR2Key = null;
        setErrorMessage(
          await extractApiError(saveRes, "Không thể gắn tài liệu vào bài học.")
        );
        return;
      }

      uploadedR2Key = null;
      await onCourseRefresh();
      setDocTitle("");
      setDocFile(null);
      setDocAllowDownload(true);
      setDocLessonId(null);
      setFeedbackMessage("Đã tải tài liệu lên bài học.");
    } catch (err) {
      if (uploadedR2Key !== null) {
        await cleanupOrphanLessonDocument(lesson.id, uploadedR2Key);
        uploadedR2Key = null;
      }
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Đã xảy ra lỗi khi tải tài liệu lên."
      );
    } finally {
      setBusyKey(null);
      setUploadStepText(null);
    }
  }

  async function handleSaveDocument(
    event: React.FormEvent<HTMLFormElement>,
    documentId: string
  ) {
    event.preventDefault();
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/curriculum/documents/${documentId}`,
      "PATCH",
      {
        title: editDocTitle,
        allowDownload: editDocAllowDownload,
      },
      `save-doc-${documentId}`,
      "Không thể cập nhật tài liệu."
    );
    if (ok) {
      setEditingDocId(null);
      setFeedbackMessage("Đã cập nhật thông tin tài liệu.");
    }
  }

  async function handlePreviewDocument(documentId: string) {
    if (busyKey !== null) return;
    setErrorMessage(null);
    setBusyKey(`preview-doc-${documentId}`);
    try {
      const res = await fetch(
        `/api/admin/curriculum/documents/${documentId}`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể mở liên kết xem tài liệu.")
        );
        return;
      }
      const data = (await res.json()) as { url: string };
      window.open(data.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi mở tài liệu xem thử."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddLessonVideo(
    event: React.FormEvent<HTMLFormElement>,
    lesson: LessonDto
  ) {
    event.preventDefault();
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/curriculum/lessons/${lesson.id}/videos`,
      "POST",
      {
        title: videoTitle,
        youtubeUrl: videoUrl,
        sortOrder: lesson.videos.length,
      },
      `add-video-${lesson.id}`,
      "Không thể gắn video YouTube."
    );
    if (ok) {
      setVideoTitle("");
      setVideoUrl("");
      setVideoLessonId(null);
      setFeedbackMessage("Đã thêm video YouTube vào bài học.");
    }
  }

  async function handleSaveVideo(
    event: React.FormEvent<HTMLFormElement>,
    videoId: string
  ) {
    event.preventDefault();
    if (busyKey !== null) return;
    const ok = await mutateJson(
      `/api/admin/curriculum/videos/${videoId}`,
      "PATCH",
      {
        title: editVideoTitle,
        youtubeUrl: editVideoUrl,
      },
      `save-video-${videoId}`,
      "Không thể cập nhật video bài học."
    );
    if (ok) {
      setEditingVideoId(null);
      setFeedbackMessage("Đã cập nhật thông tin video.");
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDelete || busyKey !== null) return;
    const pathMap = {
      term: `/api/admin/curriculum/terms/${confirmDelete.id}`,
      chapter: `/api/admin/curriculum/chapters/${confirmDelete.id}`,
      lesson: `/api/admin/curriculum/lessons/${confirmDelete.id}`,
      document: `/api/admin/curriculum/documents/${confirmDelete.id}`,
      video: `/api/admin/curriculum/videos/${confirmDelete.id}`,
    } as const;

    const ok = await mutateJson(
      pathMap[confirmDelete.type],
      "DELETE",
      undefined,
      `delete-${confirmDelete.type}-${confirmDelete.id}`,
      "Không thể xóa mục đã chọn."
    );
    if (ok) {
      setConfirmDelete(null);
      setFeedbackMessage("Đã xóa mục khỏi cây học liệu.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
            Cây học liệu 3 cấp
          </h2>
          <p className="text-sm text-[#52525B]">
            Tổ chức bài giảng theo Học kỳ, Chương, Bài học, tài liệu PDF/ảnh và video YouTube.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            setShowAddTerm((prev) => !prev);
          }}
          className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors sm:min-h-[38px] ${
            showAddTerm
              ? "border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]"
              : "bg-[#1D4ED8] text-white shadow-xs hover:bg-[#1E40AF]"
          }`}
        >
          {showAddTerm ? (
            <X className="h-4 w-4 text-[#475569]" />
          ) : (
            <Plus className="h-4 w-4" />
          )}
          <span>{showAddTerm ? "Đóng biểu mẫu" : "Thêm học kỳ"}</span>
        </button>
      </div>

      {showAddTerm && (
        <form
          onSubmit={handleCreateTerm}
          className="space-y-3 rounded-xl border border-[#D5DDE8] bg-white p-4"
        >
          <div>
            <label
              htmlFor="new-term-title"
              className="block text-sm font-medium text-[#18181B]"
            >
              Tên học kỳ <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="new-term-title"
              type="text"
              required
              value={newTermTitle}
              onChange={(e) => setNewTermTitle(e.target.value)}
              placeholder="Ví dụ: Học kỳ 1"
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
            />
          </div>

          <label
            htmlFor="new-term-published"
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#18181B]"
          >
            <input
              id="new-term-published"
              type="checkbox"
              checked={newTermPublished}
              onChange={(e) => setNewTermPublished(e.target.checked)}
              className="h-4 w-4 rounded border-[#D5DDE8] accent-[#1D4ED8]"
            />
            <span>Hiển thị cho học sinh</span>
          </label>

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busyKey !== null}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busyKey === "create-term" && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              <span>Lưu học kỳ</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddTerm(false)}
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#D5DDE8] bg-white px-4 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F1F5F9]"
            >
              Hủy
            </button>
          </div>
        </form>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#B91C1C]"
        >
          {errorMessage}
        </div>
      )}

      {feedbackMessage && (
        <div
          role="status"
          className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-sm text-[#047857]"
        >
          {feedbackMessage}
        </div>
      )}

      {terms.length === 0 ? (
        <div className="rounded-xl border border-[#D5DDE8] bg-white px-6 py-12 text-center">
          <BookOpen className="mx-auto h-8 w-8 text-[#52525B]" />
          <p className="mt-3 text-sm font-medium text-[#18181B]">
            Khóa học chưa có học kỳ nào.
          </p>
          <p className="mt-1 text-sm text-[#52525B]">
            Bắt đầu bằng cách nhấn Thêm học kỳ để xây dựng chương trình học.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {terms.map((term, termIndex) => {
            const termIds = terms.map((t) => t.id);
            return (
            <section key={term.id} className="wdh-card overflow-hidden">
              <div className="wdh-panel-head flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex rounded-md bg-[#1D4ED8] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
                    Học kỳ
                  </span>
                  <h3 className="text-base font-bold text-[#0F172A]">
                    {term.title}
                  </h3>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                      term.isPublished
                        ? BADGE_CLASSES.active
                        : BADGE_CLASSES.draft
                    }`}
                  >
                    {term.isPublished ? "Hiển thị" : "Đang ẩn"}
                  </span>
                  <span className="text-xs font-medium text-[#475569] tabular-nums">
                    {term.chapters.length} chương
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyKey !== null || termIndex === 0}
                    onClick={() =>
                      void handleReorderSiblings(
                        "TERM",
                        courseId,
                        termIds,
                        termIndex,
                        -1
                      )
                    }
                    aria-label={`Di chuyển lên ${term.title}`}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center rounded-md border border-[#D5DDE8] bg-white px-2 py-1 text-xs text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={
                      busyKey !== null || termIndex === terms.length - 1
                    }
                    onClick={() =>
                      void handleReorderSiblings(
                        "TERM",
                        courseId,
                        termIds,
                        termIndex,
                        1
                      )
                    }
                    aria-label={`Di chuyển xuống ${term.title}`}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center rounded-md border border-[#D5DDE8] bg-white px-2 py-1 text-xs text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAddChapterTermId((prev) =>
                        prev === term.id ? null : term.id
                      );
                      setNewChapterTitle("");
                    }}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Thêm chương</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingTermId((prev) =>
                        prev === term.id ? null : term.id
                      );
                      setEditTermTitle(term.title);
                      setEditTermPublished(term.isPublished);
                    }}
                    aria-label={`Sửa ${term.title}`}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[#52525B]" />
                    <span>Sửa</span>
                  </button>

                  {confirmDelete?.type === "term" &&
                  confirmDelete.id === term.id ? (
                    <div className="inline-flex flex-wrap items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1">
                      <span className="tabular-nums text-xs font-medium text-[#B91C1C]">
                        Xóa học kỳ? ({countTermDescendants(term)})
                      </span>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={handleConfirmDelete}
                        className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded bg-[#B91C1C] px-2.5 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Xóa
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => setConfirmDelete(null)}
                        className="min-h-[44px] sm:min-h-[36px] cursor-pointer px-2 py-1 text-xs text-[#52525B] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        setConfirmDelete({ type: "term", id: term.id })
                      }
                      aria-label={`Xóa ${term.title}`}
                      className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Xóa</span>
                    </button>
                  )}
                </div>
              </div>

              {editingTermId === term.id && (
                <form
                  onSubmit={(e) => handleSaveTerm(e, term.id)}
                  className="mt-3 flex flex-wrap items-end gap-3 border-t border-[#D5DDE8] pt-3"
                >
                  <div className="min-w-[200px] flex-1">
                    <label
                      htmlFor={`edit-term-${term.id}`}
                      className="block text-xs font-medium text-[#18181B]"
                    >
                      Tên học kỳ
                    </label>
                    <input
                      id={`edit-term-${term.id}`}
                      type="text"
                      required
                      value={editTermTitle}
                      onChange={(e) => setEditTermTitle(e.target.value)}
                      className="mt-1 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#18181B]">
                    <input
                      type="checkbox"
                      checked={editTermPublished}
                      onChange={(e) => setEditTermPublished(e.target.checked)}
                      className="h-4 w-4 accent-[#1D4ED8]"
                    />
                    <span>Hiển thị</span>
                  </label>
                  <button
                    type="submit"
                    disabled={busyKey !== null}
                    className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Lưu
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingTermId(null)}
                    className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#D5DDE8] px-3 py-1.5 text-xs font-medium text-[#18181B]"
                  >
                    Hủy
                  </button>
                </form>
              )}

              {addChapterTermId === term.id && (
                <form
                  onSubmit={(e) => handleCreateChapter(e, term)}
                  className="mt-3 space-y-3 border-l border-[#D5DDE8] bg-[#F8FAFC]/70 py-3 pl-2.5 pr-2.5 sm:pl-5 sm:pr-3"
                >
                  <div>
                    <label
                      htmlFor={`new-chapter-${term.id}`}
                      className="block text-xs font-medium text-[#18181B]"
                    >
                      Tên chương mới <span className="text-[#B91C1C]">*</span>
                    </label>
                    <input
                      id={`new-chapter-${term.id}`}
                      type="text"
                      required
                      value={newChapterTitle}
                      onChange={(e) => setNewChapterTitle(e.target.value)}
                      placeholder="Ví dụ: Chương 1. Ứng dụng đạo hàm"
                      className="mt-1 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div className="flex flex-wrap gap-4">
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-xs text-[#18181B]">
                      <input
                        type="checkbox"
                        checked={newChapterLocked}
                        onChange={(e) => setNewChapterLocked(e.target.checked)}
                        className="h-4 w-4 accent-[#1D4ED8]"
                      />
                      <span>Khóa chương tạm thời</span>
                    </label>
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-xs text-[#18181B]">
                      <input
                        type="checkbox"
                        checked={newChapterFree}
                        onChange={(e) => setNewChapterFree(e.target.checked)}
                        className="h-4 w-4 accent-[#1D4ED8]"
                      />
                      <span>Cho phép học thử</span>
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={busyKey !== null}
                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      Lưu chương
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddChapterTermId(null)}
                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B]"
                    >
                      Hủy
                    </button>
                  </div>
                </form>
              )}

              {term.chapters.length > 0 && (
                <div className="divide-y divide-[#E2E8F0] px-4 py-3 sm:px-5">
                  {term.chapters.map((chapter, chapterIndex) => {
                    const chapterIds = term.chapters.map((c) => c.id);
                    return (
                    <div
                      key={chapter.id}
                      className="space-y-3 py-3.5 first:pt-1 last:pb-1"
                    >
                      <div className="flex flex-col gap-2 rounded-lg bg-[#F8FAFC] px-3.5 py-2.5 ring-1 ring-inset ring-[#E2E8F0] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-[#E2E8F0] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#334155]">
                            Chương
                          </span>
                          <h4 className="text-sm font-bold text-[#0F172A]">
                            {chapter.title}
                          </h4>
                          {chapter.unlockLocked && (
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES.suspended}`}
                            >
                              <Lock className="h-3 w-3" />
                              Đang khóa
                            </span>
                          )}
                          {chapter.isFreePreview && (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES.accent}`}
                            >
                              Học thử
                            </span>
                          )}
                          {!chapter.isPublished && (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES.draft}`}
                            >
                              Đang ẩn
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busyKey !== null || chapterIndex === 0}
                            onClick={() =>
                              void handleReorderSiblings(
                                "CHAPTER",
                                term.id,
                                chapterIds,
                                chapterIndex,
                                -1
                              )
                            }
                            aria-label={`Di chuyển lên ${chapter.title}`}
                            className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center rounded-md border border-[#D5DDE8] bg-white px-2 py-1 text-xs text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={
                              busyKey !== null ||
                              chapterIndex === term.chapters.length - 1
                            }
                            onClick={() =>
                              void handleReorderSiblings(
                                "CHAPTER",
                                term.id,
                                chapterIds,
                                chapterIndex,
                                1
                              )
                            }
                            aria-label={`Di chuyển xuống ${chapter.title}`}
                            className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center rounded-md border border-[#D5DDE8] bg-white px-2 py-1 text-xs text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => handleToggleChapterLock(chapter)}
                            className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {chapter.unlockLocked ? (
                              <>
                                <LockOpen className="h-3.5 w-3.5 text-[#047857]" />
                                <span>Mở khóa</span>
                              </>
                            ) : (
                              <>
                                <Lock className="h-3.5 w-3.5 text-[#52525B]" />
                                <span>Khóa chương</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setAddLessonChapterId((prev) =>
                                prev === chapter.id ? null : chapter.id
                              );
                              setNewLessonTitle("");
                              setNewLessonNote("");
                            }}
                            className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Thêm bài học</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setEditingChapterId((prev) =>
                                prev === chapter.id ? null : chapter.id
                              );
                              setEditChapterTitle(chapter.title);
                              setEditChapterLocked(chapter.unlockLocked);
                              setEditChapterFree(chapter.isFreePreview);
                              setEditChapterPublished(chapter.isPublished);
                            }}
                            className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                          >
                            <Pencil className="h-3.5 w-3.5 text-[#52525B]" />
                            <span>Sửa</span>
                          </button>

                          {confirmDelete?.type === "chapter" &&
                          confirmDelete.id === chapter.id ? (
                            <div className="inline-flex flex-wrap items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1">
                              <span className="tabular-nums text-xs font-medium text-[#B91C1C]">
                                Xóa chương? ({countChapterDescendants(chapter)})
                              </span>
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={handleConfirmDelete}
                                className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded bg-[#B91C1C] px-2.5 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Xác nhận xóa
                              </button>
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() => setConfirmDelete(null)}
                                className="min-h-[44px] sm:min-h-[36px] cursor-pointer px-2 py-1 text-xs text-[#52525B] disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Hủy
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                setConfirmDelete({
                                  type: "chapter",
                                  id: chapter.id,
                                })
                              }
                              aria-label={`Xóa ${chapter.title}`}
                              className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {editingChapterId === chapter.id && (
                        <form
                          onSubmit={(e) => handleSaveChapter(e, chapter.id)}
                          className="space-y-3 bg-[#F8FAFC] p-3"
                        >
                          <div>
                            <label
                              htmlFor={`edit-ch-${chapter.id}`}
                              className="block text-xs font-medium text-[#18181B]"
                            >
                              Tên chương
                            </label>
                            <input
                              id={`edit-ch-${chapter.id}`}
                              type="text"
                              required
                              value={editChapterTitle}
                              onChange={(e) =>
                                setEditChapterTitle(e.target.value)
                              }
                              className="mt-1 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div className="flex flex-wrap gap-4 text-xs">
                            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                checked={editChapterLocked}
                                onChange={(e) =>
                                  setEditChapterLocked(e.target.checked)
                                }
                                className="h-4 w-4 accent-[#1D4ED8]"
                              />
                              <span>Khóa chương</span>
                            </label>
                            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                checked={editChapterFree}
                                onChange={(e) =>
                                  setEditChapterFree(e.target.checked)
                                }
                                className="h-4 w-4 accent-[#1D4ED8]"
                              />
                              <span>Học thử</span>
                            </label>
                            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                checked={editChapterPublished}
                                onChange={(e) =>
                                  setEditChapterPublished(e.target.checked)
                                }
                                className="h-4 w-4 accent-[#1D4ED8]"
                              />
                              <span>Hiển thị</span>
                            </label>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              disabled={busyKey !== null}
                              className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Lưu
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => setEditingChapterId(null)}
                              className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Hủy
                            </button>
                          </div>
                        </form>
                      )}

                      {addLessonChapterId === chapter.id && (
                        <form
                          onSubmit={(e) => handleCreateLesson(e, chapter)}
                          className="space-y-3 border-l border-[#D5DDE8] bg-[#F8FAFC]/70 py-3 pl-2.5 pr-2.5 sm:pl-5 sm:pr-3"
                        >
                          <div>
                            <label
                              htmlFor={`new-lesson-${chapter.id}`}
                              className="block text-xs font-medium text-[#18181B]"
                            >
                              Tên bài học <span className="text-[#B91C1C]">*</span>
                            </label>
                            <input
                              id={`new-lesson-${chapter.id}`}
                              type="text"
                              required
                              value={newLessonTitle}
                              onChange={(e) =>
                                setNewLessonTitle(e.target.value)
                              }
                              placeholder="Ví dụ: Bài 1. Tính đơn điệu của hàm số"
                              className="mt-1 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`new-lesson-note-${chapter.id}`}
                              className="block text-xs font-medium text-[#18181B]"
                            >
                              Ghi chú cho học sinh
                            </label>
                            <textarea
                              id={`new-lesson-note-${chapter.id}`}
                              rows={2}
                              value={newLessonNote}
                              onChange={(e) => setNewLessonNote(e.target.value)}
                              placeholder="Dặn dò hoặc tóm tắt kiến thức trọng tâm"
                              className="mt-1 w-full rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                            />
                          </div>
                          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-xs text-[#18181B]">
                            <input
                              type="checkbox"
                              checked={newLessonFree}
                              onChange={(e) =>
                                setNewLessonFree(e.target.checked)
                              }
                              className="h-4 w-4 accent-[#1D4ED8]"
                            />
                            <span>Cho phép học thử</span>
                          </label>
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              disabled={busyKey !== null}
                              className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3.5 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Lưu bài học
                            </button>
                            <button
                              type="button"
                              onClick={() => setAddLessonChapterId(null)}
                              className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1 text-xs font-medium"
                            >
                              Hủy
                            </button>
                          </div>
                        </form>
                      )}

                      {chapter.lessons.length > 0 && (
                        <div className="space-y-3 border-l-2 border-[#CBD5E1] pl-3 sm:ml-2 sm:pl-4">
                          {chapter.lessons.map((lesson, lessonIndex) => {
                            const lessonIds = chapter.lessons.map((l) => l.id);
                            return (
                            <div
                              key={lesson.id}
                              className="space-y-2.5 rounded-xl border border-[#DCE2EC] bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                            >
                              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-medium text-[#18181B]">
                                      {lesson.title}
                                    </span>
                                    {lesson.isFreePreview && (
                                      <span
                                        className={`rounded border px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES.accent}`}
                                      >
                                        Học thử
                                      </span>
                                    )}
                                    {!lesson.isPublished && (
                                      <span
                                        className={`rounded border px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES.draft}`}
                                      >
                                        Đang ẩn
                                      </span>
                                    )}
                                  </div>
                                  {lesson.contentNote && (
                                    <p className="mt-0.5 max-w-[68ch] text-xs text-[#52525B]">
                                      {lesson.contentNote}
                                    </p>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={
                                      busyKey !== null || lessonIndex === 0
                                    }
                                    onClick={() =>
                                      void handleReorderSiblings(
                                        "LESSON",
                                        chapter.id,
                                        lessonIds,
                                        lessonIndex,
                                        -1
                                      )
                                    }
                                    aria-label={`Di chuyển lên ${lesson.title}`}
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center rounded-md border border-[#D5DDE8] bg-white px-2 py-1 text-xs text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={
                                      busyKey !== null ||
                                      lessonIndex === chapter.lessons.length - 1
                                    }
                                    onClick={() =>
                                      void handleReorderSiblings(
                                        "LESSON",
                                        chapter.id,
                                        lessonIds,
                                        lessonIndex,
                                        1
                                      )
                                    }
                                    aria-label={`Di chuyển xuống ${lesson.title}`}
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center rounded-md border border-[#D5DDE8] bg-white px-2 py-1 text-xs text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDocLessonId((prev) =>
                                        prev === lesson.id ? null : lesson.id
                                      );
                                      setDocTitle("");
                                      setDocFile(null);
                                      setDocAllowDownload(true);
                                    }}
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                                  >
                                    <Upload className="h-3.5 w-3.5 text-[#1D4ED8]" />
                                    <span>Tải tài liệu lên</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setVideoLessonId((prev) =>
                                        prev === lesson.id ? null : lesson.id
                                      );
                                      setVideoTitle("");
                                      setVideoUrl("");
                                    }}
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                                  >
                                    <Film className="h-3.5 w-3.5 text-[#1D4ED8]" />
                                    <span>Thêm video YouTube</span>
                                  </button>

                                  <Link
                                    href={`/admin/exams/new?courseId=${courseId}&lessonId=${lesson.id}`}
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] transition-colors duration-150 hover:bg-[#DBEAFE]"
                                  >
                                    <FileCheck2 className="h-3.5 w-3.5" />
                                    <span>Tạo đề cho bài này</span>
                                  </Link>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingLessonId((prev) =>
                                        prev === lesson.id ? null : lesson.id
                                      );
                                      setEditLessonTitle(lesson.title);
                                      setEditLessonNote(
                                        lesson.contentNote ?? ""
                                      );
                                      setEditLessonFree(lesson.isFreePreview);
                                      setEditLessonPublished(
                                        lesson.isPublished
                                      );
                                    }}
                                    aria-label={`Sửa ${lesson.title}`}
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                                  >
                                    <Pencil className="h-3.5 w-3.5 text-[#52525B]" />
                                  </button>

                                  {confirmDelete?.type === "lesson" &&
                                  confirmDelete.id === lesson.id ? (
                                    <div className="inline-flex flex-wrap items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1">
                                      <span className="tabular-nums text-xs font-medium text-[#B91C1C]">
                                        Xóa bài học? ({countLessonDescendants(lesson)})
                                      </span>
                                      <button
                                        type="button"
                                        disabled={busyKey !== null}
                                        onClick={handleConfirmDelete}
                                        className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded bg-[#B91C1C] px-2.5 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        Xóa
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busyKey !== null}
                                        onClick={() => setConfirmDelete(null)}
                                        className="min-h-[44px] sm:min-h-[36px] cursor-pointer px-2 py-1 text-xs text-[#52525B] disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        Hủy
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busyKey !== null}
                                      onClick={() =>
                                        setConfirmDelete({
                                          type: "lesson",
                                          id: lesson.id,
                                        })
                                      }
                                      aria-label={`Xóa ${lesson.title}`}
                                      className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center rounded-md border border-[#D5DDE8] bg-white px-2 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {editingLessonId === lesson.id && (
                                <form
                                  onSubmit={(e) =>
                                    handleSaveLesson(e, lesson.id)
                                  }
                                  className="space-y-3 bg-[#F8FAFC] p-3"
                                >
                                  <div>
                                    <label
                                      htmlFor={`edit-ls-${lesson.id}`}
                                      className="block text-xs font-medium text-[#18181B]"
                                    >
                                      Tên bài học
                                    </label>
                                    <input
                                      id={`edit-ls-${lesson.id}`}
                                      type="text"
                                      required
                                      value={editLessonTitle}
                                      onChange={(e) =>
                                        setEditLessonTitle(e.target.value)
                                      }
                                      className="mt-1 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                                    />
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`edit-ls-note-${lesson.id}`}
                                      className="block text-xs font-medium text-[#18181B]"
                                    >
                                      Ghi chú
                                    </label>
                                    <textarea
                                      id={`edit-ls-note-${lesson.id}`}
                                      rows={2}
                                      value={editLessonNote}
                                      onChange={(e) =>
                                        setEditLessonNote(e.target.value)
                                      }
                                      className="mt-1 w-full rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                                    />
                                  </div>
                                  <div className="flex flex-wrap gap-4 text-xs">
                                    <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2">
                                      <input
                                        type="checkbox"
                                        checked={editLessonFree}
                                        onChange={(e) =>
                                          setEditLessonFree(e.target.checked)
                                        }
                                        className="h-4 w-4 accent-[#1D4ED8]"
                                      />
                                      <span>Học thử</span>
                                    </label>
                                    <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2">
                                      <input
                                        type="checkbox"
                                        checked={editLessonPublished}
                                        onChange={(e) =>
                                          setEditLessonPublished(
                                            e.target.checked
                                          )
                                        }
                                        className="h-4 w-4 accent-[#1D4ED8]"
                                      />
                                      <span>Hiển thị</span>
                                    </label>
                                  </div>
                                  <div className="flex gap-2">
                                    <button
                                      type="submit"
                                      disabled={busyKey !== null}
                                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      Lưu
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyKey !== null}
                                      onClick={() => setEditingLessonId(null)}
                                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      Hủy
                                    </button>
                                  </div>
                                </form>
                              )}

                              {docLessonId === lesson.id && (
                                <form
                                  onSubmit={(e) =>
                                    handleUploadLessonDocument(e, lesson)
                                  }
                                  className="space-y-3 bg-[#F8FAFC] p-3"
                                >
                                  <p className="text-xs font-semibold text-[#18181B]">
                                    Tải tài liệu PDF hoặc ảnh lên bài học (tối đa 25MB)
                                  </p>
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <div>
                                      <label
                                        htmlFor={`doc-title-${lesson.id}`}
                                        className="block text-xs font-medium text-[#18181B]"
                                      >
                                        Tên hiển thị tài liệu
                                      </label>
                                      <input
                                        id={`doc-title-${lesson.id}`}
                                        type="text"
                                        value={docTitle}
                                        onChange={(e) =>
                                          setDocTitle(e.target.value)
                                        }
                                        placeholder="Để trống sẽ lấy tên tệp"
                                        className="mt-1 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                                      />
                                    </div>
                                    <div>
                                      <span className="block text-xs font-medium text-[#18181B]">
                                        Chọn tệp (PDF, PNG, JPG, WEBP){" "}
                                        <span className="text-[#B91C1C]">*</span>
                                      </span>
                                      <div className="relative mt-1 flex min-h-[44px] items-center gap-2.5 rounded-lg border border-dashed border-[#94A3B8] bg-white px-2.5 py-1.5">
                                        <input
                                          id={`doc-file-${lesson.id}`}
                                          type="file"
                                          accept="application/pdf,image/png,image/jpeg,image/webp"
                                          onChange={(e) =>
                                            setDocFile(e.target.files?.[0] ?? null)
                                          }
                                          className="sr-only"
                                        />
                                        <label
                                          htmlFor={`doc-file-${lesson.id}`}
                                          className="inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1 text-xs font-semibold text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE] sm:min-h-[30px]"
                                        >
                                          <Upload className="h-3.5 w-3.5 shrink-0" />
                                          <span>Chọn tệp</span>
                                        </label>
                                        <span
                                          className={`min-w-0 flex-1 truncate text-xs ${
                                            docFile
                                              ? "font-medium text-[#0F172A]"
                                              : "text-[#475569]"
                                          }`}
                                        >
                                          {docFile ? docFile.name : "Chưa chọn tệp nào"}
                                        </span>
                                        {docFile && (
                                          <button
                                            type="button"
                                            onClick={() => setDocFile(null)}
                                            aria-label="Xóa tệp tài liệu đã chọn"
                                            className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] sm:h-7 sm:w-7"
                                          >
                                            <X className="h-3.5 w-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-xs text-[#18181B]">
                                    <input
                                      type="checkbox"
                                      checked={docAllowDownload}
                                      onChange={(e) =>
                                        setDocAllowDownload(e.target.checked)
                                      }
                                      className="h-4 w-4 accent-[#1D4ED8]"
                                    />
                                    <span>Cho phép học sinh tải tài liệu về máy</span>
                                  </label>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="submit"
                                      disabled={!docFile || busyKey !== null}
                                      className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-3.5 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      {busyKey ===
                                        `upload-doc-${lesson.id}` && (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      )}
                                      <span>Tải lên và lưu</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDocLessonId(null)}
                                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1 text-xs font-medium"
                                    >
                                      Hủy
                                    </button>
                                    {uploadStepText && (
                                      <span className="text-xs text-[#1D4ED8]">
                                        {uploadStepText}
                                      </span>
                                    )}
                                  </div>
                                </form>
                              )}

                              {videoLessonId === lesson.id && (
                                <form
                                  onSubmit={(e) =>
                                    handleAddLessonVideo(e, lesson)
                                  }
                                  className="space-y-3 bg-[#F8FAFC] p-3"
                                >
                                  <p className="text-xs font-semibold text-[#18181B]">
                                    Gắn video bài giảng YouTube (Unlisted hoặc công khai)
                                  </p>
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <div>
                                      <label
                                        htmlFor={`vid-title-${lesson.id}`}
                                        className="block text-xs font-medium text-[#18181B]"
                                      >
                                        Tiêu đề video{" "}
                                        <span className="text-[#B91C1C]">*</span>
                                      </label>
                                      <input
                                        id={`vid-title-${lesson.id}`}
                                        type="text"
                                        required
                                        value={videoTitle}
                                        onChange={(e) =>
                                          setVideoTitle(e.target.value)
                                        }
                                        placeholder="Ví dụ: Phần 1 - Lý thuyết trọng tâm"
                                        className="mt-1 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                                      />
                                    </div>
                                    <div>
                                      <label
                                        htmlFor={`vid-url-${lesson.id}`}
                                        className="block text-xs font-medium text-[#18181B]"
                                      >
                                        Đường dẫn YouTube{" "}
                                        <span className="text-[#B91C1C]">*</span>
                                      </label>
                                      <input
                                        id={`vid-url-${lesson.id}`}
                                        type="url"
                                        required
                                        value={videoUrl}
                                        onChange={(e) =>
                                          setVideoUrl(e.target.value)
                                        }
                                        placeholder="https://www.youtube.com/watch?v=..."
                                        className="mt-1 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-sm"
                                      />
                                    </div>
                                  </div>
                                  <div className="flex gap-2">
                                    <button
                                      type="submit"
                                      disabled={busyKey !== null}
                                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3.5 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      Lưu video
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setVideoLessonId(null)}
                                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1 text-xs font-medium"
                                    >
                                      Hủy
                                    </button>
                                  </div>
                                </form>
                              )}

                              {(lesson.documents.length > 0 ||
                                lesson.videos.length > 0 ||
                                lesson.exams.length > 0) && (
                                <div className="divide-y divide-[#E2E8F0] border-t border-[#D5DDE8]/70 bg-[#F8FAFC]/50">
                                  {lesson.documents.map((doc, docIndex) => {
                                    const docIds = lesson.documents.map(
                                      (d) => d.id
                                    );
                                    return (
                                    <div key={doc.id} className="space-y-2 px-2.5 py-2.5 text-xs sm:px-3">
                                      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                                        <div className="flex min-w-0 items-start gap-2 sm:items-center">
                                          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8] sm:mt-0" />
                                          <span className="min-w-0 break-words font-medium text-[#18181B] sm:truncate">
                                            {doc.title}
                                          </span>
                                          <span className="shrink-0 text-[#52525B]">
                                            {doc.allowDownload
                                              ? "(Cho phép tải)"
                                              : "(Chỉ xem)"}
                                          </span>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <button
                                            type="button"
                                            disabled={
                                              busyKey !== null || docIndex === 0
                                            }
                                            onClick={() =>
                                              void handleReorderSiblings(
                                                "DOCUMENT",
                                                lesson.id,
                                                docIds,
                                                docIndex,
                                                -1
                                              )
                                            }
                                            aria-label={`Di chuyển lên tài liệu ${doc.title}`}
                                            className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center rounded border border-[#D5DDE8] bg-white px-1.5 py-1 text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                                          >
                                            <ArrowUp className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            disabled={
                                              busyKey !== null ||
                                              docIndex ===
                                                lesson.documents.length - 1
                                            }
                                            onClick={() =>
                                              void handleReorderSiblings(
                                                "DOCUMENT",
                                                lesson.id,
                                                docIds,
                                                docIndex,
                                                1
                                              )
                                            }
                                            aria-label={`Di chuyển xuống tài liệu ${doc.title}`}
                                            className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center rounded border border-[#D5DDE8] bg-white px-1.5 py-1 text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                                          >
                                            <ArrowDown className="h-3 w-3" />
                                          </button>

                                          <button
                                            type="button"
                                            disabled={busyKey !== null}
                                            onClick={() =>
                                              handlePreviewDocument(doc.id)
                                            }
                                            className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[#D5DDE8] bg-white px-2 py-1 font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] disabled:cursor-not-allowed disabled:opacity-50"
                                          >
                                            <ExternalLink className="h-3 w-3" />
                                            <span>Xem thử</span>
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditingDocId((prev) =>
                                                prev === doc.id ? null : doc.id
                                              );
                                              setEditDocTitle(doc.title);
                                              setEditDocAllowDownload(
                                                doc.allowDownload
                                              );
                                            }}
                                            aria-label={`Sửa tài liệu ${doc.title}`}
                                            className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[#D5DDE8] bg-white px-2 py-1 font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                                          >
                                            <Pencil className="h-3 w-3 text-[#52525B]" />
                                            <span>Sửa</span>
                                          </button>

                                          {confirmDelete?.type === "document" &&
                                          confirmDelete.id === doc.id ? (
                                            <div className="inline-flex items-center gap-2">
                                              <button
                                                type="button"
                                                disabled={busyKey !== null}
                                                onClick={handleConfirmDelete}
                                                className="min-h-[44px] sm:min-h-[32px] cursor-pointer rounded bg-[#B91C1C] px-2.5 py-1 font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                                              >
                                                Xóa
                                              </button>
                                              <button
                                                type="button"
                                                disabled={busyKey !== null}
                                                onClick={() =>
                                                  setConfirmDelete(null)
                                                }
                                                className="min-h-[44px] sm:min-h-[32px] cursor-pointer px-2 py-1 text-[#52525B] disabled:cursor-not-allowed disabled:opacity-60"
                                              >
                                                Hủy
                                              </button>
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={busyKey !== null}
                                              onClick={() =>
                                                setConfirmDelete({
                                                  type: "document",
                                                  id: doc.id,
                                                })
                                              }
                                              aria-label={`Xóa tài liệu ${doc.title}`}
                                              className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center rounded border border-[#D5DDE8] bg-white px-2 py-1 text-[#B91C1C] hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50"
                                            >
                                              <Trash2 className="h-3 w-3" />
                                            </button>
                                          )}
                                        </div>
                                      </div>

                                      {editingDocId === doc.id && (
                                        <form
                                          onSubmit={(e) =>
                                            void handleSaveDocument(e, doc.id)
                                          }
                                          className="flex flex-wrap items-end gap-3 rounded-lg border border-[#D5DDE8] bg-white p-2.5"
                                        >
                                          <div className="min-w-[180px] flex-1">
                                            <label
                                              htmlFor={`edit-doc-title-${doc.id}`}
                                              className="block text-xs font-medium text-[#18181B]"
                                            >
                                              Tên tài liệu
                                            </label>
                                            <input
                                              id={`edit-doc-title-${doc.id}`}
                                              type="text"
                                              required
                                              value={editDocTitle}
                                              onChange={(e) =>
                                                setEditDocTitle(e.target.value)
                                              }
                                              className="mt-1 w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs text-[#18181B]"
                                            />
                                          </div>
                                          <label className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-2 text-xs text-[#18181B]">
                                            <input
                                              type="checkbox"
                                              checked={editDocAllowDownload}
                                              onChange={(e) =>
                                                setEditDocAllowDownload(
                                                  e.target.checked
                                                )
                                              }
                                              className="h-4 w-4 accent-[#1D4ED8]"
                                            />
                                            <span>
                                              Cho phép học sinh tải tài liệu về máy
                                            </span>
                                          </label>
                                          <div className="flex gap-2">
                                            <button
                                              type="submit"
                                              disabled={busyKey !== null}
                                              className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3 py-1 text-xs font-medium text-white disabled:opacity-60"
                                            >
                                              Lưu
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setEditingDocId(null)
                                              }
                                              className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1 text-xs font-medium text-[#18181B]"
                                            >
                                              Hủy
                                            </button>
                                          </div>
                                        </form>
                                      )}
                                    </div>
                                    );
                                  })}

                                  {lesson.videos.map((video, videoIndex) => {
                                    const isPreviewing =
                                      previewVideoId === video.id;
                                    const videoIds = lesson.videos.map(
                                      (v) => v.id
                                    );
                                    return (
                                      <div
                                        key={video.id}
                                        className="space-y-2 px-2.5 py-2.5 text-xs sm:px-3"
                                      >
                                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                                          <div className="flex min-w-0 items-start gap-2 sm:items-center">
                                            <Film className="mt-0.5 h-4 w-4 shrink-0 text-[#047857] sm:mt-0" />
                                            <span className="min-w-0 break-words font-medium text-[#18181B] sm:truncate">
                                              {video.title}
                                            </span>
                                          </div>

                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <button
                                              type="button"
                                              disabled={
                                                busyKey !== null ||
                                                videoIndex === 0
                                              }
                                              onClick={() =>
                                                void handleReorderSiblings(
                                                  "VIDEO",
                                                  lesson.id,
                                                  videoIds,
                                                  videoIndex,
                                                  -1
                                                )
                                              }
                                              aria-label={`Di chuyển lên video ${video.title}`}
                                              className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center rounded border border-[#D5DDE8] bg-white px-1.5 py-1 text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                                            >
                                              <ArrowUp className="h-3 w-3" />
                                            </button>
                                            <button
                                              type="button"
                                              disabled={
                                                busyKey !== null ||
                                                videoIndex ===
                                                  lesson.videos.length - 1
                                              }
                                              onClick={() =>
                                                void handleReorderSiblings(
                                                  "VIDEO",
                                                  lesson.id,
                                                  videoIds,
                                                  videoIndex,
                                                  1
                                                )
                                              }
                                              aria-label={`Di chuyển xuống video ${video.title}`}
                                              className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center rounded border border-[#D5DDE8] bg-white px-1.5 py-1 text-[#52525B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
                                            >
                                              <ArrowDown className="h-3 w-3" />
                                            </button>

                                            <button
                                              type="button"
                                              onClick={() =>
                                                setPreviewVideoId((prev) =>
                                                  prev === video.id
                                                    ? null
                                                    : video.id
                                                )
                                              }
                                              className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[#D5DDE8] bg-white px-2 py-1 font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                                            >
                                              {isPreviewing ? (
                                                <X className="h-3 w-3 shrink-0" />
                                              ) : (
                                                <Play className="h-3 w-3 shrink-0" />
                                              )}
                                              <span>
                                                {isPreviewing
                                                  ? "Thu gọn"
                                                  : "Xem thử"}
                                              </span>
                                            </button>

                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingVideoId((prev) =>
                                                  prev === video.id
                                                    ? null
                                                    : video.id
                                                );
                                                setEditVideoTitle(video.title);
                                                setEditVideoUrl(
                                                  video.youtubeUrl
                                                );
                                              }}
                                              aria-label={`Sửa video ${video.title}`}
                                              className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[#D5DDE8] bg-white px-2 py-1 font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                                            >
                                              <Pencil className="h-3 w-3 text-[#52525B]" />
                                              <span>Sửa</span>
                                            </button>

                                            {confirmDelete?.type === "video" &&
                                            confirmDelete.id === video.id ? (
                                              <div className="inline-flex items-center gap-2">
                                                <button
                                                  type="button"
                                                  disabled={busyKey !== null}
                                                  onClick={handleConfirmDelete}
                                                  className="min-h-[44px] sm:min-h-[32px] cursor-pointer rounded bg-[#B91C1C] px-2.5 py-1 font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                                                >
                                                  Xóa
                                                </button>
                                                <button
                                                  type="button"
                                                  disabled={busyKey !== null}
                                                  onClick={() =>
                                                    setConfirmDelete(null)
                                                  }
                                                  className="min-h-[44px] sm:min-h-[32px] cursor-pointer px-2 py-1 text-[#52525B] disabled:cursor-not-allowed disabled:opacity-60"
                                                >
                                                  Hủy
                                                </button>
                                              </div>
                                            ) : (
                                              <button
                                                type="button"
                                                disabled={busyKey !== null}
                                                onClick={() =>
                                                  setConfirmDelete({
                                                    type: "video",
                                                    id: video.id,
                                                  })
                                                }
                                                aria-label={`Xóa video ${video.title}`}
                                                className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center rounded border border-[#D5DDE8] bg-white px-2 py-1 text-[#B91C1C] hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50"
                                              >
                                                <Trash2 className="h-3 w-3" />
                                              </button>
                                            )}
                                          </div>
                                        </div>

                                        {editingVideoId === video.id && (
                                          <form
                                            onSubmit={(e) =>
                                              void handleSaveVideo(e, video.id)
                                            }
                                            className="grid gap-3 rounded-lg border border-[#D5DDE8] bg-white p-2.5 sm:grid-cols-[1fr_1fr_auto]"
                                          >
                                            <div>
                                              <label
                                                htmlFor={`edit-vid-title-${video.id}`}
                                                className="block text-xs font-medium text-[#18181B]"
                                              >
                                                Tiêu đề video
                                              </label>
                                              <input
                                                id={`edit-vid-title-${video.id}`}
                                                type="text"
                                                required
                                                value={editVideoTitle}
                                                onChange={(e) =>
                                                  setEditVideoTitle(
                                                    e.target.value
                                                  )
                                                }
                                                className="mt-1 w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs text-[#18181B]"
                                              />
                                            </div>
                                            <div>
                                              <label
                                                htmlFor={`edit-vid-url-${video.id}`}
                                                className="block text-xs font-medium text-[#18181B]"
                                              >
                                                Đường dẫn YouTube
                                              </label>
                                              <input
                                                id={`edit-vid-url-${video.id}`}
                                                type="url"
                                                required
                                                value={editVideoUrl}
                                                onChange={(e) =>
                                                  setEditVideoUrl(
                                                    e.target.value
                                                  )
                                                }
                                                className="mt-1 w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs text-[#18181B]"
                                              />
                                            </div>
                                            <div className="flex items-end gap-2">
                                              <button
                                                type="submit"
                                                disabled={busyKey !== null}
                                                className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3 py-1 text-xs font-medium text-white disabled:opacity-60"
                                              >
                                                Lưu
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setEditingVideoId(null)
                                                }
                                                className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1 text-xs font-medium text-[#18181B]"
                                              >
                                                Hủy
                                              </button>
                                            </div>
                                          </form>
                                        )}

                                        {isPreviewing && (
                                          <div className="aspect-video w-full max-w-xl overflow-hidden rounded-lg border border-[#D5DDE8] bg-black">
                                            <iframe
                                              src={video.youtubeUrl}
                                              title={video.title}
                                              className="h-full w-full"
                                              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                              allowFullScreen
                                            />
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}

                                    {lesson.exams.map((exam) => (
                                      <div
                                        key={exam.id}
                                        className="flex flex-col gap-2 px-2.5 py-2.5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-3"
                                      >
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                          <FileCheck2 className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                                          <Link
                                            href={`/admin/exams/${exam.id}`}
                                            className="inline-flex min-h-[44px] max-w-full items-center break-words font-medium text-[#18181B] hover:text-[#1D4ED8] sm:min-h-0 sm:truncate"
                                          >
                                            {exam.title}
                                          </Link>
                                          <span
                                            className={`rounded border px-1.5 py-0.5 font-medium ${
                                              exam.isPublished
                                                ? BADGE_CLASSES.active
                                                : BADGE_CLASSES.draft
                                            }`}
                                          >
                                            {exam.isPublished
                                              ? "Đã phát hành"
                                              : "Bản nháp"}
                                          </span>
                                          <span
                                            className={`rounded border px-1.5 py-0.5 font-medium ${
                                              exam.mode === "TIMED_EXAM"
                                                ? BADGE_CLASSES.pending
                                                : BADGE_CLASSES.accent
                                            }`}
                                          >
                                            {exam.mode === "TIMED_EXAM"
                                              ? "Kiểm tra"
                                              : "Luyện tập"}
                                          </span>
                                          {exam.isPublicTrial && (
                                            <span
                                              className={`rounded border px-1.5 py-0.5 font-medium ${BADGE_CLASSES.accent}`}
                                            >
                                              Thi thử
                                            </span>
                                          )}
                                          <span className="tabular-nums text-[#52525B]">
                                            {exam.durationMinutes} phút ·{" "}
                                            {exam.totalMaxScore} điểm
                                          </span>
                                        </div>

                                        <Link
                                          href={`/admin/exams/${exam.id}`}
                                          className="inline-flex min-h-[44px] sm:min-h-[32px] shrink-0 items-center gap-1 rounded border border-[#D5DDE8] bg-white px-2 py-1 font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                                        >
                                          <span>Cấu hình đề</span>
                                          <ExternalLink className="h-3 w-3" />
                                        </Link>
                                      </div>
                                    ))}
                                  </div>
                                )}
                            </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
