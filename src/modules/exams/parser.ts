import { ExamValidationError } from "./domain-errors";
import {
  MAX_QUESTION_NUMBER,
  MAX_SHORT_ANSWER_LENGTH,
  type Part1Choice,
  type TrueFalseQuad,
} from "./schema";

const PART1_CHOICE_SET = new Set<string>(["A", "B", "C", "D"]);
const PART1_ENTRY_REGEX =
  /^(?:(?:câu|cau)\s*)?(\d+)\s*(?:[.):\-]\s*)?([A-Za-z])(?=$|[\s,;]|\.(?:$|[\s,;]))/i;

const PART2_SEGMENT_PREFIX_REGEX =
  /^(?:(?:câu|cau)\s*)?(\d+)\s*(?:[.):\-]\s*|\s+)(.*)$/i;
const PART2_SUBLABEL_DETECT_REGEX = /(?:^|[\s,\-])[a-d]\s*[.):]/i;
const PART2_SUBLABELED_ITEM_REGEX =
  /^([a-d])\s*[.):]\s*([ĐđDdTtSsFf])(?=$|[\s,\-])/i;

const PART3_LINE_REGEX =
  /^(?:(?:câu|cau)\s*)?(\d+)\s*(?:[.):\-]\s*|\s+)(.*)$/i;

function parseValidQuestionNumber(rawNum: string, partLabel: string): string {
  const parsed = Number(rawNum);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_QUESTION_NUMBER) {
    throw new ExamValidationError(
      `${partLabel} có số câu không hợp lệ: "${rawNum}". Chỉ chấp nhận từ 1 đến ${MAX_QUESTION_NUMBER}.`,
      "INVALID_QUESTION_NUMBER"
    );
  }
  return String(parsed);
}

function parseTruthChar(ch: string, qKey: string): boolean {
  if (ch === "Đ" || ch === "đ" || ch === "D" || ch === "d" || ch === "T" || ch === "t") {
    return true;
  }
  if (ch === "S" || ch === "s" || ch === "F" || ch === "f") {
    return false;
  }
  throw new ExamValidationError(
    `Phần II câu ${qKey} chứa ký tự đáp án không hợp lệ: "${ch}". Chỉ chấp nhận Đ/S/D/T/F.`,
    "INVALID_PART2_ANSWER"
  );
}

/**
 * Parse Part I (multiple choice A-D) answer text into `{ [questionNumber]: Part1Choice }`.
 */
export function parsePart1AnswerText(
  rawText: string
): Record<string, Part1Choice> {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    throw new ExamValidationError(
      "Vui lòng nhập đáp án Phần I.",
      "EMPTY_PART1_ANSWER_TEXT"
    );
  }

  const result: Record<string, Part1Choice> = {};
  let cursor = 0;

  while (cursor < rawText.length) {
    const sepMatch = /^(?:[\s,;]+|\.(?=$|[\s,;]))+/.exec(
      rawText.slice(cursor)
    );
    if (sepMatch) {
      cursor += sepMatch[0].length;
    }
    if (cursor >= rawText.length) {
      break;
    }

    const slice = rawText.slice(cursor);
    const match = PART1_ENTRY_REGEX.exec(slice);
    if (!match) {
      const badToken = slice.split(/[\s,;]+/, 1)[0] ?? slice;
      throw new ExamValidationError(
        `Không thể phân tích đáp án Phần I tại "${badToken}".`,
        "INVALID_PART1_SYNTAX"
      );
    }

    const qKey = parseValidQuestionNumber(match[1], "Phần I");
    const letter = match[2].toUpperCase();
    if (!PART1_CHOICE_SET.has(letter)) {
      throw new ExamValidationError(
        `Phần I câu ${qKey} có đáp án không hợp lệ ("${match[2]}"). Chỉ chấp nhận A, B, C, D.`,
        "INVALID_PART1_CHOICE"
      );
    }

    if (Object.prototype.hasOwnProperty.call(result, qKey)) {
      throw new ExamValidationError(
        `Phần I bị trùng lặp đáp án cho câu ${qKey}.`,
        "DUPLICATE_PART1_QUESTION"
      );
    }

    result[qKey] = letter as Part1Choice;
    cursor += match[0].length;
  }

  if (Object.keys(result).length === 0) {
    throw new ExamValidationError(
      "Vui lòng nhập ít nhất 1 đáp án Phần I.",
      "EMPTY_PART1_ANSWER_TEXT"
    );
  }

  return result;
}

