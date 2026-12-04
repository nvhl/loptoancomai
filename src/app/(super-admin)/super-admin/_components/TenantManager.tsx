"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { UserRole } from "@prisma/client";
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Power,
  Search,
  Unlock,
  Users,
  X,
} from "lucide-react";

export interface TenantUserDto {
  id: string;
  tenantId: string | null;
  fullName: string;
  phone: string | null;
  schoolGrade: string | null;
  role: UserRole;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: string;
}

const ROLE_LABELS: Record<UserRole, string> = {
  TEACHER: "Giáo viên",
  ASSISTANT: "Trợ giảng",
  STUDENT: "Học sinh",
  SUPER_ADMIN: "Super Admin",
};

export interface SerializedTeacherItem {
  id: string;
  fullName: string;
  phone: string | null;
  mustChangePassword: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface SerializedTenantItem {
  id: string;
  slug: string;
  name: string;
  customDomain: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  siteSetting: {
    id: string;
    tenantId: string;
    brandName: string;
    teacherName: string;
    primaryColor: string;
    enrollmentBanner: string | null;
  } | null;
  teachers: SerializedTeacherItem[];
  _count: {
    teachers: number;
    assistants?: number;
    students: number;
  };
}

interface TenantManagerProps {
  initialTenants: SerializedTenantItem[];
  appUrl: string;
  baseDomain: string | null;
}

function suggestSlugFromName(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

function buildSubdomainUrl(
  slug: string,
  appUrl: string,
  baseDomain: string | null
): string {
  if (baseDomain) {
    const protocol = appUrl.startsWith("https://") ? "https:" : "http:";
    return `${protocol}//${slug}.${baseDomain}`;
  }
  try {
    const parsed = new URL(appUrl);
    const portSuffix = parsed.port ? `:${parsed.port}` : "";
    return `${parsed.protocol}//${slug}.localhost${portSuffix}`;
  } catch {
    return `http://${slug}.localhost:3000`;
  }
}

export function TenantManager({
  initialTenants,
  appUrl,
  baseDomain,
}: TenantManagerProps) {
  const router = useRouter();
  const [tenants, setTenants] =
    useState<SerializedTenantItem[]>(initialTenants);

  useEffect(() => {
    setTenants(initialTenants);
  }, [initialTenants]);

  // Create form state
  const [name, setName] = useState("");
  const [brandName, setBrandName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [customDomain, setCustomDomain] = useState("");
  const [teacherFullName, setTeacherFullName] = useState("");
  const [teacherPhone, setTeacherPhone] = useState("");
  const [teacherPassword, setTeacherPassword] = useState("123456");
  const [creating, setCreating] = useState(false);

  // Feedback & action state
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyTenantId, setBusyTenantId] = useState<string | null>(null);
  const [busyTeacherId, setBusyTeacherId] = useState<string | null>(null);
  const [confirmResetTeacherId, setConfirmResetTeacherId] = useState<
    string | null
  >(null);
  const [resetTeacherError, setResetTeacherError] = useState<string | null>(
    null
  );

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSlug, setEditSlug] = useState("");
  const [editName, setEditName] = useState("");
  const [editBrandName, setEditBrandName] = useState("");
  const [editCustomDomain, setEditCustomDomain] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Search & Status filter (#39)
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "SUSPENDED">(
    "ALL"
  );

  // Confirmation modals (#37)
  const [confirmSuspendTenant, setConfirmSuspendTenant] =
    useState<SerializedTenantItem | null>(null);
  const [suspendError, setSuspendError] = useState<string | null>(null);
  const [confirmSlugChangeTenant, setConfirmSlugChangeTenant] =
    useState<SerializedTenantItem | null>(null);
  const [slugModalError, setSlugModalError] = useState<string | null>(null);

  // Tenant users drawer/modal (#39)
  const [usersModalTenant, setUsersModalTenant] =
    useState<SerializedTenantItem | null>(null);
  const [tenantUsers, setTenantUsers] = useState<TenantUserDto[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [usersSuccess, setUsersSuccess] = useState<string | null>(null);
  const [usersSearch, setUsersSearch] = useState("");
  const [usersRoleFilter, setUsersRoleFilter] = useState<
    "ALL" | "TEACHER" | "ASSISTANT" | "STUDENT"
  >("ALL");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmUserAction, setConfirmUserAction] = useState<{
    userId: string;
    action: "reset_password" | "lock";
  } | null>(null);
  const [showAddTeacherForm, setShowAddTeacherForm] = useState(false);
  const [newModalTeacherName, setNewModalTeacherName] = useState("");
  const [newModalTeacherPhone, setNewModalTeacherPhone] = useState("");
  const [newModalTeacherPassword, setNewModalTeacherPassword] =
    useState("123456");
  const [addingTeacher, setAddingTeacher] = useState(false);
  const usersFetchAbortRef = useRef<AbortController | null>(null);
  const usersFetchSeqRef = useRef(0);

  function closeUsersModal() {
    usersFetchAbortRef.current?.abort();
    usersFetchAbortRef.current = null;
    usersFetchSeqRef.current += 1;
    setUsersModalTenant(null);
    setConfirmUserAction(null);
    setUsersError(null);
    setUsersSuccess(null);
    setShowAddTeacherForm(false);
    setNewModalTeacherName("");
    setNewModalTeacherPhone("");
    setNewModalTeacherPassword("123456");
    setAddingTeacher(false);
    setLoadingUsers(false);
  }

  useEffect(() => {
    return () => {
      usersFetchAbortRef.current?.abort();
    };
  }, []);

  const filteredTenants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tenants.filter((tenant) => {
      if (statusFilter === "ACTIVE" && !tenant.isActive) return false;
      if (statusFilter === "SUSPENDED" && tenant.isActive) return false;
      if (!q) return true;
      return (
        tenant.name.toLowerCase().includes(q) ||
        (tenant.siteSetting?.brandName.toLowerCase().includes(q) ?? false) ||
        tenant.slug.toLowerCase().includes(q) ||
        (tenant.customDomain?.toLowerCase().includes(q) ?? false) ||
        tenant.teachers.some(
          (t) =>
            t.fullName.toLowerCase().includes(q) ||
            (t.phone?.toLowerCase().includes(q) ?? false)
        )
      );
    });
  }, [tenants, searchQuery, statusFilter]);

