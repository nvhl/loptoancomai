import Link from "next/link";
import {
  ArrowRight,
  Award,
  BookOpen,
  CalendarClock,
  ExternalLink,
  FileText,
  GraduationCap,
  LogIn,
  MapPin,
  MessageCircle,
  Phone,
  UserPlus,
} from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { WeeklyScheduleTable } from "@/components/schedule/WeeklyScheduleTable";
import {
  getAccessibleForegroundColor,
  getHexContrastRatio,
  MIN_PRIMARY_COLOR_CONTRAST_RATIO,
} from "@/modules/branding/sanitize";
import { buildScheduleClassCtaHref } from "@/modules/branding/schedule";
import type { PublicTenantHomepageDto } from "@/modules/branding/service";

interface PublicTenantLandingProps {
  data: PublicTenantHomepageDto;
  loggedInUser: {
    fullName: string;
    dashboardHref: string;
    dashboardLabel: string;
    isTeacher?: boolean;
  } | null;
}

export function PublicTenantLanding({
  data,
  loggedInUser,
}: PublicTenantLandingProps) {
  const { branding, enrollingClasses, scheduledClasses, honorRoll, trialExams } =
    data;
  const accentColor = /^#[0-9A-Fa-f]{6}$/.test(branding.primaryColor?.trim() ?? "")
    ? branding.primaryColor.trim()
    : "#1d4ed8";
  const accentForeground = getAccessibleForegroundColor(accentColor);
  const accentTextOnLight = (() => {
    try {
      return getHexContrastRatio(accentColor, "#ffffff") >=
        MIN_PRIMARY_COLOR_CONTRAST_RATIO
        ? accentColor
        : "#1D4ED8";
    } catch {
      return "#1D4ED8";
    }
  })();
  const isTeacherView = Boolean(
    loggedInUser?.isTeacher || loggedInUser?.dashboardHref === "/admin"
  );

  const scheduledClassIds = new Set(scheduledClasses.map((cls) => cls.id));
  const fallbackEnrollingClasses = enrollingClasses.filter(
    (cls) => !scheduledClassIds.has(cls.id) || !cls.scheduleText?.trim()
  );

  const resourcesByGrade = new Map<string, typeof branding.freeResources>();
  for (const res of branding.freeResources) {
    const list = resourcesByGrade.get(res.gradeLevel) ?? [];
    list.push(res);
    resourcesByGrade.set(res.gradeLevel, list);
  }

  return (
    <div className="min-h-screen bg-[#EEF2F7] text-[#0F172A]">
      {/* Top sticky bar */}
      <header className="sticky top-0 z-30 border-b border-[#D5DDE8] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2 sm:flex-nowrap sm:gap-y-2 sm:px-6 sm:py-3">
          <Link
            href="/"
            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 sm:min-h-[36px] sm:flex-initial"
          >
            {branding.logoUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={branding.logoUrl}
                alt={branding.brandName}
                className="h-8 w-8 shrink-0 rounded-lg border border-[#D5DDE8] object-cover sm:h-9 sm:w-9"
              />
            ) : (
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg shadow-xs sm:h-9 sm:w-9"
                style={{ backgroundColor: accentColor, color: accentForeground }}
              >
                <GraduationCap className="h-4 w-4 sm:h-5 sm:w-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight text-[#0F172A]">
                {branding.brandName}
              </p>
              <p className="truncate text-xs text-[#475569]">
                {branding.teacherName}
              </p>
            </div>
          </Link>

          <div className="flex w-full shrink-0 items-center justify-between gap-1.5 border-t border-[#E2E8F0] pt-1.5 sm:w-auto sm:justify-end sm:gap-2 sm:border-t-0 sm:pt-0">
            <Link
              href="/lich-hoc"
              className="inline-flex min-h-[44px] flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[38px] sm:flex-initial sm:px-3 sm:text-sm"
            >
              <CalendarClock
                className="hidden h-4 w-4 shrink-0 sm:inline-block"
                style={{ color: accentTextOnLight }}
                aria-hidden="true"
              />
              <span>Lịch học</span>
            </Link>
            {loggedInUser ? (
              <>
                <Link
                  href={loggedInUser.dashboardHref}
                  className="inline-flex min-h-[44px] flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-semibold shadow-xs transition-opacity hover:opacity-90 sm:min-h-[38px] sm:flex-initial sm:px-3.5 sm:text-sm"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <span>{loggedInUser.dashboardLabel}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </Link>
                <LogoutButton scope="tenant" />
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-semibold shadow-xs transition-opacity hover:opacity-90 sm:min-h-[38px] sm:flex-initial sm:px-3.5 sm:text-sm"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <LogIn className="hidden h-4 w-4 shrink-0 sm:inline-block" aria-hidden="true" />
                  <span>Đăng nhập</span>
                </Link>
                <Link
                  href="/register"
                  className="inline-flex min-h-[44px] flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[38px] sm:flex-initial sm:px-3.5 sm:text-sm"
                >
                  <UserPlus className="hidden h-4 w-4 shrink-0 sm:inline-block" aria-hidden="true" />
                  <span>Đăng ký</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6 sm:py-10">
        {/* Hero: Teacher Profile + Editorial Accent + Unified KPI Ribbon */}
        <section className="wdh-card overflow-hidden">
          <div className="grid gap-8 p-6 sm:p-9 lg:grid-cols-[1fr_270px] lg:items-center">
            <div className="space-y-4">
              {branding.enrollmentBanner && (
                <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.06em]" style={{ color: accentTextOnLight }}>
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: accentColor }}
                    aria-hidden="true"
                  />
                  <span>{branding.enrollmentBanner}</span>
                </div>
              )}

              <div>
                <h1 className="text-2xl font-bold tracking-[-0.03em] text-[#0F172A] sm:text-4xl">
                  {branding.brandName}
                </h1>
                <p className="mt-1.5 text-sm font-semibold text-[#475569] sm:text-base">
                  Giáo viên phụ trách:{" "}
                  <span style={{ color: accentTextOnLight }}>
                    {branding.teacherName}
                  </span>
                </p>
              </div>

              <p className="max-w-[65ch] whitespace-pre-line text-sm leading-relaxed text-[#475569] sm:text-base">
                {branding.teacherBio ||
                  "Nền tảng học tập, luyện đề chuẩn GDPT 2018 và đồng hành sát sao cùng từng học sinh từ kiến thức nền tảng tới mục tiêu điểm cao."}
              </p>

              <div className="flex flex-wrap gap-2.5 pt-1">
                {trialExams.length > 0 && (
                  <a
                    href="#goc-thi-thu"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold shadow-xs transition-opacity hover:opacity-90"
                    style={{ backgroundColor: accentColor, color: accentForeground }}
                  >
                    <FileText className="h-4 w-4" />
                    <span>Làm đề thi thử miễn phí</span>
                  </a>
                )}
                {!loggedInUser && (
                  <Link
                    href="/register"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-5 py-2.5 text-sm font-semibold text-[#0F172A] shadow-xs hover:bg-[#F8FAFC]"
                  >
                    <UserPlus className="h-4 w-4 text-[#1D4ED8]" />
                    <span>Đăng ký vào lớp</span>
                  </Link>
                )}
                <a
                  href="#lien-he"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-medium text-[#334155] hover:bg-[#F8FAFC]"
                >
                  <Phone className="h-4 w-4 text-[#475569]" />
                  <span>Liên hệ tư vấn</span>
                </a>
              </div>
            </div>

            {branding.teacherAvatarUrl ? (
              <div className="mx-auto w-56 overflow-hidden rounded-2xl border border-[#D5DDE8] bg-[#F8FAFC] shadow-xs lg:w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={branding.teacherAvatarUrl}
                  alt={branding.teacherName}
                  className="aspect-[4/5] w-full object-cover"
                />
              </div>
            ) : (
              <div className="mx-auto flex w-full max-w-[270px] flex-col items-center justify-center rounded-2xl border border-[#D5DDE8] bg-[#F8FAFC] p-6 text-center">
                <div
                  className="flex h-14 w-14 items-center justify-center rounded-2xl shadow-xs"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <GraduationCap className="h-7 w-7" />
                </div>
                <p className="mt-3.5 text-base font-bold text-[#0F172A]">
                  {branding.teacherName}
                </p>
                <p className="mt-1 text-xs font-medium text-[#475569]">
                  {branding.brandName}
                </p>
                <div className="mt-4 flex w-full items-center justify-center gap-3 border-t border-[#E2E8F0] pt-3.5 text-xs tabular-nums text-[#475569]">
                  <span>
                    <strong className="text-[#0F172A]">{scheduledClasses.length || enrollingClasses.length}</strong> lớp mở
                  </span>
                  {trialExams.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        <strong className="text-[#0F172A]">{trialExams.length}</strong> đề thi thử
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Unified KPI ribbon flush at bottom of hero card */}
          {branding.kpiItems.length > 0 && (
            <div className="grid grid-cols-2 divide-x divide-y divide-[#E2E8F0] border-t border-[#E2E8F0] bg-[#F8FAFC] sm:grid-cols-3 lg:grid-cols-4 lg:divide-y-0">
              {branding.kpiItems.map((kpi, idx) => (
                <div
                  key={`${kpi.label}-${idx}`}
                  className="px-5 py-4"
                >
                  <div
                    className="font-sans text-xl font-extrabold leading-tight tabular-nums sm:text-2xl"
                    style={{ color: accentTextOnLight }}
                  >
                    {kpi.value}
                  </div>
                  <div className="mt-1 text-xs font-semibold text-[#0F172A]">
                    {kpi.label}
                  </div>
                  {kpi.sublabel && (
                    <div className="mt-0.5 text-xs text-[#475569]">
                      {kpi.sublabel}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Weekly Schedule Table & Enrolling Highlights */}
        {(scheduledClasses.length > 0 || enrollingClasses.length > 0) && (
          <section id="lich-hoc" className="space-y-6">
            {scheduledClasses.length > 0 ? (
              <WeeklyScheduleTable
                title={branding.scheduleTitle}
                subtitle={branding.scheduleSubtitle}
                classes={scheduledClasses}
                accentColor={accentColor}
                registerHref={
                  loggedInUser ? loggedInUser.dashboardHref : "/register"
                }
                showJoinCodes={true}
                isTeacherView={isTeacherView}
                headerAction={
                  <Link
                    href="/lich-hoc"
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] shadow-xs hover:bg-[#EFF6FF] sm:min-h-[38px]"
                  >
                    <span>Xem trang thời khóa biểu đầy đủ</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                }
              />
            ) : (
              <div>
                <h2 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A]">
                  Lớp đang tuyển sinh &amp; Lịch học tuần
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  Lịch học cố định theo từng ca học — phụ huynh &amp; học sinh đăng ký nhận mã lớp hoặc nhắn Zalo giáo viên để được xếp ca phù hợp.
                </p>
              </div>
            )}

            {fallbackEnrollingClasses.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
                    Lớp đang mở tuyển sinh · Mã vào lớp nhanh
                  </h3>
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  {fallbackEnrollingClasses.map((cls) => (
                    <article
                      key={cls.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-[#D5DDE8] bg-white p-5"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {cls.gradeLevel && (
                            <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#1D4ED8]">
                              {cls.gradeLevel}
                            </span>
                          )}
                          <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#047857]">
                            Đang tuyển sinh
                          </span>
                        </div>
                        <h4 className="text-base font-bold text-[#18181B]">
                          {cls.courseTitle} — {cls.name}
                        </h4>
                        {cls.scheduleText ? (
                          <p className="flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8]">
                            <CalendarClock className="h-4 w-4 shrink-0" />
                            <span>{cls.scheduleText}</span>
                          </p>
                        ) : (
                          <p className="text-xs text-[#52525B]">
                            Liên hệ giáo viên để xem khung giờ chi tiết.
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between border-t border-[#D5DDE8] pt-3">
                        <span className="text-xs text-[#52525B]">
                          Mã lớp:{" "}
                          <strong className="font-mono text-[#18181B]">{cls.joinCode}</strong>
                        </span>
                        <Link
                          href={
                            isTeacherView
                              ? "/admin"
                              : buildScheduleClassCtaHref(
                                  loggedInUser
                                    ? loggedInUser.dashboardHref
                                    : "/register",
                                  { isEnrolling: true, joinCode: cls.joinCode }
                                )
                          }
                          className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[36px]"
                        >
                          <span>
                            {isTeacherView ? "Quản lý lớp học" : "Đăng ký lớp"}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Freemium Trial Exams Corner (6B) */}
        {trialExams.length > 0 && (
          <section id="goc-thi-thu" className="space-y-4">
            <div>
              <h2 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A]">
                Góc đề thi thử miễn phí (Chuẩn GDPT 2018)
              </h2>
              <p className="mt-1 text-sm text-[#475569]">
                Làm thử không cần đăng nhập — chấm điểm ngay lập tức và đăng ký nhanh để mở khóa lời giải chi tiết.
              </p>
            </div>

            {trialExams.length === 1 ? (
              <article className="wdh-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
                <div className="space-y-1.5">
                  <span className="inline-flex rounded-md border border-[#FCD34D] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
                    Thi thử miễn phí
                  </span>
                  <h3 className="text-lg font-bold text-[#0F172A]">
                    {trialExams[0]!.title}
                  </h3>
                  <p className="text-xs font-medium text-[#475569] tabular-nums">
                    {trialExams[0]!.durationMinutes} phút · {trialExams[0]!.questionCount} câu ·
                    Thang {trialExams[0]!.totalMaxScore} điểm
                  </p>
                </div>

                <Link
                  href={`/trial-exams/${trialExams[0]!.id}`}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold shadow-xs transition-opacity hover:opacity-90"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <span>Vào làm thử ngay</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </article>
            ) : (
              <div
                className={`grid gap-4 ${
                  trialExams.length === 2
                    ? "sm:grid-cols-2"
                    : "sm:grid-cols-2 lg:grid-cols-3"
                }`}
              >
                {trialExams.map((exam) => (
                  <article
                    key={exam.id}
                    className="wdh-card flex flex-col justify-between gap-4 p-5"
                  >
                    <div className="space-y-1.5">
                      <span className="inline-flex rounded-md border border-[#FCD34D] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
                        Thi thử miễn phí
                      </span>
                      <h3 className="text-base font-bold text-[#0F172A]">
                        {exam.title}
                      </h3>
                      <p className="text-xs font-medium text-[#475569] tabular-nums">
                        {exam.durationMinutes} phút · {exam.questionCount} câu ·
                        Thang {exam.totalMaxScore} điểm
                      </p>
                    </div>

                    <Link
                      href={`/trial-exams/${exam.id}`}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-xs transition-opacity hover:opacity-90"
                      style={{ backgroundColor: accentColor, color: accentForeground }}
                    >
                      <span>Vào làm thử ngay</span>
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Honor Roll (Privacy-masked by default) */}
        {honorRoll.length > 0 && (
          <section id="bang-vang" className="space-y-4">
            <div className="flex items-center gap-2">
              <Award className="h-5 w-5 text-[#B45309]" />
              <h2 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A]">
                Bảng vàng vinh danh
              </h2>
            </div>

            <div className="grid min-w-0 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {honorRoll.map((entry) => (
                <article
                  key={entry.id}
                  className="wdh-card flex min-w-0 items-start gap-3.5 overflow-hidden border-[#FDE68A] p-4"
                >
                  {entry.avatarUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={entry.avatarUrl}
                      alt={entry.displayName}
                      className="h-12 w-12 shrink-0 rounded-full border border-[#FDE68A] object-cover"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#FFFBEB] text-[#B45309] ring-1 ring-[#FDE68A]"
                    >
                      <Award className="h-5 w-5" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-bold text-[#0F172A]">
                      {entry.displayName}
                      {entry.classLabel ? (
                        <span className="font-normal text-[#475569]">
                          {" "}
                          · {entry.classLabel}
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-[#475569]">
                      {entry.achievement}
                    </p>
                    <span className="mt-1.5 inline-block rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-sans text-xs font-bold text-[#047857] tabular-nums">
                      {entry.scoreLabel}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Activity Gallery */}
        {branding.activityGallery.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A]">
              Bảng tin hoạt động lớp học
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {branding.activityGallery.map((photo) => (
                <figure
                  key={photo.id}
                  className="wdh-card overflow-hidden"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.imageUrl}
                    alt={photo.caption || "Hoạt động lớp học"}
                    loading="lazy"
                    className="aspect-[16/10] w-full object-cover"
                  />
                  {photo.caption && (
                    <figcaption className="px-4 py-3 text-xs text-[#475569]">
                      {photo.caption}
                    </figcaption>
                  )}
                </figure>
              ))}
            </div>
          </section>
        )}

        {/* Free Resources by Grade */}
        {resourcesByGrade.size > 0 && (
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-[#1D4ED8]" />
              <h2 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A]">
                Kho tài liệu miễn phí theo khối
              </h2>
            </div>

            <div
              className={`grid gap-4 ${
                resourcesByGrade.size === 1 ? "grid-cols-1" : "md:grid-cols-2"
              }`}
            >
              {Array.from(resourcesByGrade.entries()).map(([grade, items]) => (
                <div
                  key={grade}
                  className="wdh-card overflow-hidden"
                >
                  <div className="wdh-panel-head">
                    <h3 className="text-sm font-bold text-[#1D4ED8]">{grade}</h3>
                  </div>
                  <ul className="divide-y divide-[#E2E8F0] px-5 py-2">
                    {items.map((item) => (
                      <li key={item.id} className="py-3">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group flex min-h-[44px] items-start justify-between gap-3 py-1 text-sm font-semibold text-[#0F172A] hover:text-[#1D4ED8] sm:min-h-0 sm:py-0"
                        >
                          <div className="min-w-0 flex-1">
                            <div>{item.title}</div>
                            {item.description && (
                              <p className="mt-0.5 text-xs font-normal text-[#475569]">
                                {item.description}
                              </p>
                            )}
                          </div>
                          <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-[#475569] group-hover:text-[#1D4ED8]" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 1-Tap Contact & Google Map */}
        <section
          id="lien-he"
          className="wdh-card p-6 sm:p-8"
        >
          <div className={`grid gap-6 ${branding.googleMapEmbedUrl ? "lg:grid-cols-2" : "lg:grid-cols-[1.2fr_auto] lg:items-center"}`}>
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A]">
                  Liên hệ 1 chạm với {branding.teacherName}
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  Nhắn Zalo hoặc gọi trực tiếp để được tư vấn lộ trình học và xếp ca phù hợp.
                </p>
              </div>

              {branding.addressText && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-sm text-[#0F172A]">
                  <MapPin
                    className="mt-0.5 h-4 w-4 shrink-0"
                    style={{ color: accentTextOnLight }}
                  />
                  <div>
                    <p className="text-xs font-semibold text-[#475569]">
                      Địa chỉ lớp học trực tiếp
                    </p>
                    <p className="mt-0.5 font-medium">{branding.addressText}</p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2.5">
                {branding.hotlinePhone && (
                  <a
                    href={`tel:${branding.hotlinePhone.replace(/[^0-9+]/g, "")}`}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-[#065F46]"
                  >
                    <Phone className="h-4 w-4" />
                    <span>Gọi {branding.hotlinePhone}</span>
                  </a>
                )}

                {branding.zaloPhone && (
                  <a
                    href={`https://zalo.me/${branding.zaloPhone.replace(/[^0-9]/g, "")}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-[#1E40AF]"
                  >
                    <MessageCircle className="h-4 w-4" />
                    <span>Nhắn Zalo</span>
                  </a>
                )}

                {branding.facebookUrl && (
                  <a
                    href={branding.facebookUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                  >
                    <ExternalLink className="h-4 w-4 text-[#475569]" />
                    <span>Facebook Fanpage</span>
                  </a>
                )}
              </div>

              {branding.zaloQrUrl && (
                <div className="inline-flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={branding.zaloQrUrl}
                    alt="Mã QR Zalo liên hệ"
                    className="h-24 w-24 rounded-lg bg-white p-1"
                  />
                  <div className="text-xs text-[#475569]">
                    <p className="font-semibold text-[#0F172A]">
                      Quét mã QR Zalo
                    </p>
                    <p className="mt-0.5">
                      Kết bạn nhanh với giáo viên để nhận tài liệu &amp; lịch khai giảng.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {branding.googleMapEmbedUrl && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                  <MapPin className="h-4 w-4 text-[#1D4ED8]" />
                  <span>Bản đồ địa chỉ lớp học offline</span>
                </div>
                <div className="aspect-[16/10] w-full overflow-hidden rounded-xl border border-[#D5DDE8] bg-[#F8FAFC]">
                  <iframe
                    src={branding.googleMapEmbedUrl}
                    title={`Bản đồ ${branding.brandName}`}
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    sandbox="allow-scripts allow-same-origin allow-popups"
                    className="h-full w-full border-0"
                  />
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
