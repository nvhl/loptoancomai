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
      <div>
        <h2 className="text-xl font-bold tracking-[-0.02em] text-[#18181B] sm:text-2xl">
          {effectiveTitle}
        </h2>
        <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-[#52525B]">
          {effectiveSubtitle}
        </p>
      </div>

      {/* Desktop & tablet 3-column Math House table */}
      <div className="hidden overflow-hidden rounded-2xl border border-[#E4E3DD] bg-white sm:block">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[#E4E3DD] bg-[#F8F7F4] text-xs font-bold uppercase tracking-wider text-[#52525B]">
              <th className="px-5 py-3.5 w-[34%]">Lớp</th>
              <th className="px-5 py-3.5 w-[28%]">Buổi 1</th>
              <th className="px-5 py-3.5 w-[28%]">Buổi 2</th>
              <th className="px-4 py-3.5 text-right w-[10%]">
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

      {/* Mobile compact 3-column table (zero horizontal squeeze on 375px+) */}
      <div className="overflow-hidden rounded-2xl border border-[#E4E3DD] bg-white sm:hidden">
        <div className="grid grid-cols-[1.2fr_1fr_1fr] gap-2 border-b border-[#E4E3DD] bg-[#F8F7F4] px-3.5 py-2.5 text-[11px] font-bold uppercase tracking-wider text-[#52525B]">
          <span>Lớp</span>
          <span>Buổi 1</span>
          <span>Buổi 2</span>
        </div>
        {sections.map((section) => (
          <div key={`m-${section.groupLabel}`}>
            <div className="border-y border-[#E4E3DD] bg-[#FFFBEB] px-3.5 py-2 text-xs font-bold text-[#92400E]">
              {section.groupLabel}
            </div>
            <div className="divide-y divide-[#E4E3DD]">
              {section.items.map((item) => (
                <div
                  key={`m-${item.id}`}
                  className="space-y-2.5 px-3.5 py-3 text-xs"
                >
                  <div className="grid grid-cols-[1.2fr_1fr_1fr] items-start gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#18181B]">{item.name}</p>
                      {item.name !== item.courseTitle && (
                        <p className="truncate text-[11px] text-[#52525B]">
                          {item.courseTitle}
                        </p>
                      )}
                      {showJoinCodes && item.isEnrolling && item.joinCode ? (
                        <span className="mt-0.5 inline-block font-mono text-[10px] text-[#52525B]">
                          Mã: {item.joinCode}
                        </span>
                      ) : item.isEnrolling === false ? (
                        <span className="mt-0.5 inline-block text-[10px] font-medium text-[#52525B]">
                          Đã đủ sĩ số
                        </span>
                      ) : null}
                    </div>
                    <div className="tabular-nums font-medium text-[#18181B]">
                      {item.slots.session1 ?? "Liên hệ giáo viên"}
                    </div>
                    <div className="tabular-nums font-medium text-[#18181B]">
                      {item.slots.session2 ?? "—"}
                      {item.slots.extra.length > 0 && (
                        <p className="mt-0.5 text-[11px] text-[#52525B]">
                          {item.slots.extra.join(" · ")}
                        </p>
                      )}
                    </div>
                  </div>
                  {item.isEnrolling && !isTeacherView && (
                    <div className="flex justify-end">
                      <Link
                        href={buildScheduleClassCtaHref(registerHref, item)}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
                        style={{
                          backgroundColor: safeAccentColor,
                          color: accentForeground,
                        }}
                      >
                        <span>Vào lớp</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
        {isTeacherView ? (
          <div className="border-t border-[#E4E3DD] bg-[#F8F7F4] p-3">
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
          <div className="border-t border-[#E4E3DD] bg-[#F8F7F4] p-3">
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
      <tr className="border-y border-[#E4E3DD] bg-[#FFFBEB]">
        <td
          colSpan={4}
          className="px-5 py-2 text-xs font-bold tracking-wide text-[#92400E]"
        >
          {section.groupLabel}
        </td>
      </tr>
      {section.items.map((item) => (
        <tr
          key={item.id}
          className="border-b border-[#E4E3DD] last:border-b-0 hover:bg-[#F8F7F4]/60"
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
          <td className="px-4 py-3.5 text-right align-top">
            {item.isEnrolling ? (
              isTeacherView ? (
                <Link
                  href="/admin"
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 sm:min-h-[36px]"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <span>Quản lý lớp học</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ) : (
                <Link
                  href={buildScheduleClassCtaHref(registerHref, item)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 sm:min-h-[36px]"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <span>Vào lớp</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )
            ) : (
              <span className="inline-flex items-center rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-2.5 py-1 text-xs font-medium text-[#52525B]">
                Đã đủ sĩ số
              </span>
            )}
          </td>
        </tr>
      ))}
    </>
  );
}
