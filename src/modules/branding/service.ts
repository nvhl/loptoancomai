import {
  AttemptStatus,
  Prisma,
  type PrismaClient,
} from "@prisma/client";
import { isValidIsoDateString } from "@/lib/date-validation";
import {
  createPresignedDownloadUrlForTenant,
  deleteObjectFromR2BestEffort,
} from "@/modules/storage/r2";
import {
  BrandingAccessError,
  BrandingNotFoundError,
  BrandingValidationError,
} from "./domain-errors";
import {
  maskStudentName,
  sanitizePlainText,
  validateGoogleMapEmbedUrl,
  validatePrimaryHexColor,
  validateSafeHttpsUrl,
} from "./sanitize";

const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const CONTROL_OR_SPACE_REGEX = /[\u0000-\u001F\u007F\s]/;
const MAX_R2_KEY_BYTES = 1024;
const MAX_KPI_ITEMS = 6;
const MAX_GALLERY_ITEMS = 24;
const MAX_FREE_RESOURCES = 30;
const MAX_HONOR_TOP_N = 20;

export interface BrandKpiItem {
  label: string;
  value: string;
  sublabel?: string | null;
}

export interface ActivityGalleryItem {
  id: string;
  imageKey: string;
  caption: string;
  publishedAt: string;
}

export interface ActivityGalleryPublicItem {
  id: string;
  imageUrl: string;
  caption: string;
  publishedAt: string;
}

export interface FreeResourceItem {
  id: string;
  gradeLevel: string;
  title: string;
  url: string;
  description?: string | null;
}

export interface HonorRollConfig {
  examIds: string[];
  topN: number;
}

export interface PublicHonorItem {
  id: string;
  source: "MANUAL" | "EXAM_TOP";
  displayName: string;
  classLabel: string | null;
  achievement: string;
  scoreLabel: string;
  avatarUrl: string | null;
}

export interface PublicEnrollingClassItem {
  id: string;
  name: string;
  courseTitle: string;
  gradeLevel: string | null;
  scheduleText: string | null;
  joinCode: string;
}

export interface PublicScheduleClassItem {
  id: string;
  name: string;
  courseTitle: string;
  gradeLevel: string | null;
  scheduleText: string | null;
  joinCode: string | null;
  isEnrolling: boolean;
}

export interface PublicTrialExamSummary {
  id: string;
  title: string;
  durationMinutes: number;
  totalMaxScore: number;
  questionCount: number;
}

export interface PublicTenantHomepageDto {
  tenant: {
    id: string;
    slug: string;
    name: string;
  };
  branding: {
    brandName: string;
    teacherName: string;
    teacherBio: string | null;
    primaryColor: string;
    enrollmentBanner: string | null;
    hotlinePhone: string | null;
    zaloPhone: string | null;
    facebookUrl: string | null;
    addressText: string | null;
    googleMapEmbedUrl: string | null;
    scheduleTitle: string | null;
    scheduleSubtitle: string | null;
    logoUrl: string | null;
    teacherAvatarUrl: string | null;
    zaloQrUrl: string | null;
    kpiItems: BrandKpiItem[];
    activityGallery: ActivityGalleryPublicItem[];
    freeResources: FreeResourceItem[];
  };
  enrollingClasses: PublicEnrollingClassItem[];
  scheduledClasses: PublicScheduleClassItem[];
  honorRoll: PublicHonorItem[];
  trialExams: PublicTrialExamSummary[];
}

export interface PublicTenantSchedulePageDto {
  tenant: {
    id: string;
    slug: string;
    name: string;
  };
  branding: {
    brandName: string;
    teacherName: string;
    primaryColor: string;
    hotlinePhone: string | null;
    zaloPhone: string | null;
    addressText: string | null;
    scheduleTitle: string | null;
    scheduleSubtitle: string | null;
    logoUrl: string | null;
  };
  classes: PublicScheduleClassItem[];
}

function requireTenantId(rawTenantId: string): string {
  if (typeof rawTenantId !== "string" || !rawTenantId.trim()) {
    throw new BrandingValidationError("Không xác định được không gian giáo viên.");
  }
  const trimmed = rawTenantId.trim();
  if (!TENANT_ID_PATTERN.test(trimmed)) {
    throw new BrandingValidationError("Không xác định được không gian giáo viên.");
  }
  return trimmed;
}

/**
 * Validate an R2 key strictly belongs to `tenants/<tenantId>/branding/`.
 */
export function validateBrandingR2Key(tenantId: string, rawKey: string): string {
  const validTenantId = requireTenantId(tenantId);
  if (
    typeof rawKey !== "string" ||
    rawKey.length === 0 ||
    rawKey !== rawKey.trim() ||
    CONTROL_OR_SPACE_REGEX.test(rawKey) ||
    rawKey.includes("\\") ||
    rawKey.includes("%") ||
    Buffer.byteLength(rawKey, "utf8") > MAX_R2_KEY_BYTES
  ) {
    throw new BrandingValidationError("Khóa tệp hình ảnh thương hiệu không hợp lệ.");
  }

  const segments = rawKey.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new BrandingValidationError("Khóa tệp hình ảnh thương hiệu không hợp lệ.");
  }

  if (
    rawKey.startsWith("tenants/") &&
    !rawKey.startsWith(`tenants/${validTenantId}/`)
  ) {
    throw new BrandingAccessError(
      "Không thể sử dụng hình ảnh thuộc không gian giáo viên khác."
    );
  }

  if (!rawKey.startsWith(`tenants/${validTenantId}/branding/`)) {
    throw new BrandingValidationError(
      "Khóa ảnh thương hiệu phải nằm trong thư mục branding của không gian hiện tại."
    );
  }

  return rawKey;
}

