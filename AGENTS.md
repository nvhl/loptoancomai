# Repository Memory & Engineering Guide (`WebChamBai`)

## Current Status
See `docs/STATUS.md` for active phase, completed tasks, and next steps.

## Tech Stack
- **Framework:** Next.js 15 (App Router, `output: "standalone"`), React 19, TypeScript (`strict: true`)
- **Styling:** Tailwind CSS v4 (`@tailwindcss/postcss`) + `lucide-react`
- **Database:** PostgreSQL 16 + Prisma 6 (`@prisma/client`); local dev/test DB via `@electric-sql/pglite` & `@electric-sql/pglite-socket`
- **Storage:** Cloudflare R2 private bucket (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
- **Validation & Auth:** Zod 3, `bcryptjs`, custom HTTP-only session management
- **Testing:** Vitest 3 (`environment: "node"`, `fileParallelism: false`, `@/*` -> `./src/*`)

## Commands
- `npm run dev` — Run Next.js development server (`next dev --turbopack`, required on Windows paths containing `!`)
- `npm run build` — Build standalone Next.js production app (`next build --turbopack`)
- `npm test` — Run all Vitest tests (`vitest run`)
- `npm test -- <path>` — Run specific test file
- `npx tsc --noEmit` — Type-check without emitting
- `npm run db:local` — Start local PGlite socket server (`127.0.0.1:5433`; auto-applies `0001_init_core_schema`; use `DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5433/postgres?sslmode=disable&connection_limit=1&pgbouncer=true"`)
- `npx prisma db push` / `npx prisma db seed` — Push schema and seed DB

## Global Constraints (Non-Negotiable)
1. **Architecture & Cost:** Modular monolith deployed via Docker Compose on 1 VPS (`caddy` + `web` + `db` + nightly R2 backup). Do NOT introduce Redis, BullMQ, SMS OTP, paid payment webhooks, or server-hosted video files (use YouTube Unlisted embeds).
2. **File & Answer Security:** All exam PDFs, solution PDFs, essay photos, and tuition bills stay in a **private** Cloudflare R2 bucket accessed via direct browser-to-R2 short-lived Presigned URLs. Never expose answer keys, solution PDFs, or solution videos before the configured close window (`AFTER_ALL_GROUPS_CLOSE` / `AFTER_OWN_GROUP_CLOSE`, including `essayUploadGraceMinutes`).
3. **No `.docx` Parsing / No Shuffling:** Exams use uploaded original PDF/images directly to preserve Math/Physics/Chemistry/Biology formulas.
4. **Exam Reliability & Anti-False-Positive:**
   - 2-tier draft persistence (`localStorage` instant + PostgreSQL JSON sync every 45s) and 0–8s submit jitter.
   - 2-phase timed submission: lock Part I–III at `00:00` and transition to `MCQ_LOCKED_UPLOADING_ESSAY` for `essayUploadGraceMinutes` when Part IV exists.
   - Exempt tab-switch/blur penalties while student uses camera/file picker (up to 90s) and during `MCQ_LOCKED_UPLOADING_ESSAY`.
5. **Curriculum vs Class Separation:** Share `Course -> Term -> Chapter -> Lesson -> Exam` across multiple `ClassGroup`s with independent `joinCode`, `ClassExamOverride` schedules, tuition modes (`FREE`, `ONE_TIME`, `MONTHLY`), and multi-bank VietQR (`FIXED` / `ROTATE_BY_CAP`).
6. **Auth & Session Policy:** Normalize VN phones to 10 digits (`0xxxxxxxxx`); support phone+password and Google OAuth; enforce max 2 concurrent sessions for `STUDENT` (evict oldest `lastActiveAt`), unlimited for `TEACHER` and `SUPER_ADMIN`.
7. **Multi-Tenant Isolation:** Every teacher workspace (`Tenant`, resolved via `customDomain` -> subdomain -> `wcb_tenant` cookie from `/t/[slug]`) is strictly isolated (`tenantId` on all domain data, `@@unique([tenantId, phone])` / `@@unique([tenantId, googleId])`, per-tenant session cookies `wcb_session_<slug>`, and R2 keys `tenants/<tenantId>/...`). `SUPER_ADMIN` (`tenantId = null`, cookie `wcb_super_session`) is restricted to `/super-admin`.
8. **Workspace Hygiene:** Never overwrite `cau-hoi-khao-sat-co-giao.html` or `docs/superpowers/`. Keep `/.superpowers/` and `/.pglite-data/` untracked in `.gitignore`.
9. **UI & Anti-Slop Craft:** Before building or polishing any UI (`src/app/**`), read and apply `impeccable`, `ui-ux-pro-max`, and `unslop` (with `design-taste-frontend`/`frontend-design`) so pages look bespoke, crisp in Vietnamese, and never "AI-templated".
10. **Collaborator Workflow & Quality Gate:** Work on a feature branch from `main` (never push directly to `main`), follow TDD + strict TypeScript (no `any`) + tenant/R2 guards + `docs/COLLABORATOR_GUIDE.md`, and run `npm test`, `npx tsc --noEmit`, and `npm run build` after the final edit before opening a PR.
