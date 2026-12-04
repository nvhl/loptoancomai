import {
  MAX_SHORT_ANSWER_LENGTH,
  roundScore,
  studentAnswersPayloadSchema,
  type ExamQuestionsSchema,
  type StudentAnswersPayload,
} from "@/modules/exams/schema";

export interface TrialPersistedState {
  submissionId?: string;
  accessToken?: string;
  startedAtMs: number;
  answers: StudentAnswersPayload;
}

const IMAGE_SHEET_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".avif",
]);

export function getTrialStorageKey(examId: string): string {
  return `wdh_trial_state_${examId}`;
}

export function serializeTrialPersistedState(state: TrialPersistedState): string {
  return JSON.stringify(state);
}

export function parseTrialPersistedState(
  raw: string | null
): TrialPersistedState | null {
  if (!raw || typeof raw !== "string") {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (
    typeof record.startedAtMs !== "number" ||
    !Number.isFinite(record.startedAtMs) ||
    record.startedAtMs <= 0
  ) {
    return null;
  }

  const parsedAnswers = studentAnswersPayloadSchema.safeParse(
    record.answers ?? {}
  );
  if (!parsedAnswers.success) {
    return null;
  }

  const submissionId =
    typeof record.submissionId === "string" && record.submissionId.trim()
      ? record.submissionId.trim()
      : undefined;
  const accessToken =
    typeof record.accessToken === "string" &&
    record.accessToken.trim().length >= 10 &&
    record.accessToken.trim().length <= 200
      ? record.accessToken.trim()
      : undefined;

  return {
    ...(submissionId && accessToken ? { submissionId, accessToken } : {}),
    startedAtMs: record.startedAtMs,
    answers: parsedAnswers.data,
  };
}

export function buildTrialHandoffUrl(
  currentHref: string,
  submissionId?: string | null,
  accessToken?: string | null
): string {
  if (!currentHref) {
    return "";
  }

  const cleanHref = stripTrialHandoffFromUrl(currentHref);
  const sub = typeof submissionId === "string" ? submissionId.trim() : "";
  const token = typeof accessToken === "string" ? accessToken.trim() : "";
  if (!sub || !token) {
    return cleanHref;
  }

  try {
    const url = new URL(cleanHref);
    const hashParams = new URLSearchParams();
    hashParams.set("submissionId", sub);
    hashParams.set("accessToken", token);
    url.hash = hashParams.toString();
    return url.toString();
  } catch {
    return cleanHref;
  }
}

export function parseTrialHandoffFromLocation(
  href: string
): { submissionId: string; accessToken: string } | null {
  if (!href) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }

  const rawHash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
  if (rawHash) {
    const hashParams = new URLSearchParams(rawHash);
    const sub = hashParams.get("submissionId")?.trim() ?? "";
    const token = hashParams.get("accessToken")?.trim() ?? "";
    if (sub && token.length >= 10 && token.length <= 200) {
      return { submissionId: sub, accessToken: token };
    }
  }

  const querySub = url.searchParams.get("submissionId")?.trim() ?? "";
  const queryToken = url.searchParams.get("accessToken")?.trim() ?? "";
  if (querySub && queryToken.length >= 10 && queryToken.length <= 200) {
    return { submissionId: querySub, accessToken: queryToken };
  }

  return null;
}

export function stripTrialHandoffFromUrl(href: string): string {
  if (!href) {
    return "";
  }

  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }

  url.searchParams.delete("submissionId");
  url.searchParams.delete("accessToken");

  const rawHash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
  if (rawHash && (rawHash.includes("submissionId=") || rawHash.includes("accessToken="))) {
    const hashParams = new URLSearchParams(rawHash);
    hashParams.delete("submissionId");
    hashParams.delete("accessToken");
    const nextHash = hashParams.toString();
    url.hash = nextHash ? nextHash : "";
  }

  return url.toString();
}

