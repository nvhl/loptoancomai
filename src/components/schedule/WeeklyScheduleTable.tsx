import Link from "next/link";
import { ArrowRight, CalendarClock } from "lucide-react";
import { getAccessibleForegroundColor } from "@/modules/branding/sanitize";
import {
  buildScheduleClassCtaHref,
  groupClassesForScheduleTable,
  type ScheduleTableClassItem,
} from "@/modules/branding/schedule";

interface WeeklyScheduleTableProps {
  title?: string | null;
  subtitle?: string | null;
  classes: ReadonlyArray<ScheduleTableClassItem>;
  accentColor?: string;
  registerHref?: string;
  showJoinCodes?: boolean;
  isTeacherView?: boolean;
  headerAction?: React.ReactNode;
}

export const DEFAULT_SCHEDULE_TITLE = "Lịch học năm học 2026–2027";
export const DEFAULT_SCHEDULE_SUBTITLE =
  "Mỗi lớp học 2 buổi một tuần, lịch cố định suốt năm học. Giờ trong bảng là giờ bắt đầu buổi học.";

export function WeeklyScheduleTable({
  title,
  subtitle,
  classes,
  accentColor = "#1d4ed8",
  registerHref = "/register",
  showJoinCodes = true,
  isTeacherView = false,
  headerAction,
}: WeeklyScheduleTableProps) {
  const sections = groupClassesForScheduleTable(classes);
  if (sections.length === 0) {
    return null;
  }

  const safeAccentColor = /^#[0-9A-Fa-f]{6}$/.test(accentColor.trim())
    ? accentColor.trim()
    : "#1d4ed8";
  const accentForeground = getAccessibleForegroundColor(safeAccentColor);

  const effectiveTitle = title?.trim() || DEFAULT_SCHEDULE_TITLE;
  const effectiveSubtitle = subtitle?.trim() || DEFAULT_SCHEDULE_SUBTITLE;
  const enrollingClasses = classes.filter((item) => item.isEnrolling === true);
  const mobileCtaHref =
    enrollingClasses.length === 1
      ? buildScheduleClassCtaHref(registerHref, enrollingClasses[0]!)
      : registerHref;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A] sm:text-2xl">
            {effectiveTitle}
          </h2>
          <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-[#475569]">
            {effectiveSubtitle}
          </p>
        </div>
        {headerAction ? <div className="shrink-0">{headerAction}</div> : null}
      </div>

      {/* Desktop & tablet 3-column Math House table */}
      <div className="wdh-card hidden overflow-hidden sm:block">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
              <th className="w-[34%] px-5 py-3.5">Lớp</th>
              <th className="w-[25%] px-5 py-3.5">Buổi 1</th>
              <th className="w-[25%] px-5 py-3.5">Buổi 2</th>
              <th className="w-[16%] whitespace-nowrap px-4 py-3.5 text-right">
                {isTeacherView ? "Quản lý" : "Đăng ký"}
              </th>
            </tr>
          </thead>
          <tbody>
            {sections.map((section) => (
              <GroupRows
                key={section.groupLabel}
                section={section}
                accentColor={safeAccentColor}
                accentForeground={accentForeground}
                registerHref={registerHref}
                showJoinCodes={showJoinCodes}
                isTeacherView={isTeacherView}
              />
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile class schedule cards (zero column squeeze & unclipped titles on 360px+) */}
      <div className="wdh-card overflow-hidden sm:hidden">
        {sections.map((section) => (
          <div key={`m-${section.groupLabel}`}>
            <div className="border-y border-[#E2E8F0] bg-[#EFF6FF]/75 px-3.5 py-2 text-xs font-bold text-[#1E3A8A] first:border-t-0">
              {section.groupLabel}
            </div>
            <div className="divide-y divide-[#E2E8F0]">
              {section.items.map((item) => (
                <div
                  key={`m-${item.id}`}
                  className="space-y-2.5 px-3.5 py-3.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold leading-snug text-[#0F172A]">
                        {item.name}
                      </p>
                      {item.name !== item.courseTitle && (
                        <p className="mt-0.5 text-xs leading-snug text-[#475569]">
                          {item.courseTitle}
                        </p>
                      )}
                    </div>
                    {showJoinCodes && item.isEnrolling && item.joinCode ? (
                      <span className="shrink-0 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1D4ED8]">
                        Mã: {item.joinCode}
                      </span>
                    ) : item.isEnrolling === false ? (
                      <span className="shrink-0 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-[#475569]">
                        Đã đủ sĩ số
                      </span>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
                      <p className="text-[11px] font-medium text-[#475569]">
                        Buổi 1
                      </p>
                      <p className="mt-0.5 font-semibold text-[#0F172A] tabular-nums">
                        {item.slots.session1 ?? "Liên hệ giáo viên"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
                      <p className="text-[11px] font-medium text-[#475569]">
                        Buổi 2
                      </p>
                      <p className="mt-0.5 font-semibold text-[#0F172A] tabular-nums">
                        {item.slots.session2 ?? "—"}
                      </p>
                    </div>
                    {item.slots.extra.length > 0 && (
                      <div className="col-span-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
                        <p className="text-[11px] font-medium text-[#475569]">
                          Buổi bổ sung
                        </p>
                        <p className="mt-0.5 font-semibold text-[#0F172A] tabular-nums">
                          {item.slots.extra.join(" · ")}
                        </p>
                      </div>
                    )}
                  </div>

                  {item.isEnrolling && !isTeacherView && (
                    <Link
                      href={buildScheduleClassCtaHref(registerHref, item)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
                      style={{
                        backgroundColor: safeAccentColor,
                        color: accentForeground,
                      }}
                    >
                      <span>Vào lớp</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
        {isTeacherView ? (
          <div className="border-t border-[#D5DDE8] bg-[#F8FAFC] p-3">
            <Link
              href="/admin"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90"
              style={{ backgroundColor: safeAccentColor, color: accentForeground }}
            >
              <span>Quản lý lớp học</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        ) : enrollingClasses.length > 0 ? (
          <div className="border-t border-[#D5DDE8] bg-[#F8FAFC] p-3">
            <Link
              href={mobileCtaHref}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90"
              style={{ backgroundColor: safeAccentColor, color: accentForeground }}
            >
              <CalendarClock className="h-4 w-4" aria-hidden="true" />
              <span>Đăng ký tham gia lớp học</span>
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function GroupRows({
  section,
  accentColor,
  accentForeground,
  registerHref,
  showJoinCodes,
  isTeacherView,
}: {
  section: ReturnType<typeof groupClassesForScheduleTable>[number];
  accentColor: string;
  accentForeground: string;
  registerHref: string;
  showJoinCodes: boolean;
  isTeacherView: boolean;
}) {
  return (
    <>
      <tr className="border-y border-[#E2E8F0] bg-[#EFF6FF]/75">
        <td
          colSpan={4}
          className="px-5 py-2 text-xs font-bold tracking-wide text-[#1E3A8A]"
        >
          {section.groupLabel}
        </td>
      </tr>
      {section.items.map((item) => (
        <tr
          key={item.id}
          className="border-b border-[#E2E8F0] last:border-b-0 hover:bg-[#F8FAFC]"
        >
          <td className="px-5 py-3.5 align-top">
            <div className="font-semibold text-[#18181B]">{item.name}</div>
            {item.name !== item.courseTitle && (
              <div className="mt-0.5 text-xs text-[#52525B]">
                {item.courseTitle}
              </div>
            )}
            {showJoinCodes && item.isEnrolling && item.joinCode ? (
              <div className="mt-1 font-mono text-[11px] text-[#52525B]">
                Mã lớp:{" "}
                <span className="font-semibold text-[#18181B]">
                  {item.joinCode}
                </span>
              </div>
            ) : null}
          </td>
          <td className="px-5 py-3.5 align-top tabular-nums font-medium text-[#18181B]">
            {item.slots.session1 ?? (
              <span className="text-xs font-normal text-[#52525B]">
                Liên hệ giáo viên xếp lịch
              </span>
            )}
          </td>
          <td className="px-5 py-3.5 align-top tabular-nums font-medium text-[#18181B]">
            {item.slots.session2 ?? "—"}
            {item.slots.extra.length > 0 && (
              <div className="mt-1 text-xs font-normal text-[#52525B]">
                {item.slots.extra.join(" · ")}
              </div>
            )}
          </td>
          <td className="whitespace-nowrap px-4 py-3.5 text-right align-top">
            {item.isEnrolling ? (
              isTeacherView ? (
                <Link
                  href="/admin"
                  className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 sm:min-h-[36px]"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <span>Quản lý lớp học</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </Link>
              ) : (
                <Link
                  href={buildScheduleClassCtaHref(registerHref, item)}
                  className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 sm:min-h-[36px]"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <span>Vào lớp</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </Link>
              )
            ) : (
              <span className="inline-flex items-center whitespace-nowrap rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-2.5 py-1 text-xs font-medium text-[#52525B]">
                Đã đủ sĩ số
              </span>
            )}
          </td>
        </tr>
      ))}
    </>
  );
}
