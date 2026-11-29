import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      if (!address || typeof address === "string") {
        srv.close(() => reject(new Error("Failed to allocate free TCP port")));
        return;
      }
      const { port } = address;
      srv.close((err) => {
        if (err) reject(err);
        else resolvePort(port);
      });
    });
  });
}

export default async function setup() {
  const pg = await PGlite.create();
  const migrationPath = resolve(
    process.cwd(),
    "prisma/migrations/0001_init_core_schema/migration.sql"
  );
  const migrationSql = readFileSync(migrationPath, "utf8");
  await pg.exec(migrationSql);

  const port = await getFreePort();
  const server = new PGLiteSocketServer({
    db: pg,
    host: "127.0.0.1",
    port,
  });
  await server.start();

  process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable&connection_limit=1&pgbouncer=true`;

  return async () => {
    await server.stop();
    await pg.close();
  };
}