  const filteredTenantUsers = useMemo(() => {
    const q = usersSearch.trim().toLowerCase();
    return tenantUsers.filter((u) => {
      if (usersRoleFilter !== "ALL" && u.role !== usersRoleFilter) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        (u.phone?.toLowerCase().includes(q) ?? false) ||
        (u.schoolGrade?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [tenantUsers, usersSearch, usersRoleFilter]);

  useEffect(() => {
    if (
      !confirmSuspendTenant &&
      !confirmSlugChangeTenant &&
      !usersModalTenant
    ) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (confirmSuspendTenant && busyTenantId === null) {
        setConfirmSuspendTenant(null);
        setSuspendError(null);
        return;
      }
      if (confirmSlugChangeTenant && !savingEdit) {
        setConfirmSlugChangeTenant(null);
        setSlugModalError(null);
        return;
      }
      if (usersModalTenant && busyUserId === null && !addingTeacher) {
        closeUsersModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    confirmSuspendTenant,
    confirmSlugChangeTenant,
    usersModalTenant,
    busyTenantId,
    savingEdit,
    busyUserId,
    addingTeacher,
  ]);

  const activeCount = tenants.filter((t) => t.isActive).length;
  const totalTeachers = tenants.reduce((sum, t) => sum + t._count.teachers, 0);
  const totalStudents = tenants.reduce((sum, t) => sum + t._count.students, 0);

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      setErrorMessage("Không thể sao chép vào clipboard. Vui lòng chép thủ công.");
    }
  }

  function handleNameChange(value: string) {
    setName(value);
    if (!slugTouched) {
      setSlug(suggestSlugFromName(value));
    }
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    setCreating(true);

    try {
      const payload: Record<string, unknown> = {
        slug: slug.trim(),
        name: name.trim(),
        teacherFullName: teacherFullName.trim(),
        teacherPhone: teacherPhone.trim(),
        customDomain: customDomain.trim() ? customDomain.trim() : null,
      };
      if (brandName.trim()) {
        payload.brandName = brandName.trim();
      }
      if (teacherPassword.trim()) {
        payload.teacherPassword = teacherPassword;
      }

      const response = await fetch("/api/super-admin/tenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await response.json()) as {
        error?: string;
        tenant?: SerializedTenantItem;
      };

      if (!response.ok || !data.tenant) {
        setErrorMessage(data.error ?? "Không thể tạo không gian giáo viên.");
        return;
      }

      const createdTenant = data.tenant;
      setTenants((prev) => [...prev, createdTenant]);
      setSuccessMessage(
        `Đã tạo không gian "${createdTenant.siteSetting?.brandName ?? createdTenant.name}" (/t/${createdTenant.slug}) và tài khoản giáo viên.`
      );

      setName("");
      setBrandName("");
      setSlug("");
      setSlugTouched(false);
      setCustomDomain("");
      setTeacherFullName("");
      setTeacherPhone("");
      setTeacherPassword("123456");
      router.refresh();
    } catch {
      setErrorMessage("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setCreating(false);
    }
  }

  function startEditing(tenant: SerializedTenantItem) {
    setEditingId(tenant.id);
    setEditSlug(tenant.slug);
    setEditName(tenant.name);
    setEditBrandName(tenant.siteSetting?.brandName ?? tenant.name);
    setEditCustomDomain(tenant.customDomain ?? "");
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  async function performSaveEdit(tenantId: string) {
    const inSlugModal = confirmSlugChangeTenant?.id === tenantId;
    if (inSlugModal) {
      setSlugModalError(null);
    } else {
      setErrorMessage(null);
    }
    setSuccessMessage(null);
    setSavingEdit(true);

    try {
      const response = await fetch(`/api/super-admin/tenants/${tenantId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: editSlug.trim(),
          name: editName.trim(),
          brandName: editBrandName.trim(),
          customDomain: editCustomDomain.trim() ? editCustomDomain.trim() : null,
        }),
      });

      const data = (await response.json()) as {
        error?: string;
        tenant?: Partial<SerializedTenantItem>;
      };

      if (!response.ok || !data.tenant) {
        const message =
          data.error ?? "Không thể cập nhật cấu hình không gian.";
        if (inSlugModal) {
          setSlugModalError(message);
        } else {
          setErrorMessage(message);
        }
        return;
      }

      setTenants((prev) =>
        prev.map((item) =>
          item.id === tenantId ? { ...item, ...data.tenant } : item
        )
      );
      setEditingId(null);
      setConfirmSlugChangeTenant(null);
      setSlugModalError(null);
      setSuccessMessage("Đã cập nhật cấu hình không gian giáo viên.");
      router.refresh();
    } catch {
      const message = "Không thể kết nối máy chủ. Vui lòng thử lại.";
      if (inSlugModal) {
        setSlugModalError(message);
      } else {
        setErrorMessage(message);
      }
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleSaveEdit(tenant: SerializedTenantItem) {
    const normalizedNextSlug = editSlug.trim().toLowerCase();
    if (normalizedNextSlug !== tenant.slug) {
      setSlugModalError(null);
      setConfirmSlugChangeTenant(tenant);
      return;
    }
    await performSaveEdit(tenant.id);
  }

  async function openUsersModal(tenant: SerializedTenantItem) {
    usersFetchAbortRef.current?.abort();
    const controller = new AbortController();
    usersFetchAbortRef.current = controller;
    const seq = ++usersFetchSeqRef.current;

    setUsersModalTenant(tenant);
    setTenantUsers([]);
    setUsersError(null);
    setUsersSuccess(null);
    setUsersSearch("");
    setUsersRoleFilter("ALL");
    setConfirmUserAction(null);
    setShowAddTeacherForm(false);
    setNewModalTeacherName("");
    setNewModalTeacherPhone("");
    setNewModalTeacherPassword("123456");
    setAddingTeacher(false);
    setLoadingUsers(true);

    try {
      const res = await fetch(`/api/super-admin/tenants/${tenant.id}/users`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const data = (await res.json()) as {
        users?: TenantUserDto[];
        error?: string;
      };
      if (seq !== usersFetchSeqRef.current) return;
      if (!res.ok) {
        setUsersError(
          data.error ?? "Không thể tải danh sách thành viên của không gian."
        );
        return;
      }
      setTenantUsers(data.users ?? []);
    } catch (err) {
      if (
        (err instanceof Error && err.name === "AbortError") ||
        seq !== usersFetchSeqRef.current
      ) {
        return;
      }
      setUsersError("Không thể kết nối máy chủ để tải danh sách thành viên.");
    } finally {
      if (seq === usersFetchSeqRef.current) {
        setLoadingUsers(false);
      }
    }
  }

  async function handleTenantUserAction(
    tenant: SerializedTenantItem,
    user: TenantUserDto,
    payload:
      | { action: "toggle_active"; isActive: boolean }
      | { action: "reset_password" }
  ) {
    setUsersError(null);
    setUsersSuccess(null);
    setErrorMessage(null);
    setSuccessMessage(null);
    setBusyUserId(user.id);

    try {
      const res = await fetch(
        `/api/super-admin/tenants/${tenant.id}/users/${user.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = (await res.json()) as {
        user?: TenantUserDto;
        error?: string;
      };
      if (!res.ok || !data.user) {
        setUsersError(data.error ?? "Không thể cập nhật tài khoản thành viên.");
        return;
      }

      const updatedUser = data.user;
      setTenantUsers((prev) =>
        prev.map((item) => (item.id === user.id ? updatedUser : item))
      );
      setTenants((prev) =>
        prev.map((item) => {
          if (item.id !== tenant.id) return item;
          return {
            ...item,
            teachers: item.teachers.map((t) =>
              t.id === user.id
                ? {
                    ...t,
                    isActive: updatedUser.isActive,
                    mustChangePassword: updatedUser.mustChangePassword,
                  }
                : t
            ),
          };
        })
      );

      setConfirmUserAction(null);
      if (payload.action === "reset_password") {
        setUsersSuccess(
          `Đã đặt lại mật khẩu cho "${user.fullName}" về 123456 và đăng xuất mọi phiên đang hoạt động.`
        );
      } else {
        setUsersSuccess(
          updatedUser.isActive
            ? `Đã mở khóa tài khoản "${user.fullName}".`
            : `Đã khóa tài khoản "${user.fullName}" và đăng xuất mọi phiên hiện tại.`
        );
      }
      router.refresh();
    } catch {
      setUsersError("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleAddTenantTeacher(
    event: FormEvent<HTMLFormElement>,
    tenant: SerializedTenantItem
  ) {
    event.preventDefault();
    if (addingTeacher || busyUserId !== null) return;
    setUsersError(null);
    setUsersSuccess(null);
    setAddingTeacher(true);

    try {
      const res = await fetch(`/api/super-admin/tenants/${tenant.id}/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: newModalTeacherName.trim(),
          phone: newModalTeacherPhone.trim(),
          password: newModalTeacherPassword.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        user?: TenantUserDto;
        error?: string;
      };
      if (!res.ok || !data.user) {
        setUsersError(
          data.error ?? "Không thể thêm tài khoản giáo viên mới."
        );
        return;
      }

      const createdUser = data.user;
      setTenantUsers((prev) => [createdUser, ...prev]);
      setTenants((prev) =>
        prev.map((item) => {
          if (item.id !== tenant.id) return item;
          return {
            ...item,
            teachers: [
              ...item.teachers,
              {
                id: createdUser.id,
                fullName: createdUser.fullName,
                phone: createdUser.phone,
                mustChangePassword: createdUser.mustChangePassword,
                isActive: createdUser.isActive,
                createdAt: createdUser.createdAt,
              },
            ],
            _count: {
              ...item._count,
              teachers: item._count.teachers + 1,
            },
          };
        })
      );
      setUsersModalTenant((prev) =>
        prev && prev.id === tenant.id
          ? {
              ...prev,
              _count: {
                ...prev._count,
                teachers: prev._count.teachers + 1,
              },
            }
          : prev
      );
      setShowAddTeacherForm(false);
      setNewModalTeacherName("");
      setNewModalTeacherPhone("");
      setNewModalTeacherPassword("123456");
      setUsersSuccess(
        `Đã thêm tài khoản giáo viên "${createdUser.fullName}" (${createdUser.phone ?? "SĐT"}).`
      );
      router.refresh();
    } catch {
      setUsersError("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setAddingTeacher(false);
    }
  }

  async function handleToggleActive(tenant: SerializedTenantItem) {
    const inSuspendModal = confirmSuspendTenant?.id === tenant.id;
    if (inSuspendModal) {
      setSuspendError(null);
    } else {
      setErrorMessage(null);
    }
    setSuccessMessage(null);
    setBusyTenantId(tenant.id);

    try {
      const response = await fetch(`/api/super-admin/tenants/${tenant.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !tenant.isActive }),
      });

      const data = (await response.json()) as {
        error?: string;
        tenant?: Partial<SerializedTenantItem>;
      };

      if (!response.ok || !data.tenant) {
        const message =
          data.error ?? "Không thể thay đổi trạng thái không gian.";
        if (inSuspendModal) {
          setSuspendError(message);
        } else {
          setErrorMessage(message);
        }
        return;
      }

      setTenants((prev) =>
        prev.map((item) =>
          item.id === tenant.id ? { ...item, ...data.tenant } : item
        )
      );
      setSuccessMessage(
        data.tenant.isActive
          ? `Đã kích hoạt lại không gian "${tenant.name}".`
          : `Đã tạm ngưng không gian "${tenant.name}".`
      );
      setConfirmSuspendTenant(null);
      setSuspendError(null);
      router.refresh();
    } catch {
      const message = "Không thể kết nối máy chủ. Vui lòng thử lại.";
      if (inSuspendModal) {
        setSuspendError(message);
      } else {
        setErrorMessage(message);
      }
    } finally {
      setBusyTenantId(null);
    }
  }

  async function handleResetTeacherPassword(
    tenant: SerializedTenantItem,
    teacher: SerializedTeacherItem
  ) {
    setResetTeacherError(null);
    setErrorMessage(null);
    setSuccessMessage(null);
    setBusyTeacherId(teacher.id);

    try {
      const response = await fetch(`/api/super-admin/tenants/${tenant.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reset_teacher_password",
          teacherUserId: teacher.id,
        }),
      });

      const data = (await response.json()) as {
        error?: string;
        teacher?: SerializedTeacherItem;
      };

      if (!response.ok || !data.teacher) {
        setResetTeacherError(
          data.error ?? "Không thể đặt lại mật khẩu giáo viên."
        );
        return;
      }

      setTenants((prev) =>
        prev.map((item) => {
          if (item.id !== tenant.id) return item;
          return {
            ...item,
            teachers: item.teachers.map((t) =>
              t.id === teacher.id ? { ...t, mustChangePassword: true } : t
            ),
          };
        })
      );
      setConfirmResetTeacherId(null);
      setResetTeacherError(null);
      setSuccessMessage(
        `Đã đặt lại mật khẩu cho "${teacher.fullName}" (${teacher.phone ?? "SĐT"}) về 123456 và đăng xuất mọi phiên đang hoạt động. Giáo viên sẽ phải đổi mật khẩu khi đăng nhập.`
      );
      router.refresh();
    } catch {
      setResetTeacherError("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setBusyTeacherId(null);
    }
  }

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Tổng không gian</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {tenants.length}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Đang hoạt động</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            {activeCount}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Tổng giáo viên</p>
          <p className="mt-1 text-2xl font-bold text-blue-700">
            {totalTeachers}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Tổng học sinh</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {totalStudents}
          </p>
        </div>
      </section>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {successMessage ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>{successMessage}</span>
        </div>
      ) : null}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            <Plus className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              Tạo không gian giáo viên mới
            </h1>
            <p className="text-xs text-slate-500">
              Mỗi giáo viên (Cô 1, Cô 2, Cô 3...) có dữ liệu, học sinh, tên miền
              và kho lưu trữ tách biệt hoàn toàn.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="create-name"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Tên không gian *
            </label>
            <input
              id="create-name"
              required
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="VD: Lớp Toán Cô Hương"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label
              htmlFor="create-brand"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Tên thương hiệu hiển thị (mặc định lấy theo Tên không gian)
            </label>
            <input
              id="create-brand"
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder="VD: Luyện Thi Toán 12 — Cô Hương"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label
              htmlFor="create-slug"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Mã đường dẫn (slug) *
            </label>
            <input
              id="create-slug"
              required
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
              }}
              placeholder="VD: co-huong"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Link nhanh: <code>/t/{slug.trim().toLowerCase() || "slug"}</code>
            </p>
          </div>

          <div>
            <label
              htmlFor="create-domain"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Tên miền riêng (tùy chọn)
            </label>
            <input
              id="create-domain"
              value={customDomain}
              onChange={(e) => setCustomDomain(e.target.value)}
              placeholder="VD: luyenthicohuong.vn"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label
              htmlFor="create-teacher-name"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Họ tên giáo viên chính *
            </label>
            <input
              id="create-teacher-name"
              required
              value={teacherFullName}
              onChange={(e) => setTeacherFullName(e.target.value)}
              placeholder="VD: Cô Nguyễn Thị Hương"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label
              htmlFor="create-teacher-phone"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Số điện thoại giáo viên *
            </label>
            <input
              id="create-teacher-phone"
              type="tel"
              required
              value={teacherPhone}
              onChange={(e) => setTeacherPhone(e.target.value)}
              placeholder="VD: 0912345678"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label
              htmlFor="create-teacher-password"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              Mật khẩu khởi tạo (tối thiểu 6 ký tự)
            </label>
            <input
              id="create-teacher-password"
              type="text"
              value={teacherPassword}
              onChange={(e) => setTeacherPassword(e.target.value)}
              placeholder="123456"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Giáo viên sẽ được yêu cầu đổi mật khẩu ở lần đăng nhập đầu tiên.
            </p>
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={creating}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              <span>{creating ? "Đang tạo..." : "Tạo không gian giáo viên"}</span>
            </button>
          </div>
        </form>
      </section>

      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-lg font-bold text-slate-900">
            Danh sách không gian giáo viên ({filteredTenants.length}/{tenants.length})
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1 sm:w-72 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                aria-label="Tìm kiếm không gian giáo viên"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo tên không gian, thương hiệu, slug, tên miền..."
                className="min-h-[44px] sm:min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <select
              aria-label="Lọc theo trạng thái"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(
                  e.target.value as "ALL" | "ACTIVE" | "SUSPENDED"
                )
              }
              className="min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="ACTIVE">Đang hoạt động</option>
              <option value="SUSPENDED">Tạm ngưng</option>
            </select>
          </div>
        </div>

        {tenants.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            Chưa có không gian giáo viên nào. Hãy tạo không gian đầu tiên ở biểu
            mẫu phía trên.
          </div>
        ) : filteredTenants.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            Không tìm thấy không gian nào phù hợp với từ khóa hoặc bộ lọc hiện tại.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredTenants.map((tenant) => {
              const entryUrl = `${appUrl}/t/${tenant.slug}`;
              const subdomainUrl = buildSubdomainUrl(
                tenant.slug,
                appUrl,
                baseDomain
              );
              const isEditing = editingId === tenant.id;
              const isToggling = busyTenantId === tenant.id;

              return (
                <article
                  key={tenant.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Building2 className="h-4 w-4 text-blue-600" />
                        <h3 className="text-base font-bold text-slate-900">
                          {tenant.siteSetting?.brandName ?? tenant.name}
                        </h3>
                        <span
                          className={
                            tenant.isActive
                              ? "rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700"
                              : "rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800"
                          }
                        >
                          {tenant.isActive ? "Đang hoạt động" : "Tạm ngưng"}
                        </span>
                      </div>

                      <p className="text-xs text-slate-500">
                        Tên nội bộ:{" "}
                        <span className="font-medium text-slate-700">
                          {tenant.name}
                        </span>{" "}
                        · Slug:{" "}
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-800">
                          {tenant.slug}
                        </code>
                      </p>

                      <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3.5 w-3.5 text-slate-400" />
                          {tenant._count.teachers} giáo viên
                          {(tenant._count.assistants ?? 0) > 0
                            ? ` · ${tenant._count.assistants ?? 0} trợ giảng`
                            : ""}{" "}
                          · {tenant._count.students} học sinh
                        </span>
                        {tenant.customDomain ? (
                          <span className="inline-flex items-center gap-1 text-blue-700">
                            <Globe className="h-3.5 w-3.5" />
                            {tenant.customDomain}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void openUsersModal(tenant)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-50"
                      >
                        <Users className="h-3.5 w-3.5" />
                        <span>
                          Thành viên (
                          {tenant._count.teachers +
                            (tenant._count.assistants ?? 0) +
                            tenant._count.students}
                          )
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          isEditing ? setEditingId(null) : startEditing(tenant)
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                      >
                        {isEditing ? (
                          <>
                            <X className="h-3.5 w-3.5" />
                            <span>Đóng sửa</span>
                          </>
                        ) : (
                          <>
                            <Pencil className="h-3.5 w-3.5" />
                            <span>Chỉnh sửa</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={() => {
                          if (tenant.isActive) {
                            setSuspendError(null);
                            setConfirmSuspendTenant(tenant);
                          } else {
                            void handleToggleActive(tenant);
                          }
                        }}
                        className={
                          tenant.isActive
                            ? "inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-60"
                            : "inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-60"
                        }
                      >
                        {isToggling ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Power className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {tenant.isActive ? "Tạm ngưng" : "Kích hoạt lại"}
                        </span>
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor={`edit-name-${tenant.id}`}
                            className="mb-1 block text-xs font-semibold text-slate-700"
                          >
                            Tên không gian
                          </label>
                          <input
                            id={`edit-name-${tenant.id}`}
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`edit-brandName-${tenant.id}`}
                            className="mb-1 block text-xs font-semibold text-slate-700"
                          >
                            Tên thương hiệu hiển thị
                          </label>
                          <input
                            id={`edit-brandName-${tenant.id}`}
                            value={editBrandName}
                            onChange={(e) => setEditBrandName(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`edit-slug-${tenant.id}`}
                            className="mb-1 block text-xs font-semibold text-slate-700"
                          >
                            Mã đường dẫn (slug)
                          </label>
                          <input
                            id={`edit-slug-${tenant.id}`}
                            value={editSlug}
                            onChange={(e) => setEditSlug(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`edit-customDomain-${tenant.id}`}
                            className="mb-1 block text-xs font-semibold text-slate-700"
                          >
                            Tên miền riêng (để trống để gỡ)
                          </label>
                          <input
                            id={`edit-customDomain-${tenant.id}`}
                            value={editCustomDomain}
                            onChange={(e) => setEditCustomDomain(e.target.value)}
                            placeholder="VD: luyenthicohuong.vn"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                          />
                        </div>
                      </div>

                      <div className="mt-3 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => void handleSaveEdit(tenant)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                        >
                          {savingEdit ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : null}
                          <span>Lưu cấu hình</span>
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
                    <div className="min-w-0 space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Liên kết truy cập nhanh
                      </p>

                      <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-600">
                            Path:{" "}
                          </span>
                          <a
                            href={`/t/${tenant.slug}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 truncate font-mono text-blue-700 hover:underline"
                          >
                            <span>/t/{tenant.slug}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopy(`path-${tenant.id}`, entryUrl)
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          {copiedKey === `path-${tenant.id}` ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-600" />
                              <span>Đã chép</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Chép link</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs">
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-slate-600">
                            Subdomain:{" "}
                          </span>
                          <span className="font-mono text-slate-700">
                            {subdomainUrl}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopy(`sub-${tenant.id}`, subdomainUrl)
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          {copiedKey === `sub-${tenant.id}` ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-600" />
                              <span>Đã chép</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Chép</span>
                            </>
                          )}
                        </button>
                      </div>

                      {tenant.customDomain ? (
                        <div className="flex items-center justify-between gap-2 rounded-xl bg-blue-50/70 px-3 py-2 text-xs">
                          <div className="min-w-0 truncate">
                            <span className="font-semibold text-blue-900">
                              Domain:{" "}
                            </span>
                            <span className="font-mono text-blue-700">
                              https://{tenant.customDomain}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(
                                `dom-${tenant.id}`,
                                `https://${tenant.customDomain}`
                              )
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-blue-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50"
                          >
                            {copiedKey === `dom-${tenant.id}` ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" />
                                <span>Đã chép</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Chép</span>
                              </>
                            )}
                          </button>
                        </div>
                      ) : null}
                    </div>

                    <div className="min-w-0 space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Tài khoản Giáo viên
                      </p>
                      {tenant.teachers.length === 0 ? (
                        <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
                          Chưa có tài khoản giáo viên nào trong không gian này.
                        </p>
                      ) : (
                        tenant.teachers.map((teacher) => {
                          const resetting = busyTeacherId === teacher.id;
                          const confirmingReset =
                            confirmResetTeacherId === teacher.id;
                          return (
                            <div
                              key={teacher.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs"
                            >
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-slate-800">
                                    {teacher.fullName}
                                  </span>
                                  {!teacher.isActive ? (
                                    <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                                      Đã khóa
                                    </span>
                                  ) : null}
                                  {teacher.mustChangePassword ? (
                                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                      Cần đổi MK
                                    </span>
                                  ) : null}
                                </div>
                                <p className="font-mono text-slate-500">
                                  {teacher.phone ?? "Chưa có SĐT"}
                                </p>
                              </div>

                              {confirmingReset ? (
                                <div className="flex flex-col items-end gap-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[11px] font-medium text-amber-800">
                                      Đặt lại 123456 &amp; đăng xuất phiên hiện tại?
                                    </span>
                                    <button
                                      type="button"
                                      disabled={resetting}
                                      onClick={() =>
                                        handleResetTeacherPassword(tenant, teacher)
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-amber-800 disabled:opacity-60"
                                    >
                                      {resetting ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : null}
                                      <span>Xác nhận</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={resetting}
                                      onClick={() => {
                                        setConfirmResetTeacherId(null);
                                        setResetTeacherError(null);
                                      }}
                                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-60"
                                    >
                                      Hủy
                                    </button>
                                  </div>
                                  {resetTeacherError && (
                                    <p
                                      role="alert"
                                      className="text-[11px] font-medium text-red-700"
                                    >
                                      {resetTeacherError}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={resetting}
                                  onClick={() => {
                                    setResetTeacherError(null);
                                    setConfirmResetTeacherId(teacher.id);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-60"
                                >
                                  {resetting ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <KeyRound className="h-3 w-3 text-blue-600" />
                                  )}
                                  <span>Reset MK (123456)</span>
                                </button>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Suspend Tenant Confirmation Modal (#37) */}
      {confirmSuspendTenant && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="suspend-tenant-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (busyTenantId === null) {
              setConfirmSuspendTenant(null);
              setSuspendError(null);
            }
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="suspend-tenant-confirm-title"
              className="text-base font-bold text-slate-900"
            >
              Xác nhận tạm ngưng không gian &ldquo;
              {confirmSuspendTenant.siteSetting?.brandName ??
                confirmSuspendTenant.name}
              &rdquo;?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Không gian đang có{" "}
              <strong className="text-slate-900">
                {confirmSuspendTenant._count.teachers} giáo viên
              </strong>{" "}
              và{" "}
              <strong className="text-slate-900">
                {confirmSuspendTenant._count.students} học sinh
              </strong>
              . Khi tạm ngưng, toàn bộ đường dẫn{" "}
              <code>/t/{confirmSuspendTenant.slug}</code>, tên miền phụ và tên miền riêng (nếu có) sẽ tạm khóa truy cập cho đến khi được kích hoạt lại.
            </p>
            {suspendError && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700"
              >
                {suspendError}
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={busyTenantId !== null}
                onClick={() => {
                  setConfirmSuspendTenant(null);
                  setSuspendError(null);
                }}
                className="min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyTenantId !== null}
                onClick={() => void handleToggleActive(confirmSuspendTenant)}
                className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
              >
                {busyTenantId === confirmSuspendTenant.id && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Xác nhận tạm ngưng</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slug Change Breaking-URLs Confirmation Modal (#37) */}
      {confirmSlugChangeTenant && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="slug-change-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!savingEdit) {
              setConfirmSlugChangeTenant(null);
              setSlugModalError(null);
            }
          }}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="slug-change-confirm-title"
              className="text-base font-bold text-slate-900"
            >
              Cảnh báo thay đổi mã đường dẫn (slug)
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Bạn đang đổi slug từ{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-900">
                {confirmSlugChangeTenant.slug}
              </code>{" "}
              sang{" "}
              <code className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-blue-700">
                {editSlug.trim().toLowerCase()}
              </code>
              .
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-600">
              <li>
                Các đường dẫn cũ <code>/t/{confirmSlugChangeTenant.slug}</code>{" "}
                và link subdomain cũ sẽ ngừng hoạt động ngay lập tức.
              </li>
              <li>
                Cookie định danh không gian (<code>wdh_tenant</code>) và cookie phiên đăng nhập cũ (<code>wdh_session_{confirmSlugChangeTenant.slug}</code>) của toàn bộ giáo viên &amp; học sinh sẽ mất hiệu lực, buộc phải mở lại link mới và đăng nhập lại.
              </li>
            </ul>
            {slugModalError && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700"
              >
                {slugModalError}
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => {
                  setConfirmSlugChangeTenant(null);
                  setSlugModalError(null);
                }}
                className="min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void performSaveEdit(confirmSlugChangeTenant.id)}
                className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {savingEdit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Xác nhận đổi slug</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tenant Users Management Modal (#39) */}
      {usersModalTenant && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tenant-users-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-6"
          onClick={() => {
            if (busyUserId === null && !addingTeacher) {
              closeUsersModal();
            }
          }}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h3
                  id="tenant-users-modal-title"
                  className="text-base font-bold text-slate-900"
                >
                  Thành viên —{" "}
                  {usersModalTenant.siteSetting?.brandName ??
                    usersModalTenant.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Slug: <code>{usersModalTenant.slug}</code> · Quản lý giáo viên, trợ giảng và học sinh trong không gian
                </p>
              </div>
              <button
                type="button"
                disabled={busyUserId !== null || addingTeacher}
                onClick={() => {
                  if (busyUserId === null && !addingTeacher) {
                    closeUsersModal();
                  }
                }}
                aria-label="Đóng danh sách thành viên"
                className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-5 py-3">
              <div className="relative min-w-[180px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  aria-label="Tìm thành viên theo tên hoặc SĐT"
                  value={usersSearch}
                  onChange={(e) => setUsersSearch(e.target.value)}
                  placeholder="Tìm theo họ tên, SĐT hoặc khối lớp..."
                  className="min-h-[44px] sm:min-h-[38px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-500"
                />
              </div>
              <select
                aria-label="Lọc theo vai trò thành viên"
                value={usersRoleFilter}
                onChange={(e) =>
                  setUsersRoleFilter(
                    e.target.value as "ALL" | "TEACHER" | "ASSISTANT" | "STUDENT"
                  )
                }
                className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">Tất cả vai trò</option>
                <option value="TEACHER">Giáo viên</option>
                <option value="ASSISTANT">Trợ giảng</option>
                <option value="STUDENT">Học sinh</option>
              </select>
              <button
                type="button"
                disabled={busyUserId !== null || addingTeacher}
                onClick={() => {
                  setUsersError(null);
                  setUsersSuccess(null);
                  setShowAddTeacherForm((prev) => !prev);
                }}
                className="inline-flex min-h-[44px] sm:min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{showAddTeacherForm ? "Đóng form" : "Thêm giáo viên"}</span>
              </button>
            </div>

            {showAddTeacherForm && (
              <form
                onSubmit={(e) => void handleAddTenantTeacher(e, usersModalTenant)}
                className="space-y-3 border-b border-slate-200 bg-blue-50/40 px-5 py-4"
              >
                <p className="text-xs font-semibold text-slate-900">
                  Thêm tài khoản Giáo viên mới vào không gian
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="modal-add-teacher-name"
                      className="mb-1 block text-xs font-medium text-slate-700"
                    >
                      Họ tên giáo viên *
                    </label>
                    <input
                      id="modal-add-teacher-name"
                      type="text"
                      required
                      minLength={2}
                      value={newModalTeacherName}
                      onChange={(e) => setNewModalTeacherName(e.target.value)}
                      placeholder="VD: Cô Trần Thị Lan"
                      className="min-h-[44px] sm:min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="modal-add-teacher-phone"
                      className="mb-1 block text-xs font-medium text-slate-700"
                    >
                      Số điện thoại *
                    </label>
                    <input
                      id="modal-add-teacher-phone"
                      type="tel"
                      required
                      value={newModalTeacherPhone}
                      onChange={(e) => setNewModalTeacherPhone(e.target.value)}
                      placeholder="VD: 0912345679"
                      className="min-h-[44px] sm:min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="modal-add-teacher-password"
                      className="mb-1 block text-xs font-medium text-slate-700"
                    >
                      Mật khẩu khởi tạo
                    </label>
                    <input
                      id="modal-add-teacher-password"
                      type="text"
                      minLength={6}
                      value={newModalTeacherPassword}
                      onChange={(e) => setNewModalTeacherPassword(e.target.value)}
                      placeholder="123456"
                      className="min-h-[44px] sm:min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={addingTeacher}
                    onClick={() => setShowAddTeacherForm(false)}
                    className="min-h-[44px] sm:min-h-[40px] cursor-pointer rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={addingTeacher}
                    className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {addingTeacher && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    <span>Tạo tài khoản giáo viên</span>
                  </button>
                </div>
              </form>
            )}

            {usersError && (
              <div
                role="alert"
                className="mx-5 mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700"
              >
                {usersError}
              </div>
            )}

            {usersSuccess && (
              <div
                role="status"
                className="mx-5 mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800"
              >
                {usersSuccess}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-5">
              {loadingUsers ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Đang tải danh sách thành viên...</span>
                </div>
              ) : usersError && tenantUsers.length === 0 ? null : filteredTenantUsers.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
                  Không có thành viên nào khớp điều kiện lọc.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {filteredTenantUsers.map((user) => {
                    const isBusy = busyUserId === user.id;
                    const confirmingReset =
                      confirmUserAction?.userId === user.id &&
                      confirmUserAction.action === "reset_password";
                    const confirmingLock =
                      confirmUserAction?.userId === user.id &&
                      confirmUserAction.action === "lock";

                    return (
                      <li
                        key={user.id}
                        className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">
                              {user.fullName}
                            </span>
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                              {ROLE_LABELS[user.role]}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                user.isActive
                                  ? "bg-emerald-50 text-emerald-700"
                                  : "bg-red-50 text-red-700"
                              }`}
                            >
                              {user.isActive ? "Đang hoạt động" : "Đã khóa"}
                            </span>
                            {user.mustChangePassword && (
                              <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                Cần đổi MK
                              </span>
                            )}
                          </div>
                          <p className="font-mono text-xs text-slate-500 tabular-nums">
                            {user.phone ?? "Chưa có SĐT"}
                            {user.schoolGrade ? ` · ${user.schoolGrade}` : ""}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {confirmingReset ? (
                            <>
                              <span className="text-[11px] font-medium text-amber-800">
                                Đặt lại MK 123456?
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleTenantUserAction(
                                    usersModalTenant,
                                    user,
                                    { action: "reset_password" }
                                  )
                                }
                                className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1 rounded-lg bg-amber-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                              >
                                {isBusy && (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                )}
                                <span>Xác nhận</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmUserAction(null)}
                                className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                Hủy
                              </button>
                            </>
                          ) : confirmingLock ? (
                            <>
                              <span className="text-[11px] font-medium text-red-700">
                                Khóa tài khoản?
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleTenantUserAction(
                                    usersModalTenant,
                                    user,
                                    { action: "toggle_active", isActive: false }
                                  )
                                }
                                className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                              >
                                {isBusy && (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                )}
                                <span>Xác nhận</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmUserAction(null)}
                                className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                Hủy
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  setConfirmUserAction({
                                    userId: user.id,
                                    action: "reset_password",
                                  })
                                }
                                className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                <KeyRound className="h-3 w-3 text-blue-600" />
                                <span>Đặt lại MK</span>
                              </button>

                              {user.isActive ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setConfirmUserAction({
                                      userId: user.id,
                                      action: "lock",
                                    })
                                  }
                                  className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                                >
                                  <Lock className="h-3 w-3" />
                                  <span>Khóa</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleTenantUserAction(
                                      usersModalTenant,
                                      user,
                                      { action: "toggle_active", isActive: true }
                                    )
                                  }
                                  className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                                >
                                  <Unlock className="h-3 w-3" />
                                  <span>Mở khóa</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
