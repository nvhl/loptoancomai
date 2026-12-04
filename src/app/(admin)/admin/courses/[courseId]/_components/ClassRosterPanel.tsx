"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BankRoutingMode, BillingMode, EnrollmentStatus } from "@prisma/client";
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Pencil,
  Phone,
  Plus,
  Search,
  Trash2,
  Upload,
  Wallet,
} from "lucide-react";
import {
  BADGE_CLASSES,
  type ClassGroupDetailDto,
  type EnrollmentItemDto,
  type ExcelImportResultDto,
  ROSTER_PAGE_SIZE,
  extractApiError,
  formatIsoToVnDateInput,
  formatShortViDate,
  getVnDateInputValue,
  paginateItems,
  parseVnDateInputToEndOfDayIso,
} from "@/app/(admin)/admin/courses/_components/types";

interface ClassRosterPanelProps {
  courseId: string;
  classGroups: ClassGroupDetailDto[];
  onCourseRefresh: () => Promise<void>;
}

const STATUS_LABELS: Record<EnrollmentStatus, string> = {
  ACTIVE: "Đang học",
  PENDING: "Chờ duyệt",
  SUSPENDED: "Tạm khóa",
};

const STATUS_BADGE_MAP: Record<EnrollmentStatus, string> = {
  ACTIVE: BADGE_CLASSES.active,
  PENDING: BADGE_CLASSES.pending,
  SUSPENDED: BADGE_CLASSES.suspended,
};

const BILLING_MODE_LABELS: Record<BillingMode, string> = {
  FREE: "Miễn phí",
  ONE_TIME: "Trọn gói khóa",
  MONTHLY: "Thu theo tháng",
};

interface BankAccountOption {
  id: string;
  bankShortName: string;
  accountNumber: string;
  accountHolder: string;
  isActive: boolean;
}

function formatVndSimple(amount: number): string {
  return `${new Intl.NumberFormat("vi-VN").format(amount)} đ`;
}

