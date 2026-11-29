import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const outputPath = resolve(
  process.cwd(),
  "prisma/migrations/0001_init_core_schema/migration.sql"
);

const sql = execFileSync(
  "npx",
  [
    "prisma",
    "migrate",
    "diff",
    "--from-empty",
    "--to-schema-datamodel",
    "prisma/schema.prisma",
    "--script",
  ],
  {
    shell: true,
    encoding: "utf8",
  }
);

const normalizedSql = sql.replace(/^\uFEFF/, "");
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, normalizedSql, { encoding: "utf8" });

console.log(`Generated migration SQL at ${outputPath}`);
