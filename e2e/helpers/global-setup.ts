import { existsSync, readFileSync } from "node:fs";
import type { FullConfig } from "@playwright/test";
import { QA_RUNTIME_ARTIFACT_PATH, type QaRuntimeMetadata } from "./qa-seed";

interface R2ObjectsResponse {
  count?: number;
  keys?: string[];
  objects?: Array<{ key: string; bucket: string; size: number }>;
}

interface HealthResponse {
  ok?: boolean;
  timestamp?: string;
}

export function readQaRuntimeMetadata(): QaRuntimeMetadata {
  if (!existsSync(QA_RUNTIME_ARTIFACT_PATH)) {
    throw new Error(
      `Missing QA runtime metadata at ${QA_RUNTIME_ARTIFACT_PATH}. Ensure qa-web-server started before globalSetup.`
    );
  }
  const raw = readFileSync(QA_RUNTIME_ARTIFACT_PATH, "utf8");
  return JSON.parse(raw) as QaRuntimeMetadata;
}

export default async function globalSetup(_config: FullConfig): Promise<void> {
  const runtime = readQaRuntimeMetadata();

  if (
    !runtime.databaseUrl ||
    !runtime.r2BaseUrl ||
    !runtime.r2Bucket ||
    !runtime.appUrl ||
    !runtime.seed
  ) {
    throw new Error("Incomplete QA runtime metadata in .qa-artifacts/qa-runtime.json");
  }

  const healthRes = await fetch(`${runtime.appUrl}/api/health`, {
    headers: { Accept: "application/json" },
  });
  if (healthRes.status !== 200) {
    throw new Error(
      `QA health check failed at ${runtime.appUrl}/api/health with status ${healthRes.status}`
    );
  }
  const healthBody = (await healthRes.json()) as HealthResponse;
  if (healthBody.ok !== true) {
    throw new Error(
      `QA health check returned unexpected body: ${JSON.stringify(healthBody)}`
    );
  }

  const r2Res = await fetch(`${runtime.r2BaseUrl}/__qa/objects`, {
    headers: { Accept: "application/json" },
  });
  if (r2Res.status !== 200) {
    throw new Error(
      `QA R2 mock check failed at ${runtime.r2BaseUrl}/__qa/objects with status ${r2Res.status}`
    );
  }
  const r2Body = (await r2Res.json()) as R2ObjectsResponse;
  const availableKeys = new Set(r2Body.keys ?? []);

  for (const asset of runtime.seed.seededAssets) {
    if (!availableKeys.has(asset.key)) {
      throw new Error(
        `Seeded R2 mock object missing before tests: ${asset.key}`
      );
    }
  }
}