async function isBrandingKeyReferencedInDb(
  database: PrismaClient,
  tenantId: string,
  key: string
): Promise<boolean> {
  const [siteSetting, honorRef] = await Promise.all([
    database.siteSetting.findUnique({
      where: { tenantId },
      select: {
        logoKey: true,
        teacherAvatarKey: true,
        zaloQrKey: true,
        activityGalleryJson: true,
      },
    }),
    database.honorEntry.findFirst({
      where: { tenantId, avatarKey: key },
      select: { id: true },
    }),
  ]);

  if (honorRef) return true;
  if (!siteSetting) return false;
  if (
    siteSetting.logoKey === key ||
    siteSetting.teacherAvatarKey === key ||
    siteSetting.zaloQrKey === key
  ) {
    return true;
  }

  if (Array.isArray(siteSetting.activityGalleryJson)) {
    for (const item of siteSetting.activityGalleryJson) {
      if (
        item &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        (item as Record<string, unknown>).imageKey === key
      ) {
        return true;
      }
    }
  }

  return false;
}

export async function cleanupOrphanedBrandingAssetKey(
  database: PrismaClient,
  input: { tenantId: string; assetKey: string }
): Promise<{ deleted: boolean }> {
  const tenantId = requireTenantId(input.tenantId);
  const safeKey = validateBrandingR2Key(tenantId, input.assetKey);

  const referenced = await isBrandingKeyReferencedInDb(
    database,
    tenantId,
    safeKey
  );
  if (referenced) {
    return { deleted: false };
  }

  await deleteObjectFromR2BestEffort(tenantId, safeKey);
  return { deleted: true };
}

async function safeSignBrandingUrl(
  tenantId: string,
  key: string | null | undefined
): Promise<string | null> {
  if (!key || !key.startsWith(`tenants/${tenantId}/branding/`)) {
    return null;
  }
  try {
    return await createPresignedDownloadUrlForTenant(tenantId, key, 7200);
  } catch {
    return null;
  }
}

export function normalizeKpiItems(raw: unknown): BrandKpiItem[] {
  if (!Array.isArray(raw)) return [];
  const items: BrandKpiItem[] = [];
  for (const item of raw.slice(0, MAX_KPI_ITEMS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const label = sanitizePlainText(
      typeof obj.label === "string" ? obj.label : null,
      60
    );
    const value = sanitizePlainText(
      typeof obj.value === "string" ? obj.value : null,
      30
    );
    if (!label || !value) continue;
    const sublabel = sanitizePlainText(
      typeof obj.sublabel === "string" ? obj.sublabel : null,
      80
    );
    items.push({ label, value, ...(sublabel ? { sublabel } : {}) });
  }
  return items;
}

export function normalizeActivityGallery(
  tenantId: string,
  raw: unknown
): ActivityGalleryItem[] {
  if (!Array.isArray(raw)) return [];
  const items: ActivityGalleryItem[] = [];
  for (const item of raw.slice(0, MAX_GALLERY_ITEMS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.imageKey !== "string") continue;
    const safeKey = validateBrandingR2Key(tenantId, obj.imageKey);
    const id =
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim().slice(0, 64)
        : `img-${items.length + 1}`;
    const caption =
      sanitizePlainText(
        typeof obj.caption === "string" ? obj.caption : null,
        200
      ) ?? "";
    let publishedAt: string;
    if (obj.publishedAt === undefined || obj.publishedAt === null) {
      publishedAt = new Date().toISOString();
    } else if (
      typeof obj.publishedAt === "string" &&
      isValidIsoDateString(obj.publishedAt)
    ) {
      publishedAt = obj.publishedAt.trim();
    } else {
      throw new BrandingValidationError(
        "Ngày đăng ảnh hoạt động không hợp lệ."
      );
    }
    items.push({ id, imageKey: safeKey, caption, publishedAt });
  }
  return items;
}

export function normalizeFreeResources(raw: unknown): FreeResourceItem[] {
  if (!Array.isArray(raw)) return [];
  const items: FreeResourceItem[] = [];
  for (const item of raw.slice(0, MAX_FREE_RESOURCES)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const title = sanitizePlainText(
      typeof obj.title === "string" ? obj.title : null,
      120
    );
    const gradeLevel =
      sanitizePlainText(
        typeof obj.gradeLevel === "string" ? obj.gradeLevel : null,
        40
      ) ?? "Chung";
    const safeUrl = validateSafeHttpsUrl(
      typeof obj.url === "string" ? obj.url : null,
      "Đường dẫn tài liệu miễn phí"
    );
    if (!title || !safeUrl) continue;
    const id =
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim().slice(0, 64)
        : `res-${items.length + 1}`;
    const description = sanitizePlainText(
      typeof obj.description === "string" ? obj.description : null,
      200
    );
    items.push({
      id,
      gradeLevel,
      title,
      url: safeUrl,
      ...(description ? { description } : {}),
    });
  }
  return items;
}

export function normalizeHonorRollConfig(raw: unknown): HonorRollConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { examIds: [], topN: 5 };
  }
  const obj = raw as Record<string, unknown>;
  const examIds = Array.isArray(obj.examIds)
    ? Array.from(
        new Set(
          obj.examIds
            .filter((v): v is string => typeof v === "string")
            .map((v) => v.trim())
            .filter(Boolean)
        )
      ).slice(0, 10)
    : [];
  const rawTopN =
    typeof obj.topN === "number" && Number.isInteger(obj.topN) ? obj.topN : 5;
  const topN = Math.max(1, Math.min(MAX_HONOR_TOP_N, rawTopN));
  return { examIds, topN };
}

