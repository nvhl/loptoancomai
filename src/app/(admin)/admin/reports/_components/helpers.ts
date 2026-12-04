export const TRIAL_LEADS_PAGE_SIZE = 20;

export interface LeadPaginatedResult<T> {
  items: T[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
}

export function paginateLeadItems<T>(
  allItems: ReadonlyArray<T>,
  requestedPage: number,
  pageSize = TRIAL_LEADS_PAGE_SIZE
): LeadPaginatedResult<T> {
  const safePageSize = Math.max(1, pageSize);
  const totalItems = allItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const currentPage = Math.min(Math.max(1, requestedPage), totalPages);
  const startIndex = (currentPage - 1) * safePageSize;
  const items = allItems.slice(startIndex, startIndex + safePageSize);
  const endIndex = startIndex + items.length;
  return {
    items,
    totalItems,
    totalPages,
    currentPage,
    startIndex,
    endIndex,
  };
}

export function buildReportExcelExportUrl(input: {
  scope: "EXAM" | "CHAPTER" | "TERM";
  targetId: string;
  classGroupId: string;
  includeAttendance: boolean;
  attendanceMonth: string;
}): string | null {
  if (!input.targetId) return null;
  const params = new URLSearchParams({
    scope: input.scope,
    targetId: input.targetId,
    includeAttendance: input.includeAttendance ? "true" : "false",
  });
  if (input.classGroupId) {
    params.set("classGroupId", input.classGroupId);
  }
  if (input.includeAttendance && input.attendanceMonth) {
    params.set("attendanceMonth", input.attendanceMonth);
  }
  return `/api/admin/reports/export-excel?${params.toString()}`;
}

export function buildTrialLeadsCsvUrl(status: string, search: string): string {
  const params = new URLSearchParams({ format: "csv" });
  if (status && status !== "ALL") {
    params.set("status", status);
  }
  const trimmedSearch = search.trim();
  if (trimmedSearch) {
    params.set("search", trimmedSearch);
  }
  return `/api/admin/trial-leads?${params.toString()}`;
}

export function extractDownloadFilename(
  contentDisposition: string | null,
  fallback: string
): string {
  if (!contentDisposition) return fallback;
  const utf8Match = /filename\*=UTF-8''([^;\r\n]+)/i.exec(contentDisposition);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim());
      if (decoded) return decoded;
    } catch {
      // ignore malformed URI
    }
  }
  const plainMatch = /filename="([^"\r\n]+)"/i.exec(contentDisposition);
  if (plainMatch?.[1]?.trim()) {
    return plainMatch[1].trim();
  }
  return fallback;
}
