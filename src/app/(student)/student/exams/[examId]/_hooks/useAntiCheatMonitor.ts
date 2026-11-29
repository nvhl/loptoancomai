"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AttemptStatus } from "@prisma/client";

export const CAMERA_EXEMPTION_DEFAULT_MS = 90_000;
const TAB_EVENT_DEDUPE_MS = 1_500;

export interface UseAntiCheatMonitorOptions {
  attemptId: string | null;
  status: AttemptStatus | null;
  hasPart4: boolean;
  initialTabSwitchCount: number;
  maxTabSwitches: number;
  autoSubmitOnMaxTab: boolean;
  onAutoSubmitted: () => void;
}

interface TabEventApiResponse {
  tabSwitchCount?: number;
  maxTabSwitches?: number;
  autoSubmitted?: boolean;
  exempted?: boolean;
  attemptStatus?: AttemptStatus;
}

export function useAntiCheatMonitor({
  attemptId,
  status,
  hasPart4,
  initialTabSwitchCount,
  maxTabSwitches,
  autoSubmitOnMaxTab,
  onAutoSubmitted,
}: UseAntiCheatMonitorOptions) {
  const [tabSwitchCount, setTabSwitchCount] = useState(initialTabSwitchCount);
  const [isCameraExempted, setIsCameraExempted] = useState(false);
  const [lastWarning, setLastWarning] = useState<string | null>(null);

  const isCameraExemptedRef = useRef(false);
  const cameraExemptionTimerRef = useRef<number | null>(null);
  const cameraEventQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastTabEventAtRef = useRef(0);
  const autoSubmittedNotifiedRef = useRef(false);

  const statusRef = useRef(status);
  statusRef.current = status;

  const attemptIdRef = useRef(attemptId);
  attemptIdRef.current = attemptId;

  const onAutoSubmittedRef = useRef(onAutoSubmitted);
  onAutoSubmittedRef.current = onAutoSubmitted;

  useEffect(() => {
    setTabSwitchCount(initialTabSwitchCount);
    setLastWarning(null);
    autoSubmittedNotifiedRef.current = false;
  }, [attemptId, initialTabSwitchCount]);

  const postTabEvent = useCallback(
    async (
      targetAttemptId: string,
      payload: {
        eventType:
          | "VISIBILITY_HIDDEN"
          | "WINDOW_BLUR"
          | "CAMERA_EXEMPTION_START"
          | "CAMERA_EXEMPTION_END";
        isCameraExemption?: boolean;
        cameraExemptionStartedAt?: string | null;
      }
    ) => {
      try {
        const response = await fetch(
          `/api/student/attempts/${targetAttemptId}/tab-event`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            keepalive: true,
            body: JSON.stringify(payload),
          }
        );

        if (!response.ok) {
          return;
        }

        const result = (await response
          .json()
          .catch(() => null)) as TabEventApiResponse | null;
        if (!result) {
          return;
        }

        if (typeof result.tabSwitchCount === "number") {
          setTabSwitchCount(result.tabSwitchCount);
          if (
            !result.exempted &&
            result.tabSwitchCount > 0 &&
            !result.autoSubmitted
          ) {
            const limitText =
              autoSubmitOnMaxTab && maxTabSwitches > 0
                ? ` (${result.tabSwitchCount}/${maxTabSwitches} lần cho phép)`
                : ` (${result.tabSwitchCount} lần)`;
            setLastWarning(
              `Phát hiện bạn vừa rời khỏi màn hình làm bài${limitText}. Vui lòng giữ nguyên cửa sổ thi.`
            );
          }
        }

        if (result.autoSubmitted && !autoSubmittedNotifiedRef.current) {
          autoSubmittedNotifiedRef.current = true;
          onAutoSubmittedRef.current();
        }
      } catch {
        // Ignore transient network errors during focus transitions
      }
    },
    [autoSubmitOnMaxTab, maxTabSwitches]
  );

  const enqueueCameraTabEvent = useCallback(
    (
      targetAttemptId: string,
      payload: {
        eventType: "CAMERA_EXEMPTION_START" | "CAMERA_EXEMPTION_END";
        isCameraExemption: boolean;
        cameraExemptionStartedAt?: string;
      }
    ) => {
      cameraEventQueueRef.current = cameraEventQueueRef.current
        .catch(() => undefined)
        .then(() => postTabEvent(targetAttemptId, payload));
    },
    [postTabEvent]
  );

  const endCameraExemption = useCallback(
    (overrideAttemptId?: string) => {
      if (cameraExemptionTimerRef.current !== null) {
        window.clearTimeout(cameraExemptionTimerRef.current);
        cameraExemptionTimerRef.current = null;
      }

      const wasActive = isCameraExemptedRef.current;
      isCameraExemptedRef.current = false;
      setIsCameraExempted(false);

      const targetAttemptId = overrideAttemptId ?? attemptIdRef.current;
      if (wasActive && targetAttemptId) {
        enqueueCameraTabEvent(targetAttemptId, {
          eventType: "CAMERA_EXEMPTION_END",
          isCameraExemption: false,
        });
      }
    },
    [enqueueCameraTabEvent]
  );

  const beginCameraExemption = useCallback(
    (durationMs?: number) => {
      const currentAttemptId = attemptIdRef.current;
      if (!currentAttemptId || statusRef.current !== "IN_PROGRESS") {
        return;
      }

      const hadUnclosedStart = isCameraExemptedRef.current;

      if (cameraExemptionTimerRef.current !== null) {
        window.clearTimeout(cameraExemptionTimerRef.current);
        cameraExemptionTimerRef.current = null;
      }

      const rawDuration =
        typeof durationMs === "number" && Number.isFinite(durationMs)
          ? durationMs
          : CAMERA_EXEMPTION_DEFAULT_MS;
      const clampedDurationMs = Math.min(
        CAMERA_EXEMPTION_DEFAULT_MS,
        Math.max(1_000, rawDuration)
      );

      isCameraExemptedRef.current = true;
      setIsCameraExempted(true);

      const startedAtIso = new Date().toISOString();
      if (hadUnclosedStart) {
        enqueueCameraTabEvent(currentAttemptId, {
          eventType: "CAMERA_EXEMPTION_END",
          isCameraExemption: false,
        });
      }
      enqueueCameraTabEvent(currentAttemptId, {
        eventType: "CAMERA_EXEMPTION_START",
        isCameraExemption: true,
        cameraExemptionStartedAt: startedAtIso,
      });

      cameraExemptionTimerRef.current = window.setTimeout(() => {
        endCameraExemption(currentAttemptId);
      }, clampedDurationMs);
    },
    [endCameraExemption, enqueueCameraTabEvent]
  );

  useEffect(() => {
    const effectAttemptId = attemptId;
    if (!effectAttemptId || status !== "IN_PROGRESS") {
      if (isCameraExemptedRef.current) {
        endCameraExemption(effectAttemptId ?? undefined);
      }
      return;
    }

    const recordSuspiciousSwitch = (
      eventType: "VISIBILITY_HIDDEN" | "WINDOW_BLUR"
    ) => {
      if (statusRef.current !== "IN_PROGRESS") {
        return;
      }
      if (isCameraExemptedRef.current) {
        return;
      }

      const nowMs = Date.now();
      if (nowMs - lastTabEventAtRef.current < TAB_EVENT_DEDUPE_MS) {
        return;
      }
      lastTabEventAtRef.current = nowMs;

      void postTabEvent(effectAttemptId, {
        eventType,
        isCameraExemption: false,
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        recordSuspiciousSwitch("VISIBILITY_HIDDEN");
      }
    };

    const handleWindowBlur = () => {
      recordSuspiciousSwitch("WINDOW_BLUR");
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleWindowBlur);
      if (isCameraExemptedRef.current) {
        endCameraExemption(effectAttemptId);
      }
    };
  }, [attemptId, status, hasPart4, endCameraExemption, postTabEvent]);

  return {
    tabSwitchCount,
    isCameraExempted,
    lastWarning,
    dismissWarning: () => setLastWarning(null),
    beginCameraExemption,
    endCameraExemption,
  };
}
