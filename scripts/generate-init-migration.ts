import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const outputPath = resolve(
  process.cwd(),
  "prisma/migrations/0001_init_core_schema/migration.sql"
);

const MULTI_TENANT_STATEMENTS: ReadonlyArray<{
  marker: string;
  sql: string;
}> = [
  {
    marker: '"user_role_tenant_check"',
    sql: 'ALTER TABLE "User" ADD CONSTRAINT "user_role_tenant_check" CHECK (("role" = \'SUPER_ADMIN\' AND "tenantId" IS NULL) OR ("role" <> \'SUPER_ADMIN\' AND "tenantId" IS NOT NULL));',
  },
  {
    marker: '"User_super_admin_phone_key"',
    sql: 'CREATE UNIQUE INDEX "User_super_admin_phone_key" ON "User"("phone") WHERE "tenantId" IS NULL AND "phone" IS NOT NULL;',
  },
  {
    marker: '"User_super_admin_googleId_key"',
    sql: 'CREATE UNIQUE INDEX "User_super_admin_googleId_key" ON "User"("googleId") WHERE "tenantId" IS NULL AND "googleId" IS NOT NULL;',
  },
];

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

const normalizedSql = sql.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trimEnd();
const missingStatements = MULTI_TENANT_STATEMENTS.filter(
  ({ marker }) => !normalizedSql.includes(marker)
).map(({ sql: statement }) => statement);

const finalSql =
  missingStatements.length > 0
    ? `${normalizedSql}\n\n-- Multi-Tenant Integrity Constraints & Partial Unique Indexes\n${missingStatements.join("\n\n")}\n`
    : `${normalizedSql}\n`;

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, finalSql, { encoding: "utf8" });

console.log(`Generated migration SQL at ${outputPath}`);
