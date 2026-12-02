import { spawn, execFile, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { createConnection, createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";
import {
  AttemptStatus,
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  Prisma,
  PrismaClient,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import EmbeddedPostgres from "embedded-postgres";
import {
  buildMinimalValidPdf,
  QA_RUNTIME_ARTIFACT_PATH,
} from "../e2e/helpers/qa-seed";
import { startR2MockServer, type R2MockServerHandle } from "../e2e/helpers/r2-mock-server";
import { getTenantSessionCookieName } from "../src/modules/auth/cookies";
import { hashPassword } from "../src/modules/auth/password";
import { hashSessionToken } from "../src/modules/auth/session";
import {
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  validateExamQuestionsAndKey,
} from "../src/modules/exams/schema";
import { getVnPeriodMonth } from "../src/modules/tuition/bank-routing";
import { TENANT_COOKIE_NAME } from "../src/modules/tenant/resolve";

const execFileAsync = promisify(execFile);

const LOAD_TENANT_SLUG = "qa-load-500";
const STUDENT_COUNT = 500;
const HISTORICAL_EXAM_COUNT = 29; // + 1 active 4-part exam = 30 total published exams (15,000 cells)
const QR_INVOICE_COUNT = 100;
const TUITION_AMOUNT_VND = 500_000;
const BANK1_CAP_VND = 15_000_000; // Exactly 30 * 500,000
const BANK2_CAP_VND = 100_000_000; // Absorbs remaining 70 * 500,000
const TEACHER_READ_COUNT = 25;
const MATRIX_SAMPLE_RUNS = 5;
const QA_HOST = "127.0.0.1";
const QA_BUCKET = "webchambai-qa-load";
const QA_SESSION_SECRET =
  "qa-load-benchmark-secret-0123456789abcdef0123456789abcdef";

const SLA_TARGETS = {
  step1StartP95Ms: 600,
  step2DraftAndAdminP95Ms: 400,
  step3SubmitP95Ms: 800,
  step4ExpectedBank1Count: 30,
  step4ExpectedBank2Count: 70,
  step5MatrixP95Ms: 1500,
  step5ExcelMaxMs: 3000,
  step5RssDeltaMaxMb: 250,
} as const;

interface LatencyStats {
  count: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  minMs: number;
  avgMs: number;
}

interface HttpCallResult {
  status: number;
  durationMs: number;
  bodyBuffer: Buffer;
  errorMessage?: string;
}

interface StepReport<TDetails = Record<string, unknown>> {
  name: string;
  passed: boolean;
  stats: LatencyStats;
  http5xxCount: number;
  non2xxCount: number;
  networkErrors: number;
  errorsSample: string[];
  details: TDetails;
}

interface LoadBenchmarkReport {
  timestamp: string;
  postgresSource: string;
  postgresVersion: string;
  appUrl: string;
  tenantSlug: string;
  slaTargets: typeof SLA_TARGETS;
  allPassed: boolean;
  steps: {
    step1ExamStart: StepReport<{
      inProgressDbCount: number;
      rampMs: number;
    }>;
    step2DraftSyncAndTeacherRead: StepReport<{
      draftStats: LatencyStats;
      teacherReadStats: LatencyStats;
      draftCount: number;
      teacherReadCount: number;
    }>;
    step3ExamSubmit: StepReport<{
      waitingEssayCount: number;
      nonNullAutoScoreCount: number;
      nullTotalScoreCount: number;
      nonNullSubmittedAtCount: number;
      nonEmptyAutoCommentCount: number;
      deadlockCount: number;
      jitterRangeMs: [number, number];
    }>;
    step4VietQrRotateByCap: StepReport<{
      invoiceCount: number;
      bank1Count: number;
      bank2Count: number;
      unassignedCount: number;
      bank1CapVnd: number;
      bank1AssignedAmountVnd: number;
    }>;
    step5MatrixAndExcelExport: StepReport<{
      matrixStats: LatencyStats;
      matrixRuns: number;
      matrixStudents: number;
      matrixExams: number;
      matrixCells: number;
      excelDurationMs: number;
      excelBytes: number;
      rssBeforeMb: number;
      rssAfterMb: number;
      rssPeakMb: number;
      rssDeltaMb: number;
    }>;
  };
}

interface StudentActor {
  index: number;
  userId: string;
  phone: string;
  cookieHeader: string;
  attemptId?: string;
  invoiceId?: string;
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return round2(sorted[idx]);
}

function computeStats(durations: number[]): LatencyStats {
  if (durations.length === 0) {
    return { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, minMs: 0, avgMs: 0 };
  }
  const sorted = [...durations].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: round2(sorted[sorted.length - 1]),
    minMs: round2(sorted[0]),
    avgMs: round2(sum / sorted.length),
  };
}

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", rejectPort);
    srv.listen(0, QA_HOST, () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => rejectPort(new Error("Failed to allocate free port")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? rejectPort(err) : resolvePort(port)));
    });
  });
}

async function canConnectTcp(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 500);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

function appendQueryParams(
  baseUrl: string,
  params: Record<string, string>
): string {
  const url = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

function syncStandaloneAssets(): string {
  const rootDir = process.cwd();
  const standaloneDir = path.resolve(rootDir, ".next/standalone");
  const serverPath = path.resolve(standaloneDir, "server.js");

  if (!existsSync(serverPath)) {
    throw new Error(
      `Missing Next.js standalone build at ${serverPath}. Run "npm run build" first.`
    );
  }

  const staticSource = path.resolve(rootDir, ".next/static");
  const staticTarget = path.resolve(standaloneDir, ".next/static");
  if (existsSync(staticSource)) {
    cpSync(staticSource, staticTarget, { recursive: true, force: true });
  }

  const publicSource = path.resolve(rootDir, "public");
  const publicTarget = path.resolve(standaloneDir, "public");
  if (existsSync(publicSource)) {
    cpSync(publicSource, publicTarget, { recursive: true, force: true });
  }

  return serverPath;
}

async function runPrismaMigrateDeploy(databaseUrl: string): Promise<void> {
  const prismaCli = path.resolve(
    process.cwd(),
    "node_modules/prisma/build/index.js"
  );
  await execFileAsync(process.execPath, [prismaCli, "migrate", "deploy"], {
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
    },
  });
}

