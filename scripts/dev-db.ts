import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

async function applyPendingMigrations(pg: PGlite) {
  await pg.exec(`
    CREATE TABLE IF NOT EXISTS "_local_pglite_migrations" (
      "name" TEXT PRIMARY KEY,
      "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const userTableCheck = await pg.query<{ tbl: string | null }>(
    'SELECT to_regclass(\'public."User"\') AS tbl'
  );
  if (userTableCheck.rows[0]?.tbl) {
    await pg.query(
      `INSERT INTO "_local_pglite_migrations" ("name") VALUES ($1) ON CONFLICT ("name") DO NOTHING`,
      ["0001_init_core_schema"]
    );
  }

  const appliedRes = await pg.query<{ name: string }>(
    'SELECT "name" FROM "_local_pglite_migrations"'
  );
  const applied = new Set(appliedRes.rows.map((row) => row.name));

  const migrationsDir = resolve(process.cwd(), "prisma/migrations");
  const migrationDirs = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const dirName of migrationDirs) {
    if (applied.has(dirName)) {
      continue;
    }

    const migrationPath = resolve(migrationsDir, dirName, "migration.sql");
    if (!existsSync(migrationPath)) {
      continue;
    }

    const sql = readFileSync(migrationPath, "utf8");
    await pg.exec(sql);
    await pg.query(
      `INSERT INTO "_local_pglite_migrations" ("name") VALUES ($1) ON CONFLICT ("name") DO NOTHING`,
      [dirName]
    );
    console.log(`Applied local PGlite migration: ${dirName}`);
  }
}

async function main() {
  const dataDir = resolve(process.cwd(), ".pglite-data");
  mkdirSync(dataDir, { recursive: true });

  const port = Number(process.env.PGLITE_PORT ?? 5433);
  const host = "127.0.0.1";

  const pg = await PGlite.create(dataDir);
  await applyPendingMigrations(pg);

  const server = new PGLiteSocketServer({
    db: pg,
    host,
    port,
  });

  await server.start();
  console.log(
    `PGlite local PostgreSQL server listening on postgresql://postgres:postgres@${host}:${port}/postgres?sslmode=disable&connection_limit=1&pgbouncer=true`
  );

  const shutdown = async () => {
    await server.stop();
    await pg.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("Failed to start local PGlite server:", error);
  process.exit(1);
});
