"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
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
  X,
} from "lucide-react";
import {
  getHexContrastRatio,
  maskStudentName,
  MIN_PRIMARY_COLOR_CONTRAST_RATIO,
} from "@/modules/branding/sanitize";

function validateClientHttpsUrl(
  raw: string,
  fieldLabel: string
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return `${fieldLabel} không phải đường dẫn hợp lệ (cần dạng https://...).`;
  }
  if (parsed.protocol !== "https:") {
    return `${fieldLabel} phải sử dụng giao thức https:// an toàn.`;
  }
  if (!parsed.hostname) {
    return `${fieldLabel} không hợp lệ.`;
  }
  return null;
}

function validateClientGoogleMapUrl(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate) return null;
  if (candidate.toLowerCase().includes("<iframe")) {
    const srcMatch = /src\s*=\s*["']([^"']+)["']/i.exec(candidate);
    if (!srcMatch?.[1]) {
      return "Không tìm thấy đường dẫn src hợp lệ trong mã nhúng Google Maps.";
    }
    candidate = srcMatch[1].trim();
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return "Đường dẫn nhúng Google Maps không hợp lệ.";
  }
  const host = parsed.hostname.toLowerCase();
  const allowedHosts = new Set([
    "www.google.com",
    "maps.google.com",
    "google.com",
  ]);
  const isEmbedPath =
    parsed.pathname.startsWith("/maps/embed") ||
    (parsed.pathname.startsWith("/maps") &&
      parsed.searchParams.get("output") === "embed");
  if (
    parsed.protocol !== "https:" ||
    !allowedHosts.has(host) ||
    !isEmbedPath
  ) {
    return "Chỉ chấp nhận đường dẫn nhúng chính thức từ Google Maps (https://www.google.com/maps/embed...).";
  }
  return null;
}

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
  const [classGroups, setClassGroups] = useState(initialConfig.classGroups);
  const [honors, setHonors] = useState<HonorEntryDto[]>(initialConfig.honors);

  // Manual Honor creation form & delete confirmation (#37)
  const [newHonorName, setNewHonorName] = useState("");
  const [newHonorClass, setNewHonorClass] = useState("");
  const [newHonorAchievement, setNewHonorAchievement] = useState("");
  const [newHonorScore, setNewHonorScore] = useState("");
  const [creatingHonor, setCreatingHonor] = useState(false);
  const [confirmDeleteHonor, setConfirmDeleteHonor] =
    useState<HonorEntryDto | null>(null);
  const [deletingHonor, setDeletingHonor] = useState(false);
  const [busyHonorId, setBusyHonorId] = useState<string | null>(null);
  const [honorAvatarPreviews, setHonorAvatarPreviews] = useState<
    Record<string, string>
  >({});

  // Gallery upload caption
  const [galleryCaption, setGalleryCaption] = useState("");
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);

  const publishedExamIds = useMemo(
    () => new Set(initialConfig.exams.map((e) => e.id)),
    [initialConfig.exams]
  );
  const staleHonorExamIds = useMemo(
    () => Array.from(honorRollExamIds).filter((id) => !publishedExamIds.has(id)),
    [honorRollExamIds, publishedExamIds]
  );
  const primaryColorContrastOk = useMemo(() => {
    if (!/^#[0-9A-Fa-f]{6}$/.test(primaryColor.trim())) return true;
    try {
      return (
        getHexContrastRatio(primaryColor.trim(), "#ffffff") >=
        MIN_PRIMARY_COLOR_CONTRAST_RATIO
      );
    } catch {
      return false;
    }
  }, [primaryColor]);

  // Blob URL & unsaved R2 key tracking (#39)
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const savedKeysRef = useRef<Set<string>>(
    new Set(
      [
        initialConfig.setting.logoKey,
        initialConfig.setting.teacherAvatarKey,
        initialConfig.setting.zaloQrKey,
        ...initialConfig.setting.activityGallery.map((g) => g.imageKey),
      ].filter((k): k is string => Boolean(k))
    )
  );
  const unsavedUploadedKeysRef = useRef<Set<string>>(new Set());

  // Save & dirty state
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  function buildSnapshot(input: {
    brandName: string;
    teacherName: string;
    teacherBio: string;
    primaryColor: string;
    enrollmentBanner: string;
    hotlinePhone: string;
    zaloPhone: string;
    facebookUrl: string;
    addressText: string;
    googleMapEmbedUrl: string;
    scheduleTitle: string;
    scheduleSubtitle: string;
    logoKey: string | null;
    teacherAvatarKey: string | null;
    zaloQrKey: string | null;
    kpiItems: BrandKpiItemDto[];
    enrollingIds: Set<string>;
    gallery: ActivityGalleryItemDto[];
    freeResources: FreeResourceItemDto[];
    honorRollExamIds: Set<string>;
    honorTopN: number;
    honorShowFullName: boolean;
    honorShowAvatar: boolean;
  }): string {
    return JSON.stringify({
      brandName: input.brandName,
      teacherName: input.teacherName,
      teacherBio: input.teacherBio,
      primaryColor: input.primaryColor,
      enrollmentBanner: input.enrollmentBanner,
      hotlinePhone: input.hotlinePhone,
      zaloPhone: input.zaloPhone,
      facebookUrl: input.facebookUrl,
      addressText: input.addressText,
      googleMapEmbedUrl: input.googleMapEmbedUrl,
      scheduleTitle: input.scheduleTitle,
      scheduleSubtitle: input.scheduleSubtitle,
      logoKey: input.logoKey,
      teacherAvatarKey: input.teacherAvatarKey,
      zaloQrKey: input.zaloQrKey,
      kpiItems: input.kpiItems.map((k) => ({
        label: k.label,
        value: k.value,
        sublabel: k.sublabel ?? "",
      })),
      enrollingIds: Array.from(input.enrollingIds).sort(),
      gallery: input.gallery.map((g) => ({
        id: g.id,
        imageKey: g.imageKey,
        caption: g.caption,
      })),
      freeResources: input.freeResources.map((r) => ({
        id: r.id,
        gradeLevel: r.gradeLevel,
        title: r.title,
        url: r.url,
        description: r.description ?? "",
      })),
      honorRollExamIds: Array.from(input.honorRollExamIds).sort(),
      honorTopN: input.honorTopN,
      honorShowFullName: input.honorShowFullName,
      honorShowAvatar: input.honorShowAvatar,
    });
  }

  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    buildSnapshot({
      brandName: initialConfig.setting.brandName,
      teacherName: initialConfig.setting.teacherName,
      teacherBio: initialConfig.setting.teacherBio,
      primaryColor: initialConfig.setting.primaryColor,
      enrollmentBanner: initialConfig.setting.enrollmentBanner,
      hotlinePhone: initialConfig.setting.hotlinePhone,
      zaloPhone: initialConfig.setting.zaloPhone,
      facebookUrl: initialConfig.setting.facebookUrl,
      addressText: initialConfig.setting.addressText,
      googleMapEmbedUrl: initialConfig.setting.googleMapEmbedUrl,
      scheduleTitle: initialConfig.setting.scheduleTitle,
      scheduleSubtitle: initialConfig.setting.scheduleSubtitle,
      logoKey: initialConfig.setting.logoKey,
      teacherAvatarKey: initialConfig.setting.teacherAvatarKey,
      zaloQrKey: initialConfig.setting.zaloQrKey,
      kpiItems: initialConfig.setting.kpiItems,
      enrollingIds: new Set(
        initialConfig.classGroups.filter((g) => g.isEnrolling).map((g) => g.id)
      ),
      gallery: initialConfig.setting.activityGallery,
      freeResources: initialConfig.setting.freeResources,
      honorRollExamIds: new Set(initialConfig.setting.honorRollConfig.examIds),
      honorTopN: initialConfig.setting.honorRollConfig.topN,
      honorShowFullName: initialConfig.setting.honorShowFullName,
      honorShowAvatar: initialConfig.setting.honorShowAvatar,
    })
  );

  const currentSnapshot = useMemo(
    () =>
      buildSnapshot({
        brandName,
        teacherName,
        teacherBio,
        primaryColor,
        enrollmentBanner,
        hotlinePhone,
        zaloPhone,
        facebookUrl,
        addressText,
        googleMapEmbedUrl,
        scheduleTitle,
        scheduleSubtitle,
        logoKey,
        teacherAvatarKey,
        zaloQrKey,
        kpiItems,
        enrollingIds,
        gallery,
        freeResources,
        honorRollExamIds,
        honorTopN,
        honorShowFullName,
        honorShowAvatar,
      }),
    [
      brandName,
      teacherName,
      teacherBio,
      primaryColor,
      enrollmentBanner,
      hotlinePhone,
      zaloPhone,
      facebookUrl,
      addressText,
      googleMapEmbedUrl,
      scheduleTitle,
      scheduleSubtitle,
      logoKey,
      teacherAvatarKey,
      zaloQrKey,
      kpiItems,
      enrollingIds,
      gallery,
      freeResources,
      honorRollExamIds,
      honorTopN,
      honorShowFullName,
      honorShowAvatar,
    ]
  );

  const isDirty = currentSnapshot !== savedSnapshot;

  function revokeBlobUrl(url: string | null | undefined) {
    if (!url || !url.startsWith("blob:")) return;
    if (blobUrlsRef.current.has(url)) {
      blobUrlsRef.current.delete(url);
    }
    URL.revokeObjectURL(url);
  }

  const cleanupUnsavedKeyBestEffort = useCallback(
    (key: string | null | undefined) => {
      if (!key) return;
      if (
        !unsavedUploadedKeysRef.current.has(key) ||
        savedKeysRef.current.has(key)
      ) {
        return;
      }
      unsavedUploadedKeysRef.current.delete(key);
      void fetch("/api/admin/branding/assets", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
        keepalive: true,
      }).catch(() => undefined);
    },
    []
  );

  const cleanupAllUnsavedKeys = useCallback(() => {
    if (savingRef.current) return;
    const pendingKeys = Array.from(unsavedUploadedKeysRef.current);
    for (const key of pendingKeys) {
      cleanupUnsavedKeyBestEffort(key);
    }
  }, [cleanupUnsavedKeyBestEffort]);

  useEffect(() => {
    const tracked = blobUrlsRef.current;
    const handlePageHide = () => {
      cleanupAllUnsavedKeys();
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      cleanupAllUnsavedKeys();
      for (const blobUrl of tracked) {
        URL.revokeObjectURL(blobUrl);
      }
      tracked.clear();
    };
  }, [cleanupAllUnsavedKeys]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (!confirmDeleteHonor) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deletingHonor) {
        setConfirmDeleteHonor(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDeleteHonor, deletingHonor]);

  function hydrateFromConfig(cfg: TeacherBrandingConfigDto) {
    revokeBlobUrl(logoPreview);
    revokeBlobUrl(teacherAvatarPreview);
    revokeBlobUrl(zaloQrPreview);
    for (const item of gallery) {
      revokeBlobUrl(item.imageUrl);
    }
    for (const url of Object.values(honorAvatarPreviews)) {
      revokeBlobUrl(url);
    }
    setHonorAvatarPreviews({});

    const nextEnrolling = new Set(
      cfg.classGroups.filter((g) => g.isEnrolling).map((g) => g.id)
    );
    const nextExamIds = new Set(cfg.setting.honorRollConfig.examIds);

    setBrandName(cfg.setting.brandName);
    setTeacherName(cfg.setting.teacherName);
    setTeacherBio(cfg.setting.teacherBio);
    setPrimaryColor(cfg.setting.primaryColor);
    setEnrollmentBanner(cfg.setting.enrollmentBanner);
    setHotlinePhone(cfg.setting.hotlinePhone);
    setZaloPhone(cfg.setting.zaloPhone);
    setFacebookUrl(cfg.setting.facebookUrl);
    setAddressText(cfg.setting.addressText);
    setGoogleMapEmbedUrl(cfg.setting.googleMapEmbedUrl);
    setScheduleTitle(cfg.setting.scheduleTitle);
    setScheduleSubtitle(cfg.setting.scheduleSubtitle);
    setLogoKey(cfg.setting.logoKey);
    setLogoPreview(cfg.setting.logoUrl);
    setTeacherAvatarKey(cfg.setting.teacherAvatarKey);
    setTeacherAvatarPreview(cfg.setting.teacherAvatarUrl);
    setZaloQrKey(cfg.setting.zaloQrKey);
    setZaloQrPreview(cfg.setting.zaloQrUrl);
    setKpiItems(cfg.setting.kpiItems);
    setEnrollingIds(nextEnrolling);
    setGallery(cfg.setting.activityGallery);
    setFreeResources(cfg.setting.freeResources);
    setHonorRollExamIds(nextExamIds);
    setHonorTopN(cfg.setting.honorRollConfig.topN);
    setHonorShowFullName(cfg.setting.honorShowFullName);
    setHonorShowAvatar(cfg.setting.honorShowAvatar);
    setClassGroups(cfg.classGroups);
    setHonors(cfg.honors);

    savedKeysRef.current = new Set(
      [
        cfg.setting.logoKey,
        cfg.setting.teacherAvatarKey,
        cfg.setting.zaloQrKey,
        ...cfg.setting.activityGallery.map((g) => g.imageKey),
        ...cfg.honors.map((h) => h.avatarKey),
      ].filter((k): k is string => Boolean(k))
    );
    unsavedUploadedKeysRef.current.clear();

    setSavedSnapshot(
      buildSnapshot({
        brandName: cfg.setting.brandName,
        teacherName: cfg.setting.teacherName,
        teacherBio: cfg.setting.teacherBio,
        primaryColor: cfg.setting.primaryColor,
        enrollmentBanner: cfg.setting.enrollmentBanner,
        hotlinePhone: cfg.setting.hotlinePhone,
        zaloPhone: cfg.setting.zaloPhone,
        facebookUrl: cfg.setting.facebookUrl,
        addressText: cfg.setting.addressText,
        googleMapEmbedUrl: cfg.setting.googleMapEmbedUrl,
        scheduleTitle: cfg.setting.scheduleTitle,
        scheduleSubtitle: cfg.setting.scheduleSubtitle,
        logoKey: cfg.setting.logoKey,
        teacherAvatarKey: cfg.setting.teacherAvatarKey,
        zaloQrKey: cfg.setting.zaloQrKey,
        kpiItems: cfg.setting.kpiItems,
        enrollingIds: nextEnrolling,
        gallery: cfg.setting.activityGallery,
        freeResources: cfg.setting.freeResources,
        honorRollExamIds: nextExamIds,
        honorTopN: cfg.setting.honorRollConfig.topN,
        honorShowFullName: cfg.setting.honorShowFullName,
        honorShowAvatar: cfg.setting.honorShowAvatar,
      })
    );
  }

  async function handleSaveSettings() {
    if (savingRef.current) return;

    if (brandName.trim().length < 2) {
      setFeedback({
        type: "error",
        message: "Tên lớp / Thương hiệu hiển thị phải có ít nhất 2 ký tự.",
      });
      return;
    }
    if (teacherName.trim().length < 2) {
      setFeedback({
        type: "error",
        message: "Tên giáo viên đứng lớp phải có ít nhất 2 ký tự.",
      });
      return;
    }
    if (!/^#[0-9A-Fa-f]{6}$/.test(primaryColor.trim())) {
      setFeedback({
        type: "error",
        message: "Màu thương hiệu phải có dạng mã Hex hợp lệ (VD: #1D4ED8).",
      });
      return;
    }
    if (!primaryColorContrastOk) {
      setFeedback({
        type: "error",
        message:
          "Màu thương hiệu quá sáng, không đủ độ tương phản tối thiểu (4.5:1) với chữ trắng.",
      });
      return;
    }
    const fbError = validateClientHttpsUrl(facebookUrl, "Link Facebook");
    if (fbError) {
      setFeedback({ type: "error", message: fbError });
      return;
    }
    const mapError = validateClientGoogleMapUrl(googleMapEmbedUrl);
    if (mapError) {
      setFeedback({ type: "error", message: mapError });
      return;
    }

    const sanitizedKpis: BrandKpiItemDto[] = [];
    for (const k of kpiItems) {
      const val = k.value.trim();
      const lbl = k.label.trim();
      if (!val && !lbl) continue;
      if (!val || !lbl) {
        setFeedback({
          type: "error",
          message:
            "Mỗi thẻ KPI cần nhập đầy đủ cả Số liệu và Mô tả (hoặc xóa dòng trống).",
        });
        return;
      }
      sanitizedKpis.push({
        label: lbl,
        value: val,
        sublabel: k.sublabel?.trim() || null,
      });
    }

    const sanitizedResources: FreeResourceItemDto[] = [];
    for (const r of freeResources) {
      const titleTrim = r.title.trim();
      const urlTrim = r.url.trim();
      if (!titleTrim && (!urlTrim || urlTrim === "https://")) {
        continue;
      }
      if (!titleTrim) {
        setFeedback({
          type: "error",
          message:
            "Vui lòng nhập Tên tài liệu miễn phí cho dòng có đường dẫn.",
        });
        return;
      }
      if (!urlTrim) {
        setFeedback({
          type: "error",
          message: `Đường dẫn https:// cho tài liệu "${titleTrim}" không được để trống.`,
        });
        return;
      }
      const resUrlErr = validateClientHttpsUrl(
        urlTrim,
        `Đường dẫn tài liệu "${titleTrim}"`
      );
      if (resUrlErr) {
        setFeedback({ type: "error", message: resUrlErr });
        return;
      }
      sanitizedResources.push({
        id: r.id,
        gradeLevel: r.gradeLevel.trim() || "Chung",
        title: titleTrim,
        url: urlTrim,
        description: r.description?.trim() || null,
      });
    }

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
          kpiItems: sanitizedKpis,
          activityGallery: gallery.map((item) => ({
            id: item.id,
            imageKey: item.imageKey,
            caption: item.caption,
            publishedAt: item.publishedAt,
          })),
          freeResources: sanitizedResources,
          honorRollConfig: {
            examIds: Array.from(honorRollExamIds).filter((id) =>
              publishedExamIds.has(id)
            ),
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

      hydrateFromConfig(body);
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
      blobUrlsRef.current.add(previewUrl);
      unsavedUploadedKeysRef.current.add(key);

      if (slot === "logo") {
        cleanupUnsavedKeyBestEffort(logoKey);
        revokeBlobUrl(logoPreview);
        setLogoKey(key);
        setLogoPreview(previewUrl);
      } else if (slot === "avatar") {
        cleanupUnsavedKeyBestEffort(teacherAvatarKey);
        revokeBlobUrl(teacherAvatarPreview);
        setTeacherAvatarKey(key);
        setTeacherAvatarPreview(previewUrl);
      } else if (slot === "zaloQr") {
        cleanupUnsavedKeyBestEffort(zaloQrKey);
        revokeBlobUrl(zaloQrPreview);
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

  function handleClearImageSlot(slot: "logo" | "avatar" | "zaloQr") {
    if (slot === "logo") {
      cleanupUnsavedKeyBestEffort(logoKey);
      revokeBlobUrl(logoPreview);
      setLogoKey(null);
      setLogoPreview(null);
    } else if (slot === "avatar") {
      cleanupUnsavedKeyBestEffort(teacherAvatarKey);
      revokeBlobUrl(teacherAvatarPreview);
      setTeacherAvatarKey(null);
      setTeacherAvatarPreview(null);
    } else if (slot === "zaloQr") {
      cleanupUnsavedKeyBestEffort(zaloQrKey);
      revokeBlobUrl(zaloQrPreview);
      setZaloQrKey(null);
      setZaloQrPreview(null);
    }
  }

  function handleRemoveGalleryItem(item: ActivityGalleryItemDto) {
    cleanupUnsavedKeyBestEffort(item.imageKey);
    revokeBlobUrl(item.imageUrl);
    setGallery((prev) => prev.filter((g) => g.id !== item.id));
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
    if (busyHonorId !== null) return;
    setBusyHonorId(honor.id);
    setFeedback(null);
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
    } finally {
      setBusyHonorId(null);
    }
  }

  async function handleHonorAvatarUpload(honor: HonorEntryDto, file: File | null) {
    if (!file || busyHonorId !== null) return;
    setBusyHonorId(honor.id);
    setFeedback(null);
    let uploadedKey: string | null = null;
    let uploadedPreview: string | null = null;
    try {
      const { key, previewUrl } = await uploadBrandImage(file);
      uploadedKey = key;
      uploadedPreview = previewUrl;
      blobUrlsRef.current.add(previewUrl);
      unsavedUploadedKeysRef.current.add(key);

      const res = await fetch(`/api/admin/branding/honors/${honor.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatarKey: key }),
      });
      const body = (await res.json()) as { honor?: HonorEntryDto; error?: string };
      if (!res.ok || !body.honor) {
        throw new Error(body.error ?? "Không thể cập nhật ảnh đại diện.");
      }

      unsavedUploadedKeysRef.current.delete(key);
      savedKeysRef.current.add(key);
      if (honorAvatarPreviews[honor.id]) {
        revokeBlobUrl(honorAvatarPreviews[honor.id]);
      }
      setHonorAvatarPreviews((prev) => ({ ...prev, [honor.id]: previewUrl }));
      setHonors((prev) =>
        prev.map((item) => (item.id === honor.id ? body.honor! : item))
      );
      setFeedback({
        type: "success",
        message: `Đã cập nhật ảnh đại diện cho ${honor.studentName}.`,
      });
    } catch (err) {
      if (uploadedKey) cleanupUnsavedKeyBestEffort(uploadedKey);
      if (uploadedPreview) revokeBlobUrl(uploadedPreview);
      setFeedback({
        type: "error",
        message:
          err instanceof Error ? err.message : "Tải ảnh đại diện thất bại.",
      });
    } finally {
      setBusyHonorId(null);
    }
  }

  async function handleHonorAvatarRemove(honor: HonorEntryDto) {
    if (busyHonorId !== null) return;
    setBusyHonorId(honor.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/branding/honors/${honor.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatarKey: null }),
      });
      const body = (await res.json()) as { honor?: HonorEntryDto; error?: string };
      if (!res.ok || !body.honor) {
        throw new Error(body.error ?? "Không thể gỡ ảnh đại diện.");
      }
      if (honorAvatarPreviews[honor.id]) {
        revokeBlobUrl(honorAvatarPreviews[honor.id]);
        setHonorAvatarPreviews((prev) => {
          const next = { ...prev };
          delete next[honor.id];
          return next;
        });
      }
      setHonors((prev) =>
        prev.map((item) => (item.id === honor.id ? body.honor! : item))
      );
      setFeedback({
        type: "success",
        message: `Đã gỡ ảnh đại diện của ${honor.studentName}.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Gỡ ảnh thất bại.",
      });
    } finally {
      setBusyHonorId(null);
    }
  }

  async function handleDeleteHonor(honorId: string) {
    setDeletingHonor(true);
    try {
      const res = await fetch(`/api/admin/branding/honors/${honorId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        throw new Error(body.error ?? "Không thể xóa mục vinh danh.");
      }
      setHonors((prev) => prev.filter((item) => item.id !== honorId));
      setConfirmDeleteHonor(null);
      setFeedback({
        type: "success",
        message: "Đã xóa mục vinh danh khỏi Bảng vàng.",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Xóa thất bại.",
      });
      setConfirmDeleteHonor(null);
    } finally {
      setDeletingHonor(false);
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
          {isDirty && (
            <span className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1 text-xs font-medium text-[#B45309]">
              Chưa lưu thay đổi
            </span>
          )}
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
          role={feedback.type === "error" ? "alert" : "status"}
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
              <label
                htmlFor="branding-brand-name"
                className="text-xs font-medium text-[#52525B]"
              >
                Tên lớp / Thương hiệu hiển thị *
              </label>
              <input
                id="branding-brand-name"
                type="text"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                maxLength={120}
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                placeholder="VD: Lớp Toán Cô Mai"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="branding-teacher-name"
                className="text-xs font-medium text-[#52525B]"
              >
                Tên giáo viên đứng lớp *
              </label>
              <input
                id="branding-teacher-name"
                type="text"
                value={teacherName}
                onChange={(e) => setTeacherName(e.target.value)}
                maxLength={100}
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                placeholder="VD: ThS. Nguyễn Thị Mai"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="branding-enrollment-banner"
                className="text-xs font-medium text-[#52525B]"
              >
                Thông điệp tuyển sinh nổi bật (Banner đầu trang)
              </label>
              <input
                id="branding-enrollment-banner"
                type="text"
                value={enrollmentBanner}
                onChange={(e) => setEnrollmentBanner(e.target.value)}
                maxLength={300}
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                placeholder="VD: Tuyển sinh lớp 9 ôn thi vào 10 & lớp 12 luyện đề THPT 2026"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="branding-teacher-bio"
                className="text-xs font-medium text-[#52525B]"
              >
                Giới thiệu phương pháp dạy &amp; thành tích giáo viên
              </label>
              <textarea
                id="branding-teacher-bio"
                rows={4}
                value={teacherBio}
                onChange={(e) => setTeacherBio(e.target.value)}
                maxLength={1500}
                className="w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                placeholder="Chia sẻ kinh nghiệm giảng dạy, định hướng học tập, cam kết đầu ra..."
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="branding-primary-color"
                className="text-xs font-medium text-[#52525B]"
              >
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
                  id="branding-primary-color"
                  type="text"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  maxLength={7}
                  placeholder="#1D4ED8"
                  aria-label="Mã màu chủ đạo thương hiệu (Hex)"
                  className="min-h-[44px] w-28 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 font-mono text-sm text-[#18181B]"
                />
              </div>
              {!primaryColorContrastOk && (
                <p className="text-xs font-medium text-[#B45309]">
                  Màu này quá sáng so với chữ trắng (tối thiểu 4.5:1). Vui lòng chọn màu đậm hơn.
                </p>
              )}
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
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#E4E3DD] bg-white px-3 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]">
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
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        e.currentTarget.value = "";
                        void handleImageSlotUpload("avatar", file);
                      }}
                    />
                  </label>
                  {(teacherAvatarKey || teacherAvatarPreview) && (
                    <button
                      type="button"
                      onClick={() => handleClearImageSlot("avatar")}
                      className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-2.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                    >
                      <X className="h-3.5 w-3.5" />
                      Gỡ ảnh
                    </button>
                  )}
                </div>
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
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#E4E3DD] bg-white px-3 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]">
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
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        e.currentTarget.value = "";
                        void handleImageSlotUpload("logo", file);
                      }}
                    />
                  </label>
                  {(logoKey || logoPreview) && (
                    <button
                      type="button"
                      onClick={() => handleClearImageSlot("logo")}
                      className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-2.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                    >
                      <X className="h-3.5 w-3.5" />
                      Gỡ ảnh
                    </button>
                  )}
                </div>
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
                <label
                  htmlFor="branding-hotline-phone"
                  className="text-xs font-medium text-[#52525B]"
                >
                  Hotline gọi trực tiếp
                </label>
                <input
                  id="branding-hotline-phone"
                  type="tel"
                  value={hotlinePhone}
                  onChange={(e) => setHotlinePhone(e.target.value)}
                  maxLength={20}
                  placeholder="0912345678"
                  className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] tabular-nums focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="branding-zalo-phone"
                  className="text-xs font-medium text-[#52525B]"
                >
                  Số Zalo tư vấn phụ huynh
                </label>
                <input
                  id="branding-zalo-phone"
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
              <label
                htmlFor="branding-facebook-url"
                className="text-xs font-medium text-[#52525B]"
              >
                Link Facebook Fanpage / Trang cá nhân (https://)
              </label>
              <input
                id="branding-facebook-url"
                type="url"
                value={facebookUrl}
                onChange={(e) => setFacebookUrl(e.target.value)}
                maxLength={300}
                placeholder="https://www.facebook.com/loptoancomai"
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="branding-address-text"
                className="text-xs font-medium text-[#52525B]"
              >
                Địa chỉ lớp học trực tiếp (hiển thị trên trang chủ &amp; trang lịch học)
              </label>
              <input
                id="branding-address-text"
                type="text"
                value={addressText}
                onChange={(e) => setAddressText(e.target.value)}
                maxLength={300}
                placeholder="VD: 277/26 Nguyễn Hoàng, KP. Thiên Bình, P. Tam Phước, TP. Đồng Nai"
                className="min-h-[44px] w-full rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="branding-google-map-embed-url"
                className="text-xs font-medium text-[#52525B]"
              >
                Link nhúng Google Maps (hoặc dán nguyên thẻ &lt;iframe&gt; từ Google Maps)
              </label>
              <textarea
                id="branding-google-map-embed-url"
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
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <label className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#E4E3DD] bg-white px-3 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA]">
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
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      e.currentTarget.value = "";
                      void handleImageSlotUpload("zaloQr", file);
                    }}
                  />
                </label>
                {(zaloQrKey || zaloQrPreview) && (
                  <button
                    type="button"
                    onClick={() => handleClearImageSlot("zaloQr")}
                    className="inline-flex min-h-[44px] sm:min-h-[40px] cursor-pointer items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-2.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                  >
                    <X className="h-3.5 w-3.5" />
                    Gỡ ảnh
                  </button>
                )}
              </div>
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
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF] sm:min-h-[36px]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Xem trang /lich-hoc
              </a>
            </div>

            <div className="grid gap-3 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="branding-schedule-title"
                  className="text-xs font-medium text-[#52525B]"
                >
                  Tiêu đề bảng lịch học
                </label>
                <input
                  id="branding-schedule-title"
                  type="text"
                  value={scheduleTitle}
                  onChange={(e) => setScheduleTitle(e.target.value)}
                  maxLength={120}
                  placeholder="Lịch học năm học 2026–2027"
                  className="min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-3 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="branding-schedule-subtitle"
                  className="text-xs font-medium text-[#52525B]"
                >
                  Mô tả ngắn dưới tiêu đề lịch học
                </label>
                <input
                  id="branding-schedule-subtitle"
                  type="text"
                  value={scheduleSubtitle}
                  onChange={(e) => setScheduleSubtitle(e.target.value)}
                  maxLength={300}
                  placeholder="Mỗi lớp học 2 buổi một tuần, lịch cố định suốt năm học. Giờ trong bảng là giờ bắt đầu buổi học."
                  className="min-h-[44px] sm:min-h-[40px] w-full rounded-lg border border-[#E4E3DD] bg-white px-3 text-sm text-[#18181B] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            </div>

            {classGroups.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[#E4E3DD] p-4 text-sm text-[#52525B]">
                Chưa có lớp học nào. Hãy tạo khóa học &amp; lớp học ở mục Khóa học trước.
              </p>
            ) : (
              <div className="space-y-2.5">
                {classGroups.map((group) => {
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
                  className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA]"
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
                    aria-label={`Giá trị KPI thứ ${idx + 1}`}
                    maxLength={30}
                    className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm font-bold text-[#18181B] tabular-nums"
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
                    aria-label={`Mô tả KPI thứ ${idx + 1}`}
                    maxLength={60}
                    className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm text-[#18181B]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setKpiItems((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center rounded-lg border border-[#FECACA] bg-white px-2.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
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
                    Hiển thị ảnh đại diện trên Bảng vàng
                  </p>
                  <p className="text-xs text-[#52525B]">
                    Bật để hiển thị ảnh chân dung học sinh (nếu có) thay cho huy hiệu điểm số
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
                  <label
                    htmlFor="branding-honor-top-n"
                    className="text-xs font-medium text-[#52525B]"
                  >
                    Top
                  </label>
                  <input
                    id="branding-honor-top-n"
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
                    aria-label="Số học sinh Top N trên Bảng vàng"
                    className="min-h-[44px] sm:min-h-[40px] w-16 rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-2 text-center text-sm font-semibold tabular-nums"
                  />
                </div>
              </div>

              {staleHonorExamIds.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs text-[#92400E]">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Có {staleHonorExamIds.length} đề thi đã chọn trước đây
                      hiện chưa xuất bản nên sẽ không hiển thị trên Bảng vàng.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setHonorRollExamIds((prev) => {
                        const next = new Set<string>();
                        for (const id of prev) {
                          if (publishedExamIds.has(id)) next.add(id);
                        }
                        return next;
                      })
                    }
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-[#F59E0B]/40 bg-white px-2.5 text-xs font-semibold text-[#92400E] hover:bg-[#FEF3C7] sm:min-h-[36px]"
                  >
                    Gỡ đề chưa xuất bản ({staleHonorExamIds.length})
                  </button>
                </div>
              )}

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
                aria-label="Tên học sinh vinh danh"
                className="min-h-[44px] rounded-xl border border-[#E4E3DD] bg-white px-3 text-sm"
              />
              <input
                type="text"
                value={newHonorClass}
                onChange={(e) => setNewHonorClass(e.target.value)}
                placeholder="Lớp (VD: 9A1)"
                aria-label="Lớp học sinh vinh danh"
                className="min-h-[44px] rounded-xl border border-[#E4E3DD] bg-white px-3 text-sm"
              />
              <input
                type="text"
                value={newHonorAchievement}
                onChange={(e) => setNewHonorAchievement(e.target.value)}
                placeholder="Thành tích (VD: Thủ khoa Toán) *"
                aria-label="Thành tích vinh danh"
                className="min-h-[44px] rounded-xl border border-[#E4E3DD] bg-white px-3 text-sm"
              />
              <input
                type="text"
                value={newHonorScore}
                onChange={(e) => setNewHonorScore(e.target.value)}
                placeholder="Điểm (VD: 9.75/10) *"
                aria-label="Điểm số vinh danh"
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
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {honorAvatarPreviews[item.id] && (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={honorAvatarPreviews[item.id]}
                              alt={`Ảnh ${item.studentName}`}
                              className="h-8 w-8 rounded-full border border-[#E4E3DD] object-cover"
                            />
                          )}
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
                          {item.avatarKey && (
                            <span className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-medium text-[#1D4ED8]">
                              Có ảnh đại diện
                            </span>
                          )}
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
                        <label
                          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 text-xs font-medium text-[#18181B] sm:min-h-[38px] ${
                            busyHonorId === item.id
                              ? "cursor-not-allowed opacity-60"
                              : "cursor-pointer hover:bg-[#F8F7F4]"
                          }`}
                        >
                          {busyHonorId === item.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Upload className="h-3.5 w-3.5" />
                          )}
                          <span>{item.avatarKey ? "Đổi ảnh" : "Tải ảnh"}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={busyHonorId === item.id}
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0] ?? null;
                              e.currentTarget.value = "";
                              void handleHonorAvatarUpload(item, file);
                            }}
                          />
                        </label>
                        {item.avatarKey && (
                          <button
                            type="button"
                            disabled={busyHonorId === item.id}
                            onClick={() => void handleHonorAvatarRemove(item)}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-2.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-60 sm:min-h-[38px]"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>Gỡ ảnh</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyHonorId === item.id}
                          onClick={() =>
                            handleToggleHonorField(item, {
                              isPublished: !item.isPublished,
                            })
                          }
                          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-60 sm:min-h-[38px] ${
                            item.isPublished
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                              : "border-[#E4E3DD] bg-[#F8F7F4] text-[#52525B]"
                          }`}
                        >
                          {busyHonorId === item.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : item.isPublished ? (
                            <Eye className="h-3.5 w-3.5" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                          <span>{item.isPublished ? "Đang hiện" : "Đang ẩn"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyHonorId === item.id}
                          onClick={() =>
                            handleToggleHonorField(item, {
                              showFullName: !isRevealed,
                            })
                          }
                          className="inline-flex min-h-[44px] items-center rounded-lg border border-[#E4E3DD] bg-white px-3 text-xs font-medium text-[#18181B] hover:bg-[#F8F7F4] disabled:opacity-60 sm:min-h-[38px]"
                        >
                          {isRevealed ? "Che tên" : "Hiện tên thật"}
                        </button>
                        <button
                          type="button"
                          disabled={busyHonorId === item.id}
                          onClick={() => setConfirmDeleteHonor(item)}
                          className="inline-flex min-h-[44px] items-center rounded-lg border border-[#FECACA] bg-white px-2.5 text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-60 sm:min-h-[38px]"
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
                aria-label="Chú thích ảnh hoạt động lớp học"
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
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    e.currentTarget.value = "";
                    void handleImageSlotUpload("gallery", file);
                  }}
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
                      <input
                        type="text"
                        value={item.caption}
                        maxLength={200}
                        placeholder="Chú thích ảnh lớp học..."
                        aria-label={`Chú thích ảnh hoạt động ${item.id}`}
                        onChange={(e) => {
                          const nextCaption = e.target.value;
                          setGallery((prev) =>
                            prev.map((g) =>
                              g.id === item.id ? { ...g, caption: nextCaption } : g
                            )
                          );
                        }}
                        className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-xs text-[#18181B] focus:border-[#1D4ED8] focus:outline-none sm:min-h-[38px]"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveGalleryItem(item)}
                        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-[#FECACA] bg-white p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2] sm:min-h-[38px] sm:min-w-[38px]"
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
                        url: "",
                        description: "",
                      },
                    ])
                  }
                  className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-3 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA]"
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
                    aria-label={`Khối lớp của tài liệu thứ ${idx + 1}`}
                    className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm"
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
                    aria-label={`Tên tài liệu thứ ${idx + 1}`}
                    className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm"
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
                    aria-label={`Đường dẫn tài liệu thứ ${idx + 1}`}
                    className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#E4E3DD] bg-white px-2.5 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setFreeResources((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="inline-flex min-h-[44px] sm:min-h-[40px] items-center justify-center rounded-lg border border-[#FECACA] bg-white px-2.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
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

      {confirmDeleteHonor && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-honor-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!deletingHonor) setConfirmDeleteHonor(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E4E3DD] bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="delete-honor-confirm-title"
              className="text-base font-bold text-[#18181B]"
            >
              Xác nhận xóa mục vinh danh?
            </h3>
            <p className="mt-2 text-sm text-[#52525B]">
              Mục vinh danh của{" "}
              <strong className="text-[#18181B]">
                {confirmDeleteHonor.studentName}
              </strong>{" "}
              ({confirmDeleteHonor.achievement}) sẽ bị xóa vĩnh viễn khỏi Bảng vàng công khai.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingHonor}
                onClick={() => setConfirmDeleteHonor(null)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingHonor}
                onClick={() => void handleDeleteHonor(confirmDeleteHonor.id)}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[38px]"
              >
                {deletingHonor && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Xác nhận xóa</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
