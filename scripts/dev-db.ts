import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

async function main() {
  const dataDir = resolve(process.cwd(), ".pglite-data");
  mkdirSync(dataDir, { recursive: true });

  const port = Number(process.env.PGLITE_PORT ?? 5433);
  const host = "127.0.0.1";

  const pg = await PGlite.create(dataDir);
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