export function ClassRosterPanel({
  courseId,
  classGroups,
  onCourseRefresh,
}: ClassRosterPanelProps) {
  const [selectedGroupId, setSelectedGroupId] = useState<string>(
    classGroups[0]?.id ?? ""
  );

  useEffect(() => {
    if (
      classGroups.length > 0 &&
      !classGroups.some((group) => group.id === selectedGroupId)
    ) {
      setSelectedGroupId(classGroups[0].id);
    }
  }, [classGroups, selectedGroupId]);

  const activeGroup = useMemo(
    () => classGroups.find((g) => g.id === selectedGroupId) ?? classGroups[0],
    [classGroups, selectedGroupId]
  );

  // Add class group form state
  const [showAddGroup, setShowAddGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupCode, setNewGroupCode] = useState("");
  const [newGroupScheduleText, setNewGroupScheduleText] = useState("");
  const [newSlot1, setNewSlot1] = useState("");
  const [newSlot2, setNewSlot2] = useState("");
  const [newGroupZaloGroupUrl, setNewGroupZaloGroupUrl] = useState("");
  const [newGroupAutoApprove, setNewGroupAutoApprove] = useState(false);
  const [savingNewGroup, setSavingNewGroup] = useState(false);

  // Edit active class group form state
  const [showEditGroup, setShowEditGroup] = useState(false);
  const [editGroupName, setEditGroupName] = useState("");
  const [editGroupCode, setEditGroupCode] = useState("");
  const [editGroupScheduleText, setEditGroupScheduleText] = useState("");
  const [editSlot1, setEditSlot1] = useState("");
  const [editSlot2, setEditSlot2] = useState("");
  const [editGroupZaloGroupUrl, setEditGroupZaloGroupUrl] = useState("");
  const [editGroupAutoApprove, setEditGroupAutoApprove] = useState(false);
  const [editGroupActive, setEditGroupActive] = useState(true);
  const [editBillingMode, setEditBillingMode] = useState<BillingMode>(
    BillingMode.FREE
  );
  const [editTuitionAmount, setEditTuitionAmount] = useState("0");
  const [editBankRoutingMode, setEditBankRoutingMode] =
    useState<BankRoutingMode>(BankRoutingMode.FIXED);
  const [editFixedBankAccountId, setEditFixedBankAccountId] = useState("");
  const [bankAccounts, setBankAccounts] = useState<BankAccountOption[]>([]);
  const [loadingBankAccounts, setLoadingBankAccounts] = useState(false);
  const [bankAccountsError, setBankAccountsError] = useState<string | null>(
    null
  );
  const [savingEditGroup, setSavingEditGroup] = useState(false);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [deletingGroup, setDeletingGroup] = useState(false);

  // Manual access & parentPhone inline state
  const [manualAccessEnrollmentId, setManualAccessEnrollmentId] = useState<
    string | null
  >(null);
  const [manualAccessDateInput, setManualAccessDateInput] = useState("");
  const [editingParentPhoneId, setEditingParentPhoneId] = useState<
    string | null
  >(null);
  const [parentPhoneDraft, setParentPhoneDraft] = useState("");

  // Roster list & filters
  const [enrollments, setEnrollments] = useState<EnrollmentItemDto[]>([]);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"" | EnrollmentStatus>("");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  // Row & bulk actions
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmResetUserId, setConfirmResetUserId] = useState<string | null>(
    null
  );
  const [confirmSuspendEnrollmentId, setConfirmSuspendEnrollmentId] = useState<
    string | null
  >(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Excel import
  const [showExcelPanel, setShowExcelPanel] = useState(false);
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [importingExcel, setImportingExcel] = useState(false);
  const [importReport, setImportReport] =
    useState<ExcelImportResultDto | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  // Feedback banners
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const rosterRequestSeqRef = useRef(0);
  const rosterAbortControllerRef = useRef<AbortController | null>(null);

  const loadEnrollments = useCallback(
    async (
      groupId: string,
      status: "" | EnrollmentStatus,
      search: string
    ) => {
      if (!groupId) {
        rosterRequestSeqRef.current += 1;
        rosterAbortControllerRef.current?.abort();
        rosterAbortControllerRef.current = null;
        setEnrollments([]);
        setLoadingRoster(false);
        return;
      }

      const requestSeq = ++rosterRequestSeqRef.current;
      rosterAbortControllerRef.current?.abort();
      const controller = new AbortController();
      rosterAbortControllerRef.current = controller;

      setLoadingRoster(true);
      setErrorMessage(null);
      try {
        const params = new URLSearchParams();
        if (status) params.set("status", status);
        if (search.trim()) params.set("search", search.trim());
        const query = params.toString();
        const url = `/api/admin/class-groups/${groupId}/enrollments${
          query ? `?${query}` : ""
        }`;

        const res = await fetch(url, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (requestSeq !== rosterRequestSeqRef.current) {
          return;
        }
        if (!res.ok) {
          setErrorMessage(
            await extractApiError(res, "Không thể tải danh sách học sinh.")
          );
          return;
        }
        const data = (await res.json()) as {
          enrollments: EnrollmentItemDto[];
        };
        if (requestSeq !== rosterRequestSeqRef.current) {
          return;
        }
        setEnrollments(data.enrollments);
      } catch (err) {
        if (
          (err instanceof Error && err.name === "AbortError") ||
          requestSeq !== rosterRequestSeqRef.current
        ) {
          return;
        }
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Đã xảy ra lỗi khi tải danh sách học sinh."
        );
      } finally {
        if (rosterAbortControllerRef.current === controller) {
          rosterAbortControllerRef.current = null;
        }
        if (requestSeq === rosterRequestSeqRef.current) {
          setLoadingRoster(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (searchInput === appliedSearch) return;
    const timer = setTimeout(() => {
      setCurrentPage(1);
      setConfirmSuspendEnrollmentId(null);
      setConfirmResetUserId(null);
      setAppliedSearch(searchInput);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, appliedSearch]);

  useEffect(() => {
    if (!activeGroup?.id) {
      rosterRequestSeqRef.current += 1;
      rosterAbortControllerRef.current?.abort();
      rosterAbortControllerRef.current = null;
      setEnrollments([]);
      setLoadingRoster(false);
      return;
    }
    void loadEnrollments(activeGroup.id, statusFilter, appliedSearch);
    return () => {
      rosterRequestSeqRef.current += 1;
      rosterAbortControllerRef.current?.abort();
      rosterAbortControllerRef.current = null;
    };
  }, [activeGroup?.id, statusFilter, appliedSearch, loadEnrollments]);

  async function handleCopyCode(joinCode: string) {
    try {
      await navigator.clipboard.writeText(joinCode);
      setCopiedCode(joinCode);
      setTimeout(() => {
        setCopiedCode((current) => (current === joinCode ? null : current));
      }, 2000);
    } catch {
      setErrorMessage("Không thể sao chép mã lớp.");
    }
  }

  async function handleCreateClassGroup(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    setErrorMessage(null);
    setFeedbackMessage(null);
    setSavingNewGroup(true);

    try {
      const res = await fetch(`/api/admin/courses/${courseId}/class-groups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newGroupName,
          joinCode: newGroupCode.trim() || undefined,
          scheduleText: newGroupScheduleText.trim() || null,
          zaloGroupUrl: newGroupZaloGroupUrl.trim() || null,
          autoApproveJoin: newGroupAutoApprove,
        }),
      });
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể thêm ca học mới.")
        );
        return;
      }
      const data = (await res.json()) as {
        classGroup: { id: string; name: string };
      };
      await onCourseRefresh();
      setSelectedGroupId(data.classGroup.id);
      setNewGroupName("");
      setNewGroupCode("");
      setNewGroupScheduleText("");
      setNewSlot1("");
      setNewSlot2("");
      setNewGroupZaloGroupUrl("");
      setNewGroupAutoApprove(false);
      setShowAddGroup(false);
      setFeedbackMessage(`Đã tạo ca học "${data.classGroup.name}".`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Đã xảy ra lỗi khi tạo ca học."
      );
    } finally {
      setSavingNewGroup(false);
    }
  }

  async function handleUpdateClassGroup(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    if (!activeGroup) return;
    setErrorMessage(null);
    setFeedbackMessage(null);

    if (
      editBillingMode !== BillingMode.FREE &&
      editBankRoutingMode === BankRoutingMode.FIXED
    ) {
      if (!editFixedBankAccountId) {
        setErrorMessage(
          "Vui lòng chọn tài khoản ngân hàng cố định đang hoạt động khi bật thu học phí."
        );
        return;
      }
      const selectedBank = bankAccounts.find(
        (bank) => bank.id === editFixedBankAccountId
      );
      if (selectedBank && !selectedBank.isActive) {
        setErrorMessage(
          "Tài khoản ngân hàng cố định đang tạm tắt. Vui lòng chọn tài khoản đang hoạt động hoặc bật lại trong mục Học phí."
        );
        return;
      }
    }

    setSavingEditGroup(true);

    try {
      const parsedAmount =
        editBillingMode === BillingMode.FREE
          ? 0
          : Math.max(0, Number.parseInt(editTuitionAmount || "0", 10) || 0);
      const res = await fetch(`/api/admin/class-groups/${activeGroup.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editGroupName,
          joinCode: editGroupCode,
          scheduleText: editGroupScheduleText.trim() || null,
          zaloGroupUrl: editGroupZaloGroupUrl.trim() || null,
          autoApproveJoin: editGroupAutoApprove,
          isActive: editGroupActive,
          billingMode: editBillingMode,
          tuitionAmount: parsedAmount,
          bankRoutingMode: editBankRoutingMode,
          fixedBankAccountId:
            editBankRoutingMode === BankRoutingMode.FIXED
              ? editFixedBankAccountId || null
              : null,
        }),
      });
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể cập nhật thông tin lớp học.")
        );
        return;
      }
      await onCourseRefresh();
      setShowEditGroup(false);
      setFeedbackMessage("Đã lưu cấu hình ca học và học phí.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi cập nhật ca học."
      );
    } finally {
      setSavingEditGroup(false);
    }
  }

  async function handleDeleteClassGroup() {
    if (!activeGroup || deletingGroup) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setDeletingGroup(true);

    try {
      const deletedName = activeGroup.name;
      const res = await fetch(`/api/admin/class-groups/${activeGroup.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(
            res,
            `Không thể xóa ca học "${deletedName}".`
          )
        );
        return;
      }
      setConfirmDeleteGroup(false);
      setShowEditGroup(false);
      await onCourseRefresh();
      setFeedbackMessage(`Đã xóa ca học "${deletedName}".`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi khi xóa ca học."
      );
    } finally {
      setDeletingGroup(false);
    }
  }

  async function handleSaveParentPhone(enrollmentId: string) {
    if (!activeGroup) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyKey(`parent-${enrollmentId}`);

    try {
      const res = await fetch(
        `/api/admin/class-groups/${activeGroup.id}/enrollments`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            enrollmentId,
            parentPhone: parentPhoneDraft.trim() || null,
          }),
        }
      );
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể cập nhật SĐT phụ huynh.")
        );
        return;
      }
      setEditingParentPhoneId(null);
      await loadEnrollments(activeGroup.id, statusFilter, appliedSearch);
      setFeedbackMessage("Đã cập nhật SĐT phụ huynh.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi cập nhật SĐT phụ huynh."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function loadBankAccountsForPicker() {
    setLoadingBankAccounts(true);
    setBankAccountsError(null);
    try {
      const res = await fetch("/api/admin/bank-accounts", {
        cache: "no-store",
      });
      if (!res.ok) {
        setBankAccountsError(
          await extractApiError(
            res,
            "Không thể tải danh sách tài khoản ngân hàng."
          )
        );
        return;
      }
      const data = (await res.json()) as {
        bankAccounts: BankAccountOption[];
      };
      setBankAccounts(data.bankAccounts ?? []);
    } catch (err) {
      setBankAccountsError(
        err instanceof Error
          ? err.message
          : "Mất kết nối khi tải danh sách tài khoản ngân hàng."
      );
    } finally {
      setLoadingBankAccounts(false);
    }
  }

  async function handleSaveManualAccess(
    enrollmentId: string,
    manualAccessUntilIso: string | null
  ) {
    if (!activeGroup) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyKey(`manual-${enrollmentId}`);

    try {
      const res = await fetch(
        `/api/admin/enrollments/${enrollmentId}/manual-access`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ manualAccessUntil: manualAccessUntilIso }),
        }
      );
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể cập nhật quyền mở tạm học phí.")
        );
        return;
      }
      setManualAccessEnrollmentId(null);
      setManualAccessDateInput("");
      await loadEnrollments(activeGroup.id, statusFilter, appliedSearch);
      setFeedbackMessage(
        manualAccessUntilIso
          ? "Đã cấp đặc cách mở khóa tạm thời cho học sinh."
          : "Đã gỡ đặc cách mở khóa tạm thời."
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi cập nhật mở khóa tạm thời."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleApproveEnrollments(enrollmentIds?: string[]) {
    if (!activeGroup) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyKey(enrollmentIds ? `approve-${enrollmentIds[0]}` : "approve-all");

    try {
      const res = await fetch(
        `/api/admin/class-groups/${activeGroup.id}/enrollments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: enrollmentIds ? JSON.stringify({ enrollmentIds }) : undefined,
        }
      );
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể duyệt học sinh.")
        );
        return;
      }
      const data = (await res.json()) as { approvedCount: number };
      await Promise.all([
        onCourseRefresh(),
        loadEnrollments(activeGroup.id, statusFilter, appliedSearch),
      ]);
      setFeedbackMessage(
        `Đã duyệt ${data.approvedCount} học sinh vào lớp ${activeGroup.name}.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Đã xảy ra lỗi khi duyệt học sinh."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUpdateEnrollmentStatus(
    enrollmentId: string,
    status: EnrollmentStatus
  ) {
    if (!activeGroup) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyKey(`status-${enrollmentId}`);

    try {
      const res = await fetch(
        `/api/admin/class-groups/${activeGroup.id}/enrollments`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enrollmentId, status }),
        }
      );
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể cập nhật trạng thái học sinh.")
        );
        return;
      }
      await Promise.all([
        onCourseRefresh(),
        loadEnrollments(activeGroup.id, statusFilter, appliedSearch),
      ]);
      setFeedbackMessage(
        status === EnrollmentStatus.SUSPENDED
          ? "Đã tạm khóa học sinh khỏi lớp."
          : "Đã mở lại quyền học cho học sinh."
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi cập nhật trạng thái học sinh."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleConfirmResetPassword(studentUserId: string) {
    if (!activeGroup) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setBusyKey(`reset-${studentUserId}`);

    try {
      const res = await fetch(
        `/api/admin/class-groups/${activeGroup.id}/reset-password`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ studentUserId }),
        }
      );
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể đặt lại mật khẩu học sinh.")
        );
        return;
      }
      const data = (await res.json()) as {
        fullName: string;
        revokedSessionCount: number;
      };
      setConfirmResetUserId(null);
      await loadEnrollments(activeGroup.id, statusFilter, appliedSearch);
      setFeedbackMessage(
        `Đã đặt lại mật khẩu của ${data.fullName} về 123456 và thu hồi ${data.revokedSessionCount} phiên đăng nhập.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi đặt lại mật khẩu."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleImportExcel(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeGroup || !excelFile) return;

    setErrorMessage(null);
    setFeedbackMessage(null);
    setImportReport(null);
    setImportingExcel(true);

    try {
      const formData = new FormData();
      formData.append("file", excelFile);

      const res = await fetch(
        `/api/admin/class-groups/${activeGroup.id}/import-excel`,
        {
          method: "POST",
          body: formData,
        }
      );

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể nhập danh sách từ file Excel.")
        );
        return;
      }

      const report = (await res.json()) as ExcelImportResultDto;
      setImportReport(report);
      setExcelFile(null);
      if (excelInputRef.current) {
        excelInputRef.current.value = "";
      }
      await Promise.all([
        onCourseRefresh(),
        loadEnrollments(activeGroup.id, statusFilter, appliedSearch),
      ]);
      setFeedbackMessage(
        `Đã xử lý ${report.totalRows} dòng: tạo mới ${report.createdCount}, ghi danh có sẵn ${report.enrolledExistingCount}.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi khi tải file Excel lên."
      );
    } finally {
      setImportingExcel(false);
    }
  }

  const pagination = useMemo(
    () => paginateItems(enrollments, currentPage, ROSTER_PAGE_SIZE),
    [enrollments, currentPage]
  );

  const activeBankCount = useMemo(
    () => bankAccounts.filter((bank) => bank.isActive).length,
    [bankAccounts]
  );

  function resetGroupTransientUi() {
    setShowEditGroup(false);
    setShowExcelPanel(false);
    setExcelFile(null);
    if (excelInputRef.current) {
      excelInputRef.current.value = "";
    }
    setImportReport(null);
    setConfirmResetUserId(null);
    setConfirmSuspendEnrollmentId(null);
    setConfirmDeleteGroup(false);
    setManualAccessEnrollmentId(null);
    setManualAccessDateInput("");
    setEditingParentPhoneId(null);
    setStatusFilter("");
    setSearchInput("");
    setAppliedSearch("");
    setCurrentPage(1);
    setErrorMessage(null);
    setFeedbackMessage(null);
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Chọn ca học"
          className="flex flex-wrap items-center gap-2"
        >
          {classGroups.map((group) => {
            const selected = group.id === activeGroup?.id;
            return (
              <button
                key={group.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setSelectedGroupId(group.id);
                  resetGroupTransientUi();
                }}
                className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors duration-150 ${
                  selected
                    ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                    : "border-[#E4E3DD] bg-white text-[#18181B] hover:bg-[#F2F0EA]"
                }`}
              >
                <span>{group.name}</span>
                <span
                  className={`font-mono tabular-nums text-xs ${
                    selected ? "text-[#1E40AF]" : "text-[#52525B]"
                  }`}
                >
                  {group.joinCode}
                </span>
                {group.pendingCount > 0 && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${BADGE_CLASSES.pending}`}
                  >
                    {group.pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            setShowAddGroup((prev) => !prev);
          }}
          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3.5 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F2F0EA]"
        >
          <Plus className="h-4 w-4 text-[#1D4ED8]" />
          <span>{showAddGroup ? "Đóng biểu mẫu" : "Thêm ca học"}</span>
        </button>
      </div>

      {showAddGroup && (
        <form
          onSubmit={handleCreateClassGroup}
          className="space-y-4 rounded-xl border border-[#E4E3DD] bg-white p-5"
        >
          <h3 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
            Thêm ca học hoặc lớp mới
          </h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="new-group-name"
                className="block text-sm font-medium text-[#18181B]"
              >
                Tên ca học <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                id="new-group-name"
                type="text"
                required
                minLength={2}
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Ví dụ: Ca Tối Thứ 5"
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
              />
            </div>

            <div>
              <label
                htmlFor="new-group-code"
                className="block text-sm font-medium text-[#18181B]"
              >
                Mã lớp
              </label>
              <input
                id="new-group-code"
                type="text"
                value={newGroupCode}
                onChange={(e) => setNewGroupCode(e.target.value.toUpperCase())}
                placeholder="Để trống để tự sinh"
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono text-sm uppercase text-[#18181B] placeholder:font-sans placeholder:normal-case"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2 sm:col-span-2">
              <div>
                <label
                  htmlFor="new-group-slot1"
                  className="block text-xs font-medium text-[#52525B]"
                >
                  Buổi 1 / tuần (tùy chọn)
                </label>
                <input
                  id="new-group-slot1"
                  type="text"
                  maxLength={95}
                  value={newSlot1}
                  onChange={(e) => {
                    const next = e.target.value;
                    setNewSlot1(next);
                    const combined = [next.trim(), newSlot2.trim()]
                      .filter(Boolean)
                      .join(" | ");
                    setNewGroupScheduleText(combined.slice(0, 200));
                  }}
                  placeholder="VD: Thứ 2 · 17h30"
                  className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                />
              </div>
              <div>
                <label
                  htmlFor="new-group-slot2"
                  className="block text-xs font-medium text-[#52525B]"
                >
                  Buổi 2 / tuần (tùy chọn)
                </label>
                <input
                  id="new-group-slot2"
                  type="text"
                  maxLength={95}
                  value={newSlot2}
                  onChange={(e) => {
                    const next = e.target.value;
                    setNewSlot2(next);
                    const combined = [newSlot1.trim(), next.trim()]
                      .filter(Boolean)
                      .join(" | ");
                    setNewGroupScheduleText(combined.slice(0, 200));
                  }}
                  placeholder="VD: Thứ 5 · 17h30"
                  className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="new-group-schedule"
                className="block text-sm font-medium text-[#18181B]"
              >
                Lịch học cố định hàng tuần (tổng hợp tự động hoặc nhập trực tiếp, tối đa 200 ký tự)
              </label>
              <input
                id="new-group-schedule"
                type="text"
                maxLength={200}
                value={newGroupScheduleText}
                onChange={(e) => setNewGroupScheduleText(e.target.value)}
                placeholder="VD: Thứ 2 · 17:30 | Thứ 5 · 17:30 · Phòng 2"
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="new-group-zalo"
                className="block text-sm font-medium text-[#18181B]"
              >
                Link nhóm Zalo lớp (tùy chọn, https://zalo.me/...)
              </label>
              <input
                id="new-group-zalo"
                type="url"
                maxLength={300}
                value={newGroupZaloGroupUrl}
                onChange={(e) => setNewGroupZaloGroupUrl(e.target.value)}
                placeholder="https://zalo.me/g/..."
                className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
              />
            </div>
          </div>

          <label
            htmlFor="new-group-auto"
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#18181B]"
          >
            <input
              id="new-group-auto"
              type="checkbox"
              checked={newGroupAutoApprove}
              onChange={(e) => setNewGroupAutoApprove(e.target.checked)}
              className="h-4 w-4 rounded border-[#E4E3DD] accent-[#1D4ED8]"
            />
            <span>Tự động duyệt khi học sinh nhập mã lớp</span>
          </label>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="submit"
              disabled={savingNewGroup}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
            >
              {savingNewGroup && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Lưu ca học</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddGroup(false)}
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

      {activeGroup && (
        <section className="overflow-hidden rounded-xl border border-[#E4E3DD] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E3DD] px-5 py-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
                  {activeGroup.name}
                </h2>
                <span className="font-mono tabular-nums rounded border border-[#E4E3DD] bg-[#F8F7F4] px-2 py-0.5 text-xs font-semibold text-[#18181B]">
                  {activeGroup.joinCode}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyCode(activeGroup.joinCode)}
                  aria-label={`Sao chép mã lớp ${activeGroup.joinCode}`}
                  className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]"
                >
                  {copiedCode === activeGroup.joinCode ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#047857]" />
                      <span className="text-[#047857]">Đã sao chép</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-[#52525B]" />
                      <span>Sao chép mã</span>
                    </>
                  )}
                </button>
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                    activeGroup.isActive
                      ? BADGE_CLASSES.active
                      : BADGE_CLASSES.suspended
                  }`}
                >
                  {activeGroup.isActive ? "Đang mở lớp" : "Đã đóng lớp"}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums ${
                    activeGroup.billingMode === BillingMode.FREE
                      ? BADGE_CLASSES.draft
                      : BADGE_CLASSES.accent
                  }`}
                >
                  <Wallet className="h-3 w-3" />
                  <span>
                    {BILLING_MODE_LABELS[activeGroup.billingMode]}
                    {activeGroup.billingMode !== BillingMode.FREE &&
                    activeGroup.tuitionAmount > 0
                      ? ` · ${formatVndSimple(activeGroup.tuitionAmount)}`
                      : ""}
                  </span>
                </span>
              </div>

              <p className="tabular-nums text-xs text-[#52525B]">
                {activeGroup.autoApproveJoin
                  ? "Chế độ: Học sinh tự động vào lớp"
                  : "Chế độ: Giáo viên duyệt thủ công"}{" "}
                · {activeGroup.activeCount} đang học · {activeGroup.pendingCount} chờ duyệt ·{" "}
                {activeGroup.suspendedCount} tạm khóa
              </p>
              {activeGroup.scheduleText && (
                <p className="text-xs font-medium text-[#1D4ED8]">
                  Lịch học tuần: {activeGroup.scheduleText}
                </p>
              )}
              {activeGroup.zaloGroupUrl && (
                <p className="text-xs">
                  <a
                    href={activeGroup.zaloGroupUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Nhóm Zalo lớp</span>
                  </a>
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditGroupName(activeGroup.name);
                  setEditGroupCode(activeGroup.joinCode);
                  const rawSchedule = activeGroup.scheduleText ?? "";
                  setEditGroupScheduleText(rawSchedule);
                  const splitParts = rawSchedule
                    .split(/\s*[|;\n]+\s*/)
                    .map((p) => p.trim())
                    .filter(Boolean);
                  setEditSlot1(splitParts[0] ?? "");
                  setEditSlot2(splitParts[1] ?? "");
                  setEditGroupZaloGroupUrl(activeGroup.zaloGroupUrl ?? "");
                  setEditGroupAutoApprove(activeGroup.autoApproveJoin);
                  setEditGroupActive(activeGroup.isActive);
                  setEditBillingMode(activeGroup.billingMode);
                  setEditTuitionAmount(String(activeGroup.tuitionAmount ?? 0));
                  setEditBankRoutingMode(
                    activeGroup.bankRoutingMode ?? BankRoutingMode.FIXED
                  );
                  setEditFixedBankAccountId(
                    activeGroup.fixedBankAccountId ?? ""
                  );
                  if (!showEditGroup) {
                    void loadBankAccountsForPicker();
                  }
                  setShowEditGroup((prev) => !prev);
                }}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F2F0EA]"
              >
                <Pencil className="h-4 w-4 text-[#52525B]" />
                <span>Sửa ca học</span>
              </button>

              <button
                type="button"
                onClick={() => setShowExcelPanel((prev) => !prev)}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F2F0EA]"
              >
                <FileSpreadsheet className="h-4 w-4 text-[#047857]" />
                <span>
                  {showExcelPanel ? "Ẩn nhập Excel" : "Nhập từ Excel"}
                </span>
              </button>

              {confirmDeleteGroup ? (
                <div className="inline-flex items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1">
                  <span className="text-xs font-medium text-[#B91C1C]">
                    Xóa ca học?
                  </span>
                  <button
                    type="button"
                    disabled={deletingGroup}
                    onClick={() => void handleDeleteClassGroup()}
                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded bg-[#B91C1C] px-2.5 py-1 text-xs font-medium text-white disabled:opacity-60"
                  >
                    {deletingGroup && (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    )}
                    <span>Xác nhận</span>
                  </button>
                  <button
                    type="button"
                    disabled={deletingGroup}
                    onClick={() => setConfirmDeleteGroup(false)}
                    className="min-h-[44px] sm:min-h-[34px] cursor-pointer px-2 py-1 text-xs font-medium text-[#52525B]"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={deletingGroup}
                  onClick={() => {
                    setErrorMessage(null);
                    setFeedbackMessage(null);
                    setConfirmDeleteGroup(true);
                  }}
                  aria-label={`Xóa ca học ${activeGroup.name}`}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-60"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Xóa ca học</span>
                </button>
              )}
            </div>
          </div>

          {showEditGroup && (
            <form
              onSubmit={handleUpdateClassGroup}
              className="space-y-4 border-b border-[#E4E3DD] bg-[#F8F7F4]/60 px-5 py-4"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="edit-group-name"
                    className="block text-sm font-medium text-[#18181B]"
                  >
                    Tên ca học
                  </label>
                  <input
                    id="edit-group-name"
                    type="text"
                    required
                    minLength={2}
                    value={editGroupName}
                    onChange={(e) => setEditGroupName(e.target.value)}
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-group-code"
                    className="block text-sm font-medium text-[#18181B]"
                  >
                    Mã tham gia lớp
                  </label>
                  <input
                    id="edit-group-code"
                    type="text"
                    required
                    value={editGroupCode}
                    onChange={(e) =>
                      setEditGroupCode(e.target.value.toUpperCase())
                    }
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono text-sm uppercase text-[#18181B]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-group-slot1"
                    className="block text-xs font-medium text-[#52525B]"
                  >
                    Buổi 1 / tuần (tùy chọn)
                  </label>
                  <input
                    id="edit-group-slot1"
                    type="text"
                    maxLength={95}
                    value={editSlot1}
                    onChange={(e) => {
                      const next = e.target.value;
                      setEditSlot1(next);
                      const combined = [next.trim(), editSlot2.trim()]
                        .filter(Boolean)
                        .join(" | ");
                      setEditGroupScheduleText(combined.slice(0, 200));
                    }}
                    placeholder="VD: Thứ 2 · 17h30"
                    className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-group-slot2"
                    className="block text-xs font-medium text-[#52525B]"
                  >
                    Buổi 2 / tuần (tùy chọn)
                  </label>
                  <input
                    id="edit-group-slot2"
                    type="text"
                    maxLength={95}
                    value={editSlot2}
                    onChange={(e) => {
                      const next = e.target.value;
                      setEditSlot2(next);
                      const combined = [editSlot1.trim(), next.trim()]
                        .filter(Boolean)
                        .join(" | ");
                      setEditGroupScheduleText(combined.slice(0, 200));
                    }}
                    placeholder="VD: Thứ 5 · 17h30"
                    className="mt-1 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="edit-group-schedule"
                    className="block text-sm font-medium text-[#18181B]"
                  >
                    Lịch học cố định hàng tuần (tổng hợp hoặc sửa trực tiếp, tối đa 200 ký tự)
                  </label>
                  <input
                    id="edit-group-schedule"
                    type="text"
                    maxLength={200}
                    value={editGroupScheduleText}
                    onChange={(e) => setEditGroupScheduleText(e.target.value)}
                    placeholder="VD: Thứ 2 · 17:30 | Thứ 5 · 17:30 · Phòng 2"
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="edit-group-zalo"
                    className="block text-sm font-medium text-[#18181B]"
                  >
                    Link nhóm Zalo lớp (tùy chọn, https://zalo.me/...)
                  </label>
                  <input
                    id="edit-group-zalo"
                    type="url"
                    maxLength={300}
                    value={editGroupZaloGroupUrl}
                    onChange={(e) => setEditGroupZaloGroupUrl(e.target.value)}
                    placeholder="https://zalo.me/g/..."
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                  />
                </div>
              </div>

              <div className="grid gap-4 rounded-lg border border-[#E4E3DD] bg-white p-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label
                    htmlFor="edit-billing-mode"
                    className="block text-xs font-semibold text-[#18181B]"
                  >
                    Chế độ thu học phí
                  </label>
                  <select
                    id="edit-billing-mode"
                    value={editBillingMode}
                    onChange={(e) =>
                      setEditBillingMode(e.target.value as BillingMode)
                    }
                    className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                  >
                    <option value={BillingMode.FREE}>Miễn phí (FREE)</option>
                    <option value={BillingMode.MONTHLY}>
                      Thu theo tháng (MONTHLY)
                    </option>
                    <option value={BillingMode.ONE_TIME}>
                      Thu trọn gói khóa (ONE_TIME)
                    </option>
                  </select>
                </div>

                {editBillingMode !== BillingMode.FREE && (
                  <>
                    <div>
                      <label
                        htmlFor="edit-tuition-amount"
                        className="block text-xs font-semibold text-[#18181B]"
                      >
                        Mức học phí mặc định (VND)
                      </label>
                      <input
                        id="edit-tuition-amount"
                        type="number"
                        min={0}
                        step={10000}
                        value={editTuitionAmount}
                        onChange={(e) => setEditTuitionAmount(e.target.value)}
                        className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#18181B]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="edit-bank-routing"
                        className="block text-xs font-semibold text-[#18181B]"
                      >
                        Điều phối tài khoản VietQR
                      </label>
                      <select
                        id="edit-bank-routing"
                        value={editBankRoutingMode}
                        onChange={(e) =>
                          setEditBankRoutingMode(
                            e.target.value as BankRoutingMode
                          )
                        }
                        className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                      >
                        <option value={BankRoutingMode.ROTATE_BY_CAP}>
                          Xoay vòng theo trần tháng
                        </option>
                        <option value={BankRoutingMode.FIXED}>
                          Cố định 1 tài khoản
                        </option>
                      </select>
                    </div>

                    {editBankRoutingMode === BankRoutingMode.FIXED && (
                      <div>
                        <label
                          htmlFor="edit-fixed-bank"
                          className="block text-xs font-semibold text-[#18181B]"
                        >
                          Tài khoản nhận cố định
                        </label>
                        <select
                          id="edit-fixed-bank"
                          value={editFixedBankAccountId}
                          disabled={loadingBankAccounts}
                          onChange={(e) =>
                            setEditFixedBankAccountId(e.target.value)
                          }
                          className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B] disabled:bg-[#F8F7F4]"
                        >
                          <option value="">-- Chọn tài khoản ngân hàng --</option>
                          {bankAccounts.map((bank) => (
                            <option
                              key={bank.id}
                              value={bank.id}
                              disabled={
                                !bank.isActive &&
                                bank.id !== editFixedBankAccountId
                              }
                            >
                              {bank.bankShortName} · {bank.accountNumber}
                              {!bank.isActive ? " (Đang tắt)" : ""}
                            </option>
                          ))}
                        </select>
                        {loadingBankAccounts && (
                          <p className="mt-1 text-xs text-[#52525B]">
                            Đang tải danh sách tài khoản ngân hàng...
                          </p>
                        )}
                        {bankAccountsError && (
                          <div
                            role="alert"
                            className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#B91C1C]"
                          >
                            <span>{bankAccountsError}</span>
                            <button
                              type="button"
                              onClick={() => void loadBankAccountsForPicker()}
                              className="cursor-pointer font-semibold underline"
                            >
                              Thử lại
                            </button>
                          </div>
                        )}
                        {!loadingBankAccounts &&
                          !bankAccountsError &&
                          activeBankCount === 0 && (
                            <p className="mt-1.5 text-xs text-[#B45309]">
                              Chưa có tài khoản ngân hàng đang hoạt động.{" "}
                              <Link
                                href="/admin/tuition"
                                className="font-semibold text-[#1D4ED8] underline"
                              >
                                Thiết lập tại mục Học phí
                              </Link>
                            </p>
                          )}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex flex-wrap gap-5">
                <label
                  htmlFor="edit-group-auto"
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#18181B]"
                >
                  <input
                    id="edit-group-auto"
                    type="checkbox"
                    checked={editGroupAutoApprove}
                    onChange={(e) => setEditGroupAutoApprove(e.target.checked)}
                    className="h-4 w-4 rounded border-[#E4E3DD] accent-[#1D4ED8]"
                  />
                  <span>Tự động duyệt khi học sinh nhập mã lớp</span>
                </label>

                <label
                  htmlFor="edit-group-active"
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#18181B]"
                >
                  <input
                    id="edit-group-active"
                    type="checkbox"
                    checked={editGroupActive}
                    onChange={(e) => setEditGroupActive(e.target.checked)}
                    className="h-4 w-4 rounded border-[#E4E3DD] accent-[#1D4ED8]"
                  />
                  <span>Mở lớp nhận học sinh</span>
                </label>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="submit"
                  disabled={savingEditGroup}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
                >
                  {savingEditGroup && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  <span>Lưu cấu hình lớp</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowEditGroup(false)}
                  className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F2F0EA]"
                >
                  Hủy
                </button>
              </div>
            </form>
          )}

          {showExcelPanel && (
            <div className="space-y-4 border-b border-[#E4E3DD] bg-[#F8F7F4]/60 px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#18181B]">
                    Nhập danh sách học sinh từ Excel (.xlsx)
                  </h3>
                  <p className="mt-0.5 text-xs text-[#52525B]">
                    Tối đa 500 học sinh mỗi lần, dung lượng tối đa 5MB. Tài khoản mới mặc định mật khẩu 123456 nếu để trống.
                  </p>
                </div>

                <a
                  href={`/api/admin/class-groups/${activeGroup.id}/import-template`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3.5 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F2F0EA]"
                >
                  <Download className="h-4 w-4 text-[#1D4ED8]" />
                  <span>Tải file mẫu Excel</span>
                </a>
              </div>

              <form
                onSubmit={handleImportExcel}
                className="flex flex-wrap items-end gap-3"
              >
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="excel-upload-input"
                    className="block text-xs font-medium text-[#18181B]"
                  >
                    Chọn file .xlsx
                  </label>
                  <input
                    ref={excelInputRef}
                    id="excel-upload-input"
                    type="file"
                    accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(e) =>
                      setExcelFile(e.target.files?.[0] ?? null)
                    }
                    className="mt-1 block w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B] file:mr-3 file:rounded file:border-0 file:bg-[#F2F0EA] file:px-3 file:py-1 file:text-xs file:font-medium file:text-[#18181B]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={!excelFile || importingExcel}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {importingExcel ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  <span>Nhập từ Excel</span>
                </button>
              </form>

              {importReport && (
                <div className="space-y-3 border-t border-[#E4E3DD] pt-3">
                  <div className="flex flex-wrap gap-4 text-xs text-[#18181B] tabular-nums">
                    <span>
                      Tổng dòng đọc được:{" "}
                      <strong>{importReport.totalRows}</strong>
                    </span>
                    <span className="text-[#047857]">
                      Tạo tài khoản mới:{" "}
                      <strong>{importReport.createdCount}</strong>
                    </span>
                    <span className="text-[#1D4ED8]">
                      Học sinh có sẵn:{" "}
                      <strong>{importReport.enrolledExistingCount}</strong>
                    </span>
                    <span className="text-[#52525B]">
                      Bỏ qua trùng trong file:{" "}
                      <strong>{importReport.skippedDuplicateInFileCount}</strong>
                    </span>
                  </div>

                  {importReport.errors.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-[#FECACA] bg-white">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Dòng</th>
                            <th className="px-3 py-2 font-semibold">SĐT</th>
                            <th className="px-3 py-2 font-semibold">
                              Lý do chưa nhập được
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#FECACA]/60">
                          {importReport.errors.map((errItem, idx) => (
                            <tr key={`${errItem.row}-${idx}`}>
                              <td className="tabular-nums px-3 py-2 font-medium text-[#18181B]">
                                {errItem.row}
                              </td>
                              <td className="font-mono tabular-nums px-3 py-2 text-[#52525B]">
                                {errItem.phone ?? "Không có"}
                              </td>
                              <td className="px-3 py-2 text-[#B91C1C]">
                                {errItem.reason}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E3DD] px-5 py-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setCurrentPage(1);
                  setConfirmSuspendEnrollmentId(null);
                  setConfirmResetUserId(null);
                  setAppliedSearch(searchInput);
                }}
                className="flex items-center gap-2"
              >
                <div className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#52525B]" />
                  <label htmlFor="roster-search" className="sr-only">
                    Tìm học sinh
                  </label>
                  <input
                    id="roster-search"
                    type="search"
                    value={searchInput}
                    onChange={(e) => {
                      const next = e.target.value;
                      setSearchInput(next);
                      if (next === "") {
                        setCurrentPage(1);
                        setConfirmSuspendEnrollmentId(null);
                        setConfirmResetUserId(null);
                        setAppliedSearch("");
                      }
                    }}
                    placeholder="Tìm tên, SĐT, trường/lớp..."
                    className="min-h-[44px] w-56 sm:w-60 rounded-lg border border-[#E4E3DD] bg-white pl-9 pr-3 py-2 text-sm text-[#18181B] placeholder:text-[#71717A]"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F2F0EA]"
                >
                  Tìm
                </button>
              </form>

              <div>
                <label htmlFor="roster-status-filter" className="sr-only">
                  Lọc theo trạng thái
                </label>
                <select
                  id="roster-status-filter"
                  value={statusFilter}
                  onChange={(e) => {
                    setCurrentPage(1);
                    setConfirmSuspendEnrollmentId(null);
                    setConfirmResetUserId(null);
                    setAppliedSearch(searchInput);
                    setStatusFilter(e.target.value as "" | EnrollmentStatus);
                  }}
                  className="min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                >
                  <option value="">Tất cả trạng thái</option>
                  <option value={EnrollmentStatus.PENDING}>Chờ duyệt</option>
                  <option value={EnrollmentStatus.ACTIVE}>Đang học</option>
                  <option value={EnrollmentStatus.SUSPENDED}>Tạm khóa</option>
                </select>
              </div>
            </div>

            {activeGroup.pendingCount > 0 && (
              <button
                type="button"
                disabled={busyKey === "approve-all"}
                onClick={() => handleApproveEnrollments()}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {busyKey === "approve-all" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCheck className="h-4 w-4" />
                )}
                <span>Duyệt tất cả ({activeGroup.pendingCount})</span>
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            {loadingRoster ? (
              <div className="flex items-center justify-center gap-2 px-5 py-10 text-sm text-[#52525B]">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Đang tải danh sách học sinh...</span>
              </div>
            ) : enrollments.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="text-sm font-medium text-[#18181B]">
                  Chưa có học sinh nào khớp với bộ lọc hiện tại.
                </p>
                <p className="mt-1 text-xs text-[#52525B]">
                  Gửi mã lớp{" "}
                  <span className="font-mono font-semibold text-[#18181B]">
                    {activeGroup.joinCode}
                  </span>{" "}
                  cho học sinh hoặc nhập nhanh từ file Excel.
                </p>
              </div>
            ) : (
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="border-b border-[#E4E3DD] bg-[#F8F7F4] text-xs font-semibold text-[#52525B]">
                  <tr>
                    <th className="px-4 py-3">Học sinh</th>
                    <th className="px-4 py-3">Số điện thoại</th>
                    <th className="px-4 py-3">Trường / Lớp</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3">Ngày tham gia</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E3DD]">
                  {pagination.items.map((item) => {
                    const isConfirmingReset =
                      confirmResetUserId === item.userId;
                    const isConfirmingSuspend =
                      confirmSuspendEnrollmentId === item.id;
                    const isEditingManualAccess =
                      manualAccessEnrollmentId === item.id;
                    const hasActiveManualAccess =
                      item.manualAccessUntil !== null &&
                      new Date(item.manualAccessUntil).getTime() >= Date.now();
                    const rowBusy =
                      busyKey === `approve-${item.id}` ||
                      busyKey === `status-${item.id}` ||
                      busyKey === `reset-${item.userId}` ||
                      busyKey === `manual-${item.id}` ||
                      busyKey === `parent-${item.id}`;
                    const isEditingParentPhone =
                      editingParentPhoneId === item.id;

                    return (
                      <tr key={item.id} className="hover:bg-[#F8F7F4]/50">
                        <td className="px-4 py-3 font-medium text-[#18181B]">
                          <div>{item.student.fullName}</div>
                          {item.student.mustChangePassword && (
                            <span className="text-xs font-normal text-[#B45309]">
                              Cần đổi mật khẩu khi đăng nhập
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[#18181B]">
                          <div className="font-mono tabular-nums">
                            {item.student.phone ?? "Chưa cập nhật"}
                          </div>
                          {isEditingParentPhone ? (
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <input
                                type="tel"
                                maxLength={20}
                                value={parentPhoneDraft}
                                onChange={(e) =>
                                  setParentPhoneDraft(e.target.value)
                                }
                                placeholder="SĐT phụ huynh"
                                className="min-h-[44px] w-32 rounded border border-[#E4E3DD] bg-white px-2 font-mono text-xs text-[#18181B] sm:min-h-[36px]"
                              />
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() =>
                                  void handleSaveParentPhone(item.id)
                                }
                                className="min-h-[44px] rounded bg-[#1D4ED8] px-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 sm:min-h-[36px]"
                              >
                                Lưu
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingParentPhoneId(null)}
                                className="min-h-[44px] px-1.5 text-xs text-[#52525B] sm:min-h-[36px]"
                              >
                                Hủy
                              </button>
                            </div>
                          ) : (
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[#52525B]">
                              {item.student.parentPhone ? (
                                <span className="inline-flex items-center gap-1 font-mono text-[#047857]">
                                  <Phone className="h-3 w-3" />
                                  PH: {item.student.parentPhone}
                                </span>
                              ) : null}
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => {
                                  setParentPhoneDraft(
                                    item.student.parentPhone ?? ""
                                  );
                                  setEditingParentPhoneId(item.id);
                                }}
                                className="text-[11px] font-medium text-[#1D4ED8] hover:underline"
                              >
                                {item.student.parentPhone
                                  ? "Sửa SĐT PH"
                                  : "+ SĐT PH riêng"}
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[#52525B]">
                          {item.student.schoolGrade ?? "Chưa ghi chú"}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                                STATUS_BADGE_MAP[item.status]
                              }`}
                            >
                              {STATUS_LABELS[item.status]}
                            </span>
                            {hasActiveManualAccess && item.manualAccessUntil && (
                              <span className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 text-[11px] font-medium text-[#1D4ED8] tabular-nums">
                                <Clock className="h-3 w-3" />
                                Mở tạm tới{" "}
                                {formatShortViDate(item.manualAccessUntil)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="tabular-nums px-4 py-3 text-xs text-[#52525B]">
                          {formatShortViDate(item.joinedAt)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {item.status === EnrollmentStatus.PENDING && (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() =>
                                  handleApproveEnrollments([item.id])
                                }
                                className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center rounded-md bg-[#1D4ED8] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
                              >
                                Duyệt
                              </button>
                            )}

                            {item.status !== EnrollmentStatus.SUSPENDED ? (
                              isConfirmingSuspend ? (
                                <div className="inline-flex items-center gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-1">
                                  <span className="text-xs font-medium text-[#B91C1C]">
                                    Tạm khóa?
                                  </span>
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() => {
                                      setConfirmSuspendEnrollmentId(null);
                                      void handleUpdateEnrollmentStatus(
                                        item.id,
                                        EnrollmentStatus.SUSPENDED
                                      );
                                    }}
                                    className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded bg-[#B91C1C] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#991B1B] disabled:opacity-60"
                                  >
                                    Xác nhận
                                  </button>
                                  <button
                                    type="button"
                                    disabled={rowBusy}
                                    onClick={() =>
                                      setConfirmSuspendEnrollmentId(null)
                                    }
                                    className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded px-2 py-1 text-xs font-medium text-[#52525B] hover:text-[#18181B]"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => {
                                    setConfirmResetUserId(null);
                                    setConfirmSuspendEnrollmentId(item.id);
                                  }}
                                  className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-60"
                                >
                                  Tạm khóa
                                </button>
                              )
                            ) : (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() =>
                                  handleUpdateEnrollmentStatus(
                                    item.id,
                                    EnrollmentStatus.ACTIVE
                                  )
                                }
                                className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#047857] hover:bg-[#ECFDF5] disabled:opacity-60"
                              >
                                Mở khóa
                              </button>
                            )}

                            {activeGroup.billingMode !== BillingMode.FREE &&
                              item.status === EnrollmentStatus.ACTIVE &&
                              (isEditingManualAccess ? (
                                <div className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-1">
                                  <input
                                    type="date"
                                    aria-label="Ngày hết hạn mở tạm"
                                    value={manualAccessDateInput}
                                    onChange={(e) =>
                                      setManualAccessDateInput(e.target.value)
                                    }
                                    className="min-h-[44px] rounded border border-[#E4E3DD] bg-white px-2 py-1 text-xs text-[#18181B] sm:min-h-[36px]"
                                  />
                                  <button
                                    type="button"
                                    disabled={rowBusy || !manualAccessDateInput}
                                    onClick={() => {
                                      const iso = parseVnDateInputToEndOfDayIso(
                                        manualAccessDateInput
                                      );
                                      if (!iso) {
                                        setErrorMessage(
                                          "Ngày hết hạn mở tạm không hợp lệ."
                                        );
                                        return;
                                      }
                                      void handleSaveManualAccess(item.id, iso);
                                    }}
                                    className="min-h-[44px] cursor-pointer rounded bg-[#1D4ED8] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 sm:min-h-[36px]"
                                  >
                                    Lưu
                                  </button>
                                  {hasActiveManualAccess && (
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      onClick={() =>
                                        void handleSaveManualAccess(
                                          item.id,
                                          null
                                        )
                                      }
                                      className="min-h-[44px] cursor-pointer rounded border border-[#FECACA] bg-white px-2 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] sm:min-h-[36px]"
                                    >
                                      Gỡ
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setManualAccessEnrollmentId(null)
                                    }
                                    className="min-h-[44px] cursor-pointer rounded px-2 py-1 text-xs text-[#52525B] hover:text-[#18181B] sm:min-h-[36px]"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => {
                                    const defaultDate = item.manualAccessUntil
                                      ? formatIsoToVnDateInput(
                                          item.manualAccessUntil,
                                          7
                                        )
                                      : getVnDateInputValue(7);
                                    setManualAccessDateInput(defaultDate);
                                    setManualAccessEnrollmentId(item.id);
                                  }}
                                  className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-60"
                                >
                                  <Clock className="h-3.5 w-3.5" />
                                  <span>
                                    {hasActiveManualAccess
                                      ? "Gia hạn tạm"
                                      : "Mở tạm"}
                                  </span>
                                </button>
                              ))}

                            {isConfirmingReset ? (
                              <div className="inline-flex items-center gap-2 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-1">
                                <span className="text-xs font-medium text-[#B45309]">
                                  Về 123456?
                                </span>
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() =>
                                    handleConfirmResetPassword(item.userId)
                                  }
                                  className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded bg-[#1D4ED8] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1E40AF]"
                                >
                                  Xác nhận
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmResetUserId(null)}
                                  className="min-h-[44px] sm:min-h-[36px] cursor-pointer rounded px-2 py-1 text-xs font-medium text-[#52525B] hover:text-[#18181B]"
                                >
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => {
                                  setConfirmSuspendEnrollmentId(null);
                                  setConfirmResetUserId(item.userId);
                                }}
                                aria-label={`Đặt lại mật khẩu cho ${item.student.fullName}`}
                                className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-60"
                              >
                                <KeyRound className="h-3.5 w-3.5 text-[#52525B]" />
                                <span>Đặt lại mật khẩu</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {!loadingRoster && pagination.totalItems > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E3DD] bg-[#F8F7F4]/60 px-5 py-3 text-xs text-[#52525B]">
              <p className="tabular-nums">
                Hiển thị {pagination.startIndex + 1}–{pagination.endIndex} /{" "}
                {pagination.totalItems} học sinh
              </p>
              {pagination.totalPages > 1 && (
                <nav
                  aria-label="Phân trang danh sách học sinh"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <button
                    type="button"
                    disabled={pagination.currentPage <= 1}
                    onClick={() =>
                      setCurrentPage((p) => Math.max(1, p - 1))
                    }
                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 font-medium text-[#18181B] hover:bg-[#F2F0EA] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>Trang trước</span>
                  </button>
                  <span className="tabular-nums px-2 font-medium text-[#18181B]">
                    Trang {pagination.currentPage} / {pagination.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={pagination.currentPage >= pagination.totalPages}
                    onClick={() =>
                      setCurrentPage((p) =>
                        Math.min(pagination.totalPages, p + 1)
                      )
                    }
                    className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 font-medium text-[#18181B] hover:bg-[#F2F0EA] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <span>Trang sau</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </nav>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
