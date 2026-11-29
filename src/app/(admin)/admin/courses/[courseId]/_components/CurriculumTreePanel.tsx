"use client";

import { useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  ExternalLink,
  FileCheck2,
  FileText,
  Film,
  Loader2,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Trash2,
  Upload,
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

  // Add Video under lessonId
  const [videoLessonId, setVideoLessonId] = useState<string | null>(null);
  const [videoTitle, setVideoTitle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [previewVideoId, setPreviewVideoId] = useState<string | null>(null);

  async function mutateJson(
    url: string,
    method: "POST" | "PATCH" | "DELETE",
    body: unknown,
    key: string,
    fallbackError: string
  ): Promise<boolean> {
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

  async function handleUploadLessonDocument(
    event: React.FormEvent<HTMLFormElement>,
    lesson: LessonDto
  ) {
    event.preventDefault();
    if (!docFile) {
      setErrorMessage("Vui lòng chọn file PDF hoặc ảnh cần tải lên.");
      return;
    }

    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyKey(`upload-doc-${lesson.id}`);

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
        setErrorMessage(
          await extractApiError(saveRes, "Không thể gắn tài liệu vào bài học.")
        );
        return;
      }

      await onCourseRefresh();
      setDocTitle("");
      setDocFile(null);
      setDocAllowDownload(true);
      setDocLessonId(null);
      setFeedbackMessage("Đã tải tài liệu lên bài học.");
    } catch (err) {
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

  async function handlePreviewDocument(documentId: string) {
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
          className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#1E40AF]"
        >
          <Plus className="h-4 w-4" />
          <span>{showAddTerm ? "Đóng biểu mẫu" : "Thêm học kỳ"}</span>
        </button>
      </div>

      {showAddTerm && (
        <form
          onSubmit={handleCreateTerm}
          className="space-y-3 rounded-xl border border-[#E4E3DD] bg-white p-4"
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
              className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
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
              className="h-4 w-4 rounded border-[#E4E3DD] accent-[#1D4ED8]"
            />
            <span>Hiển thị cho học sinh</span>
          </label>

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busyKey === "create-term"}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
            >
              {busyKey === "create-term" && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              <span>Lưu học kỳ</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddTerm(false)}
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F2F0EA]"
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
        <div className="rounded-xl border border-[#E4E3DD] bg-white px-6 py-12 text-center">
          <BookOpen className="mx-auto h-8 w-8 text-[#52525B]" />
          <p className="mt-3 text-sm font-medium text-[#18181B]">
            Khóa học chưa có học kỳ nào.
          </p>
          <p className="mt-1 text-sm text-[#52525B]">
            Bắt đầu bằng cách nhấn Thêm học kỳ để xây dựng chương trình học.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#E4E3DD] overflow-hidden rounded-xl border border-[#E4E3DD] bg-white">
          {terms.map((term) => (
            <section key={term.id} className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold text-[#18181B]">
                    {term.title}
                  </h3>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-xs font-medium ${
                      term.isPublished
                        ? BADGE_CLASSES.active
                        : BADGE_CLASSES.draft
                    }`}
                  >
                    {term.isPublished ? "Hiển thị" : "Đang ẩn"}
                  </span>
                  <span className="tabular-nums text-xs text-[#52525B]">
                    {term.chapters.length} chương
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAddChapterTermId((prev) =>
                        prev === term.id ? null : term.id
                      );
                      setNewChapterTitle("");
                    }}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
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
                    className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[#52525B]" />
                    <span>Sửa</span>
                  </button>

                  {confirmDelete?.type === "term" &&
                  confirmDelete.id === term.id ? (
                    <div className="inline-flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-1">
                      <span className="text-xs font-medium text-[#B91C1C]">
                        Xóa học kỳ?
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
                        disabled={busyKey === `delete-term-${term.id}`}
                        onClick={() => setConfirmDelete(null)}
                        className="min-h-[44px] sm:min-h-[36px] cursor-pointer px-2 py-1 text-xs text-[#52525B] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDelete({ type: "term", id: term.id })
                      }
                      aria-label={`Xóa ${term.title}`}
                      className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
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
                  className="mt-3 flex flex-wrap items-end gap-3 border-t border-[#E4E3DD] pt-3"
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
                      className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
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
                    disabled={busyKey === `save-term-${term.id}`}
                    className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF]"
                  >
                    Lưu
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingTermId(null)}
                    className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#E4E3DD] px-3 py-1.5 text-xs font-medium text-[#18181B]"
                  >
                    Hủy
                  </button>
                </form>
              )}

              {addChapterTermId === term.id && (
                <form
                  onSubmit={(e) => handleCreateChapter(e, term)}
                  className="mt-3 space-y-3 border-l border-[#E4E3DD] bg-[#F8F7F4]/70 py-3 pl-4 pr-3"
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
                      className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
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
                      disabled={busyKey === `create-chapter-${term.id}`}
                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF]"
                    >
                      Lưu chương
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddChapterTermId(null)}
                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B]"
                    >
                      Hủy
                    </button>
                  </div>
                </form>
              )}

              {term.chapters.length > 0 && (
                <div className="mt-4 space-y-4 border-l border-[#E4E3DD] pl-4">
                  {term.chapters.map((chapter) => (
                    <div
                      key={chapter.id}
                      className="space-y-3 border-t border-[#E4E3DD] pt-3 first:border-t-0 first:pt-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-semibold text-[#18181B]">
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
                            onClick={() => handleToggleChapterLock(chapter)}
                            className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]"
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
                            className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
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
                            className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]"
                          >
                            <Pencil className="h-3.5 w-3.5 text-[#52525B]" />
                            <span>Sửa</span>
                          </button>

                          {confirmDelete?.type === "chapter" &&
                          confirmDelete.id === chapter.id ? (
                            <div className="inline-flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-1">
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
                                disabled={
                                  busyKey === `delete-chapter-${chapter.id}`
                                }
                                onClick={() => setConfirmDelete(null)}
                                className="min-h-[44px] sm:min-h-[36px] cursor-pointer px-2 py-1 text-xs text-[#52525B] disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Hủy
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDelete({
                                  type: "chapter",
                                  id: chapter.id,
                                })
                              }
                              aria-label={`Xóa ${chapter.title}`}
                              className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {editingChapterId === chapter.id && (
                        <form
                          onSubmit={(e) => handleSaveChapter(e, chapter.id)}
                          className="space-y-3 bg-[#F8F7F4] p-3"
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
                              className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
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
                              disabled={
                                busyKey === `save-chapter-${chapter.id}`
                              }
                              onClick={() => setEditingChapterId(null)}
                              className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Hủy
                            </button>
                          </div>
                        </form>
                      )}

                      {addLessonChapterId === chapter.id && (
                        <form
                          onSubmit={(e) => handleCreateLesson(e, chapter)}
                          className="space-y-3 border-l border-[#E4E3DD] bg-[#F8F7F4]/70 py-3 pl-4 pr-3"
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
                              className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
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
                              className="mt-1 w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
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
                              disabled={
                                busyKey === `create-lesson-${chapter.id}`
                              }
                              className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3.5 py-1 text-xs font-medium text-white"
                            >
                              Lưu bài học
                            </button>
                            <button
                              type="button"
                              onClick={() => setAddLessonChapterId(null)}
                              className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-1 text-xs font-medium"
                            >
                              Hủy
                            </button>
                          </div>
                        </form>
                      )}

                      {chapter.lessons.length > 0 && (
                        <div className="space-y-3 border-l border-[#E4E3DD] pl-4">
                          {chapter.lessons.map((lesson) => (
                            <div
                              key={lesson.id}
                              className="space-y-2.5 border-t border-[#E4E3DD]/80 pt-3 first:border-t-0 first:pt-0"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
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
                                    onClick={() => {
                                      setDocLessonId((prev) =>
                                        prev === lesson.id ? null : lesson.id
                                      );
                                      setDocTitle("");
                                      setDocFile(null);
                                      setDocAllowDownload(true);
                                    }}
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]"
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
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]"
                                  >
                                    <Film className="h-3.5 w-3.5 text-[#1D4ED8]" />
                                    <span>Thêm video YouTube</span>
                                  </button>

                                  <Link
                                    href={`/admin/exams/new?courseId=${courseId}&lessonId=${lesson.id}`}
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] transition-colors duration-150 hover:bg-[#DBEAFE]"
                                  >
                                    <FileCheck2 className="h-3.5 w-3.5" />
                                    <span>+ Tạo đề cho bài này</span>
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
                                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]"
                                  >
                                    <Pencil className="h-3.5 w-3.5 text-[#52525B]" />
                                  </button>

                                  {confirmDelete?.type === "lesson" &&
                                  confirmDelete.id === lesson.id ? (
                                    <div className="inline-flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-1">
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
                                        disabled={
                                          busyKey ===
                                          `delete-lesson-${lesson.id}`
                                        }
                                        onClick={() => setConfirmDelete(null)}
                                        className="min-h-[44px] sm:min-h-[36px] cursor-pointer px-2 py-1 text-xs text-[#52525B] disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        Hủy
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmDelete({
                                          type: "lesson",
                                          id: lesson.id,
                                        })
                                      }
                                      aria-label={`Xóa ${lesson.title}`}
                                      className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center rounded-md border border-[#E4E3DD] bg-white px-2 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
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
                                  className="space-y-3 bg-[#F8F7F4] p-3"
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
                                      className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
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
                                      className="mt-1 w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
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
                                      disabled={
                                        busyKey === `save-lesson-${lesson.id}`
                                      }
                                      onClick={() => setEditingLessonId(null)}
                                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-60"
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
                                  className="space-y-3 bg-[#F8F7F4] p-3"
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
                                        className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
                                      />
                                    </div>
                                    <div>
                                      <label
                                        htmlFor={`doc-file-${lesson.id}`}
                                        className="block text-xs font-medium text-[#18181B]"
                                      >
                                        Chọn file (PDF, PNG, JPG, WEBP){" "}
                                        <span className="text-[#B91C1C]">*</span>
                                      </label>
                                      <input
                                        id={`doc-file-${lesson.id}`}
                                        type="file"
                                        required
                                        accept="application/pdf,image/png,image/jpeg,image/webp"
                                        onChange={(e) =>
                                          setDocFile(e.target.files?.[0] ?? null)
                                        }
                                        className="mt-1 block w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs"
                                      />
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
                                      disabled={
                                        !docFile ||
                                        busyKey === `upload-doc-${lesson.id}`
                                      }
                                      className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-3.5 py-1 text-xs font-medium text-white disabled:opacity-60"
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
                                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-1 text-xs font-medium"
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
                                  className="space-y-3 bg-[#F8F7F4] p-3"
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
                                        className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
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
                                        className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-sm"
                                      />
                                    </div>
                                  </div>
                                  <div className="flex gap-2">
                                    <button
                                      type="submit"
                                      disabled={
                                        busyKey === `add-video-${lesson.id}`
                                      }
                                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3.5 py-1 text-xs font-medium text-white"
                                    >
                                      Lưu video
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setVideoLessonId(null)}
                                      className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-1 text-xs font-medium"
                                    >
                                      Hủy
                                    </button>
                                  </div>
                                </form>
                              )}

                              {(lesson.documents.length > 0 ||
                                lesson.videos.length > 0 ||
                                lesson.exams.length > 0) && (
                                <div className="divide-y divide-[#E4E3DD] border-t border-[#E4E3DD]/70 bg-[#F8F7F4]/50">
                                  {lesson.documents.map((doc) => (
                                    <div
                                      key={doc.id}
                                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                                    >
                                      <div className="flex min-w-0 items-center gap-2">
                                        <FileText className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                                        <span className="truncate font-medium text-[#18181B]">
                                          {doc.title}
                                        </span>
                                        <span className="text-[#52525B]">
                                          {doc.allowDownload
                                            ? "(Cho phép tải)"
                                            : "(Chỉ xem)"}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          disabled={
                                            busyKey === `preview-doc-${doc.id}`
                                          }
                                          onClick={() =>
                                            handlePreviewDocument(doc.id)
                                          }
                                          className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[#E4E3DD] bg-white px-2 py-1 font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                                        >
                                          <ExternalLink className="h-3 w-3" />
                                          <span>Xem thử</span>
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
                                              disabled={
                                                busyKey ===
                                                `delete-document-${doc.id}`
                                              }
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
                                            onClick={() =>
                                              setConfirmDelete({
                                                type: "document",
                                                id: doc.id,
                                              })
                                            }
                                            aria-label={`Xóa tài liệu ${doc.title}`}
                                            className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center rounded border border-[#E4E3DD] bg-white px-2 py-1 text-[#B91C1C] hover:bg-[#FEF2F2]"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  ))}

                                  {lesson.videos.map((video) => {
                                    const isPreviewing =
                                      previewVideoId === video.id;
                                    return (
                                      <div
                                        key={video.id}
                                        className="space-y-2 px-3 py-2 text-xs"
                                      >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <div className="flex min-w-0 items-center gap-2">
                                            <Film className="h-4 w-4 shrink-0 text-[#047857]" />
                                            <span className="truncate font-medium text-[#18181B]">
                                              {video.title}
                                            </span>
                                          </div>

                                          <div className="flex items-center gap-2">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setPreviewVideoId((prev) =>
                                                  prev === video.id
                                                    ? null
                                                    : video.id
                                                )
                                              }
                                              className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center rounded border border-[#E4E3DD] bg-white px-2 py-1 font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                                            >
                                              {isPreviewing
                                                ? "Thu gọn"
                                                : "Xem thử"}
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
                                                  disabled={
                                                    busyKey ===
                                                    `delete-video-${video.id}`
                                                  }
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
                                                onClick={() =>
                                                  setConfirmDelete({
                                                    type: "video",
                                                    id: video.id,
                                                  })
                                                }
                                                aria-label={`Xóa video ${video.title}`}
                                                className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center rounded border border-[#E4E3DD] bg-white px-2 py-1 text-[#B91C1C] hover:bg-[#FEF2F2]"
                                              >
                                                <Trash2 className="h-3 w-3" />
                                              </button>
                                            )}
                                          </div>
                                        </div>

                                          {isPreviewing && (
                                            <div className="aspect-video w-full max-w-xl overflow-hidden rounded-lg border border-[#E4E3DD] bg-black">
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
                                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                                      >
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                          <FileCheck2 className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                                          <Link
                                            href={`/admin/exams/${exam.id}`}
                                            className="truncate font-medium text-[#18181B] hover:text-[#1D4ED8]"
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
                                          className="inline-flex min-h-[44px] sm:min-h-[32px] shrink-0 items-center gap-1 rounded border border-[#E4E3DD] bg-white px-2 py-1 font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                                        >
                                          <span>Cấu hình đề</span>
                                          <ExternalLink className="h-3 w-3" />
                                        </Link>
                                      </div>
                                    ))}
                                  </div>
                                )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
