"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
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
  Pencil,
  Plus,
  Power,
  Users,
  X,
} from "lucide-react";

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

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSlug, setEditSlug] = useState("");
  const [editName, setEditName] = useState("");
  const [editBrandName, setEditBrandName] = useState("");
  const [editCustomDomain, setEditCustomDomain] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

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

  async function handleSaveEdit(tenantId: string) {
    setErrorMessage(null);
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
        setErrorMessage(data.error ?? "Không thể cập nhật cấu hình không gian.");
        return;
      }

      setTenants((prev) =>
        prev.map((item) =>
          item.id === tenantId ? { ...item, ...data.tenant } : item
        )
      );
      setEditingId(null);
      setSuccessMessage("Đã cập nhật cấu hình không gian giáo viên.");
      router.refresh();
    } catch {
      setErrorMessage("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleActive(tenant: SerializedTenantItem) {
    setErrorMessage(null);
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
        setErrorMessage(
          data.error ?? "Không thể thay đổi trạng thái không gian."
        );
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
      router.refresh();
    } catch {
      setErrorMessage("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setBusyTenantId(null);
    }
  }

  async function handleResetTeacherPassword(
    tenant: SerializedTenantItem,
    teacher: SerializedTeacherItem
  ) {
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
        setErrorMessage(data.error ?? "Không thể đặt lại mật khẩu giáo viên.");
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
      setSuccessMessage(
        `Đã đặt lại mật khẩu cho "${teacher.fullName}" (${teacher.phone ?? "SĐT"}) về 123456 và đăng xuất mọi phiên đang hoạt động. Giáo viên sẽ phải đổi mật khẩu khi đăng nhập.`
      );
      router.refresh();
    } catch {
      setErrorMessage("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setBusyTeacherId(null);
      setConfirmResetTeacherId(null);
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
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">
            Danh sách không gian giáo viên ({tenants.length})
          </h2>
        </div>

        {tenants.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            Chưa có không gian giáo viên nào. Hãy tạo không gian đầu tiên ở biểu
            mẫu phía trên.
          </div>
        ) : (
          <div className="space-y-4">
            {tenants.map((tenant) => {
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
                          {tenant._count.teachers} giáo viên ·{" "}
                          {tenant._count.students} học sinh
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
                        onClick={() => handleToggleActive(tenant)}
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
                          onClick={() => handleSaveEdit(tenant.id)}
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
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-slate-800">
                                    {teacher.fullName}
                                  </span>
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
                                    className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-amber-700 disabled:opacity-60"
                                  >
                                    {resetting ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : null}
                                    <span>Xác nhận</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={resetting}
                                    onClick={() => setConfirmResetTeacherId(null)}
                                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100 disabled:opacity-60"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={resetting}
                                  onClick={() =>
                                    setConfirmResetTeacherId(teacher.id)
                                  }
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
    </div>
  );
}