function parsePart2Body(body: string, qKey: string): TrueFalseQuad {
  const trimmed = body.trim();
  if (!trimmed) {
    throw new ExamValidationError(
      `Phần II câu ${qKey} thiếu 4 đáp án Đúng/Sai.`,
      "INVALID_PART2_ANSWER"
    );
  }

  if (PART2_SUBLABEL_DETECT_REGEX.test(trimmed)) {
    const expectedLabels = ["a", "b", "c", "d"] as const;
    const values: boolean[] = [];
    let cursor = 0;

    while (cursor < trimmed.length) {
      const sepMatch = /^[\s,\-]+/.exec(trimmed.slice(cursor));
      if (sepMatch) {
        cursor += sepMatch[0].length;
      }
      if (cursor >= trimmed.length) {
        break;
      }

      const slice = trimmed.slice(cursor);
      const match = PART2_SUBLABELED_ITEM_REGEX.exec(slice);
      if (!match) {
        const badToken = slice.split(/[\s,]+/, 1)[0] ?? slice;
        throw new ExamValidationError(
          `Phần II câu ${qKey} có định dạng ý con không hợp lệ tại "${badToken}".`,
          "INVALID_PART2_SYNTAX"
        );
      }

      const label = match[1].toLowerCase();
      const expected = expectedLabels[values.length];
      if (!expected || label !== expected) {
        throw new ExamValidationError(
          `Phần II câu ${qKey} phải đủ đúng 4 ý theo thứ tự a, b, c, d.`,
          "INVALID_PART2_COUNT"
        );
      }

      values.push(parseTruthChar(match[2], qKey));
      cursor += match[0].length;
    }

    if (values.length !== 4) {
      throw new ExamValidationError(
        `Phần II câu ${qKey} phải có đúng 4 ý Đúng/Sai (nhận được ${values.length}).`,
        "INVALID_PART2_COUNT"
      );
    }

    return [values[0], values[1], values[2], values[3]];
  }

  const values: boolean[] = [];
  for (const ch of trimmed) {
    if (/[\s,\-\/]/.test(ch)) {
      continue;
    }
    values.push(parseTruthChar(ch, qKey));
  }

  if (values.length !== 4) {
    throw new ExamValidationError(
      `Phần II câu ${qKey} phải có đúng 4 ý Đúng/Sai (nhận được ${values.length}).`,
      "INVALID_PART2_COUNT"
    );
  }

  return [values[0], values[1], values[2], values[3]];
}

/**
 * Parse Part II (True/False 4-item quad) answer text into `{ [questionNumber]: TrueFalseQuad }`.
 */
export function parsePart2AnswerText(
  rawText: string
): Record<string, TrueFalseQuad> {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    throw new ExamValidationError(
      "Vui lòng nhập đáp án Phần II.",
      "EMPTY_PART2_ANSWER_TEXT"
    );
  }

  const segments = rawText
    .split(/[\r\n;]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  if (segments.length === 0) {
    throw new ExamValidationError(
      "Vui lòng nhập ít nhất 1 đáp án Phần II.",
      "EMPTY_PART2_ANSWER_TEXT"
    );
  }

  const result: Record<string, TrueFalseQuad> = {};
  for (const segment of segments) {
    const match = PART2_SEGMENT_PREFIX_REGEX.exec(segment);
    if (!match) {
      throw new ExamValidationError(
        `Không thể phân tích đáp án Phần II tại "${segment}".`,
        "INVALID_PART2_SYNTAX"
      );
    }

    const qKey = parseValidQuestionNumber(match[1], "Phần II");
    if (Object.prototype.hasOwnProperty.call(result, qKey)) {
      throw new ExamValidationError(
        `Phần II bị trùng lặp đáp án cho câu ${qKey}.`,
        "DUPLICATE_PART2_QUESTION"
      );
    }

    result[qKey] = parsePart2Body(match[2], qKey);
  }

  return result;
}

/**
 * Parse Part III (short answer, semicolon-separated accepted variants per line)
 * into `{ [questionNumber]: string[] }`.
 */
export function parsePart3AnswerText(
  rawText: string
): Record<string, string[]> {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    throw new ExamValidationError(
      "Vui lòng nhập đáp án Phần III.",
      "EMPTY_PART3_ANSWER_TEXT"
    );
  }

  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    throw new ExamValidationError(
      "Vui lòng nhập ít nhất 1 đáp án Phần III.",
      "EMPTY_PART3_ANSWER_TEXT"
    );
  }

  const result: Record<string, string[]> = {};
  for (const line of lines) {
    const match = PART3_LINE_REGEX.exec(line);
    if (!match) {
      throw new ExamValidationError(
        `Không thể phân tích đáp án Phần III tại "${line}".`,
        "INVALID_PART3_SYNTAX"
      );
    }

    const qKey = parseValidQuestionNumber(match[1], "Phần III");
    if (Object.prototype.hasOwnProperty.call(result, qKey)) {
      throw new ExamValidationError(
        `Phần III bị trùng lặp đáp án cho câu ${qKey}.`,
        "DUPLICATE_PART3_QUESTION"
      );
    }

    const rawVariantsPart = match[2].trim();
    if (!rawVariantsPart) {
      throw new ExamValidationError(
        `Phần III câu ${qKey} thiếu đáp án.`,
        "EMPTY_SHORT_ANSWER"
      );
    }

    const variants = rawVariantsPart.split(";").map((item) => item.trim());
    for (const variant of variants) {
      if (variant.length === 0) {
        throw new ExamValidationError(
          `Phần III câu ${qKey} chứa phương án đáp án rỗng.`,
          "EMPTY_SHORT_ANSWER"
        );
      }
      if (variant.length > MAX_SHORT_ANSWER_LENGTH) {
        throw new ExamValidationError(
          `Phần III câu ${qKey} có phương án dài hơn ${MAX_SHORT_ANSWER_LENGTH} ký tự.`,
          "SHORT_ANSWER_TOO_LONG"
        );
      }
    }

    result[qKey] = variants;
  }

  return result;
}
