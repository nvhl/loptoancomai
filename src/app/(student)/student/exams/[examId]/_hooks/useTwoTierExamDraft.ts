"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AttemptStatus } from "@prisma/client";
import type { StudentAnswersPayload } from "@/modules/exams/schema";
import {
  type DraftFlushResult,
  createDraftSyncCoordinator,
  extractExamApiError,
  getExamDraftStorageKey,
  isLocalDraftNewerThanServer,
  isWithinKeepaliveByteBudget,
  parseLocalExamDraft,
} from "@/app/(student)/student/exams/[examId]/_components/types";

export type { DraftFlushResult };

export type DraftSyncState =
  | "idle"
  | "saving"
  | "saved"
  | "offline"
  | "locked"
  | "error";

export interface UseTwoTierExamDraftOptions {
  tenantSlug: string;
  attemptId: string | null;
  status: AttemptStatus | null;
  serverAnswers: StudentAnswersPayload | null;
  serverAnswersUpdatedAt: string | null;
  onRestoreAnswers: (answers: StudentAnswersPayload) => void;
  onMcqLocked: () => void;
}

const SERVER_DRAFT_SYNC_INTERVAL_MS = 45_000;

function readLocalStorageDraft(storageKey: string) {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return parseLocalExamDraft(window.localStorage.getItem(storageKey));
  } catch {
    return null;
  }
}

function writeLocalStorageDraft(
  storageKey: string,
  answers: StudentAnswersPayload
): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({
        answers,
        updatedAt: Date.now(),
      })
    );
  } catch {
    // Ignore Safari private browsing or storage quota errors
  }
}

function removeLocalStorageDraft(storageKey: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage access errors
  }
}

