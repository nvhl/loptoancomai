import Link from "next/link";
import { ArrowRight, CalendarClock } from "lucide-react";
import {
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
}: WeeklyScheduleTableProps) {
  const sections = groupClassesForScheduleTable(classes);
  if (sections.length === 0) {
    return null;
  }

  const effectiveTitle = title?.trim() || DEFAULT_SCHEDULE_TITLE;
  const effectiveSubtitle = subtitle?.trim() || DEFAULT_SCHEDULE_SUBTITLE;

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
              <th className="px-4 py-3.5 text-right w-[10%]">Đăng ký</th>
            </tr>
          </thead>
          <tbody>
            {sections.map((section) => (
              <GroupRows
                key={section.groupLabel}
                section={section}
                accentColor={accentColor}
                registerHref={registerHref}
                showJoinCodes={showJoinCodes}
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
                  className="grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 px-3.5 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#18181B]">{item.name}</p>
                    {item.name !== item.courseTitle && (
                      <p className="truncate text-[11px] text-[#52525B]">
                        {item.courseTitle}
                      </p>
                    )}
                    {showJoinCodes && (
                      <span className="mt-0.5 inline-block font-mono text-[10px] text-[#52525B]">
                        Mã: {item.joinCode}
                      </span>
                    )}
                  </div>
                  <div className="tabular-nums font-medium text-[#18181B]">
                    {item.slots.session1 ?? "Liên hệ cô"}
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
              ))}
            </div>
          </div>
        ))}
        <div className="border-t border-[#E4E3DD] bg-[#F8F7F4] p-3">
          <Link
            href={registerHref}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white"
            style={{ backgroundColor: accentColor }}
          >
            <CalendarClock className="h-4 w-4" />
            <span>Đăng ký tham gia lớp học</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

function GroupRows({
  section,
  accentColor,
  registerHref,
  showJoinCodes,
}: {
  section: ReturnType<typeof groupClassesForScheduleTable>[number];
  accentColor: string;
  registerHref: string;
  showJoinCodes: boolean;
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
            {showJoinCodes && (
              <div className="mt-1 font-mono text-[11px] text-[#52525B]">
                Mã lớp: <span className="font-semibold text-[#18181B]">{item.joinCode}</span>
              </div>
            )}
          </td>
          <td className="px-5 py-3.5 align-top tabular-nums font-medium text-[#18181B]">
            {item.slots.session1 ?? (
              <span className="text-xs font-normal text-[#52525B]">
                Liên hệ cô xếp lịch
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
            <Link
              href={registerHref}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
              style={{ backgroundColor: accentColor }}
            >
              <span>Vào lớp</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </td>
        </tr>
      ))}
    </>
  );
}
