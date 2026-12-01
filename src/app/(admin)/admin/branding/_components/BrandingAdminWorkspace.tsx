"use client";

import { useState, useRef } from "react";
import {
  Award,
  BookOpen,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Palette,
  Phone,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { maskStudentName } from "@/modules/branding/sanitize";

export interface BrandKpiItemDto {
  label: string;
  value: string;
  sublabel?: string | null;
}

export interface ActivityGalleryItemDto {
  id: string;
  imageKey: string;
  imageUrl?: string | null;
  caption: string;
  publishedAt: string;
}

export interface FreeResourceItemDto {
  id: string;
  gradeLevel: string;
  title: string;
  url: string;
  description?: string | null;
}

export interface HonorEntryDto {
  id: string;
  studentName: string;
  classLabel: string | null;
  achievement: string;
  scoreLabel: string;
  avatarKey: string | null;
  showFullName: boolean | null;
  isPublished: boolean;
  sortOrder: number;
}

export interface TeacherBrandingConfigDto {
  tenant: { id: string; slug: string; name: string };
  setting: {
    brandName: string;
    teacherName: string;
    teacherBio: string;
    hotlinePhone: string;
    zaloPhone: string;
    facebookUrl: string;
    addressText: string;
    googleMapEmbedUrl: string;
    scheduleTitle: string;
    scheduleSubtitle: string;
    primaryColor: string;
    enrollmentBanner: string;
    logoKey: string | null;
    logoUrl: string | null;
    teacherAvatarKey: string | null;
    teacherAvatarUrl: string | null;
    zaloQrKey: string | null;
    zaloQrUrl: string | null;
    kpiItems: BrandKpiItemDto[];
    activityGallery: ActivityGalleryItemDto[];
    freeResources: FreeResourceItemDto[];
    honorRollConfig: { examIds: string[]; topN: number };
    honorShowFullName: boolean;
    honorShowAvatar: boolean;
  };
  classGroups: Array<{
    id: string;
    name: string;
    courseTitle: string;
    coursePublished: boolean;
    scheduleText: string | null;
    isEnrolling: boolean;
  }>;
  exams: Array<{
    id: string;
    title: string;
    isPublicTrial: boolean;
    totalMaxScore: number;
  }>;
  honors: HonorEntryDto[];
}

type BrandingTab = "profile" | "classes" | "honors" | "media";

const COLOR_SWATCHES = [
  "#1D4ED8",
  "#0F766E",
  "#047857",
  "#B45309",
  "#9F1239",
  "#4338CA",
];

async function uploadBrandImage(file: File): Promise<{ key: string; previewUrl: string }> {
  const allowed = ["image/webp", "image/jpeg", "image/png"];
  if (!allowed.includes(file.type)) {
    throw new Error("Chỉ hỗ trợ ảnh định dạng PNG, JPG hoặc WebP.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Ảnh vượt quá dung lượng tối đa 5MB.");
  }

  const presignRes = await fetch("/api/storage/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      purpose: "BRAND_ASSET",
      contentType: file.type,
      contentLength: file.size,
    }),
  });
  const presignBody = (await presignRes.json()) as {
    uploadUrl?: string;
    key?: string;
    error?: string;
  };
  if (!presignRes.ok || !presignBody.uploadUrl || !presignBody.key) {
    throw new Error(presignBody.error ?? "Không thể tạo liên kết tải ảnh lên.");
  }

  const putRes = await fetch(presignBody.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });
  if (!putRes.ok) {
    throw new Error("Tải ảnh lên lưu trữ thất bại. Vui lòng thử lại.");
  }

  return {
    key: presignBody.key,
    previewUrl: URL.createObjectURL(file),
  };
}

