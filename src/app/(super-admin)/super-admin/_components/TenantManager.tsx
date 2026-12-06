"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { UserRole } from "@prisma/client";
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
import { Select } from "@/components/ui/Select";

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
  const [showCreateForm, setShowCreateForm] = useState(true);
  const createSectionRef = useRef<HTMLElement | null>(null);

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
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[#0F172A]">
            Quản trị không gian giáo viên
          </h1>
          <p className="text-sm text-[#475569]">
            Theo dõi, khởi tạo và quản lý cấu hình các lớp học độc lập trên toàn nền tảng.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowCreateForm(true);
            requestAnimationFrame(() => {
              createSectionRef.current?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              });
            });
          }}
          className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1E40AF] sm:min-h-[40px]"
        >
          <Plus className="h-4 w-4 shrink-0" />
          <span>Tạo không gian mới</span>
        </button>
      </header>

      <section className="wdh-card grid grid-cols-2 divide-x divide-y divide-[#E2E8F0] overflow-hidden sm:grid-cols-4 sm:divide-y-0">
        <div className="flex flex-col justify-between p-4">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[#475569]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#64748B]" aria-hidden="true" />
            <span>Tổng không gian</span>
          </p>
          <p className="mt-1 font-sans text-2xl font-bold tabular-nums text-[#0F172A]">
            {tenants.length}
          </p>
        </div>
        <div className="flex flex-col justify-between p-4">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[#047857]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#059669]" aria-hidden="true" />
            <span>Đang hoạt động</span>
          </p>
          <p className="mt-1 font-sans text-2xl font-bold tabular-nums text-[#047857]">
            {activeCount}
          </p>
        </div>
        <div className="flex flex-col justify-between p-4">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#2563EB]" aria-hidden="true" />
            <span>Tổng giáo viên</span>
          </p>
          <p className="mt-1 font-sans text-2xl font-bold tabular-nums text-[#1D4ED8]">
            {totalTeachers}
          </p>
        </div>
        <div className="flex flex-col justify-between p-4">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[#475569]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#0F172A]" aria-hidden="true" />
            <span>Tổng học sinh</span>
          </p>
          <p className="mt-1 font-sans text-2xl font-bold tabular-nums text-[#0F172A]">
            {totalStudents}
          </p>
        </div>
      </section>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {successMessage ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm text-[#047857]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#047857]" />
          <span>{successMessage}</span>
        </div>
      ) : null}

      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B] sm:text-lg">
            Danh sách không gian giáo viên ({filteredTenants.length}/{tenants.length})
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1 sm:w-80 sm:flex-initial">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#475569]" />
              <input
                type="search"
                aria-label="Tìm kiếm không gian giáo viên"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên lớp, slug, tên miền..."
                className="wdh-input min-h-[44px] w-full pl-9 pr-3 text-xs placeholder:text-[#64748B] sm:min-h-[40px]"
              />
            </div>

            <Select
              aria-label="Lọc theo trạng thái"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(
                  e.target.value as "ALL" | "ACTIVE" | "SUSPENDED"
                )
              }
              className="wdh-input min-h-[44px] w-full px-3 text-xs font-semibold sm:min-h-[40px] sm:w-auto sm:min-w-[164px]"
              chevronClassName="h-3.5 w-3.5 text-[#475569]"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="ACTIVE">Đang hoạt động</option>
              <option value="SUSPENDED">Tạm ngưng</option>
            </Select>
          </div>
        </div>

        {tenants.length === 0 ? (
          <div className="wdh-card border-dashed p-10 text-center text-sm text-[#475569]">
            Chưa có không gian giáo viên nào. Hãy tạo không gian đầu tiên ở biểu
            mẫu bên dưới.
          </div>
        ) : filteredTenants.length === 0 ? (
          <div className="wdh-card border-dashed p-8 text-center text-sm text-[#475569]">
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
                  className="wdh-card overflow-hidden p-5"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Building2 className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                        <h3 className="text-base font-bold text-[#18181B]">
                          {tenant.siteSetting?.brandName ?? tenant.name}
                        </h3>
                        <span
                          className={
                            tenant.isActive
                              ? "rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-xs font-semibold text-[#047857]"
                              : "rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-xs font-semibold text-[#B45309]"
                          }
                        >
                          {tenant.isActive ? "Đang hoạt động" : "Tạm ngưng"}
                        </span>
                      </div>

                      <p className="text-xs text-[#475569]">
                        Tên nội bộ:{" "}
                        <span className="font-medium text-[#0F172A]">
                          {tenant.name}
                        </span>{" "}
                        · Slug:{" "}
                        <code className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[#0F172A] ring-1 ring-inset ring-[#E2E8F0]">
                          {tenant.slug}
                        </code>
                      </p>

                      <div className="flex flex-wrap items-center gap-3 pt-1 text-xs tabular-nums text-[#52525B]">
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3.5 w-3.5 text-[#52525B]" />
                          {tenant._count.teachers} giáo viên
                          {(tenant._count.assistants ?? 0) > 0
                            ? ` · ${tenant._count.assistants ?? 0} trợ giảng`
                            : ""}{" "}
                          · {tenant._count.students} học sinh
                        </span>
                        {tenant.customDomain ? (
                          <span className="inline-flex items-center gap-1 text-[#1D4ED8]">
                            <Globe className="h-3.5 w-3.5 shrink-0" />
                            {tenant.customDomain}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
                      <button
                        type="button"
                        onClick={() => void openUsersModal(tenant)}
                        className="col-span-2 inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] transition hover:border-[#93C5FD] hover:bg-[#EFF6FF] sm:col-span-1 sm:min-h-[36px] sm:justify-start"
                      >
                        <Users className="h-3.5 w-3.5 shrink-0" />
                        <span className="tabular-nums">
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
                        className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] transition hover:border-[#94A3B8] hover:bg-[#F8FAFC] sm:min-h-[36px] sm:justify-start"
                      >
                        {isEditing ? (
                          <>
                            <X className="h-3.5 w-3.5 shrink-0" />
                            <span>Đóng sửa</span>
                          </>
                        ) : (
                          <>
                            <Pencil className="h-3.5 w-3.5 shrink-0" />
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
                            ? "inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-1.5 text-xs font-semibold text-[#B45309] transition hover:bg-[#FEF3C7] disabled:opacity-60 sm:min-h-[36px] sm:justify-start"
                            : "inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1.5 text-xs font-semibold text-[#047857] transition hover:bg-[#D1FAE5] disabled:opacity-60 sm:min-h-[36px] sm:justify-start"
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
                    <div className="mt-4 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor={`edit-name-${tenant.id}`}
                            className="mb-1 block text-xs font-semibold text-[#334155]"
                          >
                            Tên không gian
                          </label>
                          <input
                            id={`edit-name-${tenant.id}`}
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="wdh-input min-h-[44px] w-full px-3 py-1.5 text-sm sm:min-h-[40px]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`edit-brandName-${tenant.id}`}
                            className="mb-1 block text-xs font-semibold text-[#334155]"
                          >
                            Tên thương hiệu hiển thị
                          </label>
                          <input
                            id={`edit-brandName-${tenant.id}`}
                            value={editBrandName}
                            onChange={(e) => setEditBrandName(e.target.value)}
                            className="wdh-input min-h-[44px] w-full px-3 py-1.5 text-sm sm:min-h-[40px]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`edit-slug-${tenant.id}`}
                            className="mb-1 block text-xs font-semibold text-[#334155]"
                          >
                            Mã đường dẫn (slug)
                          </label>
                          <input
                            id={`edit-slug-${tenant.id}`}
                            value={editSlug}
                            onChange={(e) => setEditSlug(e.target.value)}
                            className="wdh-input min-h-[44px] w-full px-3 py-1.5 font-mono text-sm sm:min-h-[40px]"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`edit-customDomain-${tenant.id}`}
                            className="mb-1 block text-xs font-semibold text-[#334155]"
                          >
                            Tên miền riêng (để trống để gỡ)
                          </label>
                          <input
                            id={`edit-customDomain-${tenant.id}`}
                            value={editCustomDomain}
                            onChange={(e) => setEditCustomDomain(e.target.value)}
                            placeholder="VD: luyenthicohuong.vn"
                            className="wdh-input min-h-[44px] w-full px-3 py-1.5 text-sm sm:min-h-[40px]"
                          />
                        </div>
                      </div>

                      <div className="mt-3 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] sm:min-h-[36px]"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => void handleSaveEdit(tenant)}
                          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#1E40AF] disabled:opacity-60 sm:min-h-[36px]"
                        >
                          {savingEdit ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : null}
                          <span>Lưu cấu hình</span>
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-4 grid grid-cols-1 gap-5 border-t border-[#E2E8F0] pt-4 sm:grid-cols-2">
                    <div className="min-w-0 space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#475569]">
                        Liên kết truy cập nhanh
                      </p>

                      <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/70 text-xs">
                        <div className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <span className="shrink-0 font-semibold text-[#475569]">
                              Path:
                            </span>
                            <a
                              href={`/t/${tenant.slug}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex min-h-[44px] min-w-0 items-center gap-1 font-mono text-[#1D4ED8] hover:underline sm:min-h-0"
                            >
                              <span className="truncate">/t/{tenant.slug}</span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(`path-${tenant.id}`, entryUrl)
                            }
                            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] sm:min-h-[28px] sm:px-2"
                          >
                            {copiedKey === `path-${tenant.id}` ? (
                              <>
                                <Check className="h-3 w-3 text-[#047857]" />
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

                        <div className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="min-w-0 flex-1">
                            <span className="block font-semibold text-[#475569] sm:inline">
                              Subdomain:{" "}
                            </span>
                            <span className="break-all font-mono text-[#0F172A] sm:break-normal">
                              {subdomainUrl}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(`sub-${tenant.id}`, subdomainUrl)
                            }
                            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] sm:min-h-[28px] sm:px-2"
                          >
                            {copiedKey === `sub-${tenant.id}` ? (
                              <>
                                <Check className="h-3 w-3 text-[#047857]" />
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
                          <div className="flex items-center justify-between gap-2 bg-[#EFF6FF]/75 px-3 py-2">
                            <div className="min-w-0 flex-1">
                              <span className="block font-semibold text-[#1E3A8A] sm:inline">
                                Domain:{" "}
                              </span>
                              <span className="break-all font-mono text-[#1D4ED8] sm:break-normal">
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
                              className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-[#93C5FD] bg-white px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF] sm:min-h-[28px] sm:px-2"
                            >
                              {copiedKey === `dom-${tenant.id}` ? (
                                <>
                                  <Check className="h-3 w-3 text-[#047857]" />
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
                    </div>

                    <div className="min-w-0 space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#475569]">
                        Tài khoản giáo viên
                      </p>
                      {tenant.teachers.length === 0 ? (
                        <p className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs text-[#475569]">
                          Chưa có tài khoản giáo viên nào trong không gian này.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/70">
                          {tenant.teachers.map((teacher) => {
                            const resetting = busyTeacherId === teacher.id;
                            const confirmingReset =
                              confirmResetTeacherId === teacher.id;
                            return (
                              <div
                                key={teacher.id}
                                className="flex flex-col gap-2 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-semibold text-[#0F172A]">
                                      {teacher.fullName}
                                    </span>
                                    {!teacher.isActive ? (
                                      <span className="rounded border border-[#FECACA] bg-[#FEF2F2] px-1.5 py-0.5 text-[11px] font-semibold text-[#B91C1C]">
                                        Đã khóa
                                      </span>
                                    ) : null}
                                    {teacher.mustChangePassword ? (
                                      <span className="rounded border border-[#FCD34D] bg-[#FFFBEB] px-1.5 py-0.5 text-[11px] font-semibold text-[#B45309]">
                                        Cần đổi MK
                                      </span>
                                    ) : null}
                                  </div>
                                  <p className="mt-0.5 font-sans tabular-nums text-[#475569]">
                                    {teacher.phone ?? "Chưa có SĐT"}
                                  </p>
                                </div>

                                {confirmingReset ? (
                                  <div className="flex flex-col gap-1.5 sm:items-end">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs font-medium text-[#B45309]">
                                        Đặt lại 123456 &amp; đăng xuất phiên hiện tại?
                                      </span>
                                      <button
                                        type="button"
                                        disabled={resetting}
                                        onClick={() =>
                                          handleResetTeacherPassword(tenant, teacher)
                                        }
                                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-lg bg-[#B45309] px-3 py-1 text-xs font-semibold text-white transition hover:bg-[#92400E] disabled:opacity-60 sm:min-h-[30px] sm:px-2.5"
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
                                        className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-3 py-1 text-xs font-semibold text-[#475569] transition hover:bg-[#F8FAFC] disabled:opacity-60 sm:min-h-[30px] sm:px-2.5"
                                      >
                                        Hủy
                                      </button>
                                    </div>
                                    {resetTeacherError && (
                                      <p
                                        role="alert"
                                        className="text-xs font-medium text-[#B91C1C]"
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
                                    className="inline-flex min-h-[44px] w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-60 sm:min-h-[30px] sm:w-auto"
                                  >
                                    {resetting ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <KeyRound className="h-3.5 w-3.5 text-[#1D4ED8]" />
                                    )}
                                    <span>Reset MK (123456)</span>
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section
        id="create-tenant-section"
        ref={createSectionRef}
        className="wdh-card overflow-hidden"
      >
        <div className="wdh-panel-head flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-start gap-3 sm:items-center">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
              <Plus className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold tracking-[-0.01em] text-[#0F172A] sm:text-base">
                Tạo không gian giáo viên mới
              </h2>
              <p className="text-xs text-[#475569]">
                Mỗi giáo viên có dữ liệu, học sinh, tên miền và kho lưu trữ tách biệt hoàn toàn.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-expanded={showCreateForm}
            onClick={() => setShowCreateForm((prev) => !prev)}
            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] sm:min-h-[34px]"
          >
            {showCreateForm ? (
              <>
                <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                <span>Thu gọn</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                <span>Mở biểu mẫu</span>
              </>
            )}
          </button>
        </div>

        {showCreateForm && (
          <form onSubmit={handleCreateSubmit} className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
            <div>
              <label
                htmlFor="create-name"
                className="mb-1 block text-xs font-semibold text-[#18181B]"
              >
                Tên không gian *
              </label>
              <input
                id="create-name"
                required
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="VD: Lớp Toán Cô Hương"
                className="wdh-input min-h-[44px] w-full px-3 py-1.5 text-sm placeholder:text-[#64748B] sm:min-h-[38px]"
              />
            </div>

            <div>
              <label
                htmlFor="create-brand"
                className="mb-1 block text-xs font-semibold text-[#18181B]"
              >
                Tên thương hiệu (tùy chọn)
              </label>
              <input
                id="create-brand"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                placeholder="Mặc định lấy theo Tên không gian"
                className="wdh-input min-h-[44px] w-full px-3 py-1.5 text-sm placeholder:text-[#64748B] sm:min-h-[38px]"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  htmlFor="create-slug"
                  className="text-xs font-semibold text-[#18181B]"
                >
                  Mã đường dẫn (slug) *
                </label>
                <span className="truncate font-mono text-[11px] text-[#475569]">
                  /t/{slug.trim().toLowerCase() || "slug"}
                </span>
              </div>
              <input
                id="create-slug"
                required
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value);
                }}
                placeholder="VD: co-huong"
                className="wdh-input min-h-[44px] w-full px-3 py-1.5 font-mono text-sm placeholder:text-[#64748B] sm:min-h-[38px]"
              />
            </div>

            <div>
              <label
                htmlFor="create-domain"
                className="mb-1 block text-xs font-semibold text-[#18181B]"
              >
                Tên miền riêng (tùy chọn)
              </label>
              <input
                id="create-domain"
                value={customDomain}
                onChange={(e) => setCustomDomain(e.target.value)}
                placeholder="VD: luyenthicohuong.vn"
                className="wdh-input min-h-[44px] w-full px-3 py-1.5 text-sm placeholder:text-[#64748B] sm:min-h-[38px]"
              />
            </div>

            <div>
              <label
                htmlFor="create-teacher-name"
                className="mb-1 block text-xs font-semibold text-[#18181B]"
              >
                Họ tên giáo viên chính *
              </label>
              <input
                id="create-teacher-name"
                required
                value={teacherFullName}
                onChange={(e) => setTeacherFullName(e.target.value)}
                placeholder="VD: Cô Nguyễn Thị Hương"
                className="wdh-input min-h-[44px] w-full px-3 py-1.5 text-sm placeholder:text-[#64748B] sm:min-h-[38px]"
              />
            </div>

            <div>
              <label
                htmlFor="create-teacher-phone"
                className="mb-1 block text-xs font-semibold text-[#18181B]"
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
                className="wdh-input min-h-[44px] w-full px-3 py-1.5 text-sm tabular-nums placeholder:text-[#64748B] sm:min-h-[38px]"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3 flex flex-col gap-3 border-t border-[#E2E8F0] pt-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0 sm:max-w-xs sm:flex-1">
                <label
                  htmlFor="create-teacher-password"
                  className="mb-1 block text-xs font-semibold text-[#18181B]"
                >
                  Mật khẩu khởi tạo (tối thiểu 6 ký tự)
                </label>
                <input
                  id="create-teacher-password"
                  type="text"
                  value={teacherPassword}
                  onChange={(e) => setTeacherPassword(e.target.value)}
                  placeholder="123456"
                  className="wdh-input min-h-[44px] w-full px-3 py-1.5 text-sm placeholder:text-[#64748B] sm:min-h-[38px]"
                />
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                <p className="text-xs text-[#475569]">
                  Giáo viên sẽ đổi mật khẩu ở lần đăng nhập đầu tiên.
                </p>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex min-h-[44px] w-full shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white transition hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px] sm:w-auto"
                >
                  {creating ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  <span>{creating ? "Đang tạo..." : "Tạo không gian giáo viên"}</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </section>

      {/* Suspend Tenant Confirmation Modal (#37) */}
      {confirmSuspendTenant && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="suspend-tenant-confirm-title"
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => {
            if (busyTenantId === null) {
              setConfirmSuspendTenant(null);
              setSuspendError(null);
            }
          }}
        >
          <div
            className="wdh-modal-shell w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#E2E8F0] px-5 py-4">
              <h3
                id="suspend-tenant-confirm-title"
                className="text-base font-bold text-[#0F172A]"
              >
                Xác nhận tạm ngưng không gian &ldquo;
                {confirmSuspendTenant.siteSetting?.brandName ??
                  confirmSuspendTenant.name}
                &rdquo;?
              </h3>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm leading-relaxed text-[#475569]">
                Không gian đang có{" "}
                <strong className="font-semibold tabular-nums text-[#0F172A]">
                  {confirmSuspendTenant._count.teachers} giáo viên
                </strong>{" "}
                và{" "}
                <strong className="font-semibold tabular-nums text-[#0F172A]">
                  {confirmSuspendTenant._count.students} học sinh
                </strong>
                . Khi tạm ngưng, toàn bộ đường dẫn{" "}
                <code className="font-mono">/t/{confirmSuspendTenant.slug}</code>, tên miền phụ và tên miền riêng (nếu có) sẽ tạm khóa truy cập cho đến khi được kích hoạt lại.
              </p>
              {suspendError && (
                <div
                  role="alert"
                  className="mt-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs font-medium text-[#B91C1C]"
                >
                  {suspendError}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
              <button
                type="button"
                disabled={busyTenantId !== null}
                onClick={() => {
                  setConfirmSuspendTenant(null);
                  setSuspendError(null);
                }}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyTenantId !== null}
                onClick={() => void handleToggleActive(confirmSuspendTenant)}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#B45309] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#92400E] disabled:opacity-50 sm:min-h-[38px]"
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
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => {
            if (!savingEdit) {
              setConfirmSlugChangeTenant(null);
              setSlugModalError(null);
            }
          }}
        >
          <div
            className="wdh-modal-shell w-full max-w-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#E2E8F0] px-5 py-4">
              <h3
                id="slug-change-confirm-title"
                className="text-base font-bold text-[#0F172A]"
              >
                Cảnh báo thay đổi mã đường dẫn (slug)
              </h3>
            </div>
            <div className="space-y-3 px-5 py-4">
              <p className="text-sm text-[#475569]">
                Bạn đang đổi slug từ{" "}
                <code className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[#0F172A] ring-1 ring-inset ring-[#E2E8F0]">
                  {confirmSlugChangeTenant.slug}
                </code>{" "}
                sang{" "}
                <code className="rounded bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]">
                  {editSlug.trim().toLowerCase()}
                </code>
                .
              </p>
              <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-[#475569]">
                <li>
                  Các đường dẫn cũ <code className="font-mono">/t/{confirmSlugChangeTenant.slug}</code>{" "}
                  và link subdomain cũ sẽ ngừng hoạt động ngay lập tức.
                </li>
                <li>
                  Cookie định danh không gian (<code className="font-mono">wdh_tenant</code>) và cookie phiên đăng nhập cũ (<code className="font-mono">wdh_session_{confirmSlugChangeTenant.slug}</code>) của toàn bộ giáo viên &amp; học sinh sẽ mất hiệu lực, buộc phải mở lại link mới và đăng nhập lại.
                </li>
              </ul>
              {slugModalError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs font-medium text-[#B91C1C]"
                >
                  {slugModalError}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => {
                  setConfirmSlugChangeTenant(null);
                  setSlugModalError(null);
                }}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void performSaveEdit(confirmSlugChangeTenant.id)}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#1E40AF] disabled:opacity-50 sm:min-h-[38px]"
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
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
          onClick={() => {
            if (busyUserId === null && !addingTeacher) {
              closeUsersModal();
            }
          }}
        >
          <div
            className="wdh-modal-shell flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4">
              <div>
                <h3
                  id="tenant-users-modal-title"
                  className="text-base font-bold text-[#0F172A]"
                >
                  Thành viên —{" "}
                  {usersModalTenant.siteSetting?.brandName ??
                    usersModalTenant.name}
                </h3>
                <p className="text-xs text-[#475569]">
                  Slug: <code className="font-mono">{usersModalTenant.slug}</code> · Quản lý giáo viên, trợ giảng và học sinh trong không gian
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
                className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3">
              <div className="relative min-w-[180px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B]" />
                <input
                  type="search"
                  aria-label="Tìm thành viên theo tên hoặc SĐT"
                  value={usersSearch}
                  onChange={(e) => setUsersSearch(e.target.value)}
                  placeholder="Tìm họ tên, SĐT hoặc khối lớp..."
                  className="min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-white pl-9 pr-3 text-xs text-[#18181B] placeholder:text-[#52525B]/80 focus:border-[#1D4ED8] focus:outline-none sm:min-h-[38px]"
                />
              </div>
              <Select
                aria-label="Lọc theo vai trò thành viên"
                value={usersRoleFilter}
                onChange={(e) =>
                  setUsersRoleFilter(
                    e.target.value as "ALL" | "TEACHER" | "ASSISTANT" | "STUDENT"
                  )
                }
                className="min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-white px-3 text-xs font-semibold text-[#18181B] sm:min-h-[38px] sm:w-auto sm:min-w-[148px]"
                chevronClassName="h-3.5 w-3.5 text-[#52525B]"
              >
                <option value="ALL">Tất cả vai trò</option>
                <option value="TEACHER">Giáo viên</option>
                <option value="ASSISTANT">Trợ giảng</option>
                <option value="STUDENT">Học sinh</option>
              </Select>
              <button
                type="button"
                disabled={busyUserId !== null || addingTeacher}
                onClick={() => {
                  setUsersError(null);
                  setUsersSuccess(null);
                  setShowAddTeacherForm((prev) => !prev);
                }}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 sm:min-h-[38px]"
              >
                {showAddTeacherForm ? (
                  <X className="h-3.5 w-3.5" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                <span>{showAddTeacherForm ? "Đóng biểu mẫu" : "Thêm giáo viên"}</span>
              </button>
            </div>

            {showAddTeacherForm && (
              <form
                onSubmit={(e) => void handleAddTenantTeacher(e, usersModalTenant)}
                className="space-y-3 border-b border-[#D5DDE8] bg-[#EFF6FF]/60 px-5 py-4"
              >
                <p className="text-xs font-semibold text-[#18181B]">
                  Thêm tài khoản Giáo viên mới vào không gian
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="modal-add-teacher-name"
                      className="mb-1 block text-xs font-medium text-[#18181B]"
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
                      className="min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-white px-3 text-xs text-[#18181B] focus:border-[#1D4ED8] focus:outline-none sm:min-h-[40px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="modal-add-teacher-phone"
                      className="mb-1 block text-xs font-medium text-[#18181B]"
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
                      className="min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-white px-3 text-xs text-[#18181B] tabular-nums focus:border-[#1D4ED8] focus:outline-none sm:min-h-[40px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="modal-add-teacher-password"
                      className="mb-1 block text-xs font-medium text-[#18181B]"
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
                      className="min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-white px-3 text-xs text-[#18181B] focus:border-[#1D4ED8] focus:outline-none sm:min-h-[40px]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={addingTeacher}
                    onClick={() => setShowAddTeacherForm(false)}
                    className="min-h-[44px] cursor-pointer rounded-xl border border-[#D5DDE8] bg-white px-3 py-1.5 text-xs font-semibold text-[#52525B] hover:border-[#94A3B8] hover:bg-[#F1F5F9] hover:text-[#18181B] sm:min-h-[40px]"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={addingTeacher}
                    className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 sm:min-h-[40px]"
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
                className="mx-5 mt-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-medium text-[#B91C1C]"
              >
                {usersError}
              </div>
            )}

            {usersSuccess && (
              <div
                role="status"
                className="mx-5 mt-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-medium text-[#047857]"
              >
                {usersSuccess}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-5">
              {loadingUsers ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-[#52525B]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Đang tải danh sách thành viên...</span>
                </div>
              ) : usersError && tenantUsers.length === 0 ? null : filteredTenantUsers.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#D5DDE8] p-6 text-center text-sm text-[#52525B]">
                  Không có thành viên nào khớp điều kiện lọc.
                </p>
              ) : (
                <ul className="divide-y divide-[#E2E8F0] rounded-xl border border-[#D5DDE8]">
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
                            <span className="text-sm font-semibold text-[#18181B]">
                              {user.fullName}
                            </span>
                            <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 text-xs font-semibold text-[#52525B]">
                              {ROLE_LABELS[user.role]}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                                user.isActive
                                  ? "border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                                  : "border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                              }`}
                            >
                              {user.isActive ? "Đang hoạt động" : "Đã khóa"}
                            </span>
                            {user.mustChangePassword && (
                              <span className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-semibold text-[#B45309]">
                                Cần đổi MK
                              </span>
                            )}
                          </div>
                          <p className="font-sans text-xs tabular-nums text-[#52525B]">
                            {user.phone ?? "Chưa có SĐT"}
                            {user.schoolGrade ? ` · ${user.schoolGrade}` : ""}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {confirmingReset ? (
                            <>
                              <span className="text-xs font-medium text-[#B45309]">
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
                                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-[#B45309] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#92400E] disabled:opacity-50 sm:min-h-[34px]"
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
                                className="min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-semibold text-[#52525B] hover:border-[#94A3B8] hover:bg-[#F1F5F9] sm:min-h-[34px]"
                              >
                                Hủy
                              </button>
                            </>
                          ) : confirmingLock ? (
                            <>
                              <span className="text-xs font-medium text-[#B91C1C]">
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
                                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-[#B91C1C] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[34px]"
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
                                className="min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-semibold text-[#52525B] hover:border-[#94A3B8] hover:bg-[#F1F5F9] sm:min-h-[34px]"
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
                                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-semibold text-[#18181B] hover:border-[#94A3B8] hover:bg-[#F1F5F9] disabled:opacity-50 sm:min-h-[34px]"
                              >
                                <KeyRound className="h-3 w-3 text-[#1D4ED8]" />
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
                                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-50 sm:min-h-[34px]"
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
                                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-xs font-semibold text-[#047857] hover:bg-[#D1FAE5] disabled:opacity-50 sm:min-h-[34px]"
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