async function readProcessRssBytes(pid: number): Promise<number> {
  if (process.platform === "win32") {
    const { stdout } = await execFileAsync("powershell", [
      "-NoProfile",
      "-Command",
      `(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq ${pid} -or $_.ParentProcessId -eq ${pid} } | Measure-Object -Property WorkingSetSize -Sum).Sum`,
    ]);
    const parsed = Number(stdout.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error(`Invalid WorkingSetSize sum for PID ${pid}: "${stdout}"`);
    }
    return parsed;
  }

  try {
    const { stdout } = await execFileAsync("ps", [
      "-o",
      "rss=",
      "--ppid",
      String(pid),
      "-p",
      String(pid),
    ]);
    const totalKb = stdout
      .split(/\s+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0)
      .reduce((acc, n) => acc + n, 0);
    if (totalKb > 0) {
      return totalKb * 1024;
    }
  } catch {
    // Fallback to /proc/<pid>/status when ps --ppid is unavailable
  }

  const procStatusPath = `/proc/${pid}/status`;
  if (existsSync(procStatusPath)) {
    const content = readFileSync(procStatusPath, "utf8");
    const match = /VmRSS:\s+(\d+)\s+kB/.exec(content);
    if (match) {
      return Number(match[1]) * 1024;
    }
  }

  throw new Error(`Unable to read process RSS for PID ${pid}`);
}

async function httpRequestWithPool(
  _agent: http.Agent,
  targetUrl: URL,
  options: {
    method: "GET" | "POST" | "PATCH";
    path: string;
    cookie?: string;
    jsonBody?: unknown;
  }
): Promise<HttpCallResult> {
  const start = performance.now();
  const payloadStr =
    options.jsonBody !== undefined ? JSON.stringify(options.jsonBody) : undefined;
  const headers: Record<string, string> = {
    Accept: "application/json, text/html, application/octet-stream",
  };
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }
  if (payloadStr !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  try {
    const res = await fetch(`${targetUrl.origin}${options.path}`, {
      method: options.method,
      headers,
      body: payloadStr,
      signal: AbortSignal.timeout(30_000),
    });
    const bodyBuffer = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status,
      durationMs: performance.now() - start,
      bodyBuffer,
    };
  } catch (err) {
    return {
      status: 0,
      durationMs: performance.now() - start,
      bodyBuffer: Buffer.alloc(0),
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }
}

function buildFourPartExamSpec() {
  const questionsRaw: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 0.5 },
      { questionNumber: 2, maxScore: 0.5 },
      { questionNumber: 3, maxScore: 0.5 },
      { questionNumber: 4, maxScore: 0.5 },
    ],
    part2: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part3: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part4: [
      {
        questionNumber: 1,
        maxScore: 4,
        title: "Giải phương trình và khảo sát hàm số",
      },
    ],
  };

  const answerKeyRaw: ExamAnswerKey = {
    part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
    part2: {
      "1": [true, false, true, false],
      "2": [false, true, true, false],
    },
    part3: {
      "1": ["12", "12.0"],
      "2": ["-3.5", "-3,5"],
    },
  };

  return validateExamQuestionsAndKey(questionsRaw, answerKeyRaw);
}

function buildThreePartExamSpec() {
  const questionsRaw: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
      { questionNumber: 3, maxScore: 1 },
      { questionNumber: 4, maxScore: 1 },
    ],
    part2: [
      { questionNumber: 1, maxScore: 2 },
      { questionNumber: 2, maxScore: 2 },
    ],
    part3: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part4: [],
  };

  const answerKeyRaw: ExamAnswerKey = {
    part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
    part2: {
      "1": [true, true, false, false],
      "2": [false, false, true, true],
    },
    part3: {
      "1": ["10"],
      "2": ["5"],
    },
  };

  return validateExamQuestionsAndKey(questionsRaw, answerKeyRaw);
}

async function resolvePostgres16(workerCount: number): Promise<{
  baseDbUrl: string;
  appDbUrl: string;
  source: string;
  version: string;
  cleanup: () => Promise<void>;
}> {
  const perWorkerLimit = String(
    Math.max(10, Math.floor(48 / Math.max(1, workerCount)))
  );
  const envUrl = process.env.QA_LOAD_DATABASE_URL?.trim();
  if (envUrl) {
    const prisma = new PrismaClient({ datasources: { db: { url: envUrl } } });
    try {
      const rows = await prisma.$queryRaw<Array<{ version: string }>>`
        SELECT version() AS version
      `;
      await runPrismaMigrateDeploy(envUrl);
      const appDbUrl = appendQueryParams(envUrl, {
        connection_limit: perWorkerLimit,
        pool_timeout: "30",
      });
      return {
        baseDbUrl: envUrl,
        appDbUrl,
        source: "QA_LOAD_DATABASE_URL",
        version: rows[0]?.version ?? "PostgreSQL",
        cleanup: async () => {
          await prisma.$disconnect();
        },
      };
    } finally {
      await prisma.$disconnect();
    }
  }

  const has5432 = await canConnectTcp("127.0.0.1", 5432);
  if (has5432) {
    const candidates = [
      process.env.DATABASE_URL?.trim(),
      "postgresql://postgres:postgres@127.0.0.1:5432/webdayhoc",
      "postgresql://postgres:postgres@127.0.0.1:5432/postgres",
    ].filter((u): u is string => Boolean(u));

    for (const candidate of candidates) {
      const probe = new PrismaClient({
        datasources: { db: { url: candidate } },
      });
      try {
        const rows = await probe.$queryRaw<Array<{ version: string }>>`
          SELECT version() AS version
        `;
        const ver = rows[0]?.version ?? "";
        if (ver.includes("PostgreSQL 16")) {
          await probe.$disconnect();
          await runPrismaMigrateDeploy(candidate);
          return {
            baseDbUrl: candidate,
            appDbUrl: appendQueryParams(candidate, {
              connection_limit: perWorkerLimit,
              pool_timeout: "30",
            }),
            source: "Host PostgreSQL 16 (127.0.0.1:5432)",
            version: ver,
            cleanup: async () => undefined,
          };
        }
      } catch {
        // Try next candidate or fall back to embedded-postgres
      } finally {
        await probe.$disconnect().catch(() => undefined);
      }
    }
  }

  const dbPort = await getFreePort();
  const dbDir = path.join(os.tmpdir(), `wdh-qa-pg16-${Date.now()}`);
  const pg = new EmbeddedPostgres({
    databaseDir: dbDir,
    port: dbPort,
    user: "postgres",
    password: "postgres",
    persistent: false,
    onLog: () => undefined,
    onError: (err) => {
      console.error("[embedded-postgres]", err);
    },
  });

  await pg.initialise();
  await pg.start();
  await pg.createDatabase("webdayhoc");

  const baseDbUrl = `postgresql://postgres:postgres@127.0.0.1:${dbPort}/webdayhoc`;
  await runPrismaMigrateDeploy(baseDbUrl);

  const client = pg.getPgClient("webdayhoc");
  await client.connect();
  const verRes = await client.query<{ version: string }>(
    "SELECT version() AS version"
  );
  await client.end();

  const appDbUrl = appendQueryParams(baseDbUrl, {
    connection_limit: perWorkerLimit,
    pool_timeout: "30",
  });

  return {
    baseDbUrl,
    appDbUrl,
    source: `embedded-postgres@16.16 (127.0.0.1:${dbPort})`,
    version: verRes.rows[0]?.version ?? "PostgreSQL 16.16",
    cleanup: async () => {
      await pg.stop().catch(() => undefined);
      rmSync(dbDir, { recursive: true, force: true });
    },
  };
}

