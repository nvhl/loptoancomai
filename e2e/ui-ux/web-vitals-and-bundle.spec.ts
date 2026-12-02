import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { EnrollmentStatus, UserRole } from "@prisma/client";
import { hashPassword } from "@/modules/auth/password";
import {
  clearQaRateLimits,
  getQaRuntime,
  loginTenantUserViaUi,
  withQaDb,
} from "../helpers/qa-client";

const VITALS_STUDENT_PHONE = "0918888701";
const VITALS_STUDENT_PASS = "WebVitals@2026";

const BUDGETS = {
  lcpMaxMs: 2500,
  clsMax: 0.05,
  ttfbMaxMs: 400,
  sharedJsMaxBytes: 180 * 1024, // 180 kB gzipped
} as const;

interface WebVitalsMeasurement {
  url: string;
  lcpMs: number;
  lcpElement: string | null;
  cls: number;
  ttfbMs: number;
  ttfbTotalMs: number;
}

interface BuildManifestJson {
  polyfillFiles?: string[];
  rootMainFiles?: string[];
}

interface AppBuildManifestJson {
  pages?: Record<string, string[]>;
}

function measureGzipBytes(relPath: string): number {
  const fullPath = resolve(process.cwd(), ".next", relPath);
  if (!existsSync(fullPath)) {
    throw new Error(`Missing build asset referenced in manifest: ${fullPath}`);
  }
  const raw = readFileSync(fullPath);
  return gzipSync(raw).length;
}

