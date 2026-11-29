"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AttemptStatus } from "@prisma/client";
import type { StudentAnswersPayload } from "@/modules/exams/schema";
import {
  extractExamApiError,
  getExamDraftStorageKey,
  isLocalDraftNewerThanServer,
  parseLocalExamDraft,
} from "@/app/(student)/student/exams/[examId]/_components/types";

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
  serverUpdatedAt: string | null;
  onRestoreAnswers: (answers: StudentAnswersPayload) => void;
  onMcqLocked: () => void;
}

export interface FlushDraftResult {
  ok: boolean;
  locked: boolean;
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
  serverUpdatedAt,
  onRestoreAnswers,
  onMcqLocked,
}: UseTwoTierExamDraftOptions) {
  const [syncState, setSyncState] = useState<DraftSyncState>(() =>
    status === "MCQ_LOCKED_UPLOADING_ESSAY" ? "locked" : "idle"
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(
    serverUpdatedAt
  );

  const isDirtyRef = useRef(false);
  const editSeqRef = useRef(0);
  const latestAnswersRef = useRef<StudentAnswersPayload>(serverAnswers ?? {});
  const inFlightFlushRef = useRef<Promise<FlushDraftResult> | null>(null);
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
      isDirtyRef.current = false;
      latestAnswersRef.current = {};
      setSyncState("idle");
      setLastSyncedAt(null);
      return;
    }

    if (initializedAttemptRef.current === attemptId) {
      return;
    }
    initializedAttemptRef.current = attemptId;

    const storageKey = getExamDraftStorageKey(tenantSlug, attemptId);
    const localDraft = readLocalStorageDraft(storageKey);

    if (
      status === "IN_PROGRESS" &&
      localDraft &&
      isLocalDraftNewerThanServer(localDraft, serverUpdatedAt)
    ) {
      latestAnswersRef.current = localDraft.answers;
      isDirtyRef.current = true;
      editSeqRef.current += 1;
      onRestoreAnswersRef.current(localDraft.answers);
      setLastSyncedAt(serverUpdatedAt);
      setSyncState(
        typeof navigator !== "undefined" && navigator.onLine === false
          ? "offline"
          : "idle"
      );
      return;
    }

    latestAnswersRef.current = serverAnswers ?? {};
    isDirtyRef.current = false;
    setLastSyncedAt(serverUpdatedAt);
    if (status === "MCQ_LOCKED_UPLOADING_ESSAY") {
      setSyncState("locked");
    } else if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setSyncState("offline");
    } else {
      setSyncState("saved");
    }
  }, [tenantSlug, attemptId, status, serverAnswers, serverUpdatedAt]);

  // Reflect locked state immediately when Phase 2 starts
  useEffect(() => {
    if (status === "MCQ_LOCKED_UPLOADING_ESSAY") {
      isDirtyRef.current = false;
      setSyncState("locked");
    }
  }, [status]);

  const flushDraftNow = useCallback(
    async (options?: {
      force?: boolean;
      answers?: StudentAnswersPayload;
    }): Promise<FlushDraftResult> => {
      if (!attemptId || statusRef.current !== "IN_PROGRESS") {
        return {
          ok: false,
          locked: statusRef.current === "MCQ_LOCKED_UPLOADING_ESSAY",
        };
      }

      if (options?.answers) {
        latestAnswersRef.current = options.answers;
      }

      if (!options?.force && !isDirtyRef.current) {
        return { ok: true, locked: false };
      }

      if (inFlightFlushRef.current) {
        return inFlightFlushRef.current;
      }

      const targetAttemptId = attemptId;
      const seqAtStart = editSeqRef.current;
      const payloadToSync = latestAnswersRef.current;

      const task = (async (): Promise<FlushDraftResult> => {
        setSyncState("saving");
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
                isDirtyRef.current = false;
                setSyncState("locked");
                onMcqLockedRef.current();
              }
              return { ok: false, locked: true };
            }
            if (
              statusRef.current === "IN_PROGRESS" &&
              attemptIdRef.current === targetAttemptId
            ) {
              setSyncState("error");
            }
            return { ok: false, locked: false };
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
            return { ok: false, locked: false };
          }

          const data = (await response.json().catch(() => null)) as {
            updatedAt?: string;
          } | null;

          if (
            attemptIdRef.current !== targetAttemptId ||
            statusRef.current !== "IN_PROGRESS"
          ) {
            if (attemptIdRef.current === targetAttemptId) {
              isDirtyRef.current = false;
              if (statusRef.current === "MCQ_LOCKED_UPLOADING_ESSAY") {
                setSyncState("locked");
              }
            }
            return {
              ok: false,
              locked:
                attemptIdRef.current === targetAttemptId &&
                statusRef.current === "MCQ_LOCKED_UPLOADING_ESSAY",
            };
          }

          if (editSeqRef.current === seqAtStart) {
            isDirtyRef.current = false;
          }
          setLastSyncedAt(data?.updatedAt ?? new Date().toISOString());
          setSyncState(
            editSeqRef.current === seqAtStart ? "saved" : "idle"
          );
          return { ok: true, locked: false };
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
          return { ok: false, locked: false };
        } finally {
          inFlightFlushRef.current = null;
        }
      })();

      inFlightFlushRef.current = task;
      return task;
    },
    [attemptId]
  );

  // Instant 0ms localStorage persistence on every edit
  const saveLocalDraft = useCallback(
    (nextAnswers: StudentAnswersPayload) => {
      latestAnswersRef.current = nextAnswers;
      if (!attemptId || statusRef.current !== "IN_PROGRESS") {
        return;
      }

      editSeqRef.current += 1;
      isDirtyRef.current = true;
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
      isDirtyRef.current = false;
      removeLocalStorageDraft(getExamDraftStorageKey(tenantSlug, idToClear));
    },
    [tenantSlug, attemptId]
  );

  // 45s periodic server sync + online/offline event flush while IN_PROGRESS
  useEffect(() => {
    if (!attemptId || status !== "IN_PROGRESS") {
      return;
    }

    const intervalId = window.setInterval(() => {
      if (isDirtyRef.current) {
        void flushDraftNow();
      }
    }, SERVER_DRAFT_SYNC_INTERVAL_MS);

    const handleOnline = () => {
      if (statusRef.current !== "IN_PROGRESS") {
        return;
      }
      if (isDirtyRef.current) {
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

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [attemptId, status, flushDraftNow]);

  return {
    syncState,
    lastSyncedAt,
    saveLocalDraft,
    flushDraftNow,
    clearLocalDraft,
  };
}
