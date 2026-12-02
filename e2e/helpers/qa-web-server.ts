import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import {
  buildMinimalValidPdf,
  buildMinimalValidPng,
  seedQaWorld,
  writeQaRuntimeArtifact,
} from "./qa-seed";
import { startR2MockServer } from "./r2-mock-server";

const QA_HOST = "127.0.0.1";
const QA_BUCKET = "webchambai-qa";
const QA_SESSION_SECRET =
  "qa-session-secret-0123456789abcdef0123456789abcdef0123456789";

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", rejectPort);
    srv.listen(0, QA_HOST, () => {
      const address = srv.address();
      if (!address || typeof address === "string") {
        srv.close(() =>
          rejectPort(new Error("Failed to allocate free TCP port"))
        );
        return;
      }
      const { port } = address;
      srv.close((err) => {
        if (err) rejectPort(err);
        else resolvePort(port);
      });
    });
  });
}

async function applyAllMigrations(pg: PGlite): Promise<void> {
  const migrationsDir = resolve(process.cwd(), "prisma/migrations");
  const migrationDirs = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const dirName of migrationDirs) {
    const migrationPath = resolve(migrationsDir, dirName, "migration.sql");
    if (!existsSync(migrationPath)) {
      continue;
    }
    const sql = readFileSync(migrationPath, "utf8");
    await pg.exec(sql);
  }
}

function syncStandaloneAssets(): string {
  const rootDir = process.cwd();
  const standaloneDir = resolve(rootDir, ".next/standalone");
  const serverPath = resolve(standaloneDir, "server.js");

  if (!existsSync(serverPath)) {
    throw new Error(
      `Missing Next.js standalone build at ${serverPath}. Run "npm run build" before running Playwright tests.`
    );
  }

  const staticSource = resolve(rootDir, ".next/static");
  const staticTarget = resolve(standaloneDir, ".next/static");
  if (existsSync(staticSource)) {
    cpSync(staticSource, staticTarget, { recursive: true, force: true });
  }

  const publicSource = resolve(rootDir, "public");
  const publicTarget = resolve(standaloneDir, "public");
  if (existsSync(publicSource)) {
    cpSync(publicSource, publicTarget, { recursive: true, force: true });
  }

  return serverPath;
}

async function main(): Promise<void> {
  const appPort = Number(process.env.QA_PORT ?? 3100);
  const dbPort = process.env.QA_DB_PORT
    ? Number(process.env.QA_DB_PORT)
    : await getFreePort();
  const r2Port = process.env.QA_R2_PORT
    ? Number(process.env.QA_R2_PORT)
    : await getFreePort();

  const appUrl = `http://${QA_HOST}:${appPort}`;
  const databaseUrl = `postgresql://postgres:postgres@${QA_HOST}:${dbPort}/postgres?sslmode=disable&connection_limit=1&pgbouncer=true`;

  const pg = await PGlite.create();
  await applyAllMigrations(pg);

  const pgSocketServer = new PGLiteSocketServer({
    db: pg,
    host: QA_HOST,
    port: dbPort,
    maxConnections: 10,
  });
  await pgSocketServer.start();

  const r2Mock = await startR2MockServer(r2Port);

  const prisma = new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
      },
    },
  });

  const seed = await seedQaWorld(prisma);
  await prisma.$disconnect();

  for (const asset of seed.seededAssets) {
    const payload =
      asset.kind === "png"
        ? buildMinimalValidPng()
        : buildMinimalValidPdf(asset.label);
    r2Mock.putObject(QA_BUCKET, asset.key, payload, asset.contentType);
  }

  writeQaRuntimeArtifact({
    dbPort,
    databaseUrl,
    r2Port: r2Mock.port,
    r2BaseUrl: r2Mock.baseUrl,
    r2Bucket: QA_BUCKET,
    appUrl,
    createdAt: new Date().toISOString(),
    seed,
  });

  const serverPath = syncStandaloneAssets();

  const nextChild: ChildProcess = spawn(process.execPath, [serverPath], {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(appPort),
      HOSTNAME: QA_HOST,
      DATABASE_URL: databaseUrl,
      APP_URL: appUrl,
      SESSION_SECRET: QA_SESSION_SECRET,
      R2_ACCOUNT_ID: "qa-r2-account",
      R2_ACCESS_KEY_ID: "qa-r2-access-key",
      R2_SECRET_ACCESS_KEY: "qa-r2-secret-key",
      R2_BUCKET_NAME: QA_BUCKET,
      R2_ENDPOINT_URL: r2Mock.baseUrl,
      BASE_DOMAIN: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    },
  });

  const waitForNextExit = async (): Promise<void> => {
    if (nextChild.exitCode !== null || nextChild.signalCode !== null) {
      return;
    }
    await new Promise<void>((resolveExit) => {
      const timer = setTimeout(() => {
        if (nextChild.exitCode === null) {
          nextChild.kill("SIGKILL");
        }
        resolveExit();
      }, 5_000);
      nextChild.once("exit", () => {
        clearTimeout(timer);
        resolveExit();
      });
      if (!nextChild.killed) {
        nextChild.kill("SIGTERM");
      }
    });
  };

  let shuttingDown = false;
  const shutdown = async (exitCode = 0): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    await waitForNextExit();
    await r2Mock.close().catch(() => undefined);
    await pgSocketServer.stop().catch(() => undefined);
    await pg.close().catch(() => undefined);
    process.exit(exitCode);
  };

  process.on("SIGINT", () => {
    void shutdown(0);
  });
  process.on("SIGTERM", () => {
    void shutdown(0);
  });

  nextChild.on("exit", (code) => {
    if (!shuttingDown) {
      void shutdown(code ?? 1);
    }
  });
}

main().catch((error) => {
  console.error("[qa-web-server] Failed to start QA harness:", error);
  process.exit(1);
});