function countExamQuestions(rawSchema: unknown): number {
  if (!rawSchema || typeof rawSchema !== "object" || Array.isArray(rawSchema)) {
    return 0;
  }
  const obj = rawSchema as Record<string, unknown>;
  const p1 = Array.isArray(obj.part1) ? obj.part1.length : 0;
  const p2 = Array.isArray(obj.part2) ? obj.part2.length : 0;
  const p3 = Array.isArray(obj.part3) ? obj.part3.length : 0;
  const p4 = Array.isArray(obj.part4) ? obj.part4.length : 0;
  return p1 + p2 + p3 + p4;
}

/**
 * Load sanitized public homepage data for a single active tenant.
 * Strictly masks student names unless teacher explicitly opted in.
 */
export async function getPublicTenantHomepageData(
  database: PrismaClient,
  rawTenantId: string
): Promise<PublicTenantHomepageDto> {
  const tenantId = requireTenantId(rawTenantId);

  const tenant = await database.tenant.findFirst({
    where: { id: tenantId, isActive: true },
    select: {
      id: true,
      slug: true,
      name: true,
      siteSetting: true,
    },
  });

  if (!tenant) {
    throw new BrandingNotFoundError("Không tìm thấy không gian lớp học.");
  }

  const setting = tenant.siteSetting;
  const showFullNameGlobal = setting?.honorShowFullName === true;
  const showAvatarGlobal = setting?.honorShowAvatar === true;
  const honorConfig = normalizeHonorRollConfig(setting?.honorRollConfigJson);

  const [
    enrollingClasses,
    scheduledClasses,
    manualHonors,
    trialExams,
    autoExamAttempts,
  ] = await Promise.all([
    database.classGroup.findMany({
      where: {
        tenantId,
        isActive: true,
        isEnrolling: true,
        course: { isPublished: true },
      },
      orderBy: [{ course: { sortOrder: "asc" } }, { createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        joinCode: true,
        scheduleText: true,
        course: {
          select: { title: true, gradeLevel: true },
        },
      },
    }),
    database.classGroup.findMany({
      where: {
        tenantId,
        isActive: true,
        course: { isPublished: true },
        OR: [{ isEnrolling: true }, { scheduleText: { not: null } }],
      },
      orderBy: [{ course: { sortOrder: "asc" } }, { createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        joinCode: true,
        scheduleText: true,
        isEnrolling: true,
        course: {
          select: { title: true, gradeLevel: true },
        },
      },
    }),
      database.honorEntry.findMany({
        where: { tenantId, isPublished: true },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
        select: {
          id: true,
          studentName: true,
          classLabel: true,
          achievement: true,
          scoreLabel: true,
          avatarKey: true,
          showFullName: true,
        },
      }),
      database.exam.findMany({
        where: {
          tenantId,
          isPublicTrial: true,
          isPublished: true,
        },
        orderBy: [{ createdAt: "desc" }],
        take: 12,
        select: {
          id: true,
          title: true,
          durationMinutes: true,
          totalMaxScore: true,
          questionsSchemaJson: true,
        },
      }),
      honorConfig.examIds.length > 0
        ? database.examAttempt.findMany({
            where: {
              examId: { in: honorConfig.examIds },
              exam: { tenantId, isPublished: true },
              status: { in: [AttemptStatus.GRADED, AttemptStatus.SUBMITTED] },
              totalScore: { not: null },
            },
            orderBy: [{ totalScore: "desc" }, { submittedAt: "asc" }],
            take: honorConfig.topN * honorConfig.examIds.length * 2,
            select: {
              id: true,
              examId: true,
              userId: true,
              totalScore: true,
              exam: { select: { title: true, totalMaxScore: true } },
              user: { select: { fullName: true, schoolGrade: true } },
              classGroup: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
    ]);

  // Sign public branding images safely
  const rawGallery = (() => {
    try {
      return normalizeActivityGallery(tenantId, setting?.activityGalleryJson);
    } catch {
      return [];
    }
  })();

  const [logoUrl, teacherAvatarUrl, zaloQrUrl, signedGallery] =
    await Promise.all([
      safeSignBrandingUrl(tenantId, setting?.logoKey),
      safeSignBrandingUrl(tenantId, setting?.teacherAvatarKey),
      safeSignBrandingUrl(tenantId, setting?.zaloQrKey),
      Promise.all(
        rawGallery.map(async (item) => {
          const url = await safeSignBrandingUrl(tenantId, item.imageKey);
          if (!url) return null;
          return {
            id: item.id,
            imageUrl: url,
            caption: item.caption,
            publishedAt: item.publishedAt,
          };
        })
      ),
    ]);

  // Build honor roll: manual entries + deduplicated Top N per selected exam
  const manualHonorItems: PublicHonorItem[] = await Promise.all(
    manualHonors.map(async (entry) => {
      const revealName =
        entry.showFullName !== null ? entry.showFullName : showFullNameGlobal;
      const avatarUrl = showAvatarGlobal
        ? await safeSignBrandingUrl(tenantId, entry.avatarKey)
        : null;
      return {
        id: entry.id,
        source: "MANUAL" as const,
        displayName: revealName
          ? entry.studentName
          : maskStudentName(entry.studentName),
        classLabel: entry.classLabel,
        achievement: entry.achievement,
        scoreLabel: entry.scoreLabel,
        avatarUrl,
      };
    })
  );

  // Deduplicate best attempt per (examId, userId), cap at honorConfig.topN per exam
  const seenExamStudent = new Set<string>();
  const countPerExam = new Map<string, number>();
  const autoHonorItems: PublicHonorItem[] = [];

  for (const attempt of autoExamAttempts) {
    if (attempt.totalScore === null) continue;
    const pairKey = `${attempt.examId}:${attempt.userId}`;
    if (seenExamStudent.has(pairKey)) continue;
    const currentCount = countPerExam.get(attempt.examId) ?? 0;
    if (currentCount >= honorConfig.topN) continue;

    seenExamStudent.add(pairKey);
    countPerExam.set(attempt.examId, currentCount + 1);

    const scoreRounded = Math.round(attempt.totalScore * 100) / 100;
    autoHonorItems.push({
      id: `auto-${attempt.id}`,
      source: "EXAM_TOP",
      displayName: showFullNameGlobal
        ? attempt.user.fullName
        : maskStudentName(attempt.user.fullName),
      classLabel: attempt.classGroup?.name ?? attempt.user.schoolGrade ?? null,
      achievement: `Top ${currentCount + 1} · ${attempt.exam.title}`,
      scoreLabel: `${scoreRounded}/${attempt.exam.totalMaxScore}`,
      avatarUrl: null,
    });
  }

  return {
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
    },
    branding: {
      brandName: setting?.brandName || tenant.name,
      teacherName: setting?.teacherName || tenant.name,
      teacherBio: setting?.teacherBio ?? null,
      primaryColor: setting?.primaryColor || "#1d4ed8",
      enrollmentBanner: setting?.enrollmentBanner ?? null,
      hotlinePhone: setting?.hotlinePhone ?? setting?.zaloPhone ?? null,
      zaloPhone: setting?.zaloPhone ?? null,
      facebookUrl: setting?.facebookUrl ?? null,
      addressText: setting?.addressText ?? null,
      googleMapEmbedUrl: setting?.googleMapEmbedUrl ?? null,
      scheduleTitle: setting?.scheduleTitle ?? null,
      scheduleSubtitle: setting?.scheduleSubtitle ?? null,
      logoUrl,
      teacherAvatarUrl,
      zaloQrUrl,
      kpiItems: normalizeKpiItems(setting?.kpiItemsJson),
      activityGallery: signedGallery.filter(
        (x): x is ActivityGalleryPublicItem => x !== null
      ),
      freeResources: (() => {
        try {
          return normalizeFreeResources(setting?.freeResourcesJson);
        } catch {
          return [];
        }
      })(),
    },
    enrollingClasses: enrollingClasses.map((g) => ({
      id: g.id,
      name: g.name,
      courseTitle: g.course.title,
      gradeLevel: g.course.gradeLevel,
      scheduleText: g.scheduleText,
      joinCode: g.joinCode,
    })),
    scheduledClasses: scheduledClasses.map((g) => ({
      id: g.id,
      name: g.name,
      courseTitle: g.course.title,
      gradeLevel: g.course.gradeLevel,
      scheduleText: g.scheduleText,
      joinCode: g.isEnrolling ? g.joinCode : null,
      isEnrolling: g.isEnrolling,
    })),
    honorRoll: [...manualHonorItems, ...autoHonorItems],
    trialExams: trialExams.map((exam) => ({
      id: exam.id,
      title: exam.title,
      durationMinutes: exam.durationMinutes,
      totalMaxScore: exam.totalMaxScore,
      questionCount: countExamQuestions(exam.questionsSchemaJson),
    })),
  };
}

/**
 * Load dedicated public weekly schedule page data for `/lich-hoc`.
 */
export async function getPublicTenantSchedulePageData(
  database: PrismaClient,
  rawTenantId: string
): Promise<PublicTenantSchedulePageDto> {
  const tenantId = requireTenantId(rawTenantId);

  const [tenant, classes] = await Promise.all([
    database.tenant.findFirst({
      where: { id: tenantId, isActive: true },
      select: {
        id: true,
        slug: true,
        name: true,
        siteSetting: true,
      },
    }),
    database.classGroup.findMany({
      where: {
        tenantId,
        isActive: true,
        course: { isPublished: true },
        OR: [{ isEnrolling: true }, { scheduleText: { not: null } }],
      },
      orderBy: [{ course: { sortOrder: "asc" } }, { createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        joinCode: true,
        scheduleText: true,
        isEnrolling: true,
        course: {
          select: { title: true, gradeLevel: true },
        },
      },
    }),
  ]);

  if (!tenant) {
    throw new BrandingNotFoundError("Không tìm thấy không gian giáo viên.");
  }

  const setting = tenant.siteSetting;
  const logoUrl = await safeSignBrandingUrl(tenantId, setting?.logoKey);

  return {
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
    },
    branding: {
      brandName: setting?.brandName || tenant.name,
      teacherName: setting?.teacherName || tenant.name,
      primaryColor: setting?.primaryColor || "#1d4ed8",
      hotlinePhone: setting?.hotlinePhone ?? setting?.zaloPhone ?? null,
      zaloPhone: setting?.zaloPhone ?? null,
      addressText: setting?.addressText ?? null,
      scheduleTitle: setting?.scheduleTitle ?? null,
      scheduleSubtitle: setting?.scheduleSubtitle ?? null,
      logoUrl,
    },
    classes: classes.map((g) => ({
      id: g.id,
      name: g.name,
      courseTitle: g.course.title,
      gradeLevel: g.course.gradeLevel,
      scheduleText: g.scheduleText,
      joinCode: g.isEnrolling ? g.joinCode : null,
      isEnrolling: g.isEnrolling,
    })),
  };
}

/**
 * Load full teacher branding management state for `/admin/branding`.
 */
export async function getTeacherBrandingConfig(
  database: PrismaClient,
  rawTenantId: string
) {
  const tenantId = requireTenantId(rawTenantId);

  const [tenant, classGroups, exams, honors] = await Promise.all([
    database.tenant.findFirst({
      where: { id: tenantId },
      select: { id: true, slug: true, name: true, siteSetting: true },
    }),
    database.classGroup.findMany({
      where: { tenantId, isActive: true },
      orderBy: [{ createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        scheduleText: true,
        isEnrolling: true,
        course: { select: { title: true, isPublished: true } },
      },
    }),
    database.exam.findMany({
      where: { tenantId, isPublished: true },
      orderBy: [{ createdAt: "desc" }],
      select: {
        id: true,
        title: true,
        isPublicTrial: true,
        totalMaxScore: true,
      },
    }),
    database.honorEntry.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    }),
  ]);

  if (!tenant) {
    throw new BrandingNotFoundError("Không tìm thấy không gian giáo viên.");
  }

  const setting = tenant.siteSetting;
  const rawGallery = (() => {
    try {
      return normalizeActivityGallery(tenantId, setting?.activityGalleryJson);
    } catch {
      return [];
    }
  })();

  const [logoUrl, teacherAvatarUrl, zaloQrUrl, galleryWithUrls] =
    await Promise.all([
      safeSignBrandingUrl(tenantId, setting?.logoKey),
      safeSignBrandingUrl(tenantId, setting?.teacherAvatarKey),
      safeSignBrandingUrl(tenantId, setting?.zaloQrKey),
      Promise.all(
        rawGallery.map(async (item) => ({
          ...item,
          imageUrl: await safeSignBrandingUrl(tenantId, item.imageKey),
        }))
      ),
    ]);

  return {
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
    setting: {
      brandName: setting?.brandName ?? tenant.name,
      teacherName: setting?.teacherName ?? tenant.name,
      teacherBio: setting?.teacherBio ?? "",
      hotlinePhone: setting?.hotlinePhone ?? "",
      zaloPhone: setting?.zaloPhone ?? "",
      facebookUrl: setting?.facebookUrl ?? "",
      addressText: setting?.addressText ?? "",
      googleMapEmbedUrl: setting?.googleMapEmbedUrl ?? "",
      scheduleTitle: setting?.scheduleTitle ?? "",
      scheduleSubtitle: setting?.scheduleSubtitle ?? "",
      primaryColor: setting?.primaryColor ?? "#1d4ed8",
      enrollmentBanner: setting?.enrollmentBanner ?? "",
      logoKey: setting?.logoKey ?? null,
      logoUrl,
      teacherAvatarKey: setting?.teacherAvatarKey ?? null,
      teacherAvatarUrl,
      zaloQrKey: setting?.zaloQrKey ?? null,
      zaloQrUrl,
      kpiItems: normalizeKpiItems(setting?.kpiItemsJson),
      activityGallery: galleryWithUrls,
      freeResources: (() => {
        try {
          return normalizeFreeResources(setting?.freeResourcesJson);
        } catch {
          return [];
        }
      })(),
      honorRollConfig: normalizeHonorRollConfig(setting?.honorRollConfigJson),
      honorShowFullName: setting?.honorShowFullName ?? false,
      honorShowAvatar: setting?.honorShowAvatar ?? false,
    },
    classGroups: classGroups.map((g) => ({
      id: g.id,
      name: g.name,
      courseTitle: g.course.title,
      coursePublished: g.course.isPublished,
      scheduleText: g.scheduleText,
      isEnrolling: g.isEnrolling,
    })),
    exams,
    honors,
  };
}

export interface UpdateBrandingInput {
  tenantId: string;
  brandName?: string;
  teacherName?: string;
  teacherBio?: string | null;
  hotlinePhone?: string | null;
  zaloPhone?: string | null;
  facebookUrl?: string | null;
  addressText?: string | null;
  googleMapEmbedUrl?: string | null;
  scheduleTitle?: string | null;
  scheduleSubtitle?: string | null;
  primaryColor?: string;
  enrollmentBanner?: string | null;
  logoKey?: string | null;
  teacherAvatarKey?: string | null;
  zaloQrKey?: string | null;
  kpiItems?: BrandKpiItem[];
  activityGallery?: ActivityGalleryItem[];
  freeResources?: FreeResourceItem[];
  honorRollConfig?: HonorRollConfig;
  honorShowFullName?: boolean;
  honorShowAvatar?: boolean;
  enrollingClassGroupIds?: string[];
}

/**
 * Update SiteSetting & optionally toggle ClassGroup.isEnrolling inside a tenant-scoped transaction.
 */
export async function updateTeacherBrandingConfig(
  database: PrismaClient,
  input: UpdateBrandingInput
) {
  const tenantId = requireTenantId(input.tenantId);

  const data: Prisma.SiteSettingUpdateInput = {};

  if (input.brandName !== undefined) {
    const clean = sanitizePlainText(input.brandName, 120);
    if (!clean || clean.length < 2) {
      throw new BrandingValidationError("Tên thương hiệu phải có ít nhất 2 ký tự.");
    }
    data.brandName = clean;
  }

  if (input.teacherName !== undefined) {
    const clean = sanitizePlainText(input.teacherName, 100);
    if (!clean || clean.length < 2) {
      throw new BrandingValidationError("Tên giáo viên phải có ít nhất 2 ký tự.");
    }
    data.teacherName = clean;
  }

  if (input.teacherBio !== undefined) {
    data.teacherBio = sanitizePlainText(input.teacherBio, 1500);
  }
  if (input.hotlinePhone !== undefined) {
    data.hotlinePhone = sanitizePlainText(input.hotlinePhone, 20);
  }
  if (input.zaloPhone !== undefined) {
    data.zaloPhone = sanitizePlainText(input.zaloPhone, 20);
  }
  if (input.facebookUrl !== undefined) {
    data.facebookUrl = validateSafeHttpsUrl(
      input.facebookUrl,
      "Đường dẫn Facebook Fanpage"
    );
  }
  if (input.addressText !== undefined) {
    data.addressText = sanitizePlainText(input.addressText, 300);
  }
  if (input.googleMapEmbedUrl !== undefined) {
    data.googleMapEmbedUrl = validateGoogleMapEmbedUrl(input.googleMapEmbedUrl);
  }
  if (input.scheduleTitle !== undefined) {
    data.scheduleTitle = sanitizePlainText(input.scheduleTitle, 120);
  }
  if (input.scheduleSubtitle !== undefined) {
    data.scheduleSubtitle = sanitizePlainText(input.scheduleSubtitle, 300);
  }
  if (input.primaryColor !== undefined) {
    data.primaryColor = validatePrimaryHexColor(input.primaryColor);
  }
  if (input.enrollmentBanner !== undefined) {
    data.enrollmentBanner = sanitizePlainText(input.enrollmentBanner, 300);
  }
  if (input.logoKey !== undefined) {
    data.logoKey = input.logoKey
      ? validateBrandingR2Key(tenantId, input.logoKey)
      : null;
  }
  if (input.teacherAvatarKey !== undefined) {
    data.teacherAvatarKey = input.teacherAvatarKey
      ? validateBrandingR2Key(tenantId, input.teacherAvatarKey)
      : null;
  }
  if (input.zaloQrKey !== undefined) {
    data.zaloQrKey = input.zaloQrKey
      ? validateBrandingR2Key(tenantId, input.zaloQrKey)
      : null;
  }
  if (input.kpiItems !== undefined) {
    data.kpiItemsJson = normalizeKpiItems(
      input.kpiItems
    ) as unknown as Prisma.InputJsonValue;
  }
  if (input.activityGallery !== undefined) {
    data.activityGalleryJson = normalizeActivityGallery(
      tenantId,
      input.activityGallery
    ) as unknown as Prisma.InputJsonValue;
  }
  if (input.freeResources !== undefined) {
    data.freeResourcesJson = normalizeFreeResources(
      input.freeResources
    ) as unknown as Prisma.InputJsonValue;
  }
  if (input.honorRollConfig !== undefined) {
    const normalized = normalizeHonorRollConfig(input.honorRollConfig);
    if (normalized.examIds.length > 0) {
      const owned = await database.exam.findMany({
        where: { tenantId, isPublished: true, id: { in: normalized.examIds } },
        select: { id: true },
      });
      const ownedIds = new Set(owned.map((e) => e.id));
      normalized.examIds = normalized.examIds.filter((id) => ownedIds.has(id));
    }
    data.honorRollConfigJson = normalized as unknown as Prisma.InputJsonValue;
  }
  if (input.honorShowFullName !== undefined) {
    data.honorShowFullName = Boolean(input.honorShowFullName);
  }
  if (input.honorShowAvatar !== undefined) {
    data.honorShowAvatar = Boolean(input.honorShowAvatar);
  }

  const priorSetting = await database.siteSetting.findUnique({
    where: { tenantId },
    select: {
      logoKey: true,
      teacherAvatarKey: true,
      zaloQrKey: true,
      activityGalleryJson: true,
    },
  });

  await database.$transaction(async (tx) => {
    const tenant = await tx.tenant.findFirst({
      where: { id: tenantId },
      select: { id: true, name: true },
    });
    if (!tenant) {
      throw new BrandingNotFoundError("Không tìm thấy không gian giáo viên.");
    }

    await tx.siteSetting.upsert({
      where: { tenantId },
      update: data,
      create: {
        tenantId,
        brandName:
          typeof data.brandName === "string" ? data.brandName : tenant.name,
        teacherName:
          typeof data.teacherName === "string" ? data.teacherName : tenant.name,
        ...(typeof data.teacherBio === "string"
          ? { teacherBio: data.teacherBio }
          : {}),
        ...(typeof data.hotlinePhone === "string"
          ? { hotlinePhone: data.hotlinePhone }
          : {}),
        ...(typeof data.zaloPhone === "string"
          ? { zaloPhone: data.zaloPhone }
          : {}),
        ...(typeof data.facebookUrl === "string"
          ? { facebookUrl: data.facebookUrl }
          : {}),
        ...(typeof data.addressText === "string"
          ? { addressText: data.addressText }
          : {}),
        ...(typeof data.googleMapEmbedUrl === "string"
          ? { googleMapEmbedUrl: data.googleMapEmbedUrl }
          : {}),
        ...(typeof data.scheduleTitle === "string"
          ? { scheduleTitle: data.scheduleTitle }
          : {}),
        ...(typeof data.scheduleSubtitle === "string"
          ? { scheduleSubtitle: data.scheduleSubtitle }
          : {}),
        ...(typeof data.primaryColor === "string"
          ? { primaryColor: data.primaryColor }
          : {}),
        ...(typeof data.enrollmentBanner === "string"
          ? { enrollmentBanner: data.enrollmentBanner }
          : {}),
        ...(typeof data.logoKey === "string" ? { logoKey: data.logoKey } : {}),
        ...(typeof data.teacherAvatarKey === "string"
          ? { teacherAvatarKey: data.teacherAvatarKey }
          : {}),
        ...(typeof data.zaloQrKey === "string"
          ? { zaloQrKey: data.zaloQrKey }
          : {}),
        ...(data.kpiItemsJson !== undefined
          ? { kpiItemsJson: data.kpiItemsJson as Prisma.InputJsonValue }
          : {}),
        ...(data.activityGalleryJson !== undefined
          ? {
              activityGalleryJson:
                data.activityGalleryJson as Prisma.InputJsonValue,
            }
          : {}),
        ...(data.freeResourcesJson !== undefined
          ? {
              freeResourcesJson:
                data.freeResourcesJson as Prisma.InputJsonValue,
            }
          : {}),
        ...(data.honorRollConfigJson !== undefined
          ? {
              honorRollConfigJson:
                data.honorRollConfigJson as Prisma.InputJsonValue,
            }
          : {}),
        ...(typeof data.honorShowFullName === "boolean"
          ? { honorShowFullName: data.honorShowFullName }
          : {}),
        ...(typeof data.honorShowAvatar === "boolean"
          ? { honorShowAvatar: data.honorShowAvatar }
          : {}),
      },
    });

    if (input.enrollingClassGroupIds !== undefined) {
      const allowedIds = Array.from(new Set(input.enrollingClassGroupIds));
      await tx.classGroup.updateMany({
        where: { tenantId },
        data: { isEnrolling: false },
      });
      if (allowedIds.length > 0) {
        await tx.classGroup.updateMany({
          where: { tenantId, id: { in: allowedIds } },
          data: { isEnrolling: true },
        });
      }
    }
  });

  if (priorSetting) {
    const candidateKeys = new Set<string>();
    if (
      data.logoKey !== undefined &&
      priorSetting.logoKey &&
      priorSetting.logoKey !== data.logoKey
    ) {
      candidateKeys.add(priorSetting.logoKey);
    }
    if (
      data.teacherAvatarKey !== undefined &&
      priorSetting.teacherAvatarKey &&
      priorSetting.teacherAvatarKey !== data.teacherAvatarKey
    ) {
      candidateKeys.add(priorSetting.teacherAvatarKey);
    }
    if (
      data.zaloQrKey !== undefined &&
      priorSetting.zaloQrKey &&
      priorSetting.zaloQrKey !== data.zaloQrKey
    ) {
      candidateKeys.add(priorSetting.zaloQrKey);
    }
    if (input.activityGallery !== undefined) {
      const prevGallery = (() => {
        try {
          return normalizeActivityGallery(
            tenantId,
            priorSetting.activityGalleryJson
          );
        } catch {
          return [];
        }
      })();
      const nextGallery = (() => {
        try {
          return normalizeActivityGallery(tenantId, data.activityGalleryJson);
        } catch {
          return [];
        }
      })();
      const nextKeys = new Set(nextGallery.map((g) => g.imageKey));
      for (const oldItem of prevGallery) {
        if (!nextKeys.has(oldItem.imageKey)) {
          candidateKeys.add(oldItem.imageKey);
        }
      }
    }

    for (const oldKey of candidateKeys) {
      const stillReferenced = await isBrandingKeyReferencedInDb(
        database,
        tenantId,
        oldKey
      );
      if (!stillReferenced) {
        await deleteObjectFromR2BestEffort(tenantId, oldKey);
      }
    }
  }

  return getTeacherBrandingConfig(database, tenantId);
}

/**
 * CRUD for manual HonorEntry rows strictly scoped by `tenantId`.
 */
export async function createHonorEntry(
  database: PrismaClient,
  input: {
    tenantId: string;
    studentName: string;
    classLabel?: string | null;
    achievement: string;
    scoreLabel: string;
    avatarKey?: string | null;
    showFullName?: boolean | null;
    sortOrder?: number;
    isPublished?: boolean;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const studentName = sanitizePlainText(input.studentName, 80);
  const achievement = sanitizePlainText(input.achievement, 160);
  const scoreLabel = sanitizePlainText(input.scoreLabel, 40);

  if (!studentName || !achievement || !scoreLabel) {
    throw new BrandingValidationError(
      "Vui lòng nhập đầy đủ Tên học sinh, Thành tích và Điểm số."
    );
  }

  const avatarKey = input.avatarKey
    ? validateBrandingR2Key(tenantId, input.avatarKey)
    : null;

  return database.honorEntry.create({
    data: {
      tenantId,
      studentName,
      classLabel: sanitizePlainText(input.classLabel, 60),
      achievement,
      scoreLabel,
      avatarKey,
      showFullName: input.showFullName ?? null,
      sortOrder: input.sortOrder ?? 0,
      isPublished: input.isPublished ?? true,
    },
  });
}

export async function updateHonorEntry(
  database: PrismaClient,
  input: {
    tenantId: string;
    honorId: string;
    studentName?: string;
    classLabel?: string | null;
    achievement?: string;
    scoreLabel?: string;
    avatarKey?: string | null;
    showFullName?: boolean | null;
    sortOrder?: number;
    isPublished?: boolean;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const honorId = input.honorId?.trim();
  if (!honorId) {
    throw new BrandingNotFoundError("Không tìm thấy mục bảng vàng.");
  }

  let previousAvatarKey: string | null = null;
  let nextAvatarKey: string | null | undefined = undefined;
  if (input.avatarKey !== undefined) {
    const existing = await database.honorEntry.findFirst({
      where: { id: honorId, tenantId },
      select: { id: true, avatarKey: true },
    });
    if (!existing) {
      throw new BrandingNotFoundError(
        "Không tìm thấy mục bảng vàng trong không gian của bạn."
      );
    }
    previousAvatarKey = existing.avatarKey;
    nextAvatarKey = input.avatarKey
      ? validateBrandingR2Key(tenantId, input.avatarKey)
      : null;
  }

  const updates: Prisma.HonorEntryUpdateManyMutationInput = {};
  if (input.studentName !== undefined) {
    const clean = sanitizePlainText(input.studentName, 80);
    if (!clean) throw new BrandingValidationError("Tên học sinh không được để trống.");
    updates.studentName = clean;
  }
  if (input.classLabel !== undefined) {
    updates.classLabel = sanitizePlainText(input.classLabel, 60);
  }
  if (input.achievement !== undefined) {
    const clean = sanitizePlainText(input.achievement, 160);
    if (!clean) throw new BrandingValidationError("Thành tích không được để trống.");
    updates.achievement = clean;
  }
  if (input.scoreLabel !== undefined) {
    const clean = sanitizePlainText(input.scoreLabel, 40);
    if (!clean) throw new BrandingValidationError("Điểm số không được để trống.");
    updates.scoreLabel = clean;
  }
  if (nextAvatarKey !== undefined) {
    updates.avatarKey = nextAvatarKey;
  }
  if (input.showFullName !== undefined) {
    updates.showFullName = input.showFullName;
  }
  if (input.sortOrder !== undefined) {
    updates.sortOrder = input.sortOrder;
  }
  if (input.isPublished !== undefined) {
    updates.isPublished = input.isPublished;
  }

  const [updated] = await database.honorEntry.updateManyAndReturn({
    where: { id: honorId, tenantId },
    data: updates,
  });

  if (!updated) {
    throw new BrandingNotFoundError("Không tìm thấy mục bảng vàng trong không gian của bạn.");
  }

  if (
    nextAvatarKey !== undefined &&
    previousAvatarKey &&
    previousAvatarKey !== nextAvatarKey
  ) {
    const stillReferenced = await isBrandingKeyReferencedInDb(
      database,
      tenantId,
      previousAvatarKey
    );
    if (!stillReferenced) {
      await deleteObjectFromR2BestEffort(tenantId, previousAvatarKey);
    }
  }

  return updated;
}

export async function deleteHonorEntry(
  database: PrismaClient,
  input: { tenantId: string; honorId: string }
) {
  const tenantId = requireTenantId(input.tenantId);
  const honorId = input.honorId?.trim() || "";
  const existing = await database.honorEntry.findFirst({
    where: { id: honorId, tenantId },
    select: { id: true, avatarKey: true },
  });
  if (!existing) {
    throw new BrandingNotFoundError("Không tìm thấy mục bảng vàng trong không gian của bạn.");
  }

  const deleted = await database.honorEntry.deleteMany({
    where: { id: honorId, tenantId },
  });
  if (deleted.count === 0) {
    throw new BrandingNotFoundError("Không tìm thấy mục bảng vàng trong không gian của bạn.");
  }

  if (existing.avatarKey) {
    const stillReferenced = await isBrandingKeyReferencedInDb(
      database,
      tenantId,
      existing.avatarKey
    );
    if (!stillReferenced) {
      await deleteObjectFromR2BestEffort(tenantId, existing.avatarKey);
    }
  }
  return { id: input.honorId, deleted: true };
}