export function useTwoTierExamDraft({
  tenantSlug,
  attemptId,
  status,
  serverAnswers,
  serverAnswersUpdatedAt,
  onRestoreAnswers,
  onMcqLocked,
}: UseTwoTierExamDraftOptions) {
  const [syncState, setSyncState] = useState<DraftSyncState>(() =>
    status === "MCQ_LOCKED_UPLOADING_ESSAY" ? "locked" : "idle"
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(
    serverAnswersUpdatedAt
  );

  const coordinatorRef = useRef(createDraftSyncCoordinator(serverAnswers ?? {}));
  const initializedAttemptRef = useRef<string | null>(null);

  const statusRef = useRef(status);
  statusRef.current = status;

  const attemptIdRef = useRef(attemptId);
  attemptIdRef.current = attemptId;

  const onRestoreAnswersRef = useRef(onRestoreAnswers);
  onRestoreAnswersRef.current = onRestoreAnswers;

  const onMcqLockedRef = useRef(onMcqLocked);
  onMcqLockedRef.current = onMcqLocked;

  // Hydrate and compare local draft vs server state when switching/mounting attempt
  useEffect(() => {
    if (!attemptId) {
      initializedAttemptRef.current = null;
      coordinatorRef.current = createDraftSyncCoordinator({});
      setSyncState("idle");
      setLastSyncedAt(null);
      return;
    }

    if (initializedAttemptRef.current === attemptId) {
      return;
    }
    initializedAttemptRef.current = attemptId;
    coordinatorRef.current = createDraftSyncCoordinator(serverAnswers ?? {});

    const storageKey = getExamDraftStorageKey(tenantSlug, attemptId);
    const localDraft = readLocalStorageDraft(storageKey);

    if (
      status === "IN_PROGRESS" &&
      localDraft &&
      isLocalDraftNewerThanServer(localDraft, serverAnswersUpdatedAt)
    ) {
      coordinatorRef.current.resetFromHydration(localDraft.answers, true);
      onRestoreAnswersRef.current(localDraft.answers);
      setLastSyncedAt(serverAnswersUpdatedAt);
      setSyncState(
        typeof navigator !== "undefined" && navigator.onLine === false
          ? "offline"
          : "idle"
      );
      return;
    }

    coordinatorRef.current.resetFromHydration(serverAnswers ?? {}, false);
    setLastSyncedAt(serverAnswersUpdatedAt);
    if (status === "MCQ_LOCKED_UPLOADING_ESSAY") {
      setSyncState("locked");
    } else if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setSyncState("offline");
    } else {
      setSyncState("saved");
    }
  }, [tenantSlug, attemptId, status, serverAnswers, serverAnswersUpdatedAt]);

  // Reflect locked state immediately when Phase 2 starts
  useEffect(() => {
    if (status === "MCQ_LOCKED_UPLOADING_ESSAY") {
      coordinatorRef.current.markCleared();
      setSyncState("locked");
    }
  }, [status]);

  const flushDraftNow = useCallback(
    async (options?: {
      force?: boolean;
      answers?: StudentAnswersPayload;
    }): Promise<DraftFlushResult> => {
      if (!attemptId || statusRef.current !== "IN_PROGRESS") {
        return {
          ok: false,
          locked: statusRef.current === "MCQ_LOCKED_UPLOADING_ESSAY",
        };
      }

      const targetAttemptId = attemptId;
      const coordinator = coordinatorRef.current;

      setSyncState("saving");
      const result = await coordinator.flush(
        async (payloadToSync) => {
          try {
            const response = await fetch(
              `/api/student/attempts/${targetAttemptId}/draft`,
              {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                cache: "no-store",
                body: JSON.stringify({ answers: payloadToSync }),
              }
            );

            if (response.status === 403) {
              const parsedError = await extractExamApiError(
                response,
                "Phần Trắc nghiệm đã được khóa."
              );
              if (parsedError.code === "MCQ_ALREADY_LOCKED") {
                if (
                  statusRef.current === "IN_PROGRESS" &&
                  attemptIdRef.current === targetAttemptId
                ) {
                  setSyncState("locked");
                  onMcqLockedRef.current();
                }
                return { kind: "locked" };
              }
              if (
                statusRef.current === "IN_PROGRESS" &&
                attemptIdRef.current === targetAttemptId
              ) {
                setSyncState("error");
              }
              return { kind: "error" };
            }

            if (!response.ok) {
              if (
                statusRef.current === "IN_PROGRESS" &&
                attemptIdRef.current === targetAttemptId
              ) {
                setSyncState(
                  typeof navigator !== "undefined" && navigator.onLine === false
                    ? "offline"
                    : "error"
                );
              }
              return { kind: "error" };
            }

            const data = (await response.json().catch(() => null)) as {
              updatedAt?: string;
              answersUpdatedAt?: string | null;
            } | null;

            if (
              attemptIdRef.current !== targetAttemptId ||
              statusRef.current !== "IN_PROGRESS"
            ) {
              if (
                attemptIdRef.current === targetAttemptId &&
                statusRef.current === "MCQ_LOCKED_UPLOADING_ESSAY"
              ) {
                setSyncState("locked");
              }
              return {
                kind:
                  attemptIdRef.current === targetAttemptId &&
                  statusRef.current === "MCQ_LOCKED_UPLOADING_ESSAY"
                    ? "locked"
                    : "error",
              };
            }

            setLastSyncedAt(
              data?.answersUpdatedAt ??
                data?.updatedAt ??
                new Date().toISOString()
            );
            return { kind: "ok" };
          } catch {
            if (
              statusRef.current === "IN_PROGRESS" &&
              attemptIdRef.current === targetAttemptId
            ) {
              setSyncState(
                typeof navigator !== "undefined" && navigator.onLine === false
                  ? "offline"
                  : "error"
              );
            }
            return { kind: "error" };
          }
        },
        {
          force: options?.force,
          answers: options?.answers,
          canContinue: () =>
            attemptIdRef.current === targetAttemptId &&
            statusRef.current === "IN_PROGRESS",
        }
      );

      if (
        attemptIdRef.current === targetAttemptId &&
        statusRef.current === "IN_PROGRESS"
      ) {
        if (result.ok) {
          setSyncState(coordinator.isDirty() ? "idle" : "saved");
        } else if (result.locked) {
          setSyncState("locked");
        }
      }

      return result;
    },
    [attemptId]
  );

  // Instant 0ms localStorage persistence on every edit
  const saveLocalDraft = useCallback(
    (nextAnswers: StudentAnswersPayload) => {
      coordinatorRef.current.markLocalEdit(nextAnswers);
      if (!attemptId || statusRef.current !== "IN_PROGRESS") {
        return;
      }

      writeLocalStorageDraft(
        getExamDraftStorageKey(tenantSlug, attemptId),
        nextAnswers
      );

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setSyncState("offline");
      } else {
        setSyncState((prev) => (prev === "saving" ? prev : "idle"));
      }
    },
    [tenantSlug, attemptId]
  );

  const clearLocalDraft = useCallback(
    (targetAttemptId?: string) => {
      const idToClear = targetAttemptId ?? attemptId;
      if (!idToClear) {
        return;
      }
      if (idToClear === attemptIdRef.current) {
        coordinatorRef.current.markCleared();
      }
      removeLocalStorageDraft(getExamDraftStorageKey(tenantSlug, idToClear));
    },
    [tenantSlug, attemptId]
  );

  const getDirtyAnswers = useCallback((): StudentAnswersPayload | undefined => {
    if (
      statusRef.current !== "IN_PROGRESS" ||
      !coordinatorRef.current.isDirty()
    ) {
      return undefined;
    }
    return coordinatorRef.current.getLatestAnswers();
  }, []);

  // 45s periodic server sync + online/offline/pagehide event flush while IN_PROGRESS
  useEffect(() => {
    if (!attemptId || status !== "IN_PROGRESS") {
      return;
    }

    const intervalId = window.setInterval(() => {
      if (coordinatorRef.current.isDirty()) {
        void flushDraftNow();
      }
    }, SERVER_DRAFT_SYNC_INTERVAL_MS);

    const handleOnline = () => {
      if (statusRef.current !== "IN_PROGRESS") {
        return;
      }
      if (coordinatorRef.current.isDirty()) {
        void flushDraftNow();
      } else {
        setSyncState((prev) => (prev === "offline" ? "saved" : prev));
      }
    };

    const handleOffline = () => {
      if (statusRef.current === "IN_PROGRESS") {
        setSyncState("offline");
      }
    };

    const handlePageHide = () => {
      const currentAttemptId = attemptIdRef.current;
      if (
        !currentAttemptId ||
        statusRef.current !== "IN_PROGRESS" ||
        !coordinatorRef.current.isDirty()
      ) {
        return;
      }
      try {
        const body = JSON.stringify({
          answers: coordinatorRef.current.getLatestAnswers(),
        });
        void fetch(`/api/student/attempts/${currentAttemptId}/draft`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          keepalive: isWithinKeepaliveByteBudget(body),
          body,
        }).catch(() => undefined);
      } catch {
        // Ignore pagehide serialization errors
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [attemptId, status, flushDraftNow]);

  return {
    syncState,
    lastSyncedAt,
    saveLocalDraft,
    flushDraftNow,
    clearLocalDraft,
    getDirtyAnswers,
  };
}
