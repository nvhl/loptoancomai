import { execFile, spawn, type ChildProcess } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { PrismaClient } from "@prisma/client";
import EmbeddedPostgres from "embedded-postgres";

const execFileAsync = promisify(execFile);

const QA_HOST = "127.0.0.1";
const DR_SESSION_SECRET =
  "qa-docker-dr-drill-secret-0123456789abcdef0123456789abcdef";

/**
 * Core Prisma schema tables in topological dependency order (parents before children)
 * so logical SQL dump/restore inserts cleanly without FK violations.
 */
const CORE_TABLES_ORDERED = [
  "Tenant",
  "User",
  "Session",
  "SiteSetting",
  "Course",
  "BankAccount",
  "ClassGroup",
  "Enrollment",
  "Term",
  "Chapter",
  "Lesson",
  "LessonDocument",
  "LessonVideo",
  "Exam",
  "ClassExamOverride",
  "ExamAttempt",
  "BillingCycle",
  "TuitionPaymentBatch",
  "TuitionInvoice",
  "HonorEntry",
  "TrialLead",
  "TrialExamSubmission",
  "PublicRateLimitBucket",
  "ClassSession",
  "AttendanceRecord",
] as const;

interface PgClientLike {
  connect(): Promise<void>;
  end(): Promise<void>;
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: unknown[]
  ): Promise<{ rows: R[] }>;
}