export function formatTrialDurationMs(
  ms: number,
  rounding: "ceil" | "floor" = "ceil"
): string {
  const clampedMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSeconds =
    rounding === "floor"
      ? Math.floor(clampedMs / 1000)
      : Math.ceil(clampedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (value: number) => String(value).padStart(2, "0");
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function isImageSheetUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) {
    return false;
  }
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    for (const ext of IMAGE_SHEET_EXTENSIONS) {
      if (pathname.endsWith(ext)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function toggleShortAnswerSign(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("-")) {
    return trimmed.slice(1);
  }
  if (trimmed.startsWith("+")) {
    const candidate = `-${trimmed.slice(1)}`;
    return candidate.length <= MAX_SHORT_ANSWER_LENGTH ? candidate : trimmed;
  }
  const candidate = `-${trimmed}`;
  return candidate.length <= MAX_SHORT_ANSWER_LENGTH ? candidate : trimmed;
}

export function getTrialQuestionBreakdown(schema: ExamQuestionsSchema): {
  objectiveCount: number;
  part4Count: number;
  maxAutoScore: number;
  part4MaxScore: number;
} {
  const objectiveCount =
    schema.part1.length + schema.part2.length + schema.part3.length;
  const part4Count = schema.part4.length;
  let maxAutoScore = 0;
  for (const q of [...schema.part1, ...schema.part2, ...schema.part3]) {
    maxAutoScore += q.maxScore;
  }
  let part4MaxScore = 0;
  for (const q of schema.part4) {
    part4MaxScore += q.maxScore;
  }
  return {
    objectiveCount,
    part4Count,
    maxAutoScore: roundScore(maxAutoScore),
    part4MaxScore: roundScore(part4MaxScore),
  };
}

export const TRIAL_PDF_REFRESH_INTERVAL_MS = 90 * 60 * 1000;

export function countTrialAnsweredQuestions(
  schema: ExamQuestionsSchema,
  answers: StudentAnswersPayload
): { answered: number; total: number } {
  let answered = 0;

  for (const q of schema.part1) {
    const choice = answers.part1?.[String(q.questionNumber)];
    if (choice === "A" || choice === "B" || choice === "C" || choice === "D") {
      answered += 1;
    }
  }

  for (const q of schema.part2) {
    const quad = answers.part2?.[String(q.questionNumber)];
    if (
      Array.isArray(quad) &&
      quad.length === 4 &&
      quad.every((item) => typeof item === "boolean")
    ) {
      answered += 1;
    }
  }

  for (const q of schema.part3) {
    const val = answers.part3?.[String(q.questionNumber)];
    if (typeof val === "string" && val.trim().length > 0) {
      answered += 1;
    }
  }

  const total =
    schema.part1.length + schema.part2.length + schema.part3.length;

  return { answered, total };
}

const TRIAL_TF_SUBLABELS = ["a", "b", "c", "d"] as const;

export function formatTrialStudentAnswerLabel(
  part: 1 | 2 | 3,
  questionNumber: number,
  answers?: StudentAnswersPayload | null
): string {
  const key = String(questionNumber);
  if (!answers) {
    return part === 3 ? "Chưa nhập" : "Chưa chọn";
  }

  if (part === 1) {
    const choice = answers.part1?.[key];
    return choice ? choice : "Chưa chọn";
  }

  if (part === 2) {
    const quad = answers.part2?.[key];
    if (!Array.isArray(quad) || quad.every((v) => v === null || v === undefined)) {
      return "Chưa chọn";
    }
    return TRIAL_TF_SUBLABELS.map((lbl, idx) => {
      const val = quad[idx];
      if (val === true) return `${lbl}-Đ`;
      if (val === false) return `${lbl}-S`;
      return `${lbl}-—`;
    }).join(" · ");
  }

  const raw = answers.part3?.[key];
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  return trimmed ? trimmed : "Chưa nhập";
}
