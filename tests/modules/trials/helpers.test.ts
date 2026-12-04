import { describe, expect, it } from "vitest";
import {
  buildTrialHandoffUrl,
  countTrialAnsweredQuestions,
  formatTrialDurationMs,
  formatTrialStudentAnswerLabel,
  getTrialQuestionBreakdown,
  getTrialStorageKey,
  isImageSheetUrl,
  parseTrialHandoffFromLocation,
  parseTrialPersistedState,
  serializeTrialPersistedState,
  stripTrialHandoffFromUrl,
  toggleShortAnswerSign,
} from "@/app/trial-exams/[examId]/_components/helpers";

describe("trial exam client helpers", () => {
  it("toggles short answer sign while respecting MAX_SHORT_ANSWER_LENGTH=30", () => {
    expect(toggleShortAnswerSign("")).toBe("-");
    expect(toggleShortAnswerSign("-")).toBe("");
    expect(toggleShortAnswerSign("12,5")).toBe("-12,5");
    expect(toggleShortAnswerSign("-12,5")).toBe("12,5");
    expect(toggleShortAnswerSign("+7")).toBe("-7");

    const max30 = "1".repeat(30);
    expect(toggleShortAnswerSign(max30)).toBe(max30);
  });

  it("detects image sheet URLs accurately and rejects PDFs", () => {
    expect(isImageSheetUrl("https://cdn.example.com/exam.png?X-Amz-Signed=1")).toBe(
      true
    );
    expect(isImageSheetUrl("https://cdn.example.com/sheet.JPEG")).toBe(true);
    expect(isImageSheetUrl("https://cdn.example.com/sheet.webp")).toBe(true);
    expect(
      isImageSheetUrl("https://cdn.example.com/exam.pdf?preview=test.png")
    ).toBe(false);
    expect(isImageSheetUrl(null)).toBe(false);
    expect(isImageSheetUrl("not a url")).toBe(false);
  });

  it("builds, parses, and strips Zalo->Safari handoff hash fragments cleanly", () => {
    const base = "https://co-huong.webchambai.vn/trial-exams/ex1?ref=zalo";
    const token = "abc1234567890_token";
    const handoffUrl = buildTrialHandoffUrl(base, "sub-1", token);

    expect(handoffUrl).toBe(
      "https://co-huong.webchambai.vn/trial-exams/ex1?ref=zalo#submissionId=sub-1&accessToken=abc1234567890_token"
    );

    expect(parseTrialHandoffFromLocation(handoffUrl)).toEqual({
      submissionId: "sub-1",
      accessToken: token,
    });

    // Also supports fallback query string parsing and strips it cleanly
    expect(
      parseTrialHandoffFromLocation(
        "https://co-huong.webchambai.vn/trial-exams/ex1?ref=zalo&submissionId=sub-2&accessToken=xyz1234567890_token"
      )
    ).toEqual({
      submissionId: "sub-2",
      accessToken: "xyz1234567890_token",
    });

    expect(stripTrialHandoffFromUrl(handoffUrl)).toBe(base);
    expect(
      stripTrialHandoffFromUrl(
        "https://co-huong.webchambai.vn/trial-exams/ex1?ref=zalo&submissionId=sub-2&accessToken=xyz1234567890_token"
      )
    ).toBe(base);

    // Rejects short/invalid token
    expect(
      parseTrialHandoffFromLocation(
        "https://co-huong.webchambai.vn/trial-exams/ex1#submissionId=sub-1&accessToken=short"
      )
    ).toBeNull();
  });

  it("validates and round-trips persisted sessionStorage state safely", () => {
    expect(getTrialStorageKey("exam-1")).toBe("wdh_trial_state_exam-1");

    const serialized = serializeTrialPersistedState({
      submissionId: "sub-1",
      accessToken: "token-valid-12345",
      startedAtMs: 1_700_000_000_000,
      answers: {
        part1: { "1": "A" },
        part2: { "1": [true, false, null, true] },
        part3: { "1": "-5.5" },
      },
    });

    expect(parseTrialPersistedState(serialized)).toEqual({
      submissionId: "sub-1",
      accessToken: "token-valid-12345",
      startedAtMs: 1_700_000_000_000,
      answers: {
        part1: { "1": "A" },
        part2: { "1": [true, false, null, true] },
        part3: { "1": "-5.5" },
      },
    });

    expect(parseTrialPersistedState(null)).toBeNull();
    expect(parseTrialPersistedState("{invalid-json")).toBeNull();
    expect(
      parseTrialPersistedState(
        JSON.stringify({ startedAtMs: -5, answers: {} })
      )
    ).toBeNull();
    expect(
      parseTrialPersistedState(
        JSON.stringify({
          startedAtMs: 1_700_000_000_000,
          answers: { part1: { "1": "Z" } },
        })
      )
    ).toBeNull();
  });

  it("formats durations and computes Part I-III vs Part IV breakdown", () => {
    expect(formatTrialDurationMs(0)).toBe("00:00");
    expect(formatTrialDurationMs(59_100, "ceil")).toBe("01:00");
    expect(formatTrialDurationMs(65_000, "floor")).toBe("01:05");
    expect(formatTrialDurationMs(3_661_000, "floor")).toBe("01:01:01");

    expect(
      getTrialQuestionBreakdown({
        part1: [{ questionNumber: 1, maxScore: 2 }],
        part2: [{ questionNumber: 1, maxScore: 4 }],
        part3: [{ questionNumber: 1, maxScore: 1.5 }],
        part4: [{ questionNumber: 1, maxScore: 2.5, title: "Tự luận" }],
      })
    ).toEqual({
      objectiveCount: 3,
      part4Count: 1,
      maxAutoScore: 7.5,
      part4MaxScore: 2.5,
    });
  });

  it("counts answered objective questions and formats 'Bạn chọn' labels", () => {
    const schema = {
      part1: [
        { questionNumber: 1, maxScore: 1 },
        { questionNumber: 2, maxScore: 1 },
      ],
      part2: [{ questionNumber: 1, maxScore: 1 }],
      part3: [{ questionNumber: 1, maxScore: 1 }],
      part4: [],
    };

    expect(countTrialAnsweredQuestions(schema, {})).toEqual({
      answered: 0,
      total: 4,
    });

    const partialAnswers = {
      part1: { "1": "B" as const, "2": null },
      part2: { "1": [true, false, null, true] as [boolean, boolean, null, boolean] },
      part3: { "1": " -12.5 " },
    };
    expect(countTrialAnsweredQuestions(schema, partialAnswers)).toEqual({
      answered: 2,
      total: 4,
    });

    const fullAnswers = {
      part1: { "1": "B" as const, "2": "C" as const },
      part2: { "1": [true, false, true, false] as [boolean, boolean, boolean, boolean] },
      part3: { "1": "-12.5" },
    };
    expect(countTrialAnsweredQuestions(schema, fullAnswers)).toEqual({
      answered: 4,
      total: 4,
    });

    expect(formatTrialStudentAnswerLabel(1, 1, partialAnswers)).toBe("B");
    expect(formatTrialStudentAnswerLabel(1, 2, partialAnswers)).toBe("Chưa chọn");
    expect(formatTrialStudentAnswerLabel(2, 1, partialAnswers)).toBe(
      "a-Đ · b-S · c-— · d-Đ"
    );
    expect(formatTrialStudentAnswerLabel(2, 99, partialAnswers)).toBe("Chưa chọn");
    expect(formatTrialStudentAnswerLabel(3, 1, partialAnswers)).toBe("-12.5");
    expect(formatTrialStudentAnswerLabel(3, 99, partialAnswers)).toBe("Chưa nhập");
  });
});
