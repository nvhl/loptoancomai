# Project Status

- **Current Phase:** Phase 2 — Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Import Excel & Cây Học liệu (`Plan ready`)
- **Status:** Phase 1.5 Đã merge hoàn tất vào `main` (`5bac962`); đã sẵn sàng Plan Phase 2
- **Last Updated:** 2026-11-29

## Lộ trình Tổng quan
- [x] **Phase 1:** Foundation, Core Schema, Auth (SĐT + Google OAuth, max 2 thiết bị HS), R2 Presigned Storage, Seed & Protected Shells (`/admin`, `/student`)
- [x] **Phase 1.5:** Multi-Tenant Isolation (tách độc lập 100% cho nhiều giáo viên: Custom Domain/Subdomain/`/t/[slug]`, `tenantId` trên User/Session/R2) & Cổng `/super-admin`
- [ ] **Phase 2:** Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Import Excel & Cây Học liệu (`Term -> Chapter -> Lesson`)
- [ ] **Phase 3:** Tạo đề PDF, Regex đáp án & Bộ chấm điểm GDPT 2018
- [ ] **Phase 4:** Phòng thi 2 khung, Đồng hồ 2 pha, Chống gian lận & Chấm tự luận
- [ ] **Phase 5:** Học phí VietQR đa tài khoản & Khóa/Mở học liệu
- [ ] **Phase 6:** Thương hiệu Cô giáo, Đề thi thử, Phiếu điểm Zalo, Excel & Docker VPS

## Kết quả Kiểm thử hiện tại (Phase 1.5)
- `npm test`: **14/14 files, 112/112 tests passed** (PGlite socket PostgreSQL)
- `npx tsc --noEmit`: **0 errors**
- `npm run build`: **`next build --turbopack` exited 0** (`.next/standalone` generated; routes `/`, `/t/[slug]`, `/login`, `/register`, `/change-password`, `/complete-profile`, `/admin`, `/student`, `/super-admin`, `/api/super-admin/tenants`, `/api/super-admin/tenants/[id]`)

## Key Module Exports (Phase 1.5)
- `src/lib/env.ts`: `parseEnv`, `getEnv`, `AppEnv` (kèm `BASE_DOMAIN`, `SUPER_ADMIN_*`, `INITIAL_TENANT_*`, `INITIAL_BRAND_NAME`)
- `src/lib/db.ts`: `db` (PrismaClient singleton)
- `src/modules/tenant/resolve.ts`: `TENANT_COOKIE_NAME`, `normalizeHostHeader`, `extractSubdomainSlug`, `resolveTenantByContext`, `getActiveTenantFromRequest`, `resolveTenantFromRequest`, `ResolvedTenant`, `TenantResolutionResult`, `TenantResolutionSource`
- `src/modules/tenant/context.ts`: `requireActiveTenantShell`, `TenantShellContext`
- `src/modules/auth/phone.ts`: `normalizeVnPhone`, `InvalidPhoneError`
- `src/modules/auth/password.ts`: `hashPassword`, `verifyPassword`
- `src/modules/auth/session.ts`: `createSession`, `validateSessionToken` (`expectedTenantId`), `revokeSession`, `hashSessionToken`, `MAX_STUDENT_SESSIONS`, `SESSION_TTL_DAYS`, `AuthenticatedUser`, `AuthenticatedSession`
- `src/modules/auth/service.ts`: `registerStudentWithPhone`, `loginWithPhone`, `loginSuperAdminWithPhone`, `authenticateGoogleProfile`, `completeGoogleStudentProfile`, `changeUserPassword`, `AuthError`, `TenantDisabledError` subclasses
- `src/modules/auth/cookies.ts`: `SUPER_SESSION_COOKIE_NAME`, `OAUTH_STATE_COOKIE_NAME`, `getTenantSessionCookieName`, `setTenantSessionCookie`, `clearTenantSessionCookie`, `getCurrentTenantSession`, `setSuperSessionCookie`, `clearSuperSessionCookie`, `getCurrentSuperSession`, `resolveChangePasswordSession`
- `src/modules/auth/oauth-state.ts`: `signOAuthState`, `verifyOAuthState`, `signOAuthHandoff`, `verifyOAuthHandoff`, `isAllowedReturnOrigin`, `resolveSafeErrorOrigin`
- `src/modules/auth/guards.ts`: `resolveAccessRedirect`, `getDefaultHome`
- `src/modules/auth/http.ts`: `extractRequestMeta`, `resolveRequestOrigin`, `isSecureOrigin`, `readCookieFromHeader`, `getOAuthRuntimeConfig`, `parseJsonBody`, `authErrorResponse`
- `src/modules/storage/r2.ts`: `validateAndBuildUploadSpec`, `createR2Client`, `createPresignedUpload`, `createPresignedDownloadUrlForTenant`, `UPLOAD_PURPOSES`, `StorageValidationError`
- `src/modules/super-admin/service.ts`: `listTenants`, `createTeacherTenant`, `updateTenantConfig`, `resetTenantTeacherPassword`, `SuperAdminError`
- `src/modules/super-admin/http.ts`: `requireSuperAdminApiSession`, `superAdminErrorResponse`
- `src/modules/super-admin/page-auth.ts`: `requireSuperAdminPageSession`
- `prisma/seed.ts`: `seedInitialData`, `SeedConfig`, `SeedResult`

## Lệnh Chạy Local Dev
```bash
npm run db:local   # PGlite 127.0.0.1:5433 (tự chạy 0001_init_core_schema lần đầu)
npx prisma db seed # Tạo Super Admin (nếu cấu hình env) & Tenant/Cô giáo mặc định
npm run dev        # Next.js dev server (--turbopack)
npm test           # Chạy toàn bộ Vitest suite
npm run build      # Build production standalone (--turbopack)
```

## Prompt bắt đầu Phase 2 trong session chat mới
```text
Đọc AGENTS.md, docs/STATUS.md, docs/superpowers/plans/2026-11-29-phase-2-courses-roster-and-curriculum.md và Mục 5.0, 5.1, 5.2, 5.4 trong docs/superpowers/specs/2026-11-29-web-cham-bai-design.md. Hãy dùng skill subagent-driven-development để thực thi lần lượt từng Task của Phase 2 (Khóa học, Lớp/Ca, Mã lớp, Import Excel & Cây Học liệu), đảm bảo mọi dữ liệu mới luôn gắn chặt tenantId.
```