function getTypedPgClient(pg: EmbeddedPostgres, dbName: string): PgClientLike {
  return pg.getPgClient(dbName) as unknown as PgClientLike;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

async function isDockerDaemonAvailable(): Promise<boolean> {
  try {
    await execFileAsync("docker", ["info"], { timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

async function findExecutableOnPath(cmd: string): Promise<string | null> {
  try {
    const probe = process.platform === "win32" ? "where" : "which";
    const { stdout } = await execFileAsync(probe, [cmd], { timeout: 3_000 });
    const first = stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    return first ?? null;
  } catch {
    return null;
  }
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

async function bundleSeedScriptsWithEsbuild(outDir: string): Promise<{
  seedMjs: string;
  seedTenantsMjs: string;
}> {
  mkdirSync(outDir, { recursive: true });
  const esbuildJs = path.resolve(
    process.cwd(),
    "node_modules/esbuild/bin/esbuild"
  );
  if (!existsSync(esbuildJs)) {
    throw new Error(`Missing esbuild binary at ${esbuildJs}`);
  }

  const banner =
    "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);";
  const seedMjs = path.resolve(outDir, "seed.mjs");
  const seedTenantsMjs = path.resolve(outDir, "seed-production-tenants.mjs");

  const commonFlags = [
    "--bundle",
    "--platform=node",
    "--target=node22",
    "--format=esm",
    "--external:@prisma/client",
    `--banner:js=${banner}`,
  ];

  await execFileAsync(process.execPath, [
    esbuildJs,
    "prisma/seed.ts",
    ...commonFlags,
    `--outfile=${seedMjs}`,
  ]);
  await execFileAsync(process.execPath, [
    esbuildJs,
    "scripts/seed-production-tenants.ts",
    ...commonFlags,
    `--outfile=${seedTenantsMjs}`,
  ]);

  return { seedMjs, seedTenantsMjs };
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

async function startStandaloneServer(params: {
  serverPath: string;
  appPort: number;
  databaseUrl: string;
  baseDomain: string;
}): Promise<{ appUrl: string; stop: () => Promise<void> }> {
  const appUrl = `http://${QA_HOST}:${params.appPort}`;
  const child: ChildProcess = spawn(process.execPath, [params.serverPath], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(params.appPort),
      HOSTNAME: QA_HOST,
      DATABASE_URL: params.databaseUrl,
      APP_URL: appUrl,
      SESSION_SECRET: DR_SESSION_SECRET,
      R2_ACCOUNT_ID: "qa-dr-r2",
      R2_ACCESS_KEY_ID: "qa-dr-access",
      R2_SECRET_ACCESS_KEY: "qa-dr-secret",
      R2_BUCKET_NAME: "webchambai-dr",
      R2_ENDPOINT_URL: "http://127.0.0.1:9999",
      BASE_DOMAIN: params.baseDomain,
      CADDY_ASK_SECRET: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    },
  });

  const logs: string[] = [];
  child.stdout?.on("data", (d: Buffer) => {
    logs.push(d.toString("utf8"));
    if (logs.length > 30) logs.shift();
  });
  child.stderr?.on("data", (d: Buffer) => {
    logs.push(d.toString("utf8"));
    if (logs.length > 30) logs.shift();
  });

  const deadline = Date.now() + 25_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Standalone server exited prematurely (${child.exitCode}):\n${logs.join("")}`
      );
    }
    try {
      const res = await fetch(`${appUrl}/api/health`);
      if (res.status === 200) {
        ready = true;
        break;
      }
    } catch {
      // Wait for boot
    }
    await sleep(200);
  }

  if (!ready) {
    throw new Error(`Standalone server failed /api/health:\n${logs.join("")}`);
  }

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    await new Promise<void>((resolveExit) => {
      const timer = setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
        resolveExit();
      }, 5_000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolveExit();
      });
      child.kill("SIGTERM");
    });
  };

  return { appUrl, stop };
}

async function verifyHealthAndCaddyAsk(appUrl: string): Promise<void> {
  const healthRes = await fetch(`${appUrl}/api/health`);
  if (healthRes.status !== 200) {
    throw new Error(`/api/health returned ${healthRes.status}`);
  }
  const healthBody = (await healthRes.json()) as { ok?: boolean };
  if (healthBody.ok !== true) {
    throw new Error(`/api/health unexpected body: ${JSON.stringify(healthBody)}`);
  }

  const checks: Array<{ domain: string; expectedStatus: number }> = [
    { domain: "webdayhoc.vn", expectedStatus: 200 },
    { domain: "www.webdayhoc.vn", expectedStatus: 200 },
    { domain: "loptoancomai.webdayhoc.vn", expectedStatus: 200 },
    { domain: "loptoancokimnga.webdayhoc.vn", expectedStatus: 200 },
    { domain: "comai.example.vn", expectedStatus: 200 },
    { domain: "nonexistent.webdayhoc.vn", expectedStatus: 403 },
    { domain: "unauthorized.example.com", expectedStatus: 403 },
    { domain: "not-a-domain", expectedStatus: 400 },
  ];

  for (const check of checks) {
    const res = await fetch(
      `${appUrl}/api/internal/caddy-ask?domain=${encodeURIComponent(check.domain)}`
    );
    if (res.status !== check.expectedStatus) {
      throw new Error(
        `/api/internal/caddy-ask?domain=${check.domain} returned ${res.status}, expected ${check.expectedStatus}`
      );
    }
  }
}

function escapeSqlLiteral(val: unknown, udtName: string): string {
  if (val === null || val === undefined) {
    return "NULL";
  }
  if (typeof val === "boolean") {
    return val ? "TRUE" : "FALSE";
  }
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : "NULL";
  }
  if (val instanceof Date) {
    if (udtName === "timestamp") {
      return `'${val.toISOString().replace("T", " ").replace("Z", "")}'::timestamp`;
    }
    return `'${val.toISOString()}'::timestamptz`;
  }
  if (udtName === "jsonb" || udtName === "json") {
    const serialized = JSON.stringify(val).replace(/'/g, "''");
    return `'${serialized}'::${udtName}`;
  }
  if (typeof val === "object") {
    const serialized = JSON.stringify(val).replace(/'/g, "''");
    return `'${serialized}'::jsonb`;
  }
  const escaped = String(val).replace(/'/g, "''");
  if (
    udtName === "timestamp" ||
    udtName === "timestamptz" ||
    udtName === "date"
  ) {
    return `'${escaped}'::${udtName}`;
  }
  return `'${escaped}'`;
}

async function dumpSchemaAndDataToSqlGz(
  client: PgClientLike,
  archivePath: string
): Promise<void> {
  await client.query("SET TIME ZONE 'UTC'");
  const chunks: string[] = [];
  chunks.push("-- WebDayHoc Logical PG16 DR Backup\nBEGIN;\nSET TIME ZONE 'UTC';\n");

  const migrationsDir = path.resolve(process.cwd(), "prisma/migrations");
  const migrationDirs = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const dirName of migrationDirs) {
    const sqlPath = path.resolve(migrationsDir, dirName, "migration.sql");
    if (existsSync(sqlPath)) {
      chunks.push(`-- Migration ${dirName}\n`);
      chunks.push(readFileSync(sqlPath, "utf8"));
      chunks.push("\n");
    }
  }

  for (const table of CORE_TABLES_ORDERED) {
    const colMeta = await client.query<{
      column_name: string;
      udt_name: string;
    }>(
      `SELECT column_name, udt_name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1
       ORDER BY ordinal_position ASC`,
      [table]
    );
    if (colMeta.rows.length === 0) {
      throw new Error(`Missing table "${table}" in source DB metadata.`);
    }

    // Format temporal columns directly in PostgreSQL so Node/host local timezone
    // never shifts TIMESTAMP WITHOUT TIME ZONE (OID 1114) values during dump/restore.
    const selectExprs = colMeta.rows
      .map((c) => {
        if (c.udt_name === "timestamp") {
          return `to_char("${c.column_name}", 'YYYY-MM-DD HH24:MI:SS.US') AS "${c.column_name}"`;
        }
        if (c.udt_name === "timestamptz") {
          return `to_char("${c.column_name}" AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US"+00"') AS "${c.column_name}"`;
        }
        if (c.udt_name === "date") {
          return `to_char("${c.column_name}", 'YYYY-MM-DD') AS "${c.column_name}"`;
        }
        return `"${c.column_name}"`;
      })
      .join(", ");

    const rowRes = await client.query<Record<string, unknown>>(
      `SELECT ${selectExprs} FROM "${table}"`
    );
    if (rowRes.rows.length === 0) {
      continue;
    }

    const colNamesSql = colMeta.rows
      .map((c) => `"${c.column_name}"`)
      .join(", ");

    for (const row of rowRes.rows) {
      const valuesSql = colMeta.rows
        .map((c) => escapeSqlLiteral(row[c.column_name], c.udt_name))
        .join(", ");
      chunks.push(`INSERT INTO "${table}" (${colNamesSql}) VALUES (${valuesSql});\n`);
    }
  }

  chunks.push("COMMIT;\n");
  const compressed = gzipSync(Buffer.from(chunks.join(""), "utf8"), { level: 9 });
  writeFileSync(archivePath, compressed);
}

async function readTableCounts(
  client: PgClientLike
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of CORE_TABLES_ORDERED) {
    const res = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM "${table}"`
    );
    counts[table] = Number(res.rows[0]?.cnt ?? 0);
  }
  return counts;
}

function assertCountsMatch(
  sourceCounts: Record<string, number>,
  restoredCounts: Record<string, number>
): void {
  for (const table of CORE_TABLES_ORDERED) {
    if (sourceCounts[table] !== restoredCounts[table]) {
      throw new Error(
        `DR count mismatch on table "${table}": source=${sourceCounts[table]} restored=${restoredCounts[table]}`
      );
    }
  }
}

async function runNativePg16DrDrill(): Promise<void> {
  const serverPath = syncStandaloneAssets();
  const artifactsDrDir = path.resolve(process.cwd(), ".qa-artifacts/dr-drill");
  const pgDir = path.join(os.tmpdir(), `wdh-qa-dr-pg16-${Date.now()}`);
  const archivePath = path.join(pgDir, "dr-backup.sql.gz");
  const dbPort = await getFreePort();
  const appPort = await getFreePort();

  const pg = new EmbeddedPostgres({
    databaseDir: pgDir,
    port: dbPort,
    user: "postgres",
    password: "postgres",
    persistent: false,
    onLog: () => undefined,
    onError: (err) => {
      console.error("[qa-docker-dr][embedded-pg]", err);
    },
  });

  let stopServer: (() => Promise<void>) | null = null;

  try {
    console.log("[qa-docker-dr] Bundling seed scripts with esbuild (Dockerfile lines 17-26)...");
    const { seedMjs, seedTenantsMjs } =
      await bundleSeedScriptsWithEsbuild(artifactsDrDir);

    console.log("[qa-docker-dr] Booting embedded PostgreSQL 16.16...");
    await pg.initialise();
    await pg.start();
    await pg.createDatabase("source_db");
    await pg.createDatabase("restore_db");

    const sourceDbUrl = `postgresql://postgres:postgres@${QA_HOST}:${dbPort}/source_db`;
    const restoreDbUrl = `postgresql://postgres:postgres@${QA_HOST}:${dbPort}/restore_db`;

    console.log("[qa-docker-dr] Applying Prisma migrations to source_db...");
    await runPrismaMigrateDeploy(sourceDbUrl);

    console.log("[qa-docker-dr] Executing bundled seed.mjs and seed-production-tenants.mjs...");
    const seedEnv = {
      ...process.env,
      DATABASE_URL: sourceDbUrl,
      APP_URL: `http://${QA_HOST}:${appPort}`,
      SESSION_SECRET: DR_SESSION_SECRET,
      R2_ACCOUNT_ID: "qa-dr-r2",
      R2_ACCESS_KEY_ID: "qa-dr-access",
      R2_SECRET_ACCESS_KEY: "qa-dr-secret",
      R2_BUCKET_NAME: "webchambai-dr",
      SUPER_ADMIN_PHONE: "0900000001",
      SUPER_ADMIN_PASSWORD: "DrSuperAdmin@2026",
      SUPER_ADMIN_NAME: "DR Super Admin",
      CO_MAI_DOMAIN: "comai.example.vn",
      CO_KIM_NGA_DOMAIN: "cokimnga.example.vn",
    };

    const { stdout: seedOut } = await execFileAsync(process.execPath, [seedMjs], {
      env: seedEnv,
    });
    console.log(`[qa-docker-dr] seed.mjs: ${seedOut.trim()}`);

    const { stdout: prodOut } = await execFileAsync(
      process.execPath,
      [seedTenantsMjs],
      { env: seedEnv }
    );
    console.log(`[qa-docker-dr] seed-production-tenants.mjs:\n${prodOut.trim()}`);

    console.log("[qa-docker-dr] Starting standalone server & verifying /api/health + /api/internal/caddy-ask...");
    const server = await startStandaloneServer({
      serverPath,
      appPort,
      databaseUrl: sourceDbUrl,
      baseDomain: "webdayhoc.vn",
    });
    stopServer = server.stop;
    await verifyHealthAndCaddyAsk(server.appUrl);
    await stopServer();
    stopServer = null;

    const pgDumpBin = await findExecutableOnPath("pg_dump");
    const psqlBin = await findExecutableOnPath("psql");

    const sourceClient = getTypedPgClient(pg, "source_db");
    await sourceClient.connect();
    const sourceCounts = await readTableCounts(sourceClient);
    const sourceTenantTimestamps = await sourceClient.query<{
      slug: string;
      ts: string;
    }>(
      `SELECT slug, to_char("createdAt", 'YYYY-MM-DD HH24:MI:SS.US') AS ts
       FROM "Tenant"
       ORDER BY slug ASC`
    );

    if (pgDumpBin && psqlBin) {
      console.log("[qa-docker-dr] Using host pg_dump | gzip -> gunzip | psql for DR drill...");
      const dumpRes = await execFileAsync(
        pgDumpBin,
        [
          `--host=${QA_HOST}`,
          `--port=${dbPort}`,
          "--username=postgres",
          "--dbname=source_db",
          "--no-owner",
          "--no-privileges",
          "--format=plain",
        ],
        {
          env: { ...process.env, PGPASSWORD: "postgres" },
          maxBuffer: 50 * 1024 * 1024,
        }
      );
      const gz = gzipSync(Buffer.from(dumpRes.stdout, "utf8"), { level: 9 });
      writeFileSync(archivePath, gz);
      const restoredSql = gunzipSync(readFileSync(archivePath)).toString("utf8");

      const psqlProc = spawn(
        psqlBin,
        [
          `--host=${QA_HOST}`,
          `--port=${dbPort}`,
          "--username=postgres",
          "--dbname=restore_db",
          "-v",
          "ON_ERROR_STOP=1",
        ],
        {
          env: { ...process.env, PGPASSWORD: "postgres" },
          stdio: ["pipe", "pipe", "pipe"],
        }
      );
      psqlProc.stdin.write(restoredSql);
      psqlProc.stdin.end();
      await new Promise<void>((resolveProc, rejectProc) => {
        let stderr = "";
        psqlProc.stderr.on("data", (d: Buffer) => {
          stderr += d.toString("utf8");
        });
        psqlProc.once("exit", (code) => {
          if (code === 0) resolveProc();
          else rejectProc(new Error(`psql restore exited ${code}: ${stderr}`));
        });
      });
    } else {
      console.log(
        "[qa-docker-dr] Host pg_dump/psql binaries absent; running PG16 logical SQL dump | gzip -> gunzip | restore into fresh restore_db..."
      );
      await dumpSchemaAndDataToSqlGz(sourceClient, archivePath);
      const archiveBytes = readFileSync(archivePath);
      const restoredSql = gunzipSync(archiveBytes).toString("utf8");

      const restoreClient = getTypedPgClient(pg, "restore_db");
      await restoreClient.connect();
      try {
        await restoreClient.query(restoredSql);
      } finally {
        await restoreClient.end();
      }
    }

    await sourceClient.end();

    const restoreVerifyClient = getTypedPgClient(pg, "restore_db");
    await restoreVerifyClient.connect();
    let restoredCounts: Record<string, number>;
    let restoredTenantTimestamps: Array<{ slug: string; ts: string }>;
    try {
      restoredCounts = await readTableCounts(restoreVerifyClient);
      const tsRes = await restoreVerifyClient.query<{
        slug: string;
        ts: string;
      }>(
        `SELECT slug, to_char("createdAt", 'YYYY-MM-DD HH24:MI:SS.US') AS ts
         FROM "Tenant"
         ORDER BY slug ASC`
      );
      restoredTenantTimestamps = tsRes.rows;
    } finally {
      await restoreVerifyClient.end();
    }

    assertCountsMatch(sourceCounts, restoredCounts);
    if (
      JSON.stringify(sourceTenantTimestamps.rows) !==
      JSON.stringify(restoredTenantTimestamps)
    ) {
      throw new Error(
        `DR timestamp mismatch on Tenant.createdAt: source=${JSON.stringify(
          sourceTenantTimestamps.rows
        )} restored=${JSON.stringify(restoredTenantTimestamps)}`
      );
    }

    // Cross-check restored production tenant data via PrismaClient
    const restorePrisma = new PrismaClient({
      datasources: { db: { url: restoreDbUrl } },
    });
    try {
      const tenants = await restorePrisma.tenant.findMany({
        orderBy: { slug: "asc" },
        select: { slug: true, customDomain: true, isActive: true },
      });
      const slugs = tenants.map((t) => t.slug);
      if (
        !slugs.includes("co-giao") ||
        !slugs.includes("loptoancomai") ||
        !slugs.includes("loptoancokimnga")
      ) {
        throw new Error(
          `Restored DB missing expected seeded tenants: ${JSON.stringify(tenants)}`
        );
      }
      console.log(
        `[qa-docker-dr] Verified COUNT(*) parity across ${CORE_TABLES_ORDERED.length} core tables: Tenant=${restoredCounts.Tenant}, User=${restoredCounts.User}, SiteSetting=${restoredCounts.SiteSetting}`
      );
    } finally {
      await restorePrisma.$disconnect();
    }

    console.log("NATIVE PG16 DR PASSED (Docker daemon unavailable on host)");
  } finally {
    if (stopServer) {
      await stopServer().catch(() => undefined);
    }
    await pg.stop().catch(() => undefined);
    rmSync(pgDir, { recursive: true, force: true });
    rmSync(artifactsDrDir, { recursive: true, force: true });
  }
}

async function runDockerComposeDrDrill(): Promise<void> {
  const envFlags = {
    ...process.env,
    POSTGRES_USER: process.env.POSTGRES_USER || "webdayhoc",
    POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD || "qa-dr-pg-password",
    POSTGRES_DB: process.env.POSTGRES_DB || "webdayhoc",
    SESSION_SECRET: process.env.SESSION_SECRET || DR_SESSION_SECRET,
    APP_URL: process.env.APP_URL || "http://127.0.0.1:3000",
    BASE_DOMAIN: "webdayhoc.vn",
    CADDY_ASK_SECRET: "",
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID || "dummy",
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID || "dummy",
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY || "dummy",
    R2_BUCKET_NAME: process.env.R2_BUCKET_NAME || "dummy",
  };

  const overrideComposePath = path.join(
    os.tmpdir(),
    `wdh-dr-override-${process.pid}-${Date.now()}.yml`
  );
  // Override web container env explicitly because docker-compose.yml loads env_file (.env)
  // and does not forward host BASE_DOMAIN / CADDY_ASK_SECRET directly into web.environment.
  const overrideYaml = [
    "services:",
    "  web:",
    "    environment:",
    '      BASE_DOMAIN: "webdayhoc.vn"',
    '      CADDY_ASK_SECRET: ""',
    "",
  ].join("\n");
  writeFileSync(overrideComposePath, overrideYaml, "utf8");

  const composeBaseArgs = [
    "compose",
    "--project-directory",
    process.cwd(),
    "-f",
    "docker-compose.yml",
    "-f",
    overrideComposePath,
  ];

  try {
    console.log("[qa-docker-dr] Docker daemon detected. Building web & backup images...");
    await execFileAsync("docker", [...composeBaseArgs, "build", "web", "backup"], {
      env: envFlags,
      maxBuffer: 20 * 1024 * 1024,
    });

    await execFileAsync("docker", [...composeBaseArgs, "up", "-d", "db", "web"], {
      env: envFlags,
    });

    // Wait for web container healthcheck
    const deadline = Date.now() + 60_000;
    let healthy = false;
    while (Date.now() < deadline) {
      try {
        await execFileAsync(
          "docker",
          [
            ...composeBaseArgs,
            "exec",
            "-T",
            "web",
            "wget",
            "-qO-",
            "http://127.0.0.1:3000/api/health",
          ],
          { env: envFlags }
        );
        healthy = true;
        break;
      } catch {
        await sleep(1000);
      }
    }
    if (!healthy) {
      const { stdout: logsOut, stderr: logsErr } = await execFileAsync(
        "docker",
        [...composeBaseArgs, "logs", "--no-color", "--tail=80", "db", "web"],
        { env: envFlags }
      ).catch(() => ({ stdout: "", stderr: "" }));
      throw new Error(
        `Docker web container did not pass /api/health.\n${logsOut}\n${logsErr}`
      );
    }

    await execFileAsync(
      "docker",
      [...composeBaseArgs, "exec", "-T", "web", "node", "scripts/seed.mjs"],
      { env: envFlags }
    );
    await execFileAsync(
      "docker",
      [
        ...composeBaseArgs,
        "exec",
        "-T",
        "web",
        "node",
        "scripts/seed-production-tenants.mjs",
      ],
      { env: envFlags }
    );
    const caddyChecks: Array<{ domain: string; expectedStatus: number }> = [
      { domain: "webdayhoc.vn", expectedStatus: 200 },
      { domain: "www.webdayhoc.vn", expectedStatus: 200 },
      { domain: "loptoancomai.webdayhoc.vn", expectedStatus: 200 },
      { domain: "loptoancokimnga.webdayhoc.vn", expectedStatus: 200 },
      { domain: "unknown-xyz.webdayhoc.vn", expectedStatus: 403 },
      { domain: "unauthorized.example.com", expectedStatus: 403 },
      { domain: "127.0.0.1", expectedStatus: 400 },
    ];
    const verifyCaddyScript = `
      (async () => {
        const checks = ${JSON.stringify(caddyChecks)};
        for (const c of checks) {
          const res = await fetch("http://127.0.0.1:3000/api/internal/caddy-ask?domain=" + encodeURIComponent(c.domain));
          if (res.status !== c.expectedStatus) {
            console.error("caddy-ask mismatch", c.domain, res.status, "expected", c.expectedStatus);
            process.exit(1);
          }
        }
      })().catch((err) => { console.error(err); process.exit(1); });
    `;
    await execFileAsync(
      "docker",
      [...composeBaseArgs, "exec", "-T", "web", "node", "-e", verifyCaddyScript],
      { env: envFlags }
    );

    // pg_dump | gzip -> restore into dr_restore DB inside db container
    const dbUser = envFlags.POSTGRES_USER;
    const dbName = envFlags.POSTGRES_DB;
    const dumpCmd = [
      "set -euo pipefail",
      `pg_dump -U "${dbUser}" -d "${dbName}" --no-owner --no-privileges --format=plain | gzip -9 > /tmp/dr_backup.sql.gz`,
      `psql -U "${dbUser}" -d postgres -c "DROP DATABASE IF EXISTS dr_restore;"`,
      `psql -U "${dbUser}" -d postgres -c "CREATE DATABASE dr_restore;"`,
      `gunzip -c /tmp/dr_backup.sql.gz | psql -U "${dbUser}" -d dr_restore -v ON_ERROR_STOP=1`,
      `rm -f /tmp/dr_backup.sql.gz`,
    ].join(" && ");

    await execFileAsync(
      "docker",
      [...composeBaseArgs, "exec", "-T", "db", "bash", "-lc", dumpCmd],
      { env: envFlags }
    );

    const countQuery = CORE_TABLES_ORDERED.map(
      (t) => `SELECT '${t}' AS t, COUNT(*)::int AS c FROM "${t}"`
    ).join(" UNION ALL ");

    const { stdout: srcOut } = await execFileAsync(
      "docker",
      [
        ...composeBaseArgs,
        "exec",
        "-T",
        "db",
        "psql",
        "-U",
        dbUser,
        "-d",
        dbName,
        "-At",
        "-c",
        countQuery,
      ],
      { env: envFlags }
    );
    const { stdout: dstOut } = await execFileAsync(
      "docker",
      [
        ...composeBaseArgs,
        "exec",
        "-T",
        "db",
        "psql",
        "-U",
        dbUser,
        "-d",
        "dr_restore",
        "-At",
        "-c",
        countQuery,
      ],
      { env: envFlags }
    );

    if (srcOut.trim() !== dstOut.trim()) {
      throw new Error(`Docker DR count mismatch:\nSRC:\n${srcOut}\nDST:\n${dstOut}`);
    }

    console.log("DOCKER COMPOSE DR PASSED");
  } finally {
    await execFileAsync("docker", [...composeBaseArgs, "down", "-v"], {
      env: envFlags,
    }).catch(() => undefined);
    rmSync(overrideComposePath, { force: true });
  }
}

async function main(): Promise<void> {
  const hasDocker = await isDockerDaemonAvailable();
  if (hasDocker) {
    await runDockerComposeDrDrill();
  } else {
    await runNativePg16DrDrill();
  }
}

main().catch((err) => {
  console.error("[qa-docker-dr] Fatal error:", err);
  process.exit(1);
});