async function installWebVitalsObserver(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const win = window as unknown as {
      __qaVitals?: {
        lcpMs: number;
        lcpElement: string | null;
        cls: number;
      };
    };

    const state = {
      lcpMs: 0,
      lcpElement: null as string | null,
      cls: 0,
    };
    win.__qaVitals = state;

    try {
      const lcpObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const lcpEntry = entry as PerformanceEntry & {
            element?: Element | null;
          };
          if (entry.startTime >= state.lcpMs) {
            state.lcpMs = entry.startTime;
            state.lcpElement = lcpEntry.element
              ? `${lcpEntry.element.tagName.toLowerCase()}${
                  lcpEntry.element.id ? `#${lcpEntry.element.id}` : ""
                }`
              : null;
          }
        }
      });
      lcpObserver.observe({
        type: "largest-contentful-paint",
        buffered: true,
      });
    } catch {
      // Ignored if unsupported
    }

    try {
      const clsObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & {
            value?: number;
            hadRecentInput?: boolean;
          };
          if (!shift.hadRecentInput && typeof shift.value === "number") {
            state.cls += shift.value;
          }
        }
      });
      clsObserver.observe({
        type: "layout-shift",
        buffered: true,
      });
    } catch {
      // Ignored if unsupported
    }
  });
}

async function collectWebVitalsOnNavigation(
  page: Page,
  path: string
): Promise<WebVitalsMeasurement> {
  await page.goto(path, { waitUntil: "load" });
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(350);

  // Finalize Chromium LCP candidate reporting using a benign modifier key press
  await page.keyboard.press("Shift");
  await page.waitForTimeout(100);

  const metrics = await page.evaluate(() => {
    const win = window as unknown as {
      __qaVitals?: {
        lcpMs: number;
        lcpElement: string | null;
        cls: number;
      };
    };
    const navEntries = performance.getEntriesByType(
      "navigation"
    ) as PerformanceNavigationTiming[];
    const nav = navEntries[0];
    const ttfbMs = nav ? nav.responseStart - nav.requestStart : -1;
    const ttfbTotalMs = nav ? nav.responseStart - nav.startTime : -1;

    return {
      url: window.location.pathname,
      lcpMs: win.__qaVitals?.lcpMs ?? 0,
      lcpElement: win.__qaVitals?.lcpElement ?? null,
      cls: win.__qaVitals?.cls ?? 0,
      ttfbMs,
      ttfbTotalMs,
    };
  });

  return {
    ...metrics,
    lcpMs: Math.round(metrics.lcpMs * 100) / 100,
    cls: Math.round(metrics.cls * 10000) / 10000,
    ttfbMs: Math.round(metrics.ttfbMs * 100) / 100,
    ttfbTotalMs: Math.round(metrics.ttfbTotalMs * 100) / 100,
  };
}

function assertVitalsWithinBudget(
  label: string,
  metrics: WebVitalsMeasurement
): void {
  console.log(
    `[web-vitals] ${label} (${metrics.url}): LCP=${metrics.lcpMs}ms (${metrics.lcpElement ?? "n/a"}), CLS=${metrics.cls}, TTFB=${metrics.ttfbMs}ms (total=${metrics.ttfbTotalMs}ms)`
  );

  expect(
    metrics.lcpMs,
    `${label}: LCP must be recorded (> 0)`
  ).toBeGreaterThan(0);
  expect(
    metrics.lcpMs,
    `${label}: LCP ${metrics.lcpMs}ms exceeded budget ${BUDGETS.lcpMaxMs}ms`
  ).toBeLessThan(BUDGETS.lcpMaxMs);
  expect(
    metrics.cls,
    `${label}: CLS ${metrics.cls} exceeded budget ${BUDGETS.clsMax}`
  ).toBeLessThan(BUDGETS.clsMax);
  expect(
    metrics.ttfbMs,
    `${label}: TTFB must be >= 0`
  ).toBeGreaterThanOrEqual(0);
  expect(
    metrics.ttfbMs,
    `${label}: TTFB ${metrics.ttfbMs}ms exceeded budget ${BUDGETS.ttfbMaxMs}ms`
  ).toBeLessThan(BUDGETS.ttfbMaxMs);
  expect(
    metrics.ttfbTotalMs,
    `${label}: Total TTFB ${metrics.ttfbTotalMs}ms exceeded budget ${BUDGETS.ttfbMaxMs}ms`
  ).toBeLessThan(BUDGETS.ttfbMaxMs);
}

test.describe("Task 5: Core Web Vitals & First Load JS Bundle Budgets", () => {
  test.beforeAll(async () => {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    const passHash = await hashPassword(VITALS_STUDENT_PASS);
    const sevenDaysLater = new Date(Date.now() + 7 * 86_400_000);

    await withQaDb(runtime.databaseUrl, async (db) => {
      const existing = await db.user.findUnique({
        where: {
          tenantId_phone: {
            tenantId: runtime.seed.tenantA.id,
            phone: VITALS_STUDENT_PHONE,
          },
        },
        select: { id: true },
      });

      const user = existing
        ? await db.user.update({
            where: { id: existing.id },
            data: {
              passwordHash: passHash,
              fullName: "Học sinh Web Vitals",
              role: UserRole.STUDENT,
              mustChangePassword: false,
              isActive: true,
            },
            select: { id: true },
          })
        : await db.user.create({
            data: {
              tenantId: runtime.seed.tenantA.id,
              phone: VITALS_STUDENT_PHONE,
              passwordHash: passHash,
              fullName: "Học sinh Web Vitals",
              schoolGrade: "12A1",
              role: UserRole.STUDENT,
              mustChangePassword: false,
              isActive: true,
            },
            select: { id: true },
          });

      await db.enrollment.upsert({
        where: {
          userId_classGroupId: {
            userId: user.id,
            classGroupId: runtime.seed.tenantA.classGroups.ca1.id,
          },
        },
        create: {
          userId: user.id,
          classGroupId: runtime.seed.tenantA.classGroups.ca1.id,
          status: EnrollmentStatus.ACTIVE,
          manualAccessUntil: sevenDaysLater,
        },
        update: {
          status: EnrollmentStatus.ACTIVE,
          manualAccessUntil: sevenDaysLater,
        },
      });
    });
  });

  test.afterAll(async () => {
    const runtime = getQaRuntime();
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.user.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          phone: VITALS_STUDENT_PHONE,
        },
      });
    });
  });

  test("First Load JS shared bundle in .next manifests is under 180 kB gzipped", async () => {
    const buildManifestPath = resolve(
      process.cwd(),
      ".next/build-manifest.json"
    );
    const appBuildManifestPath = resolve(
      process.cwd(),
      ".next/app-build-manifest.json"
    );

    expect(existsSync(buildManifestPath)).toBe(true);
    expect(existsSync(appBuildManifestPath)).toBe(true);

    const buildManifest = JSON.parse(
      readFileSync(buildManifestPath, "utf8")
    ) as BuildManifestJson;
    const appBuildManifest = JSON.parse(
      readFileSync(appBuildManifestPath, "utf8")
    ) as AppBuildManifestJson;

    const polyfillFiles = (buildManifest.polyfillFiles ?? []).filter((f) =>
      f.endsWith(".js")
    );
    const rootMainFiles = (buildManifest.rootMainFiles ?? []).filter((f) =>
      f.endsWith(".js")
    );

    const sharedChunkSet = new Set([...polyfillFiles, ...rootMainFiles]);
    let sharedTotalBytes = 0;
    for (const rel of sharedChunkSet) {
      sharedTotalBytes += measureGzipBytes(rel);
    }

    let rootMainOnlyBytes = 0;
    for (const rel of new Set(rootMainFiles)) {
      rootMainOnlyBytes += measureGzipBytes(rel);
    }

    const pagesMap = appBuildManifest.pages ?? {};
    const routeEntries = Object.entries(pagesMap).filter(
      ([routeKey]) => routeKey !== "/_not-found/page"
    );
    expect(routeEntries.length).toBeGreaterThan(5);

    const chunkFrequency = new Map<string, number>();
    for (const [, files] of routeEntries) {
      for (const file of new Set(files)) {
        if (file.endsWith(".js")) {
          chunkFrequency.set(file, (chunkFrequency.get(file) ?? 0) + 1);
        }
      }
    }

    const commonAcrossAllPages = new Set(polyfillFiles);
    for (const [file, count] of chunkFrequency.entries()) {
      if (count === routeEntries.length) {
        commonAcrossAllPages.add(file);
      }
    }

    let commonAcrossAllBytes = 0;
    for (const rel of commonAcrossAllPages) {
      commonAcrossAllBytes += measureGzipBytes(rel);
    }

    const auditedRoutes = [
      "/page",
      "/lich-hoc/page",
      "/(student)/student/page",
      "/(student)/student/exams/[examId]/page",
      "/(admin)/admin/reports/page",
    ];

    for (const routeKey of auditedRoutes) {
      const files = pagesMap[routeKey];
      expect(files, `Missing route ${routeKey} in app-build-manifest.json`).toBeDefined();
      const routeJsFiles = new Set((files ?? []).filter((f) => f.endsWith(".js")));
      let routeBytes = 0;
      for (const f of routeJsFiles) {
        routeBytes += measureGzipBytes(f);
      }
      console.log(
        `[bundle] ${routeKey}: route-chunks=${(routeBytes / 1024).toFixed(2)} kB gz`
      );
    }

    console.log(
      `[bundle] rootMainOnly=${(rootMainOnlyBytes / 1024).toFixed(2)} kB gz | rootMain+polyfill=${(sharedTotalBytes / 1024).toFixed(2)} kB gz | commonAllPages+polyfill=${(commonAcrossAllBytes / 1024).toFixed(2)} kB gz`
    );

    expect(sharedTotalBytes).toBeLessThan(BUDGETS.sharedJsMaxBytes);
    expect(commonAcrossAllBytes).toBeLessThan(BUDGETS.sharedJsMaxBytes);
  });

  test("Public routes (/t/loptoancomai and /lich-hoc) meet LCP, CLS, and TTFB budgets", async ({
    page,
  }) => {
    await installWebVitalsObserver(page);

    const landingMetrics = await collectWebVitalsOnNavigation(
      page,
      "/t/loptoancomai"
    );
    await expect(
      page.getByRole("heading", { name: /Lớp Toán Cô Mai/i }).first()
    ).toBeVisible();
    assertVitalsWithinBudget("Public Tenant Landing (/t/loptoancomai)", landingMetrics);

    const scheduleMetrics = await collectWebVitalsOnNavigation(page, "/lich-hoc");
    await expect(
      page.getByRole("heading", { name: /Lịch học/i }).first()
    ).toBeVisible();
    assertVitalsWithinBudget("Public Weekly Schedule (/lich-hoc)", scheduleMetrics);
  });

  test("Student routes (/student and /student/exams/[id]) meet LCP, CLS, and TTFB budgets", async ({
    page,
  }) => {
    const runtime = getQaRuntime();
    const examId = runtime.seed.tenantA.exams.gdpt2018.id;

    await loginTenantUserViaUi(page, {
      tenantSlug: runtime.seed.tenantA.slug,
      phone: VITALS_STUDENT_PHONE,
      password: VITALS_STUDENT_PASS,
      expectedUrl: /\/student/,
    });

    await installWebVitalsObserver(page);

    const studentMetrics = await collectWebVitalsOnNavigation(page, "/student");
    await expect(
      page.getByRole("heading", { name: /Lớp học của tôi/i })
    ).toBeVisible();
    assertVitalsWithinBudget("Student Dashboard (/student)", studentMetrics);

    const examMetrics = await collectWebVitalsOnNavigation(
      page,
      `/student/exams/${examId}`
    );
    await expect(
      page.getByRole("heading", { name: /Đề kiểm tra Chương 1/i })
    ).toBeVisible();
    assertVitalsWithinBudget(
      `Student Exam Room (/student/exams/${examId})`,
      examMetrics
    );
  });

  test("Teacher reports workspace (/admin/reports) meets LCP, CLS, and TTFB budgets", async ({
    page,
  }) => {
    const runtime = getQaRuntime();

    await loginTenantUserViaUi(page, {
      tenantSlug: runtime.seed.tenantA.slug,
      phone: runtime.seed.tenantA.teacher.phone,
      password: runtime.seed.tenantA.teacher.password,
      expectedUrl: /\/admin/,
    });

    await installWebVitalsObserver(page);

    const reportsMetrics = await collectWebVitalsOnNavigation(
      page,
      "/admin/reports"
    );
    await expect(
      page.getByRole("heading", { name: /Báo cáo|Tổng hợp/i }).first()
    ).toBeVisible();
    assertVitalsWithinBudget("Teacher Reports (/admin/reports)", reportsMetrics);
  });
});
