import { describe, expect, it } from "vitest";
import {
  PRESIGNED_URL_ERROR_RETRY_COOLDOWN_MS,
  PRESIGNED_URL_REFRESH_INTERVAL_MS,
  buildExamRoomAttemptUrl,
  clampLeftPaneWidthPct,
  countAnsweredObjectiveQuestions,
  createDraftSyncCoordinator,
  formatCountdownMs,
  formatEssayUploadErrorMessage,
  formatExamScore,
  getEssayPhase1HelperCopy,
  getExamDraftStorageKey,
  getExamPdfZaloBannerMode,
  isHeicImageFile,
  isImageSheetUrl,
  isLocalDraftNewerThanServer,
  isWithinKeepaliveByteBudget,
  parseLocalExamDraft,
  reconcileRscActiveAttemptSync,
  resolveAutoTransitionKind,
  resolveExamSubmitButtonLabel,
  resolveMcqLockedSyncAction,
  shouldApplyServerEssayPhotosSnapshot,
  shouldEnableManualPhase2Lock,
  shouldIgnoreExamPdfIframeBlur,
  shouldProactivelyRefreshPresignedUrls,
  shouldRetryAssetOnError,
  shouldShowZaloSolutionFallback,
  shouldUsePhase2LockTransition,
  toggleShortAnswerSign,
  type ExamAttemptSessionClientDto,
} from "@/app/(student)/student/exams/[examId]/_components/types";
import { FOCUS_CANCEL_GRACE_MS } from "@/app/(student)/student/exams/[examId]/_components/EssayPhotoUploader";
import type {
  ExamQuestionsSchema,
  StudentAnswersPayload,
} from "@/modules/exams/schema";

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
      "wdh_draft_co-lan_att_1"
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

  it("raises mobile camera focus cancel grace to >= 2500ms to prevent premature exemption end", () => {
    expect(FOCUS_CANCEL_GRACE_MS).toBeGreaterThanOrEqual(2500);
  });

  it("enables manual Phase-1 to Phase-2 MCQ lock only for TIMED_EXAM IN_PROGRESS with Part IV and grace minutes", () => {
    expect(
      shouldEnableManualPhase2Lock({
        status: "IN_PROGRESS",
        mode: "TIMED_EXAM",
        hasPart4: true,
        essayUploadGraceMinutes: 10,
        shouldRetryLockMcq: false,
      })
    ).toBe(true);

    expect(
      shouldEnableManualPhase2Lock({
        status: "IN_PROGRESS",
        mode: "PRACTICE",
        hasPart4: true,
        essayUploadGraceMinutes: 10,
        shouldRetryLockMcq: false,
      })
    ).toBe(false);

    expect(
      shouldEnableManualPhase2Lock({
        status: "IN_PROGRESS",
        mode: "TIMED_EXAM",
        hasPart4: false,
        essayUploadGraceMinutes: 10,
        shouldRetryLockMcq: false,
      })
    ).toBe(false);

    expect(
      shouldEnableManualPhase2Lock({
        status: "IN_PROGRESS",
        mode: "TIMED_EXAM",
        hasPart4: true,
        essayUploadGraceMinutes: 0,
        shouldRetryLockMcq: false,
      })
    ).toBe(false);

    expect(
      shouldEnableManualPhase2Lock({
        status: "MCQ_LOCKED_UPLOADING_ESSAY",
        mode: "TIMED_EXAM",
        hasPart4: true,
        essayUploadGraceMinutes: 10,
        shouldRetryLockMcq: false,
      })
    ).toBe(false);

    expect(
      shouldEnableManualPhase2Lock({
        status: "IN_PROGRESS",
        mode: "TIMED_EXAM",
        hasPart4: true,
        essayUploadGraceMinutes: 10,
        shouldRetryLockMcq: true,
      })
    ).toBe(false);
  });

  it("detects HEIC files and formats clear Vietnamese iOS guidance on decode failure", () => {
    expect(isHeicImageFile({ type: "image/heic", name: "IMG_01.heic" })).toBe(
      true
    );
    expect(isHeicImageFile({ type: "", name: "photo.HEIF" })).toBe(true);
    expect(isHeicImageFile({ type: "image/jpeg", name: "photo.jpg" })).toBe(
      false
    );

    const heicMsg = formatEssayUploadErrorMessage(
      { type: "image/heic", name: "IMG_1234.heic" },
      new Error("Không thể mở tệp ảnh này.")
    );
    expect(heicMsg).toMatch(/HEIC/i);
    expect(heicMsg).toMatch(/JPG/);

    const netMsg = formatEssayUploadErrorMessage(
      { type: "image/jpeg", name: "page1.jpg" },
      new Error("Tải ảnh lên kho lưu trữ không thành công.")
    );
    expect(netMsg).toBe("Tải ảnh lên kho lưu trữ không thành công.");
  });

  it("shows Zalo solution PDF fallback for non-image solution PDFs and builds attemptId URLs cleanly", () => {
    expect(
      shouldShowZaloSolutionFallback(
        "https://r2.example.com/tenants/t1/solutions/sol.pdf?X-Amz=1"
      )
    ).toBe(true);
    expect(
      shouldShowZaloSolutionFallback(
        "https://r2.example.com/tenants/t1/solutions/sol.png?X-Amz=1"
      )
    ).toBe(false);
    expect(shouldShowZaloSolutionFallback(null)).toBe(false);

    expect(
      buildExamRoomAttemptUrl(
        "/student/exams/ex_1",
        "?classGroupId=cg_1",
        "att_2"
      )
    ).toBe("/student/exams/ex_1?classGroupId=cg_1&attemptId=att_2");
    expect(
      buildExamRoomAttemptUrl(
        "/student/exams/ex_1",
        "?classGroupId=cg_1&attemptId=att_2",
        null
      )
    ).toBe("/student/exams/ex_1?classGroupId=cg_1");
  });

  it("disables keepalive when UTF-8 byte length exceeds 60 KiB even if UTF-16 length < 48000", () => {
    const smallPayload = JSON.stringify({ answers: { part1: { "1": "A" } } });
    expect(isWithinKeepaliveByteBudget(smallPayload)).toBe(true);

    const payload = JSON.stringify({
      answers: { part3: { "1": "ă".repeat(40_000) } },
    });
    expect(payload.length).toBeLessThan(48_000);
    expect(new TextEncoder().encode(payload).byteLength).toBeGreaterThan(
      60_000
    );
    expect(isWithinKeepaliveByteBudget(payload)).toBe(false);
  });

  it("flushes mid-flight edits before resolving flush() when an autosync PATCH is already in flight (Gap A2)", async () => {
    const coordinator = createDraftSyncCoordinator({});
    coordinator.markLocalEdit({ part1: { "1": "A" } });

    const sentPayloads: StudentAnswersPayload[] = [];
    let releaseFirstPatch!: () => void;
    const firstPatchGate = new Promise<void>((resolve) => {
      releaseFirstPatch = resolve;
    });

    const sendPatch = async (answers: StudentAnswersPayload) => {
      sentPayloads.push(answers);
      if (sentPayloads.length === 1) {
        await firstPatchGate;
      }
      return { kind: "ok" as const };
    };

    // Start 45s autosync PATCH #1 for Q1="A"
    const autosyncPromise = coordinator.flush(sendPatch);

    // Student answers Q2="B" while PATCH #1 is still in flight, then clicks "Thoát" (flushDraftNow)
    coordinator.markLocalEdit({ part1: { "1": "A", "2": "B" } });
    const exitFlushPromise = coordinator.flush(sendPatch);

    // Release PATCH #1
    releaseFirstPatch();

    const [res1, res2] = await Promise.all([autosyncPromise, exitFlushPromise]);
    expect(res1).toEqual({ ok: true, locked: false });
    expect(res2).toEqual({ ok: true, locked: false });
    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[0]).toEqual({ part1: { "1": "A" } });
    expect(sentPayloads[1]).toEqual({ part1: { "1": "A", "2": "B" } });
    expect(coordinator.isDirty()).toBe(false);
    expect(coordinator.getRevisions()).toEqual({ local: 2, synced: 2 });
  });

  it("reconciles 403 MCQ_ALREADY_LOCKED sync for 1-phase, 2-phase, concurrent guard, and orphan submit (#1)", () => {
    const baseAttempt: ExamAttemptSessionClientDto = {
      id: "att_1",
      examId: "ex_1",
      classGroupId: "cg_1",
      status: "IN_PROGRESS",
      isResumed: true,
      startedAt: "2026-01-01T00:00:00.000Z",
      mcqDeadlineAt: "2026-01-01T01:00:00.000Z",
      essayDeadlineAt: null,
      mcqLockedAt: null,
      submittedAt: null,
      updatedAt: "2026-01-01T00:59:00.000Z",
      answersUpdatedAt: "2026-01-01T00:59:00.000Z",
      answers: { part1: { "1": "A" } },
      essayPhotoKeys: [],
      essayPhotoUrls: [],
      autoScore: null,
      essayScore: null,
      totalScore: null,
      tabSwitchCount: 0,
      maxTabSwitches: 3,
      autoSubmitOnMaxTab: true,
      mode: "TIMED_EXAM",
      durationMinutes: 60,
      essayUploadGraceMinutes: 0,
      hasPart4: false,
      solutionRevealRule: "IMMEDIATELY",
      maxAttempts: 1,
      attemptsUsed: 0,
    };

    expect(
      resolveMcqLockedSyncAction({
        latestActiveAttempt: baseAttempt,
        previousAttemptId: "att_1",
        isTransitioningOrSubmitting: false,
      })
    ).toEqual({ kind: "trigger_deadline_transition", attempt: baseAttempt });

    expect(
      resolveMcqLockedSyncAction({
        latestActiveAttempt: baseAttempt,
        previousAttemptId: "att_1",
        isTransitioningOrSubmitting: true,
      })
    ).toEqual({ kind: "noop" });

    const phase2Attempt: ExamAttemptSessionClientDto = {
      ...baseAttempt,
      status: "MCQ_LOCKED_UPLOADING_ESSAY",
      hasPart4: true,
      essayUploadGraceMinutes: 10,
    };
    expect(
      resolveMcqLockedSyncAction({
        latestActiveAttempt: phase2Attempt,
        previousAttemptId: "att_1",
        isTransitioningOrSubmitting: false,
      })
    ).toEqual({ kind: "apply_phase2_attempt", attempt: phase2Attempt });

    expect(
      resolveMcqLockedSyncAction({
        latestActiveAttempt: null,
        previousAttemptId: "att_1",
        isTransitioningOrSubmitting: false,
      })
    ).toEqual({ kind: "finalize_orphan_submit", attemptId: "att_1" });

    expect(
      resolveMcqLockedSyncAction({
        latestActiveAttempt: null,
        previousAttemptId: null,
        isTransitioningOrSubmitting: false,
      })
    ).toEqual({ kind: "noop" });
  });

  it("suppresses Zalo external browser links during active TIMED_EXAM (#8)", () => {
    expect(
      getExamPdfZaloBannerMode({ isActiveTimedExam: true, isImageSheet: false })
    ).toBe("timed_exam_warning");
    expect(
      getExamPdfZaloBannerMode({
        isActiveTimedExam: false,
        isImageSheet: false,
      })
    ).toBe("external_handoff");
    expect(
      getExamPdfZaloBannerMode({ isActiveTimedExam: true, isImageSheet: true })
    ).toBe("none");
  });

  it("reconciles RSC prop refresh without overwriting dirty answers or in-flight essay photos (#11)", () => {
    const incomingBase: ExamAttemptSessionClientDto = {
      id: "att_1",
      examId: "ex_1",
      classGroupId: "cg_1",
      status: "IN_PROGRESS",
      isResumed: true,
      startedAt: "2026-01-01T00:00:00.000Z",
      mcqDeadlineAt: "2026-01-01T01:00:00.000Z",
      essayDeadlineAt: null,
      mcqLockedAt: null,
      submittedAt: null,
      updatedAt: "2026-01-01T00:30:00.000Z",
      answersUpdatedAt: "2026-01-01T00:25:00.000Z",
      answers: { part1: { "1": "A" } },
      essayPhotoKeys: ["k1"],
      essayPhotoUrls: [{ key: "k1", url: "https://r2.example.com/k1-fresh" }],
      autoScore: null,
      essayScore: null,
      totalScore: null,
      tabSwitchCount: 0,
      maxTabSwitches: 3,
      autoSubmitOnMaxTab: false,
      mode: "TIMED_EXAM",
      durationMinutes: 60,
      essayUploadGraceMinutes: 10,
      hasPart4: true,
      solutionRevealRule: "IMMEDIATELY",
      maxAttempts: 1,
      attemptsUsed: 0,
    };

    const dirtyRes = reconcileRscActiveAttemptSync({
      currentAttemptId: "att_1",
      currentStatus: "IN_PROGRESS",
      currentAnswers: { part1: { "1": "B", "2": "C" } },
      currentAnswersUpdatedAt: "2026-01-01T00:20:00.000Z",
      hasDirtyLocalAnswers: true,
      currentEssayPhotos: [{ key: "k1", url: "https://r2.example.com/k1-old" }, { key: "k2", url: "https://r2.example.com/k2-local" }],
      essayMutationEpoch: 1,
      isEssayMutationInFlight: true,
      incomingAttempt: incomingBase,
    });
    expect(dirtyRes.nextAnswers).toEqual({ part1: { "1": "B", "2": "C" } });
    expect(dirtyRes.nextEssayPhotos).toHaveLength(2);
    expect(dirtyRes.nextActiveAttempt?.essayPhotoKeys).toEqual(["k1", "k2"]);

    const cleanUrlRefresh = reconcileRscActiveAttemptSync({
      currentAttemptId: "att_1",
      currentStatus: "IN_PROGRESS",
      currentAnswers: { part1: { "1": "A" } },
      currentAnswersUpdatedAt: "2026-01-01T00:20:00.000Z",
      hasDirtyLocalAnswers: false,
      currentEssayPhotos: [{ key: "k1", url: "https://r2.example.com/k1-old" }],
      essayMutationEpoch: 1,
      isEssayMutationInFlight: false,
      incomingAttempt: incomingBase,
    });
    expect(cleanUrlRefresh.nextEssayPhotos[0]?.url).toBe(
      "https://r2.example.com/k1-fresh"
    );

    const switchedAttempt = reconcileRscActiveAttemptSync({
      currentAttemptId: "att_1",
      currentStatus: "IN_PROGRESS",
      currentAnswers: { part1: { "1": "B" } },
      currentAnswersUpdatedAt: "2026-01-01T00:20:00.000Z",
      hasDirtyLocalAnswers: true,
      currentEssayPhotos: [],
      essayMutationEpoch: 2,
      isEssayMutationInFlight: false,
      incomingAttempt: { ...incomingBase, id: "att_2" },
    });
    expect(switchedAttempt.shouldResetHydration).toBe(true);
    expect(switchedAttempt.nextAnswers).toEqual({ part1: { "1": "A" } });
  });

  it("checks 90m proactive presigned URL refresh while visible and error retry cooldown (#12)", () => {
    const start = 1_700_000_000_000;
    expect(
      shouldProactivelyRefreshPresignedUrls({
        lastRefreshedAtMs: start,
        nowMs: start + PRESIGNED_URL_REFRESH_INTERVAL_MS - 1,
        visibilityState: "visible",
      })
    ).toBe(false);
    expect(
      shouldProactivelyRefreshPresignedUrls({
        lastRefreshedAtMs: start,
        nowMs: start + PRESIGNED_URL_REFRESH_INTERVAL_MS,
        visibilityState: "hidden",
      })
    ).toBe(false);
    expect(
      shouldProactivelyRefreshPresignedUrls({
        lastRefreshedAtMs: start,
        nowMs: start + PRESIGNED_URL_REFRESH_INTERVAL_MS,
        visibilityState: "visible",
      })
    ).toBe(true);

    expect(
      shouldRetryAssetOnError({ lastErrorRetryAtMs: null, nowMs: start })
    ).toBe(true);
    expect(
      shouldRetryAssetOnError({
        lastErrorRetryAtMs: start,
        nowMs: start + PRESIGNED_URL_ERROR_RETRY_COOLDOWN_MS - 1,
      })
    ).toBe(false);
    expect(
      shouldRetryAssetOnError({
        lastErrorRetryAtMs: start,
        nowMs: start + PRESIGNED_URL_ERROR_RETRY_COOLDOWN_MS,
      })
    ).toBe(true);
  });

  it("distinguishes autoTransitionKind and tailors EssayPhotoUploader Phase-1 copy (#13)", () => {
    expect(
      resolveAutoTransitionKind({
        status: "IN_PROGRESS",
        hasPart4: true,
        essayUploadGraceMinutes: 10,
      })
    ).toBe("phase2_lock");
    expect(
      resolveAutoTransitionKind({
        status: "IN_PROGRESS",
        hasPart4: false,
        essayUploadGraceMinutes: 10,
      })
    ).toBe("final_submit");
    expect(
      resolveAutoTransitionKind({
        status: "IN_PROGRESS",
        hasPart4: true,
        essayUploadGraceMinutes: 0,
      })
    ).toBe("final_submit");
    expect(
      resolveAutoTransitionKind({
        status: "MCQ_LOCKED_UPLOADING_ESSAY",
        hasPart4: true,
        essayUploadGraceMinutes: 10,
      })
    ).toBe("final_submit");

    expect(
      resolveExamSubmitButtonLabel({
        isAutoTransitioning: true,
        autoTransitionKind: "phase2_lock",
        isSubmitting: false,
        isPhase2Essay: false,
      })
    ).toBe("Đang chuyển pha...");
    expect(
      resolveExamSubmitButtonLabel({
        isAutoTransitioning: true,
        autoTransitionKind: "final_submit",
        isSubmitting: false,
        isPhase2Essay: false,
      })
    ).toBe("Đang tự nộp bài...");
    expect(
      resolveExamSubmitButtonLabel({
        isAutoTransitioning: true,
        autoTransitionKind: "final_submit",
        isSubmitting: false,
        isPhase2Essay: true,
        variant: "phase2_footer",
      })
    ).toBe("Đang tự nộp bài...");

    expect(
      getEssayPhase1HelperCopy({ mode: "TIMED_EXAM", hasPhase2Grace: true })
    ).toMatch(/pha bù giờ/);
    expect(
      getEssayPhase1HelperCopy({ mode: "PRACTICE", hasPhase2Grace: false })
    ).toMatch(/luyện tập tự do/);
    expect(
      getEssayPhase1HelperCopy({ mode: "TIMED_EXAM", hasPhase2Grace: false })
    ).toMatch(/không có thời gian bù giờ riêng/);
  });
});
