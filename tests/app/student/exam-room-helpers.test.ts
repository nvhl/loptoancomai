import { describe, expect, it } from "vitest";
import {
  clampLeftPaneWidthPct,
  countAnsweredObjectiveQuestions,
  formatCountdownMs,
  formatExamScore,
  getExamDraftStorageKey,
  isImageSheetUrl,
  isLocalDraftNewerThanServer,
  parseLocalExamDraft,
  shouldApplyServerEssayPhotosSnapshot,
  shouldIgnoreExamPdfIframeBlur,
  shouldUsePhase2LockTransition,
  toggleShortAnswerSign,
} from "@/app/(student)/student/exams/[examId]/_components/types";
import type { ExamQuestionsSchema } from "@/modules/exams/schema";

describe("exam room client pure helpers", () => {
  it("toggles +/- sign on Part III short answers while respecting max length 30", () => {
    expect(toggleShortAnswerSign("")).toBe("-");
    expect(toggleShortAnswerSign("-")).toBe("");
    expect(toggleShortAnswerSign("12,5")).toBe("-12,5");
    expect(toggleShortAnswerSign("-12,5")).toBe("12,5");
    expect(toggleShortAnswerSign("+7.25")).toBe("-7.25");
    expect(toggleShortAnswerSign("  -0.5 ")).toBe("0.5");

    const maxLen = "123456789012345678901234567890";
    expect(maxLen).toHaveLength(30);
    expect(toggleShortAnswerSign(maxLen)).toBe(maxLen);
  });

  it("counts answered objective questions across Part I, II (all 4 sub-items), and III", () => {
    const schema: ExamQuestionsSchema = {
      part1: [
        { questionNumber: 1, maxScore: 0.25 },
        { questionNumber: 2, maxScore: 0.25 },
      ],
      part2: [
        { questionNumber: 1, maxScore: 1 },
        { questionNumber: 2, maxScore: 1 },
      ],
      part3: [
        { questionNumber: 1, maxScore: 0.5 },
        { questionNumber: 2, maxScore: 0.5 },
      ],
      part4: [{ questionNumber: 1, maxScore: 2, title: "Tự luận" }],
    };

    expect(countAnsweredObjectiveQuestions(schema, {})).toEqual({
      answered: 0,
      total: 6,
    });

    expect(
      countAnsweredObjectiveQuestions(schema, {
        part1: { "1": "A", "2": null },
        part2: {
          "1": [true, false, true, false],
          "2": [true, null, false, false],
        },
        part3: { "1": "  -3,5 ", "2": "   " },
      })
    ).toEqual({
      answered: 3,
      total: 6,
    });
  });

  it("formats countdown ms into MM:SS or HH:MM:SS and clamps negatives to 00:00", () => {
    expect(formatCountdownMs(-5000)).toBe("00:00");
    expect(formatCountdownMs(0)).toBe("00:00");
    expect(formatCountdownMs(59_100)).toBe("01:00");
    expect(formatCountdownMs(5 * 60_000)).toBe("05:00");
    expect(formatCountdownMs(90 * 60_000)).toBe("01:30:00");
  });

  it("formats exam scores cleanly without floating point noise", () => {
    expect(formatExamScore(null)).toBe("—");
    expect(formatExamScore(8)).toBe("8");
    expect(formatExamScore(7.25000001)).toBe("7.25");
    expect(formatExamScore(-0)).toBe("0");
  });

  it("detects image vs PDF URLs strictly via URL pathname", () => {
    expect(
      isImageSheetUrl("https://r2.example.com/tenants/t1/exams/de-1.png?X-Amz=1")
    ).toBe(true);
    expect(
      isImageSheetUrl("https://r2.example.com/tenants/t1/exams/de-1.JPEG?sig=abc")
    ).toBe(true);
    expect(
      isImageSheetUrl("https://r2.example.com/tenants/t1/exams/de-1.pdf?img=.png")
    ).toBe(false);
    expect(isImageSheetUrl(null)).toBe(false);
  });

  it("parses and compares 2-tier local drafts against server updatedAt", () => {
    expect(getExamDraftStorageKey("co-lan", "att_1")).toBe(
      "wcb_draft_co-lan_att_1"
    );

    const serialized = JSON.stringify({
      answers: {
        part1: { "1": "B" },
        part2: { "1": [true, null, false, true] },
        part3: { "1": "-4.5" },
      },
      updatedAt: 1_700_000_050_000,
    });

    const parsed = parseLocalExamDraft(serialized);
    expect(parsed).toEqual({
      answers: {
        part1: { "1": "B" },
        part2: { "1": [true, null, false, true] },
        part3: { "1": "-4.5" },
      },
      updatedAt: 1_700_000_050_000,
    });

    expect(parseLocalExamDraft("not json")).toBeNull();
    expect(parseLocalExamDraft(JSON.stringify({ answers: { part1: { "1": "Z" } }, updatedAt: 100 }))).toBeNull();

    expect(
      isLocalDraftNewerThanServer(
        parsed!,
        new Date(1_700_000_010_000).toISOString()
      )
    ).toBe(true);
    expect(
      isLocalDraftNewerThanServer(
        parsed!,
        new Date(1_700_000_060_000).toISOString()
      )
    ).toBe(false);
  });

  it("clamps resizable split pane width strictly to 35..70%", () => {
    expect(clampLeftPaneWidthPct(10)).toBe(35);
    expect(clampLeftPaneWidthPct(54)).toBe(54);
    expect(clampLeftPaneWidthPct(92)).toBe(70);
    expect(clampLeftPaneWidthPct(Number.NaN)).toBe(54);
  });

  it("routes expired Phase-1 Part-IV attempts to lock-mcq instead of direct submit", () => {
    expect(
      shouldUsePhase2LockTransition({
        status: "IN_PROGRESS",
        mcqDeadlinePassed: true,
        hasPart4: true,
        essayUploadGraceMinutes: 5,
      })
    ).toBe(true);

    expect(
      shouldUsePhase2LockTransition({
        status: "IN_PROGRESS",
        mcqDeadlinePassed: false,
        hasPart4: true,
        essayUploadGraceMinutes: 5,
      })
    ).toBe(false);

    expect(
      shouldUsePhase2LockTransition({
        status: "IN_PROGRESS",
        mcqDeadlinePassed: true,
        hasPart4: true,
        essayUploadGraceMinutes: 0,
      })
    ).toBe(false);

    expect(
      shouldUsePhase2LockTransition({
        status: "IN_PROGRESS",
        mcqDeadlinePassed: true,
        hasPart4: false,
        essayUploadGraceMinutes: 5,
      })
    ).toBe(false);

    expect(
      shouldUsePhase2LockTransition({
        status: "MCQ_LOCKED_UPLOADING_ESSAY",
        mcqDeadlinePassed: true,
        hasPart4: true,
        essayUploadGraceMinutes: 5,
      })
    ).toBe(false);
  });

  it("ignores WINDOW_BLUR only when document is visible and focus moved into the tagged exam PDF iframe", () => {
    expect(
      shouldIgnoreExamPdfIframeBlur({
        visibilityState: "visible",
        activeElementTagName: "IFRAME",
        isExamPdfFrame: true,
      })
    ).toBe(true);

    expect(
      shouldIgnoreExamPdfIframeBlur({
        visibilityState: "visible",
        activeElementTagName: "iframe",
        isExamPdfFrame: true,
      })
    ).toBe(true);

    expect(
      shouldIgnoreExamPdfIframeBlur({
        visibilityState: "hidden",
        activeElementTagName: "IFRAME",
        isExamPdfFrame: true,
      })
    ).toBe(false);

    expect(
      shouldIgnoreExamPdfIframeBlur({
        visibilityState: "visible",
        activeElementTagName: "IFRAME",
        isExamPdfFrame: false,
      })
    ).toBe(false);

    expect(
      shouldIgnoreExamPdfIframeBlur({
        visibilityState: "visible",
        activeElementTagName: "BUTTON",
        isExamPdfFrame: false,
      })
    ).toBe(false);

    expect(
      shouldIgnoreExamPdfIframeBlur({
        visibilityState: "visible",
        activeElementTagName: null,
        isExamPdfFrame: false,
      })
    ).toBe(false);
  });

  it("blocks stale server essayPhotoUrls snapshots when an essay mutation completed or is in flight", () => {
    expect(
      shouldApplyServerEssayPhotosSnapshot({
        expectedAttemptId: "att_1",
        incomingAttemptId: "att_1",
        epochAtRequestStart: 1,
        currentEpoch: 1,
        isMutationInFlight: false,
      })
    ).toBe(true);

    expect(
      shouldApplyServerEssayPhotosSnapshot({
        expectedAttemptId: "att_1",
        incomingAttemptId: "att_1",
        epochAtRequestStart: 1,
        currentEpoch: 2,
        isMutationInFlight: false,
      })
    ).toBe(false);

    expect(
      shouldApplyServerEssayPhotosSnapshot({
        expectedAttemptId: "att_1",
        incomingAttemptId: "att_1",
        epochAtRequestStart: 1,
        currentEpoch: 1,
        isMutationInFlight: true,
      })
    ).toBe(false);

    expect(
      shouldApplyServerEssayPhotosSnapshot({
        expectedAttemptId: "att_2",
        incomingAttemptId: "att_1",
        epochAtRequestStart: 0,
        currentEpoch: 0,
        isMutationInFlight: false,
      })
    ).toBe(false);

    expect(
      shouldApplyServerEssayPhotosSnapshot({
        expectedAttemptId: "att_1",
        incomingAttemptId: null,
        epochAtRequestStart: 0,
        currentEpoch: 0,
        isMutationInFlight: false,
      })
    ).toBe(false);
  });
});
