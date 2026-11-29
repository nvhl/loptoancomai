# Project Status

- **Current Phase:** Phase 1.5 — Multi-Teacher Strict Tenant Isolation & Super Admin (Plan ready)
- **Status:** Phase 1 Hoàn thành trên `main` (`cf78ff2`); vừa bổ sung Spec & Plan cho Phase 1.5
- **Last Updated:** 2026-11-29

## Lộ trình Tổng quan
- [x] **Phase 1:** Foundation, Core Schema, Auth (SĐT + Google OAuth, max 2 thiết bị HS), R2 Presigned Storage, Seed & Protected Shells (`/admin`, `/student`)
- [ ] **Phase 1.5:** Multi-Tenant Isolation (tách độc lập 100% cho nhiều giáo viên: Custom Domain/Subdomain/`/t/[slug]`, `tenantId` trên User/Session/R2) & Cổng `/super-admin`
- [ ] **Phase 2:** Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Import Excel & Cây Học liệu (`Term -> Chapter -> Lesson`)
- [ ] **Phase 3:** Tạo đề PDF, Regex đáp án & Bộ chấm điểm GDPT 2018
- [ ] **Phase 4:** Phòng thi 2 khung, Đồng hồ 2 pha, Chống gian lận & Chấm tự luận
- [ ] **Phase 5:** Học phí VietQR đa tài khoản & Khóa/Mở học liệu
- [ ] **Phase 6:** Thương hiệu Cô giáo, Đề thi thử, Phiếu điểm Zalo, Excel & Docker VPS

## Kết quả Kiểm thử hiện tại (Phase 1 trên `main`)
- `npm test`: **8/8 files, 48/48 tests passed** (PGlite socket PostgreSQL)
- `npx tsc --noEmit`: **0 errors**
- `npm run build`: **`next build --turbopack` exited 0** (`.next/standalone` generated)

## Key Module Exports (Phase 1 — sẽ nâng cấp theo `tenantId` ở Phase 1.5)
- `src/lib/env.ts`: `parseEnv`, `getEnv`, `AppEnv`
- `src/lib/db.ts`: `db` (PrismaClient singleton)
- `src/modules/auth/phone.ts`: `normalizeVnPhone`, `InvalidPhoneError`
- `src/modules/auth/password.ts`: `hashPassword`, `verifyPassword`
- `src/modules/auth/session.ts`: `createSession`, `validateSessionToken`, `revokeSession`, `hashSessionToken`, `MAX_STUDENT_SESSIONS`, `SESSION_TTL_DAYS`
- `src/modules/auth/service.ts`: `registerStudentWithPhone`, `loginWithPhone`, `authenticateGoogleProfile`, `completeGoogleStudentProfile`, `changeUserPassword`, `AuthError` subclasses
- `src/modules/auth/cookies.ts`: `setSessionCookie`, `clearSessionCookie`, `getCurrentSession`, `SESSION_COOKIE_NAME`, `OAUTH_STATE_COOKIE_NAME`
- `src/modules/auth/guards.ts`: `resolveAccessRedirect`
- `src/modules/auth/http.ts`: `extractRequestMeta`, `parseJsonBody`, `authErrorResponse`
- `src/modules/storage/r2.ts`: `validateAndBuildUploadSpec`, `createR2Client`, `createPresignedUpload`, `createPresignedDownloadUrl`, `UPLOAD_PURPOSES`, `StorageValidationError`
- `prisma/seed.ts`: `seedInitialData`, `SeedConfig`

## Lệnh Chạy Local Dev
```bash
npm run db:local   # PGlite 127.0.0.1:5433 (tự chạy 0001_init_core_schema lần đầu)
npx prisma db seed # Tạo tài khoản Cô giáo & SiteSetting mặc định
npm run dev        # Next.js dev server (--turbopack)
npm test           # Chạy toàn bộ Vitest suite
npm run build      # Build production standalone (--turbopack)
```

## Prompt bắt đầu Phase 1.5 trong session chat mới
```text
Đọc AGENTS.md, docs/STATUS.md, docs/superpowers/plans/2026-11-29-phase-1.5-multi-tenant-isolation.md và Mục 5.0 trong docs/superpowers/specs/2026-11-29-web-cham-bai-design.md. Hãy dùng skill subagent-driven-development để thực thi lần lượt từng Task của Phase 1.5 (Multi-Teacher Tenant Isolation & Super Admin).
```