export function BrandingAdminWorkspace({
  initialConfig,
}: {
  initialConfig: TeacherBrandingConfigDto;
}) {
  const [activeTab, setActiveTab] = useState<BrandingTab>("profile");
  const [brandName, setBrandName] = useState(initialConfig.setting.brandName);
  const [teacherName, setTeacherName] = useState(initialConfig.setting.teacherName);
  const [teacherBio, setTeacherBio] = useState(initialConfig.setting.teacherBio);
  const [primaryColor, setPrimaryColor] = useState(initialConfig.setting.primaryColor);
  const [enrollmentBanner, setEnrollmentBanner] = useState(
    initialConfig.setting.enrollmentBanner
  );
  const [hotlinePhone, setHotlinePhone] = useState(initialConfig.setting.hotlinePhone);
  const [zaloPhone, setZaloPhone] = useState(initialConfig.setting.zaloPhone);
  const [facebookUrl, setFacebookUrl] = useState(initialConfig.setting.facebookUrl);
  const [addressText, setAddressText] = useState(initialConfig.setting.addressText);
  const [googleMapEmbedUrl, setGoogleMapEmbedUrl] = useState(
    initialConfig.setting.googleMapEmbedUrl
  );
  const [scheduleTitle, setScheduleTitle] = useState(
    initialConfig.setting.scheduleTitle
  );
  const [scheduleSubtitle, setScheduleSubtitle] = useState(
    initialConfig.setting.scheduleSubtitle
  );

  const [logoKey, setLogoKey] = useState<string | null>(initialConfig.setting.logoKey);
  const [logoPreview, setLogoPreview] = useState<string | null>(
    initialConfig.setting.logoUrl
  );
  const [teacherAvatarKey, setTeacherAvatarKey] = useState<string | null>(
    initialConfig.setting.teacherAvatarKey
  );
  const [teacherAvatarPreview, setTeacherAvatarPreview] = useState<string | null>(
    initialConfig.setting.teacherAvatarUrl
  );
  const [zaloQrKey, setZaloQrKey] = useState<string | null>(
    initialConfig.setting.zaloQrKey
  );
  const [zaloQrPreview, setZaloQrPreview] = useState<string | null>(
    initialConfig.setting.zaloQrUrl
  );

  const [kpiItems, setKpiItems] = useState<BrandKpiItemDto[]>(
    initialConfig.setting.kpiItems
  );
  const [enrollingIds, setEnrollingIds] = useState<Set<string>>(
    () =>
      new Set(
        initialConfig.classGroups.filter((g) => g.isEnrolling).map((g) => g.id)
      )
  );
  const [gallery, setGallery] = useState<ActivityGalleryItemDto[]>(
    initialConfig.setting.activityGallery
  );
  const [freeResources, setFreeResources] = useState<FreeResourceItemDto[]>(
    initialConfig.setting.freeResources
  );
  const [honorRollExamIds, setHonorRollExamIds] = useState<Set<string>>(
    () => new Set(initialConfig.setting.honorRollConfig.examIds)
  );
  const [honorTopN, setHonorTopN] = useState<number>(
    initialConfig.setting.honorRollConfig.topN
  );
  const [honorShowFullName, setHonorShowFullName] = useState<boolean>(
    initialConfig.setting.honorShowFullName
  );
  const [honorShowAvatar, setHonorShowAvatar] = useState<boolean>(
    initialConfig.setting.honorShowAvatar
  );
  const [honors, setHonors] = useState<HonorEntryDto[]>(initialConfig.honors);

  // Manual Honor creation form
  const [newHonorName, setNewHonorName] = useState("");
  const [newHonorClass, setNewHonorClass] = useState("");
  const [newHonorAchievement, setNewHonorAchievement] = useState("");
  const [newHonorScore, setNewHonorScore] = useState("");
  const [creatingHonor, setCreatingHonor] = useState(false);

  // Gallery upload caption
  const [galleryCaption, setGalleryCaption] = useState("");
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);

  // Save state
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  async function handleSaveSettings() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setFeedback(null);

    try {
      const res = await fetch("/api/admin/branding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandName: brandName.trim(),
          teacherName: teacherName.trim(),
          teacherBio: teacherBio.trim() || null,
          primaryColor: primaryColor.trim(),
          enrollmentBanner: enrollmentBanner.trim() || null,
          hotlinePhone: hotlinePhone.trim() || null,
          zaloPhone: zaloPhone.trim() || null,
          facebookUrl: facebookUrl.trim() || null,
          addressText: addressText.trim() || null,
          googleMapEmbedUrl: googleMapEmbedUrl.trim() || null,
          scheduleTitle: scheduleTitle.trim() || null,
          scheduleSubtitle: scheduleSubtitle.trim() || null,
          logoKey,
          teacherAvatarKey,
          zaloQrKey,
          kpiItems: kpiItems
            .filter((k) => k.label.trim() && k.value.trim())
            .map((k) => ({
              label: k.label.trim(),
              value: k.value.trim(),
              sublabel: k.sublabel?.trim() || null,
            })),
          activityGallery: gallery.map((item) => ({
            id: item.id,
            imageKey: item.imageKey,
            caption: item.caption,
            publishedAt: item.publishedAt,
          })),
          freeResources: freeResources
            .filter((r) => r.title.trim() && r.url.trim())
            .map((r) => ({
              id: r.id,
              gradeLevel: r.gradeLevel.trim() || "Chung",
              title: r.title.trim(),
              url: r.url.trim(),
              description: r.description?.trim() || null,
            })),
          honorRollConfig: {
            examIds: Array.from(honorRollExamIds),
            topN: honorTopN,
          },
          honorShowFullName,
          honorShowAvatar,
          enrollingClassGroupIds: Array.from(enrollingIds),
        }),
      });

      const body = (await res.json()) as TeacherBrandingConfigDto & { error?: string };
      if (!res.ok) {
        throw new Error(body.error ?? "Không thể lưu cấu hình thương hiệu.");
      }

      setFeedback({
        type: "success",
        message: "Đã lưu cấu hình thương hiệu & trang chủ công khai thành công.",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Lưu cấu hình thất bại.",
      });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function handleImageSlotUpload(
    slot: "logo" | "avatar" | "zaloQr" | "gallery",
    file: File | null
  ) {
    if (!file) return;
    setUploadingSlot(slot);
    setFeedback(null);
    try {
      const { key, previewUrl } = await uploadBrandImage(file);
      if (slot === "logo") {
        setLogoKey(key);
        setLogoPreview(previewUrl);
      } else if (slot === "avatar") {
        setTeacherAvatarKey(key);
        setTeacherAvatarPreview(previewUrl);
      } else if (slot === "zaloQr") {
        setZaloQrKey(key);
        setZaloQrPreview(previewUrl);
      } else if (slot === "gallery") {
        setGallery((prev) => [
          {
            id: `img-${Date.now()}`,
            imageKey: key,
            imageUrl: previewUrl,
            caption: galleryCaption.trim() || "Hoạt động lớp học",
            publishedAt: new Date().toISOString(),
          },
          ...prev,
        ]);
        setGalleryCaption("");
      }
      setFeedback({
        type: "success",
        message: "Đã tải ảnh lên. Nhấn \"Lưu thay đổi\" để cập nhật trang chủ.",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Tải ảnh thất bại.",
      });
    } finally {
      setUploadingSlot(null);
    }
  }

  async function handleCreateHonor(e: React.FormEvent) {
    e.preventDefault();
    if (creatingHonor) return;
    if (!newHonorName.trim() || !newHonorAchievement.trim() || !newHonorScore.trim()) {
      setFeedback({
        type: "error",
        message: "Vui lòng nhập tên học sinh, thành tích và điểm số.",
      });
      return;
    }

    setCreatingHonor(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/branding/honors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentName: newHonorName.trim(),
          classLabel: newHonorClass.trim() || null,
          achievement: newHonorAchievement.trim(),
          scoreLabel: newHonorScore.trim(),
          isPublished: true,
        }),
      });
      const body = (await res.json()) as { honor?: HonorEntryDto; error?: string };
      if (!res.ok || !body.honor) {
        throw new Error(body.error ?? "Không thể thêm học sinh vào Bảng vàng.");
      }
      setHonors((prev) => [body.honor!, ...prev]);
      setNewHonorName("");
      setNewHonorClass("");
      setNewHonorAchievement("");
      setNewHonorScore("");
      setFeedback({
        type: "success",
        message: "Đã thêm mục vinh danh vào Bảng vàng.",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Thêm mục vinh danh thất bại.",
      });
    } finally {
      setCreatingHonor(false);
    }
  }

  async function handleToggleHonorField(
    honor: HonorEntryDto,
    patch: { isPublished?: boolean; showFullName?: boolean | null }
  ) {
    try {
      const res = await fetch(`/api/admin/branding/honors/${honor.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = (await res.json()) as { honor?: HonorEntryDto; error?: string };
      if (!res.ok || !body.honor) {
        throw new Error(body.error ?? "Cập nhật thất bại.");
      }
      setHonors((prev) =>
        prev.map((item) => (item.id === honor.id ? body.honor! : item))
      );
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Cập nhật thất bại.",
      });
    }
  }

  async function handleDeleteHonor(honorId: string) {
    try {
      const res = await fetch(`/api/admin/branding/honors/${honorId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        throw new Error(body.error ?? "Không thể xóa mục vinh danh.");
      }
      setHonors((prev) => prev.filter((item) => item.id !== honorId));
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Xóa thất bại.",
      });
    }
  }

  const tabs: Array<{ id: BrandingTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "profile", label: "Hồ sơ & Liên hệ", icon: Palette },
    { id: "classes", label: "Lớp tuyển sinh & KPI", icon: Users },
    { id: "honors", label: "Bảng vàng Vinh danh", icon: Award },
    { id: "media", label: "Ảnh & Tài liệu", icon: ImageIcon },
  ];

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-[#E4E3DD] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-[#18181B]">
            Thương hiệu &amp; Trang chủ Công khai
          </h1>
          <p className="mt-1 text-sm text-[#52525B]">
            Tùy chỉnh hồ sơ giáo viên, lịch tuyển sinh, Bảng vàng và kênh liên hệ phụ huynh.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-4 py-2 text-sm font-medium text-[#18181B] transition hover:bg-[#F2F0EA]"
          >
            <ExternalLink className="h-4 w-4 text-[#52525B]" />
            Xem trang chủ
          </a>
          <button
            type="button"
            onClick={handleSaveSettings}
            disabled={saving}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            Lưu thay đổi
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.type === "success"
              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
              : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition ${
                active
                  ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                  : "border-[#E4E3DD] bg-white text-[#52525B] hover:bg-[#F8F7F4]"
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: PROFILE & CONTACT */}
      {activeTab === "profile" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-2xl border border-[#E4E3DD] bg-white p-5">
            <h2 className="text-base font-semibold text-[#18181B]">
              Nhận diện &amp; Giới thiệu Giáo viên
            </h2>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#52525B]">
                Tên lớp / Thương hiệu hiển thị *
              </label>
              <input
                type="text"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                maxLength={120}
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                placeholder="VD: Lớp Toán Cô Mai"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#52525B]">
                Tên giáo viên đứng lớp *
              </label>
              <input
                type="text"
                value={teacherName}
                onChange={(e) => setTeacherName(e.target.value)}
                maxLength={100}
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                placeholder="VD: ThS. Nguyễn Thị Mai"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#52525B]">
                Thông điệp tuyển sinh nổi bật (Banner đầu trang)
              </label>
              <input
                type="text"
                value={enrollmentBanner}
                onChange={(e) => setEnrollmentBanner(e.target.value)}
                maxLength={300}
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                placeholder="VD: Tuyển sinh lớp 9 ôn thi vào 10 & lớp 12 luyện đề THPT 2026"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#52525B]">
                Giới thiệu phương pháp dạy &amp; thành tích giáo viên
              </label>
              <textarea
                rows={4}
                value={teacherBio}
                onChange={(e) => setTeacherBio(e.target.value)}
                maxLength={1500}
                className="w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                placeholder="Chia sẻ kinh nghiệm giảng dạy, định hướng học tập, cam kết đầu ra..."
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium text-[#52525B]">
                Màu chủ đạo thương hiệu
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setPrimaryColor(hex)}
                    className="flex h-9 w-9 items-center justify-center rounded-full border-2 transition"
                    style={{
                      backgroundColor: hex,
                      borderColor:
                        primaryColor.toUpperCase() === hex ? "#18181B" : "transparent",
                    }}
                    aria-label={`Chọn màu ${hex}`}
                  >
                    {primaryColor.toUpperCase() === hex && (
                      <Check className="h-4 w-4 text-white" />
                    )}
                  </button>
                ))}
                <input
                  type="text"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  maxLength={7}
                  className="min-h-[44px] w-28 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 font-mono text-sm text-[#18181B]"
                />
              </div>
            </div>

            {/* Image Uploads */}
            <div className="grid gap-4 pt-2 sm:grid-cols-2">
              <div className="rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3.5">
                <p className="text-xs font-semibold text-[#18181B]">
                  Ảnh chân dung Giáo viên
                </p>
                {teacherAvatarPreview && (
                  <img
                    src={teacherAvatarPreview}
                    alt="Chân dung giáo viên"
                    className="mt-2 h-24 w-24 rounded-xl border border-[#E4E3DD] object-cover"
                  />
                )}
                <label className="mt-3 inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#E4E3DD] bg-white px-3 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]">
                  {uploadingSlot === "avatar" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  Tải ảnh chân dung
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) =>
                      handleImageSlotUpload("avatar", e.target.files?.[0] ?? null)
                    }
                  />
                </label>
              </div>

              <div className="rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3.5">
                <p className="text-xs font-semibold text-[#18181B]">Logo Lớp học</p>
                {logoPreview && (
                  <img
                    src={logoPreview}
                    alt="Logo lớp học"
                    className="mt-2 h-16 w-16 rounded-xl border border-[#E4E3DD] bg-white object-contain p-1"
                  />
                )}
                <label className="mt-3 inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#E4E3DD] bg-white px-3 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]">
                  {uploadingSlot === "logo" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  Tải logo (PNG/WebP)
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) =>
                      handleImageSlotUpload("logo", e.target.files?.[0] ?? null)
                    }
                  />
                </label>
              </div>
            </div>
          </section>

          <section className="space-y-4 rounded-2xl border border-[#E4E3DD] bg-white p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#18181B]">
              <Phone className="h-4 w-4 text-[#1D4ED8]" />
              Liên hệ 1 chạm &amp; Bản đồ Địa chỉ lớp
            </h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#52525B]">
                  Hotline gọi trực tiếp
                </label>
                <input
                  type="tel"
                  value={hotlinePhone}
                  onChange={(e) => setHotlinePhone(e.target.value)}
                  maxLength={20}
                  placeholder="0912345678"
                  className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] tabular-nums focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#52525B]">
                  Số Zalo tư vấn phụ huynh
                </label>
                <input
                  type="tel"
                  value={zaloPhone}
                  onChange={(e) => setZaloPhone(e.target.value)}
                  maxLength={20}
                  placeholder="0912345678"
                  className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] tabular-nums focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#52525B]">
                Link Facebook Fanpage / Trang cá nhân (https://)
              </label>
              <input
                type="url"
                value={facebookUrl}
                onChange={(e) => setFacebookUrl(e.target.value)}
                maxLength={300}
                placeholder="https://www.facebook.com/loptoancomai"
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#52525B]">
                Địa chỉ lớp học trực tiếp (hiển thị trên trang chủ &amp; trang lịch học)
              </label>
              <input
                type="text"
                value={addressText}
                onChange={(e) => setAddressText(e.target.value)}
                maxLength={300}
                placeholder="VD: 277/26 Nguyễn Hoàng, KP. Thiên Bình, P. Tam Phước, TP. Đồng Nai"
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#52525B]">
                Link nhúng Google Maps (hoặc dán nguyên thẻ &lt;iframe&gt; từ Google Maps)
              </label>
              <textarea
                rows={3}
                value={googleMapEmbedUrl}
                onChange={(e) => setGoogleMapEmbedUrl(e.target.value)}
                maxLength={1000}
                placeholder="https://www.google.com/maps/embed?pb=..."
                className="w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3 text-xs text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
              <p className="text-xs text-[#52525B]">
                Chỉ chấp nhận nguồn nhúng chính thức từ google.com/maps/embed để đảm bảo an toàn.
              </p>
            </div>

            <div className="rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3.5">
              <p className="text-xs font-semibold text-[#18181B]">
                Ảnh mã QR Zalo (tùy chọn)
              </p>
              {zaloQrPreview && (
                <img
                  src={zaloQrPreview}
                  alt="Mã QR Zalo"
                  className="mt-2 h-28 w-28 rounded-xl border border-[#E4E3DD] bg-white object-contain p-1"
                />
              )}
              <label className="mt-3 inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#E4E3DD] bg-white px-3 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]">
                {uploadingSlot === "zaloQr" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                Tải mã QR Zalo
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) =>
                    handleImageSlotUpload("zaloQr", e.target.files?.[0] ?? null)
                  }
                />
              </label>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: ENROLLING CLASSES & KPI */}
      {activeTab === "classes" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4 rounded-2xl border border-[#E4E3DD] bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#18181B]">
                  Lớp đang mở tuyển sinh &amp; Bảng lịch học
                </h2>
                <p className="mt-1 text-xs text-[#52525B]">
                  Các lớp đã nhập lịch học sẽ tự hiển thị theo bảng Thời khóa biểu chung. Tích chọn bên dưới để gắn nhãn đang tuyển sinh nổi bật trên Trang chủ.
                </p>
              </div>
              <a
                href="/lich-hoc"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Xem trang /lich-hoc
              </a>
            </div>

            <div className="grid gap-3 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#52525B]">
                  Tiêu đề bảng lịch học
                </label>
                <input
                  type="text"
                  value={scheduleTitle}
                  onChange={(e) => setScheduleTitle(e.target.value)}
                  maxLength={120}
                  placeholder="Lịch học năm học 2026–2027"
                  className="min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-3 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#52525B]">
                  Mô tả ngắn dưới tiêu đề lịch học
                </label>
                <input
                  type="text"
                  value={scheduleSubtitle}
                  onChange={(e) => setScheduleSubtitle(e.target.value)}
                  maxLength={300}
                  placeholder="Mỗi lớp học 2 buổi một tuần, lịch cố định suốt năm học. Giờ trong bảng là giờ bắt đầu buổi học."
                  className="min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-3 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            </div>

            {initialConfig.classGroups.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[#E4E3DD] p-4 text-sm text-[#52525B]">
                Chưa có lớp học nào. Hãy tạo khóa học &amp; lớp học ở mục Khóa học trước.
              </p>
            ) : (
              <div className="space-y-2.5">
                {initialConfig.classGroups.map((group) => {
                  const checked = enrollingIds.has(group.id);
                  return (
                    <label
                      key={group.id}
                      className={`flex min-h-[52px] cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                        checked
                          ? "border-[#1D4ED8] bg-[#EFF6FF]/60"
                          : "border-[#E4E3DD] bg-[#F8F7F4]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setEnrollingIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(group.id);
                            else next.delete(group.id);
                            return next;
                          });
                        }}
                        className="mt-1 h-4 w-4 accent-[#1D4ED8]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#18181B]">
                            {group.name}
                          </span>
                          <span className="rounded-md bg-white px-2 py-0.5 text-xs text-[#52525B] border border-[#E4E3DD]">
                            {group.courseTitle}
                          </span>
                          {!group.coursePublished && (
                            <span className="rounded-md bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#B45309]">
                              Khóa chưa công khai
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-[#52525B]">
                          {group.scheduleText || "Chưa nhập lịch học tuần (chỉnh sửa ở mục Khóa học)"}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </section>

          <section className="space-y-4 rounded-2xl border border-[#E4E3DD] bg-white p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#18181B]">
                  Số liệu nổi bật (KPI)
                </h2>
                <p className="mt-0.5 text-xs text-[#52525B]">
                  Tối đa 6 thẻ thành tích ngắn (VD: 12+ năm kinh nghiệm, 95% đỗ nguyện vọng 1).
                </p>
              </div>
              {kpiItems.length < 6 && (
                <button
                  type="button"
                  onClick={() =>
                    setKpiItems((prev) => [
                      ...prev,
                      { value: "", label: "", sublabel: "" },
                    ])
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Thêm KPI
                </button>
              )}
            </div>

            <div className="space-y-3">
              {kpiItems.map((item, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3 sm:grid-cols-[110px_1fr_auto]"
                >
                  <input
                    type="text"
                    value={item.value}
                    onChange={(e) =>
                      setKpiItems((prev) =>
                        prev.map((k, i) =>
                          i === idx ? { ...k, value: e.target.value } : k
                        )
                      )
                    }
                    placeholder="VD: 12+"
                    maxLength={30}
                    className="min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm font-bold text-[#18181B] tabular-nums"
                  />
                  <input
                    type="text"
                    value={item.label}
                    onChange={(e) =>
                      setKpiItems((prev) =>
                        prev.map((k, i) =>
                          i === idx ? { ...k, label: e.target.value } : k
                        )
                      )
                    }
                    placeholder="VD: Năm kinh nghiệm luyện thi"
                    maxLength={60}
                    className="min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm text-[#18181B]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setKpiItems((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#FECACA] bg-white px-2.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                    aria-label="Xóa KPI"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: HONOR ROLL */}
      {activeTab === "honors" && (
        <div className="space-y-6">
          {/* Privacy & Auto Top N */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="space-y-4 rounded-2xl border border-[#E4E3DD] bg-white p-5">
              <div className="flex items-start gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
                <div className="text-xs leading-relaxed text-[#78350F]">
                  <strong>Quyền riêng tư học sinh vị thành niên:</strong> Mặc định hệ thống
                  luôn che một phần tên học sinh trên trang công khai (VD:{" "}
                  <code>Nguyễn Văn Anh</code> → <code>{maskStudentName("Nguyễn Văn Anh")}</code>
                  ). Chỉ bật hiển thị tên đầy đủ khi đã có sự đồng ý của phụ huynh.
                </div>
              </div>

              <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-[#18181B]">
                    Hiển thị tên đầy đủ trên Bảng vàng
                  </p>
                  <p className="text-xs text-[#52525B]">
                    Tắt = che tên viết tắt (khuyến nghị)
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={honorShowFullName}
                  onChange={(e) => setHonorShowFullName(e.target.checked)}
                  className="h-5 w-5 accent-[#1D4ED8]"
                />
              </label>

              <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-[#18181B]">
                    Cho phép hiển thị ảnh chân dung mục Bảng vàng
                  </p>
                  <p className="text-xs text-[#52525B]">
                    Mặc định tắt để bảo vệ hình ảnh học sinh
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={honorShowAvatar}
                  onChange={(e) => setHonorShowAvatar(e.target.checked)}
                  className="h-5 w-5 accent-[#1D4ED8]"
                />
              </label>
            </section>

            <section className="space-y-4 rounded-2xl border border-[#E4E3DD] bg-white p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[#18181B]">
                  Tự động lấy Top N từ Đề thi
                </h2>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-[#52525B]">Top</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    step={1}
                    value={honorTopN}
                    onChange={(e) =>
                      setHonorTopN(
                        Math.max(1, Math.min(20, Number(e.target.value) || 5))
                      )
                    }
                    className="min-h-[40px] w-16 rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-2 text-center text-sm font-semibold tabular-nums"
                  />
                </div>
              </div>

              <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                {initialConfig.exams.length === 0 ? (
                  <p className="text-xs text-[#52525B]">
                    Chưa có đề thi nào được xuất bản.
                  </p>
                ) : (
                  initialConfig.exams.map((exam) => {
                    const selected = honorRollExamIds.has(exam.id);
                    return (
                      <label
                        key={exam.id}
                        className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 py-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={(e) => {
                            setHonorRollExamIds((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(exam.id);
                              else next.delete(exam.id);
                              return next;
                            });
                          }}
                          className="h-4 w-4 accent-[#1D4ED8]"
                        />
                        <span className="truncate font-medium text-[#18181B]">
                          {exam.title}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          {/* Manual Honor CRUD */}
          <section className="space-y-4 rounded-2xl border border-[#E4E3DD] bg-white p-5">
            <h2 className="text-base font-semibold text-[#18181B]">
              Danh sách Vinh danh thủ công (Đỗ trường chuyên, HSG, tiến bộ...)
            </h2>

            <form
              onSubmit={handleCreateHonor}
              className="grid gap-3 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-4 sm:grid-cols-2 lg:grid-cols-5"
            >
              <input
                type="text"
                value={newHonorName}
                onChange={(e) => setNewHonorName(e.target.value)}
                placeholder="Tên học sinh *"
                className="min-h-[44px] rounded-xl border border-[#E4E3DD] bg-white px-3 text-sm"
              />
              <input
                type="text"
                value={newHonorClass}
                onChange={(e) => setNewHonorClass(e.target.value)}
                placeholder="Lớp (VD: 9A1)"
                className="min-h-[44px] rounded-xl border border-[#E4E3DD] bg-white px-3 text-sm"
              />
              <input
                type="text"
                value={newHonorAchievement}
                onChange={(e) => setNewHonorAchievement(e.target.value)}
                placeholder="Thành tích (VD: Thủ khoa Toán) *"
                className="min-h-[44px] rounded-xl border border-[#E4E3DD] bg-white px-3 text-sm"
              />
              <input
                type="text"
                value={newHonorScore}
                onChange={(e) => setNewHonorScore(e.target.value)}
                placeholder="Điểm (VD: 9.75/10) *"
                className="min-h-[44px] rounded-xl border border-[#E4E3DD] bg-white px-3 text-sm tabular-nums"
              />
              <button
                type="submit"
                disabled={creatingHonor}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {creatingHonor ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Thêm vinh danh
              </button>
            </form>

            {honors.length === 0 ? (
              <p className="text-sm text-[#52525B]">
                Chưa có mục vinh danh thủ công nào.
              </p>
            ) : (
              <div className="divide-y divide-[#E4E3DD] rounded-xl border border-[#E4E3DD]">
                {honors.map((item) => {
                  const isRevealed =
                    item.showFullName !== null
                      ? item.showFullName
                      : honorShowFullName;
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#18181B]">
                            {item.studentName}
                          </span>
                          <span className="rounded-md bg-[#F2F0EA] px-2 py-0.5 text-xs text-[#52525B]">
                            Công khai:{" "}
                            <strong>
                              {isRevealed
                                ? item.studentName
                                : maskStudentName(item.studentName)}
                            </strong>
                          </span>
                          {item.classLabel && (
                            <span className="text-xs text-[#52525B]">
                              · {item.classLabel}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm text-[#52525B]">
                          {item.achievement} —{" "}
                          <span className="font-semibold text-[#047857] tabular-nums">
                            {item.scoreLabel}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleHonorField(item, {
                              isPublished: !item.isPublished,
                            })
                          }
                          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
                            item.isPublished
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                              : "border-[#E4E3DD] bg-[#F8F7F4] text-[#52525B]"
                          }`}
                        >
                          {item.isPublished ? (
                            <>
                              <Eye className="h-3.5 w-3.5" /> Đang hiện
                            </>
                          ) : (
                            <>
                              <EyeOff className="h-3.5 w-3.5" /> Đang ẩn
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleHonorField(item, {
                              showFullName: !isRevealed,
                            })
                          }
                          className="inline-flex min-h-[38px] items-center rounded-lg border border-[#E4E3DD] bg-white px-3 text-xs font-medium text-[#18181B] hover:bg-[#F8F7F4]"
                        >
                          {isRevealed ? "Che tên" : "Hiện tên thật"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteHonor(item.id)}
                          className="inline-flex min-h-[38px] items-center rounded-lg border border-[#FECACA] bg-white px-2.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                          aria-label="Xóa mục vinh danh"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: GALLERY & FREE RESOURCES */}
      {activeTab === "media" && (
        <div className="space-y-6">
          <section className="space-y-4 rounded-2xl border border-[#E4E3DD] bg-white p-5">
            <h2 className="text-base font-semibold text-[#18181B]">
              Thư viện ảnh hoạt động lớp học
            </h2>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                type="text"
                value={galleryCaption}
                onChange={(e) => setGalleryCaption(e.target.value)}
                placeholder="Chú thích ngắn cho ảnh sắp tải lên..."
                maxLength={200}
                className="min-h-[44px] flex-1 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm"
              />
              <label className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF]">
                {uploadingSlot === "gallery" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                Thêm ảnh hoạt động
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) =>
                    handleImageSlotUpload("gallery", e.target.files?.[0] ?? null)
                  }
                />
              </label>
            </div>

            {gallery.length > 0 && (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {gallery.map((item) => (
                  <div
                    key={item.id}
                    className="overflow-hidden rounded-xl border border-[#E4E3DD] bg-[#F8F7F4]"
                  >
                    {item.imageUrl && (
                      <img
                        src={item.imageUrl}
                        alt={item.caption}
                        className="h-40 w-full object-cover"
                      />
                    )}
                    <div className="flex items-center justify-between gap-2 p-3">
                      <span className="truncate text-xs font-medium text-[#18181B]">
                        {item.caption || "Ảnh lớp học"}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setGallery((prev) => prev.filter((g) => g.id !== item.id))
                        }
                        className="rounded-lg border border-[#FECACA] bg-white p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                        aria-label="Xóa ảnh"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4 rounded-2xl border border-[#E4E3DD] bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-semibold text-[#18181B]">
                <BookOpen className="h-4 w-4 text-[#1D4ED8]" />
                Tài liệu miễn phí theo khối lớp (https://)
              </h2>
              {freeResources.length < 30 && (
                <button
                  type="button"
                  onClick={() =>
                    setFreeResources((prev) => [
                      ...prev,
                      {
                        id: `res-${Date.now()}`,
                        gradeLevel: "Lớp 9",
                        title: "",
                        url: "https://",
                        description: "",
                      },
                    ])
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Thêm tài liệu
                </button>
              )}
            </div>

            <div className="space-y-3">
              {freeResources.map((res, idx) => (
                <div
                  key={res.id}
                  className="grid gap-2.5 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3.5 sm:grid-cols-[120px_1fr_1fr_auto]"
                >
                  <input
                    type="text"
                    value={res.gradeLevel}
                    onChange={(e) =>
                      setFreeResources((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, gradeLevel: e.target.value } : r
                        )
                      )
                    }
                    placeholder="Khối (VD: Lớp 9)"
                    className="min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm"
                  />
                  <input
                    type="text"
                    value={res.title}
                    onChange={(e) =>
                      setFreeResources((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, title: e.target.value } : r
                        )
                      )
                    }
                    placeholder="Tên tài liệu (VD: Bộ 20 đề vào 10)"
                    className="min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm"
                  />
                  <input
                    type="url"
                    value={res.url}
                    onChange={(e) =>
                      setFreeResources((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, url: e.target.value } : r
                        )
                      )
                    }
                    placeholder="https://drive.google.com/..."
                    className="min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setFreeResources((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#FECACA] bg-white px-2.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                    aria-label="Xóa tài liệu"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