async function startStandaloneServer(params: {
  serverPath: string;
  appPort: number;
  appDbUrl: string;
  r2Mock: R2MockServerHandle;
  workerCount: number;
}): Promise<{ child: ChildProcess; appUrl: string; stop: () => Promise<void> }> {
  const appUrl = `http://${QA_HOST}:${params.appPort}`;
  const clusterEntryPath = path.resolve(process.cwd(), "docker/cluster.mjs");
  const entryScript =
    params.workerCount > 1 && existsSync(clusterEntryPath)
      ? clusterEntryPath
      : params.serverPath;

  const child = spawn(process.execPath, [entryScript], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(params.appPort),
      HOSTNAME: QA_HOST,
      STANDALONE_SERVER_PATH: params.serverPath,
      WEB_WORKERS: String(params.workerCount),
      DATABASE_URL: params.appDbUrl,
      APP_URL: appUrl,
      SESSION_SECRET: QA_SESSION_SECRET,
      R2_ACCOUNT_ID: "qa-load-r2",
      R2_ACCESS_KEY_ID: "qa-load-access",
      R2_SECRET_ACCESS_KEY: "qa-load-secret",
      R2_BUCKET_NAME: QA_BUCKET,
      R2_ENDPOINT_URL: params.r2Mock.baseUrl,
      BASE_DOMAIN: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    },
  });

  const serverLogs: string[] = [];
  child.stdout?.on("data", (d: Buffer) => {
    serverLogs.push(d.toString("utf8"));
    if (serverLogs.length > 40) serverLogs.shift();
  });
  child.stderr?.on("data", (d: Buffer) => {
    serverLogs.push(d.toString("utf8"));
    if (serverLogs.length > 40) serverLogs.shift();
  });

  const deadline = Date.now() + 30_000;
  let healthy = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Standalone server exited prematurely (${child.exitCode}):\n${serverLogs.join("")}`
      );
    }
    try {
      const res = await fetch(`${appUrl}/api/health`);
      if (res.status === 200) {
        const body = (await res.json()) as { ok?: boolean };
        if (body.ok === true) {
          healthy = true;
          break;
        }
      }
    } catch {
      // Retry until ready
    }
    await sleep(250);
  }

  if (!healthy) {
    throw new Error(
      `Standalone server did not pass /api/health within 30s:\n${serverLogs.join("")}`
    );
  }

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    if (process.platform === "win32" && child.pid) {
      await execFileAsync("taskkill", ["/PID", String(child.pid), "/T", "/F"]).catch(
        () => {
          child.kill("SIGKILL");
        }
      );
      return;
    }
    await new Promise<void>((resolveExit) => {
      const timer = setTimeout(() => {
        if (child.exitCode === null) {
          child.kill("SIGKILL");
        }
        resolveExit();
      }, 5_000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolveExit();
      });
      child.kill("SIGTERM");
    });
  };

  return { child, appUrl, stop };
}

function summarizeHttpOutcomes(results: HttpCallResult[]) {
  const durations = results.map((r) => r.durationMs);
  let http5xxCount = 0;
  let non2xxCount = 0;
  let networkErrors = 0;
  const errorsSample: string[] = [];

  for (const r of results) {
    if (r.status === 0 || r.errorMessage) {
      networkErrors += 1;
      non2xxCount += 1;
      if (errorsSample.length < 10) {
        errorsSample.push(`NET: ${r.errorMessage ?? "unknown"}`);
      }
    } else if (r.status >= 500) {
      http5xxCount += 1;
      non2xxCount += 1;
      if (errorsSample.length < 10) {
        errorsSample.push(
          `HTTP ${r.status}: ${r.bodyBuffer.toString("utf8").slice(0, 180)}`
        );
      }
    } else if (r.status < 200 || r.status >= 300) {
      non2xxCount += 1;
      if (errorsSample.length < 10) {
        errorsSample.push(
          `HTTP ${r.status}: ${r.bodyBuffer.toString("utf8").slice(0, 180)}`
        );
      }
    }
  }

  return {
    stats: computeStats(durations),
    http5xxCount,
    non2xxCount,
    networkErrors,
    errorsSample,
  };
}

async function main(): Promise<void> {
  const workerCount = Math.max(1, Math.min(4, os.cpus().length));
  const serverPath = syncStandaloneAssets();
  const pgHandle = await resolvePostgres16(workerCount);
  const r2Mock = await startR2MockServer(0);
  const appPort = await getFreePort();
  const serverHandle = await startStandaloneServer({
    serverPath,
    appPort,
    appDbUrl: pgHandle.appDbUrl,
    r2Mock,
    workerCount,
  });

  const prisma = new PrismaClient({
    datasources: { db: { url: pgHandle.baseDbUrl } },
  });
  const poolAgent = new http.Agent({
    keepAlive: true,
    maxSockets: 128,
    maxFreeSockets: 128,
    timeout: 30_000,
  });
  const targetUrl = new URL(serverHandle.appUrl);

  let allPassed = false;

  try {
    console.log(`[qa-load] PostgreSQL: ${pgHandle.source}`);
    console.log(`[qa-load] Version: ${pgHandle.version}`);
    console.log(`[qa-load] Standalone App: ${serverHandle.appUrl}`);

    // Clean any stale qa-load-500 workspace before bootstrapping
    await prisma.tenant.deleteMany({ where: { slug: LOAD_TENANT_SLUG } });

    const now = new Date();
    const twoHoursAgo = new Date(now.getTime() - 2 * 3_600_000);
    const sevenDaysLater = new Date(now.getTime() + 7 * 86_400_000);
    const sessionExpiresAt = new Date(now.getTime() + 7 * 86_400_000);
    const periodMonth = getVnPeriodMonth(now);
    const sharedPasswordHash = await hashPassword("QaLoad@2026");

    console.log("[qa-load] Bootstrapping isolated tenant qa-load-500...");
    const tenant = await prisma.tenant.create({
      data: {
        slug: LOAD_TENANT_SLUG,
        name: "QA Load 500 Workspace",
        isActive: true,
      },
      select: { id: true, slug: true },
    });

    await prisma.siteSetting.create({
      data: {
        tenantId: tenant.id,
        brandName: "QA Load 500",
        teacherName: "Cô Giáo Load Benchmark",
        primaryColor: "#1d4ed8",
      },
    });

    const teacher = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        phone: "0990999999",
        passwordHash: sharedPasswordHash,
        fullName: "Giáo viên Load Benchmark",
        role: UserRole.TEACHER,
        mustChangePassword: false,
        isActive: true,
      },
      select: { id: true },
    });

    const teacherRawToken = randomBytes(32).toString("hex");
    await prisma.session.create({
      data: {
        tenantId: tenant.id,
        userId: teacher.id,
        tokenHash: hashSessionToken(teacherRawToken),
        userAgent: "qa-load-teacher",
        ipAddress: "127.0.0.1",
        lastActiveAt: now,
        expiresAt: sessionExpiresAt,
      },
    });
    const sessionCookieName = getTenantSessionCookieName(tenant.slug);
    const teacherCookie = `${TENANT_COOKIE_NAME}=${tenant.slug}; ${sessionCookieName}=${teacherRawToken}`;

    const bank1 = await prisma.bankAccount.create({
      data: {
        tenantId: tenant.id,
        bankBin: "970436",
        bankShortName: "VCB",
        accountNumber: "1029384001",
        accountHolder: "QA LOAD BANK 1",
        monthlyTargetCap: BANK1_CAP_VND,
        priorityOrder: 1,
        isActive: true,
      },
      select: { id: true },
    });

    const bank2 = await prisma.bankAccount.create({
      data: {
        tenantId: tenant.id,
        bankBin: "970415",
        bankShortName: "VietinBank",
        accountNumber: "1029384002",
        accountHolder: "QA LOAD BANK 2",
        monthlyTargetCap: BANK2_CAP_VND,
        priorityOrder: 2,
        isActive: true,
      },
      select: { id: true },
    });

    const course = await prisma.course.create({
      data: {
        tenantId: tenant.id,
        title: "Toán 12 Load Benchmark 500 HS",
        slug: "qa-load-500-course",
        gradeLevel: "Lớp 12",
        isPublished: true,
        sortOrder: 1,
      },
      select: { id: true },
    });

    const term = await prisma.term.create({
      data: {
        courseId: course.id,
        title: "Học kỳ Load Test",
        sortOrder: 1,
        isPublished: true,
      },
      select: { id: true },
    });

    const chapter = await prisma.chapter.create({
      data: {
        termId: term.id,
        title: "Chương Load Test",
        sortOrder: 1,
        unlockLocked: false,
        isFreePreview: false,
        isPublished: true,
      },
      select: { id: true },
    });

    const lesson = await prisma.lesson.create({
      data: {
        chapterId: chapter.id,
        title: "Bài học Load Test",
        isFreePreview: false,
        isPublished: true,
        sortOrder: 1,
      },
      select: { id: true },
    });

    const classGroup = await prisma.classGroup.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        name: "Ca Load 500",
        joinCode: "LOAD500",
        scheduleText: "Thứ 2, 4, 6 • 18:00",
        isEnrolling: true,
        autoApproveJoin: true,
        billingMode: BillingMode.MONTHLY,
        tuitionAmount: TUITION_AMOUNT_VND,
        bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
        fixedBankAccountId: bank1.id,
        isActive: true,
      },
      select: { id: true },
    });

    const billingCycle = await prisma.billingCycle.create({
      data: {
        classGroupId: classGroup.id,
        title: `Học phí ${periodMonth}`,
        amount: TUITION_AMOUNT_VND,
        dueDate: sevenDaysLater,
        graceDays: 5,
        periodMonth,
      },
      select: { id: true },
    });

    // Create 500 students + sessions + active enrollments (manualAccessUntil unlocks exam during unpaid QR test)
    const students: StudentActor[] = [];
    const userRows: Prisma.UserCreateManyInput[] = [];
    const sessionRows: Prisma.SessionCreateManyInput[] = [];
    const enrollmentRows: Prisma.EnrollmentCreateManyInput[] = [];
    const invoiceRows: Prisma.TuitionInvoiceCreateManyInput[] = [];

    for (let i = 0; i < STUDENT_COUNT; i += 1) {
      const idxStr = String(i + 1).padStart(3, "0");
      const userId = `qa-load-stu-${idxStr}`;
      const phone = `0990000${idxStr}`;
      const rawToken = randomBytes(32).toString("hex");

      userRows.push({
        id: userId,
        tenantId: tenant.id,
        phone,
        passwordHash: sharedPasswordHash,
        fullName: `Học sinh Load ${idxStr}`,
        schoolGrade: "12A",
        role: UserRole.STUDENT,
        mustChangePassword: false,
        isActive: true,
      });

      sessionRows.push({
        tenantId: tenant.id,
        userId,
        tokenHash: hashSessionToken(rawToken),
        userAgent: "qa-load-student",
        ipAddress: "127.0.0.1",
        lastActiveAt: now,
        expiresAt: sessionExpiresAt,
      });

      enrollmentRows.push({
        userId,
        classGroupId: classGroup.id,
        status: EnrollmentStatus.ACTIVE,
        manualAccessUntil: sevenDaysLater,
      });

      const actor: StudentActor = {
        index: i,
        userId,
        phone,
        cookieHeader: `${TENANT_COOKIE_NAME}=${tenant.slug}; ${sessionCookieName}=${rawToken}`,
      };

      if (i < QR_INVOICE_COUNT) {
        const invoiceId = `qa-load-inv-${idxStr}`;
        invoiceRows.push({
          id: invoiceId,
          tenantId: tenant.id,
          userId,
          classGroupId: classGroup.id,
          billingCycleId: billingCycle.id,
          transferCode: `HP QAL${idxStr}`,
          amount: TUITION_AMOUNT_VND,
          status: InvoiceStatus.UNPAID,
          bankAccountId: null,
          qrPinnedAt: null,
        });
        actor.invoiceId = invoiceId;
      }

      students.push(actor);
    }

    await prisma.user.createMany({ data: userRows });
    await prisma.session.createMany({ data: sessionRows });
    await prisma.enrollment.createMany({ data: enrollmentRows });
    await prisma.tuitionInvoice.createMany({ data: invoiceRows });

    // Active 4-part timed exam
    const fourPartSpec = buildFourPartExamSpec();
    const activeExamPdfKey = `tenants/${tenant.id}/exams/2026/01/qa-load-active.pdf`;
    r2Mock.putObject(
      QA_BUCKET,
      activeExamPdfKey,
      buildMinimalValidPdf("QA Load Active 4-Part Exam"),
      "application/pdf"
    );

    const activeExam = await prisma.exam.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        lessonId: lesson.id,
        title: "Đề 30 — Thi thử Tổng hợp 4 phần (Load 500)",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: false,
        isFreePreview: false,
        examPdfKey: activeExamPdfKey,
        solutionPdfKey: null,
        solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
        openAt: twoHoursAgo,
        closeAt: sevenDaysLater,
        durationMinutes: 60,
        hardCutoffAtClose: true,
        essayUploadGraceMinutes: 5,
        maxAttempts: 1,
        maxTabSwitches: 5,
        autoSubmitOnMaxTab: false,
        trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
        questionsSchemaJson: toJsonValue(fourPartSpec.questionsSchema),
        answerKeyJson: toJsonValue(fourPartSpec.answerKey),
        totalMaxScore: fourPartSpec.totalMaxScore,
        isPublished: true,
      },
      select: { id: true },
    });

    // 29 historical published exams * 500 students = 14,500 historical attempts (+ 500 active = 15,000 cells)
    const threePartSpec = buildThreePartExamSpec();
    const historicalExamsData: Prisma.ExamCreateManyInput[] = [];
    const historicalExamIds: string[] = [];

    for (let eIdx = 1; eIdx <= HISTORICAL_EXAM_COUNT; eIdx += 1) {
      const id = `qa-load-hist-exam-${String(eIdx).padStart(2, "0")}`;
      historicalExamIds.push(id);
      historicalExamsData.push({
        id,
        tenantId: tenant.id,
        courseId: course.id,
        lessonId: lesson.id,
        title: `Đề ${eIdx} — Lịch sử Ma trận`,
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: false,
        isFreePreview: false,
        examPdfKey: activeExamPdfKey,
        solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
        openAt: twoHoursAgo,
        closeAt: sevenDaysLater,
        durationMinutes: 45,
        essayUploadGraceMinutes: 0,
        maxAttempts: 1,
        trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
        questionsSchemaJson: toJsonValue(threePartSpec.questionsSchema),
        answerKeyJson: toJsonValue(threePartSpec.answerKey),
        totalMaxScore: 10,
        isPublished: true,
      });
    }

    await prisma.exam.createMany({ data: historicalExamsData });

    const historicalAttemptRows: Prisma.ExamAttemptCreateManyInput[] = [];
    const sampleHistoryAnswers = toJsonValue({
      part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
      part2: { "1": [true, true, false, false], "2": [false, false, true, true] },
      part3: { "1": "10", "2": "5" },
    });

    for (let eIdx = 0; eIdx < historicalExamIds.length; eIdx += 1) {
      const examId = historicalExamIds[eIdx];
      const submittedTime = new Date(
        now.getTime() - (HISTORICAL_EXAM_COUNT - eIdx + 1) * 3_600_000
      );
      const startedTime = new Date(submittedTime.getTime() - 1_800_000);
      for (let sIdx = 0; sIdx < students.length; sIdx += 1) {
        const score = ((sIdx + eIdx) % 10) + 1;
        historicalAttemptRows.push({
          examId,
          userId: students[sIdx].userId,
          classGroupId: classGroup.id,
          status: AttemptStatus.GRADED,
          startedAt: startedTime,
          submittedAt: submittedTime,
          answersJson: sampleHistoryAnswers,
          autoScore: score,
          totalScore: score,
          autoComment: "Bài làm ổn định.",
        });
      }
    }

    for (let offset = 0; offset < historicalAttemptRows.length; offset += 2500) {
      await prisma.examAttempt.createMany({
        data: historicalAttemptRows.slice(offset, offset + 2500),
      });
    }

    console.log(
      `[qa-load] Seeded ${STUDENT_COUNT} students, 29 historical exams (${historicalAttemptRows.length} attempts), 1 open 4-part exam, 100 unpaid invoices.`
    );

    // Pre-warm worker pools and route modules before Step 1 (no test rows mutated)
    await Promise.all([
      ...Array.from({ length: 48 }, () =>
        httpRequestWithPool(poolAgent, targetUrl, {
          method: "GET",
          path: "/api/health",
        })
      ),
      ...Array.from({ length: workerCount * 2 }, () =>
        httpRequestWithPool(poolAgent, targetUrl, {
          method: "GET",
          path: "/admin",
          cookie: teacherCookie,
        })
      ),
      ...Array.from({ length: workerCount * 2 }, () =>
        httpRequestWithPool(poolAgent, targetUrl, {
          method: "POST",
          path: "/api/student/exams/qa-warmup-nonexistent/attempts",
          cookie: students[0].cookieHeader,
          jsonBody: { classGroupId: classGroup.id },
        })
      ),
      ...Array.from({ length: workerCount * 2 }, () =>
        httpRequestWithPool(poolAgent, targetUrl, {
          method: "PATCH",
          path: "/api/student/attempts/qa-warmup-nonexistent/draft",
          cookie: students[0].cookieHeader,
          jsonBody: { answers: { part1: { "1": "A" } } },
        })
      ),
    ]);

    // =========================================================================
    // STEP 1: 500 Concurrent Exam Starts (3s ramp)
    // =========================================================================
    console.log("[qa-load] Step 1: Running 500 concurrent exam starts (3s ramp)...");
    const step1RampMs = 3_000;
    const step1Results = await Promise.all(
      students.map(async (stu, idx) => {
        const delayMs = (idx / STUDENT_COUNT) * step1RampMs;
        if (delayMs > 0) await sleep(delayMs);
        const res = await httpRequestWithPool(poolAgent, targetUrl, {
          method: "POST",
          path: `/api/student/exams/${activeExam.id}/attempts`,
          cookie: stu.cookieHeader,
          jsonBody: { classGroupId: classGroup.id },
        });
        if (res.status >= 200 && res.status < 300) {
          try {
            const parsed = JSON.parse(res.bodyBuffer.toString("utf8")) as {
              id?: string;
            };
            if (typeof parsed.id === "string") {
              stu.attemptId = parsed.id;
            }
          } catch {
            // handled via assertions below
          }
        }
        return res;
      })
    );

    const step1Summary = summarizeHttpOutcomes(step1Results);
    const inProgressDbCount = await prisma.examAttempt.count({
      where: { examId: activeExam.id, status: AttemptStatus.IN_PROGRESS },
    });
    const allAttemptsHaveIds = students.every((s) => Boolean(s.attemptId));
    const step1Passed =
      step1Summary.http5xxCount === 0 &&
      step1Summary.non2xxCount === 0 &&
      step1Summary.stats.p95Ms < SLA_TARGETS.step1StartP95Ms &&
      inProgressDbCount === STUDENT_COUNT &&
      allAttemptsHaveIds;

    const step1Report: LoadBenchmarkReport["steps"]["step1ExamStart"] = {
      name: "500 Concurrent Exam Starts (Ramp 3s)",
      passed: step1Passed,
      ...step1Summary,
      details: {
        inProgressDbCount,
        rampMs: step1RampMs,
      },
    };
    console.log(
      `[qa-load] Step 1 => ${step1Passed ? "PASS" : "FAIL"} | p50=${step1Summary.stats.p50Ms}ms p95=${step1Summary.stats.p95Ms}ms max=${step1Summary.stats.maxMs}ms 5xx=${step1Summary.http5xxCount} db=${inProgressDbCount}/500`
    );

    if (!allAttemptsHaveIds) {
      throw new Error("Step 1 did not yield 500 attempt IDs; cannot continue.");
    }

    // =========================================================================
    // STEP 2: 500 Draft Syncs + Concurrent Teacher Reads (PATCH /draft + GET /admin)
    // =========================================================================
    console.log(
      "[qa-load] Step 2: Running 500 draft syncs + concurrent teacher GET /admin reads..."
    );
    const draftPayload = {
      answers: {
        part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
        part2: {
          "1": [true, false, true, false],
          "2": [false, true, true, false],
        },
        part3: { "1": "12", "2": "-3.5" },
      },
    };

    const draftPromises = students.map(async (stu, idx) => {
      // Spread within 3s (~167 req/s — 15x denser than the real 45s auto-sync interval)
      await sleep((idx / STUDENT_COUNT) * 3_000);
      return httpRequestWithPool(poolAgent, targetUrl, {
        method: "PATCH",
        path: `/api/student/attempts/${stu.attemptId}/draft`,
        cookie: stu.cookieHeader,
        jsonBody: draftPayload,
      });
    });

    const teacherPromises = Array.from({ length: TEACHER_READ_COUNT }, async (_, idx) => {
      await sleep((idx / TEACHER_READ_COUNT) * 3_000);
      const res = await httpRequestWithPool(poolAgent, targetUrl, {
        method: "GET",
        path: "/admin",
        cookie: teacherCookie,
      });
      return res;
    });

    const [draftResults, teacherResults] = await Promise.all([
      Promise.all(draftPromises),
      Promise.all(teacherPromises),
    ]);

    const combinedStep2Results = [...draftResults, ...teacherResults];
    const step2Summary = summarizeHttpOutcomes(combinedStep2Results);
    const draftStats = computeStats(draftResults.map((r) => r.durationMs));
    const teacherReadStats = computeStats(
      teacherResults.map((r) => r.durationMs)
    );
    const allTeacherHtmlValid = teacherResults.every(
      (r) =>
        r.status === 200 &&
        r.bodyBuffer.toString("utf8").includes("Tổng quan giảng dạy")
    );
    const step2Passed =
      step2Summary.http5xxCount === 0 &&
      step2Summary.non2xxCount === 0 &&
      allTeacherHtmlValid &&
      step2Summary.stats.p95Ms < SLA_TARGETS.step2DraftAndAdminP95Ms &&
      draftStats.p95Ms < SLA_TARGETS.step2DraftAndAdminP95Ms &&
      teacherReadStats.p95Ms < SLA_TARGETS.step2DraftAndAdminP95Ms;

    const step2Report: LoadBenchmarkReport["steps"]["step2DraftSyncAndTeacherRead"] =
      {
        name: "500 Draft Syncs + Concurrent Teacher Reads",
        passed: step2Passed,
        ...step2Summary,
        details: {
          draftStats,
          teacherReadStats,
          draftCount: draftResults.length,
          teacherReadCount: teacherResults.length,
        },
      };
    console.log(
      `[qa-load] Step 2 => ${step2Passed ? "PASS" : "FAIL"} | combined p95=${step2Summary.stats.p95Ms}ms (draft p95=${draftStats.p95Ms}ms, admin p95=${teacherReadStats.p95Ms}ms) 5xx=${step2Summary.http5xxCount}`
    );

    // =========================================================================
    // STEP 3: 500 Exam Submissions with 0-8s Jitter (4-Part Exam -> WAITING_ESSAY)
    // =========================================================================
    console.log(
      "[qa-load] Step 3: Running 500 exam submissions with 0-8s client jitter..."
    );
    const step3Results = await Promise.all(
      students.map(async (stu) => {
        const jitterMs = Math.random() * 8_000;
        await sleep(jitterMs);
        return httpRequestWithPool(poolAgent, targetUrl, {
          method: "POST",
          path: `/api/student/attempts/${stu.attemptId}/submit`,
          cookie: stu.cookieHeader,
          jsonBody: draftPayload,
        });
      })
    );

    const step3Summary = summarizeHttpOutcomes(step3Results);
    const deadlockCount = step3Results.filter((r) => {
      const text = r.bodyBuffer.toString("utf8").toLowerCase();
      return text.includes("deadlock") || text.includes("40p01");
    }).length;

    const submittedRows = await prisma.examAttempt.findMany({
      where: { examId: activeExam.id },
      select: {
        status: true,
        autoScore: true,
        totalScore: true,
        submittedAt: true,
        autoComment: true,
      },
    });

    const waitingEssayCount = submittedRows.filter(
      (r) => r.status === AttemptStatus.WAITING_ESSAY
    ).length;
    const nonNullAutoScoreCount = submittedRows.filter(
      (r) => r.autoScore !== null
    ).length;
    const nullTotalScoreCount = submittedRows.filter(
      (r) => r.totalScore === null
    ).length;
    const nonNullSubmittedAtCount = submittedRows.filter(
      (r) => r.submittedAt !== null
    ).length;
    const nonEmptyAutoCommentCount = submittedRows.filter(
      (r) => typeof r.autoComment === "string" && r.autoComment.trim().length > 0
    ).length;

    const step3Passed =
      step3Summary.http5xxCount === 0 &&
      step3Summary.non2xxCount === 0 &&
      deadlockCount === 0 &&
      step3Summary.stats.p95Ms < SLA_TARGETS.step3SubmitP95Ms &&
      waitingEssayCount === STUDENT_COUNT &&
      nonNullAutoScoreCount === STUDENT_COUNT &&
      nullTotalScoreCount === STUDENT_COUNT &&
      nonNullSubmittedAtCount === STUDENT_COUNT &&
      nonEmptyAutoCommentCount === STUDENT_COUNT;

    const step3Report: LoadBenchmarkReport["steps"]["step3ExamSubmit"] = {
      name: "500 4-Part Exam Submissions (0-8s Jitter)",
      passed: step3Passed,
      ...step3Summary,
      details: {
        waitingEssayCount,
        nonNullAutoScoreCount,
        nullTotalScoreCount,
        nonNullSubmittedAtCount,
        nonEmptyAutoCommentCount,
        deadlockCount,
        jitterRangeMs: [0, 8000],
      },
    };
    console.log(
      `[qa-load] Step 3 => ${step3Passed ? "PASS" : "FAIL"} | p50=${step3Summary.stats.p50Ms}ms p95=${step3Summary.stats.p95Ms}ms max=${step3Summary.stats.maxMs}ms waitingEssay=${waitingEssayCount}/500 deadlocks=${deadlockCount}`
    );

    // =========================================================================
    // STEP 4: 100 Simultaneous VietQR ROTATE_BY_CAP (Promise.all)
    // =========================================================================
    console.log(
      "[qa-load] Step 4: Running 100 simultaneous VietQR ROTATE_BY_CAP requests..."
    );
    const qrActors = students.slice(0, QR_INVOICE_COUNT);
    const step4Results = await Promise.all(
      qrActors.map((stu) =>
        httpRequestWithPool(poolAgent, targetUrl, {
          method: "POST",
          path: `/api/student/tuition/invoices/${stu.invoiceId}/qr`,
          cookie: stu.cookieHeader,
        })
      )
    );

    const step4Summary = summarizeHttpOutcomes(step4Results);
    const invoiceDistribution = await prisma.tuitionInvoice.groupBy({
      by: ["bankAccountId"],
      where: { tenantId: tenant.id },
      _count: { _all: true },
      _sum: { amount: true },
    });

    let bank1Count = 0;
    let bank2Count = 0;
    let unassignedCount = 0;
    let bank1AssignedAmountVnd = 0;

    for (const grp of invoiceDistribution) {
      if (grp.bankAccountId === bank1.id) {
        bank1Count = grp._count._all;
        bank1AssignedAmountVnd = grp._sum.amount ?? 0;
      } else if (grp.bankAccountId === bank2.id) {
        bank2Count = grp._count._all;
      } else {
        unassignedCount += grp._count._all;
      }
    }

    const step4Passed =
      step4Summary.http5xxCount === 0 &&
      step4Summary.non2xxCount === 0 &&
      bank1Count === SLA_TARGETS.step4ExpectedBank1Count &&
      bank2Count === SLA_TARGETS.step4ExpectedBank2Count &&
      unassignedCount === 0 &&
      bank1AssignedAmountVnd <= BANK1_CAP_VND;

    const step4Report: LoadBenchmarkReport["steps"]["step4VietQrRotateByCap"] = {
      name: "100 Simultaneous VietQR ROTATE_BY_CAP",
      passed: step4Passed,
      ...step4Summary,
      details: {
        invoiceCount: QR_INVOICE_COUNT,
        bank1Count,
        bank2Count,
        unassignedCount,
        bank1CapVnd: BANK1_CAP_VND,
        bank1AssignedAmountVnd,
      },
    };
    console.log(
      `[qa-load] Step 4 => ${step4Passed ? "PASS" : "FAIL"} | p95=${step4Summary.stats.p95Ms}ms 5xx=${step4Summary.http5xxCount} split=${bank1Count}/${bank2Count} (unassigned=${unassignedCount})`
    );

    // =========================================================================
    // STEP 5: Heavy Matrix (500 HS x 30 exams = 15,000 cells) & Excel Export
    // =========================================================================
    console.log(
      "[qa-load] Step 5: Running Heavy Matrix (500 x 30 = 15,000 cells) & Excel Export..."
    );
    const serverPid = serverHandle.child.pid;
    if (!serverPid) {
      throw new Error("Standalone server PID unavailable for RSS check.");
    }

    const rssBeforeBytes = await readProcessRssBytes(serverPid);
    let rssPeakBytes = rssBeforeBytes;

    const matrixResults: HttpCallResult[] = [];
    let matrixStudents = 0;
    let matrixExams = 0;

    for (let run = 0; run < MATRIX_SAMPLE_RUNS; run += 1) {
      const res = await httpRequestWithPool(poolAgent, targetUrl, {
        method: "GET",
        path: `/api/admin/reports/matrix?courseId=${encodeURIComponent(course.id)}`,
        cookie: teacherCookie,
      });
      matrixResults.push(res);
      if (run === 0 && res.status === 200) {
        const parsed = JSON.parse(res.bodyBuffer.toString("utf8")) as {
          exams?: unknown[];
          summary?: { totalStudents?: number };
        };
        matrixExams = parsed.exams?.length ?? 0;
        matrixStudents = parsed.summary?.totalStudents ?? 0;
      }
      const sampleRss = await readProcessRssBytes(serverPid);
      if (sampleRss > rssPeakBytes) rssPeakBytes = sampleRss;
    }

    const excelRes = await httpRequestWithPool(poolAgent, targetUrl, {
      method: "GET",
      path: `/api/admin/reports/matrix/export-excel?courseId=${encodeURIComponent(course.id)}`,
      cookie: teacherCookie,
    });
    const rssAfterBytes = await readProcessRssBytes(serverPid);
    if (rssAfterBytes > rssPeakBytes) rssPeakBytes = rssAfterBytes;

    const step5AllHttp = [...matrixResults, excelRes];
    const step5Summary = summarizeHttpOutcomes(step5AllHttp);
    const matrixStats = computeStats(matrixResults.map((r) => r.durationMs));
    const excelDurationMs = round2(excelRes.durationMs);
    const isValidXlsx =
      excelRes.status === 200 &&
      excelRes.bodyBuffer.byteLength > 10_000 &&
      excelRes.bodyBuffer[0] === 0x50 &&
      excelRes.bodyBuffer[1] === 0x4b;

    const rssBeforeMb = round2(rssBeforeBytes / (1024 * 1024));
    const rssAfterMb = round2(rssAfterBytes / (1024 * 1024));
    const rssPeakMb = round2(rssPeakBytes / (1024 * 1024));
    const rssDeltaMb = round2((rssPeakBytes - rssBeforeBytes) / (1024 * 1024));
    const matrixCells = matrixStudents * matrixExams;

    const step5Passed =
      step5Summary.http5xxCount === 0 &&
      step5Summary.non2xxCount === 0 &&
      matrixStudents === STUDENT_COUNT &&
      matrixExams === HISTORICAL_EXAM_COUNT + 1 &&
      matrixCells === 15_000 &&
      matrixStats.p95Ms < SLA_TARGETS.step5MatrixP95Ms &&
      isValidXlsx &&
      excelDurationMs < SLA_TARGETS.step5ExcelMaxMs &&
      rssDeltaMb < SLA_TARGETS.step5RssDeltaMaxMb;

    const step5Report: LoadBenchmarkReport["steps"]["step5MatrixAndExcelExport"] =
      {
        name: "Heavy Matrix (500 x 30) & Excel Export",
        passed: step5Passed,
        ...step5Summary,
        details: {
          matrixStats,
          matrixRuns: MATRIX_SAMPLE_RUNS,
          matrixStudents,
          matrixExams,
          matrixCells,
          excelDurationMs,
          excelBytes: excelRes.bodyBuffer.byteLength,
          rssBeforeMb,
          rssAfterMb,
          rssPeakMb,
          rssDeltaMb,
        },
      };
    console.log(
      `[qa-load] Step 5 => ${step5Passed ? "PASS" : "FAIL"} | matrix p95=${matrixStats.p95Ms}ms (${matrixCells} cells) | excel=${excelDurationMs}ms (${excelRes.bodyBuffer.byteLength}B) | RSS delta=${rssDeltaMb}MB`
    );

    allPassed =
      step1Passed &&
      step2Passed &&
      step3Passed &&
      step4Passed &&
      step5Passed;

    const report: LoadBenchmarkReport = {
      timestamp: new Date().toISOString(),
      postgresSource: pgHandle.source,
      postgresVersion: pgHandle.version,
      appUrl: serverHandle.appUrl,
      tenantSlug: LOAD_TENANT_SLUG,
      slaTargets: SLA_TARGETS,
      allPassed,
      steps: {
        step1ExamStart: step1Report,
        step2DraftSyncAndTeacherRead: step2Report,
        step3ExamSubmit: step3Report,
        step4VietQrRotateByCap: step4Report,
        step5MatrixAndExcelExport: step5Report,
      },
    };

    const artifactDir = path.dirname(QA_RUNTIME_ARTIFACT_PATH);
    mkdirSync(artifactDir, { recursive: true });
    const outPath = path.resolve(artifactDir, "load-benchmark.json");
    writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
    console.log(`[qa-load] Wrote benchmark report to ${outPath}`);
    console.log(`[qa-load] OVERALL RESULT: ${allPassed ? "ALL 5 SLAs PASSED" : "SLA FAILURE"}`);
  } finally {
    poolAgent.destroy();
    await prisma.tenant
      .deleteMany({ where: { slug: LOAD_TENANT_SLUG } })
      .catch((err) => {
        console.error("[qa-load] Failed to clean up qa-load-500 tenant:", err);
      });
    await prisma.$disconnect().catch(() => undefined);
    await serverHandle.stop().catch(() => undefined);
    await r2Mock.close().catch(() => undefined);
    await pgHandle.cleanup().catch(() => undefined);
  }

  if (!allPassed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("[qa-load] Fatal error:", err);
  process.exit(1);
});
