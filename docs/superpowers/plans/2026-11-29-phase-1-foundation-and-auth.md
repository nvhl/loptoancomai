# Phase 1: Foundation, Core Schema, Auth & R2 Storage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Khởi tạo nền móng dự án Next.js TypeScript, chốt trọn vẹn lược đồ PostgreSQL (Prisma) cho toàn bộ 6 phân hệ, hoàn thiện xác thực song song (SĐT + Mật khẩu & Google OAuth) kèm giới hạn tối đa 2 thiết bị cho học sinh, dịch vụ lưu trữ riêng tư Cloudflare R2 (Presigned URL) và khung giao diện Cô giáo / Học sinh.

**Architecture:** Modular Monolith trên Next.js App Router (`src/modules/*` chứa toàn bộ logic nghiệp vụ tách biệt khỏi tầng HTTP/UI để kiểm thử trực tiếp bằng Vitest). Phiên đăng nhập lưu băm SHA-256 trong bảng `Session` của PostgreSQL để cưỡng chế chính xác giới hạn 2 thiết bị hoạt động gần nhất cho `STUDENT`. Mọi tệp PDF/Ảnh đều đi trực tiếp giữa trình duyệt và bucket Private trên Cloudflare R2 thông qua Presigned PUT/GET URL ngắn hạn.

**Tech Stack:** Next.js 15 (App Router, TypeScript strict), PostgreSQL 16 (Docker Compose), Prisma ORM, Tailwind CSS + shadcn/ui, `bcryptjs`, `zod`, `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-web-cham-bai-design.md` (kèm lộ trình đa session tại `docs/superpowers/plans/2026-11-29-master-roadmap-and-session-guide.md`)

## Global Constraints

- Chuẩn hóa mọi số điện thoại Việt Nam về đúng 10 chữ số dạng `0xxxxxxxxx` trước khi lưu hoặc tra cứu.
- Vai trò hệ thống gồm `TEACHER`, `ASSISTANT` (dự phòng trong enum DB), và `STUDENT`.
- Tài khoản `STUDENT` chỉ giữ tối đa `2` phiên đăng nhập hợp lệ gần nhất (`lastActiveAt`); thiết bị thứ 3 đăng nhập sẽ tự thu hồi phiên cũ nhất; tài khoản `TEACHER` không giới hạn số phiên.
- Tài khoản được tạo qua Import Excel hoặc vừa được cô Reset mật khẩu mặc định là `123456` và bắt buộc gắn cờ `mustChangePassword = true`.
- Học sinh đăng nhập lần đầu bằng Google OAuth bắt buộc hoàn tất `fullName` + `phone` trước khi vào khu vực học tập.
- Toàn bộ tệp trên Cloudflare R2 nằm trong bucket Private; Presigned GET URL có thời hạn mặc định `7200` giây (`2 giờ`), tuyệt đối không dùng URL công khai cố định cho đề và lời giải.

## Review Focus

1. **Số điện thoại copy từ Zalo chứa ký tự ẩn Unicode (`\u200b`, `\ufeff`), dấu chấm/gạch ngang hoặc mã quốc gia `+84`:** Hàm chuẩn hóa phải lọc sạch ký tự vô hình, đổi `+84`/`84` thành `0` về đúng 10 số di động hợp lệ, và báo lỗi rõ ràng nếu sai đầu số/độ dài (kiểm thử tại **Task 3**).
2. **Rác phiên đăng nhập đã hết hạn (`expiresAt <= now`) làm sai lệch bộ đếm 2 thiết bị:** Khi thiết bị thứ 3 đăng nhập, hệ thống phải xóa các phiên hết hạn trước rồi mới cắt giữ lại 2 phiên còn hạn mới nhất, đồng thời đảm bảo `TEACHER` đăng nhập trên 3+ máy không bị thu hồi phiên nào (kiểm thử tại **Task 3**).
3. **Học sinh đăng nhập Google OAuth lần đầu nhưng điền SĐT trùng với tài khoản SĐT cô giáo đã Import trước đó:** Hệ thống không được tự gộp tài khoản (chống chiếm quyền tài khoản người khác) và không được văng lỗi 500; phải trả lỗi nghiệp vụ hướng dẫn học sinh đăng nhập bằng SĐT + Mật khẩu (kiểm thử tại **Task 4**).
4. **Học sinh đang mang cờ `mustChangePassword = true` hoặc `phone = null` gõ thẳng URL `/student` trên thanh địa chỉ:** Bộ bảo vệ điều hướng phải chặn và ép chuyển về `/change-password` hoặc `/complete-profile` tương ứng cho tới khi hoàn tất (kiểm thử tại **Task 4**).
5. **Tải tệp giả mạo MIME type (VD `.html`/`.exe`) hoặc tên file tiếng Việt có dấu/ký tự đặc biệt lên R2:** Dịch vụ Presigned PUT phải kiểm tra nghiêm ngặt MIME type và kích thước tối đa theo từng mục đích tải lên, đồng thời tự sinh khóa đối tượng R2 bằng UUID an toàn thay vì dùng tên file gốc của người dùng (kiểm thử tại **Task 5**).

---

## File Structure (Phase 1)

- `AGENTS.md` — Luật dự án tự động nạp đầu mỗi session Antigravity.
- `docs/STATUS.md` — Sổ bàn giao tiến độ giữa các session.
- `.env.example` & `src/lib/env.ts` — Khai báo & kiểm tra biến môi trường bằng Zod.
- `docker-compose.yml` — Container PostgreSQL 16 phục vụ phát triển & nền tảng triển khai VPS.
- `prisma/schema.prisma` & `src/lib/db.ts` — Lược đồ cơ sở dữ liệu toàn hệ thống & Prisma singleton.
- `prisma/seed.ts` — Script khởi tạo tài khoản `TEACHER` đầu tiên và `SiteSetting` mặc định.
- `src/modules/auth/phone.ts` — Chuẩn hóa và kiểm tra SĐT Việt Nam.
- `src/modules/auth/password.ts` — Băm và đối chiếu mật khẩu (`bcryptjs`).
- `src/modules/auth/session.ts` — Quản lý phiên đăng nhập SHA-256 & cưỡng chế giới hạn 2 thiết bị.
- `src/modules/auth/service.ts` — Nghiệp vụ Đăng ký, Đăng nhập SĐT, Đổi mật khẩu, Google OAuth & Hoàn tất hồ sơ.
- `src/modules/auth/guards.ts` — Logic phân quyền đường dẫn và ép đổi mật khẩu / bổ sung SĐT.
- `src/modules/auth/cookies.ts` — Đọc/ghi HTTP-only session cookie trên Next.js App Router.
- `src/modules/storage/r2.ts` — Cấp Presigned PUT/GET URL trên Cloudflare R2 kèm kiểm tra quyền, MIME, dung lượng.
- `src/app/(auth)/login/page.tsx`, `register/page.tsx`, `complete-profile/page.tsx`, `change-password/page.tsx` — Giao diện xác thực tiếng Việt.
- `src/app/api/auth/*/route.ts` & `src/app/api/storage/presign/route.ts` — Các Route Handlers cho Auth & R2.
- `src/app/(admin)/admin/layout.tsx`, `page.tsx` & `src/app/(student)/student/layout.tsx`, `page.tsx` — Khung giao diện bảo vệ theo vai trò.
- `tests/lib/env.test.ts`, `tests/db/schema.test.ts`, `tests/modules/auth/*.test.ts`, `tests/modules/storage/r2.test.ts` — Bộ kiểm thử tự động Vitest.

---

### Task 1: Khởi tạo Dự án Next.js, Vitest, Kiểm tra Biến môi trường & Bộ nhớ Đa Session

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `.gitignore`, `.env.example`
- Create: `AGENTS.md`, `docs/STATUS.md`
- Create: `src/lib/env.ts`
- Test: `tests/lib/env.test.ts`

**Interfaces:**
- Consumes: Biến môi trường tiến trình (`process.env`).
- Produces:
  - `parseEnv(input: Record<string, string | undefined>): AppEnv` và hằng `getEnv(): AppEnv` từ `src/lib/env.ts`.
  - Kiểu `AppEnv` gồm: `DATABASE_URL`, `APP_URL`, `SESSION_SECRET` (tối thiểu 32 ký tự), `GOOGLE_CLIENT_ID` (optional khi dev), `GOOGLE_CLIENT_SECRET` (optional khi dev), `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`.

- [ ] **Step 1: Khởi tạo Git, dự án Next.js TypeScript, cài đặt thư viện nền tảng và cấu hình Vitest**

Khởi tạo git (`git init` nếu chưa có `.git`), thiết lập Next.js 15 App Router (`src/`), Tailwind CSS, cài đặt `zod`, `bcryptjs`, `@types/bcryptjs`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, và devDependencies `vitest`, `@vitejs/plugin-react`, `vite-tsconfig-paths`, `prisma`, `tsx`. Cấu hình alias `@/* -> ./src/*` trong `tsconfig.json` và `vitest.config.ts` (`npm test` chạy `vitest run`). Giữ nguyên các tệp đã có trong `cau-hoi-khao-sat-co-giao.html` và `docs/`.

- [ ] **Step 2: Viết bài test kiểm tra cấu hình biến môi trường (`tests/lib/env.test.ts`)**

```typescript
import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";

describe("parseEnv", () => {
  const validRaw = {
    DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/webchambai",
    APP_URL: "http://localhost:3000",
    SESSION_SECRET: "0123456789abcdef0123456789abcdef",
    R2_ACCOUNT_ID: "acc_test",
    R2_ACCESS_KEY_ID: "key_test",
    R2_SECRET_ACCESS_KEY: "secret_test",
    R2_BUCKET_NAME: "webchambai-private",
  };

  it("parses valid environment variables", () => {
    const parsed = parseEnv(validRaw);
    expect(parsed.R2_BUCKET_NAME).toBe("webchambai-private");
  });

  it("rejects SESSION_SECRET shorter than 32 characters", () => {
    expect(() => parseEnv({ ...validRaw, SESSION_SECRET: "too-short" })).toThrow();
  });
});
```

- [ ] **Step 3: Chạy test xác nhận thất bại do chưa có `src/lib/env.ts`**

Run: `npm test -- tests/lib/env.test.ts`
Expected: FAIL với lỗi không tìm thấy module `@/lib/env`.

- [ ] **Step 4: Triển khai `src/lib/env.ts`, `.env.example`, `AGENTS.md` và `docs/STATUS.md`**

Triển khai `parseEnv` và `getEnv()` (lazy-cached để import trong test không bị crash trước khi set env) trong `src/lib/env.ts`. Tạo `.env.example` đầy đủ biến mẫu. Tạo `AGENTS.md` (< 100 dòng) ghi rõ Tech Stack, quy tắc kiến trúc bất biến từ Global Constraints, lệnh `npm test` / `npx prisma`, và tham chiếu tới Spec + `docs/STATUS.md`. Tạo `docs/STATUS.md` ghi trạng thái đang thực thi Phase 1.

- [ ] **Step 5: Chạy lại test xác nhận PASS và commit**

Run: `npm test -- tests/lib/env.test.ts`
Expected: PASS (2 tests passed).

```bash
git add .
git commit -m "chore: bootstrap Next.js, Vitest, env validation, and session memory docs"
```

---

### Task 2: Docker PostgreSQL & Lược đồ Prisma Toàn Hệ thống (`prisma/schema.prisma`)

**Files:**
- Create: `docker-compose.yml`
- Create: `prisma/schema.prisma`
- Create: `src/lib/db.ts`
- Test: `tests/db/schema.test.ts`

**Interfaces:**
- Consumes: `DATABASE_URL` từ môi trường.
- Produces:
  - Singleton `db: PrismaClient` từ `src/lib/db.ts`.
  - Đầy đủ kiểu dữ liệu & enum từ `@prisma/client`: `UserRole`, `EnrollmentStatus`, `BillingMode`, `BankRoutingMode`, `InvoiceStatus`, `ExamMode`, `SolutionRevealRule`, `TrueFalseScoringMode`, `AttemptStatus`, cùng các model:
    - `User` (`id`, `phone` unique nullable, `passwordHash` nullable, `googleId` unique nullable, `fullName`, `schoolGrade`, `role`, `mustChangePassword`, `isActive`)
    - `Session` (`id`, `userId`, `tokenHash` unique, `userAgent`, `deviceLabel`, `ipAddress`, `lastActiveAt`, `expiresAt`, `createdAt`)
    - `SiteSetting` (`id`, `brandName`, `logoKey`, `teacherName`, `teacherBio`, `teacherAvatarKey`, `zaloPhone`, `facebookUrl`, `primaryColor`, `enrollmentBanner`)
    - `Course` (`id`, `title`, `slug` unique, `description`, `gradeLevel`, `isPublished`, `sortOrder`)
    - `ClassGroup` (`id`, `courseId`, `name`, `joinCode` unique, `autoApproveJoin`, `billingMode`, `tuitionAmount`, `bankRoutingMode`, `fixedBankAccountId`, `isActive`)
    - `Enrollment` (`id`, `userId`, `classGroupId`, `status`, `manualAccessUntil`, `joinedAt` — unique `[userId, classGroupId]`)
    - `Term` → `Chapter` (`unlockLocked` boolean mặc định `false`, `isFreePreview` boolean) → `Lesson` (`isFreePreview`, `contentNote`, `isPublished`, `sortOrder`) → `LessonDocument` (`r2Key`, `allowDownload`) & `LessonVideo` (`youtubeUrl`)
    - `Exam` (`id`, `courseId` nullable, `lessonId` nullable, `title`, `mode`, `isPublicTrial`, `isFreePreview`, `examPdfKey`, `solutionPdfKey`, `solutionYoutubeUrl`, `solutionRevealRule`, `openAt`, `closeAt`, `durationMinutes`, `hardCutoffAtClose`, `essayUploadGraceMinutes` mặc định `5`, `maxAttempts`, `maxTabSwitches`, `autoSubmitOnMaxTab`, `trueFalseScoringMode`, `questionsSchemaJson`, `answerKeyJson`, `totalMaxScore`, `isPublished`)
    - `ClassExamOverride` (`id`, `examId`, `classGroupId`, `openAt`, `closeAt`, `isHidden` — unique `[examId, classGroupId]`)
    - `ExamAttempt` (`id`, `examId`, `userId`, `classGroupId` nullable, `status`, `startedAt`, `mcqDeadlineAt`, `essayDeadlineAt`, `mcqLockedAt`, `submittedAt`, `answersJson`, `essayPhotoKeysJson`, `essayScoresJson`, `teacherComment`, `autoScore`, `essayScore`, `totalScore`, `tabSwitchCount`, `tabSwitchLogsJson`)
    - `BankAccount` (`id`, `bankBin`, `bankShortName`, `accountNumber`, `accountHolder`, `monthlyTargetCap`, `priorityOrder`, `isActive`)
    - `BillingCycle` (`id`, `classGroupId`, `title`, `amount`, `dueDate`, `graceDays` mặc định `5`, `periodMonth` dạng `"YYYY-MM"`)
    - `TuitionInvoice` (`id`, `userId`, `classGroupId`, `billingCycleId` nullable, `transferCode` unique, `amount`, `status`, `bankAccountId` nullable, `qrPinnedAt` nullable, `pinnedHistoryJson`, `receiptImageKey` nullable, `rejectReason` nullable, `approvedAt` nullable)
    - `HonorEntry` (`id`, `studentName`, `achievement`, `scoreLabel`, `avatarKey` nullable, `examId` nullable, `sortOrder`, `isPublished`)

- [ ] **Step 1: Viết bài test kiểm tra kết nối DB và các ràng buộc cốt lõi của Schema (`tests/db/schema.test.ts`)**

```typescript
import { describe, expect, it } from "vitest";
import { UserRole, AttemptStatus, TrueFalseScoringMode } from "@prisma/client";
import { db } from "@/lib/db";

describe("Prisma Schema & DB connection", () => {
  it("exposes required domain enums from spec", () => {
    expect(UserRole.TEACHER).toBe("TEACHER");
    expect(UserRole.ASSISTANT).toBe("ASSISTANT");
    expect(UserRole.STUDENT).toBe("STUDENT");
    expect(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY).toBe("MCQ_LOCKED_UPLOADING_ESSAY");
    expect(TrueFalseScoringMode.PROGRESSIVE_2018).toBe("PROGRESSIVE_2018");
  });

  it("enforces unique phone constraint on User", async () => {
    const phone = `0999${Math.floor(100000 + Math.random() * 899999)}`;
    const created = await db.user.create({
      data: { phone, fullName: "HS Test", role: UserRole.STUDENT },
    });
    await expect(
      db.user.create({ data: { phone, fullName: "HS Trùng", role: UserRole.STUDENT } })
    ).rejects.toThrow();
    await db.user.delete({ where: { id: created.id } });
  });
});
```

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `npm test -- tests/db/schema.test.ts`
Expected: FAIL vì chưa có `prisma/schema.prisma` và `@/lib/db`.

- [ ] **Step 3: Tạo `docker-compose.yml`, `prisma/schema.prisma`, `src/lib/db.ts` và chạy migration khởi tạo**

Khởi tạo container PostgreSQL 16 trong `docker-compose.yml` (`docker compose up -d db`), định nghĩa đầy đủ lược đồ trong `prisma/schema.prisma` kèm các `@index` quan trọng (`Session(userId, expiresAt)`, `ExamAttempt(examId, userId)`, `TuitionInvoice(bankAccountId, status, approvedAt)`), chạy `npx prisma migrate dev --name init_core_schema`, và xuất singleton `db` tại `src/lib/db.ts`.

- [ ] **Step 4: Chạy lại test xác nhận PASS**

Run: `npm test -- tests/db/schema.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add docker-compose.yml prisma/ src/lib/db.ts tests/db/schema.test.ts
git commit -m "feat(db): add PostgreSQL compose and complete domain Prisma schema"
```

---

### Task 3: Chuẩn hóa SĐT Việt Nam, Mật khẩu & Dịch vụ Phiên Đăng nhập Giới hạn 2 Thiết bị

**Files:**
- Create: `src/modules/auth/phone.ts`
- Create: `src/modules/auth/password.ts`
- Create: `src/modules/auth/session.ts`
- Test: `tests/modules/auth/phone.test.ts`
- Test: `tests/modules/auth/session.test.ts`

**Interfaces:**
- Consumes: `PrismaClient`, `UserRole` từ `@prisma/client`.
- Produces:
  - `normalizeVnPhone(raw: string): string` & lớp lỗi `InvalidPhoneError` (`src/modules/auth/phone.ts`).
  - `hashPassword(plain: string): Promise<string>` & `verifyPassword(plain: string, hash: string): Promise<boolean>` (`src/modules/auth/password.ts`).
  - `AuthenticatedUser`, `AuthenticatedSession`, `createSession(db, params): Promise<{ rawToken: string; expiresAt: Date }>`, `validateSessionToken(db, rawToken: string, now?: Date): Promise<AuthenticatedSession | null>`, `revokeSession(db, rawToken: string): Promise<void>` (`src/modules/auth/session.ts`).

- [ ] **Step 1: Viết bộ kiểm thử cho chuẩn hóa SĐT (gồm ký tự ẩn Zalo) và giới hạn 2 thiết bị (`tests/modules/auth/phone.test.ts`, `tests/modules/auth/session.test.ts`)**

```typescript
// tests/modules/auth/phone.test.ts
import { describe, expect, it } from "vitest";
import { normalizeVnPhone, InvalidPhoneError } from "@/modules/auth/phone";

describe("normalizeVnPhone", () => {
  it("normalizes +84, spaces, dots, and Zalo invisible zero-width chars", () => {
    expect(normalizeVnPhone("\u200b+84 912.345-678\ufeff")).toBe("0912345678");
    expect(normalizeVnPhone("84388112233")).toBe("0388112233");
  });

  it("throws InvalidPhoneError on invalid prefixes or wrong length", () => {
    expect(() => normalizeVnPhone("0123456789")).toThrow(InvalidPhoneError);
    expect(() => normalizeVnPhone("091234567")).toThrow(InvalidPhoneError);
  });
});
```

Trong `tests/modules/auth/session.test.ts`, kiểm thử 3 kịch bản trên DB thật:
1. Học sinh đăng nhập 3 thiết bị liên tiếp (`t1 < t2 < t3`) → `validateSessionToken` của `token1` trả về `null`, `token2` và `token3` trả về hợp lệ.
2. Học sinh có 1 phiên đã hết hạn (`expiresAt < now`) và 1 phiên còn sống → đăng nhập thiết bị mới xóa phiên hết hạn, phiên còn sống trước đó **không** bị đá.
3. Tài khoản `TEACHER` đăng nhập 4 thiết bị liên tiếp → cả 4 token đều hợp lệ.

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `npm test -- tests/modules/auth/`
Expected: FAIL do các module trong `src/modules/auth/` chưa tồn tại.

- [ ] **Step 3: Triển khai `phone.ts`, `password.ts`, và `session.ts`**

- Trong `phone.ts`: Loại bỏ mọi khoảng trắng, dấu `.`, `-`, `(`, `)`, và dải ký tự điều khiển vô hình Unicode (`[\u200B-\u200F\uFEFF]`); quy đổi đầu `+84` hoặc `84` (khi tổng 11 chữ số) sang `0`; kiểm tra regex `/^0[35789]\d{8}$/`.
- Trong `password.ts`: Dùng `bcryptjs` với cost `10` (mặc định tối ưu cân bằng bảo mật & CPU khi hàng trăm học sinh đăng nhập cùng lúc trước giờ thi).
- Trong `session.ts`: Sinh token ngẫu nhiên 32 bytes (`crypto.randomBytes(32).toString("hex")`), lưu `tokenHash = sha256(rawToken)` trong bảng `Session` (thời hạn mặc định 30 ngày). Trong transaction `createSession`: xóa các `Session` của `userId` có `expiresAt <= now`; nếu `role === "STUDENT"`, truy vấn các phiên còn lại xếp theo `lastActiveAt DESC, createdAt DESC`, nếu `>= 2` thì xóa từ phần tử chỉ số `1` trở đi trước khi chèn phiên mới.

- [ ] **Step 4: Chạy lại test xác nhận PASS**

Run: `npm test -- tests/modules/auth/`
Expected: PASS toàn bộ các ca kiểm thử.

- [ ] **Step 5: Commit**

```bash
git add src/modules/auth/phone.ts src/modules/auth/password.ts src/modules/auth/session.ts tests/modules/auth/
git commit -m "feat(auth): implement VN phone normalizer and 2-device session eviction"
```

---

### Task 4: Luồng Đăng ký, Đăng nhập (SĐT & Google OAuth), Đổi mật khẩu bắt buộc & Bảo vệ Đường dẫn

**Files:**
- Create: `src/modules/auth/service.ts`
- Create: `src/modules/auth/guards.ts`
- Create: `src/modules/auth/cookies.ts`
- Create: `src/app/api/auth/register/route.ts`, `login/route.ts`, `logout/route.ts`, `change-password/route.ts`, `complete-profile/route.ts`, `google/route.ts`, `google/callback/route.ts`
- Create: `src/app/(auth)/login/page.tsx`, `register/page.tsx`, `change-password/page.tsx`, `complete-profile/page.tsx`
- Test: `tests/modules/auth/service.test.ts`
- Test: `tests/modules/auth/guards.test.ts`

**Interfaces:**
- Consumes: `normalizeVnPhone`, `hashPassword`, `verifyPassword`, `createSession`, `validateSessionToken`, `revokeSession` từ Task 3.
- Produces:
  - `registerStudentWithPhone(db, { fullName, phone, password, schoolGrade? })`
  - `loginWithPhone(db, { phone, password, userAgent?, ipAddress? })`
  - `changeUserPassword(db, { userId, currentPassword, newPassword })`
  - `authenticateGoogleProfile(db, { googleId, name, userAgent?, ipAddress? })`
  - `completeGoogleStudentProfile(db, { userId, fullName, phone, schoolGrade? })` (ném lỗi `PhoneAlreadyRegisteredError` nếu SĐT đã thuộc về tài khoản khác)
  - `resolveAccessRedirect(params: { user: AuthenticatedUser | null; pathname: string }): string | null` (`src/modules/auth/guards.ts`)
  - `getCurrentSession(): Promise<AuthenticatedSession | null>` (`src/modules/auth/cookies.ts`)

- [ ] **Step 1: Viết bộ kiểm thử cho nghiệp vụ Auth và Route Guards (`tests/modules/auth/service.test.ts`, `tests/modules/auth/guards.test.ts`)**

Bao phủ đầy đủ:
1. Đăng ký SĐT mới & đăng nhập thành công; đăng nhập sai mật khẩu trả lỗi thông báo tiếng Việt thân thiện.
2. **Review Focus #3:** Học sinh A đã được tạo sẵn bằng SĐT `0988111222` (qua Import Excel); Học sinh đăng nhập bằng Google mới (`phone = null`) gọi `completeGoogleStudentProfile` với `0988111222` → ném `PhoneAlreadyRegisteredError` yêu cầu đăng nhập bằng SĐT + Mật khẩu, không ghi đè tài khoản cũ.
3. `changeUserPassword` đổi mật khẩu thành công và tắt cờ `mustChangePassword` về `false`.
4. **Review Focus #4:** `resolveAccessRedirect` trả về `"/change-password"` khi `user.mustChangePassword === true` truy cập `"/student"`; trả về `"/complete-profile"` khi `user.phone === null` truy cập `"/student"`; trả về `"/student"` khi `STUDENT` cố vào `"/admin"`; trả về `"/login"` khi khách chưa đăng nhập vào `"/student"` hoặc `"/admin"`.

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `npm test -- tests/modules/auth/service.test.ts tests/modules/auth/guards.test.ts`
Expected: FAIL do chưa có `service.ts` và `guards.ts`.

- [ ] **Step 3: Triển khai `service.ts`, `guards.ts`, `cookies.ts`, các API routes và 4 trang giao diện `(auth)`**

Triển khai toàn bộ các hàm trong `service.ts` và `guards.ts`. Xây dựng luồng Google OAuth 2.0 chuẩn OIDC gọn nhẹ qua `/api/auth/google` & `/api/auth/google/callback` (lưu `state` chống CSRF trong cookie ngắn hạn, đổi code lấy userinfo và gọi `authenticateGoogleProfile` để dùng chung chính xác bảng `Session` giới hạn 2 thiết bị!). Thiết kế 4 trang `/login`, `/register`, `/change-password`, `/complete-profile` gọn, sáng, chữ tiếng Việt rõ nét trên điện thoại.

- [ ] **Step 4: Chạy lại test xác nhận PASS**

Run: `npm test -- tests/modules/auth/service.test.ts tests/modules/auth/guards.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/auth/ src/app/api/auth/ "src/app/(auth)/" tests/modules/auth/
git commit -m "feat(auth): add phone/Google auth flows, profile completion, and route guards"
```

---

### Task 5: Dịch vụ Lưu trữ Riêng tư Cloudflare R2 & API Cấp Presigned URL

**Files:**
- Create: `src/modules/storage/r2.ts`
- Create: `src/app/api/storage/presign/route.ts`
- Test: `tests/modules/storage/r2.test.ts`

**Interfaces:**
- Consumes: `getEnv()` từ Task 1, `getCurrentSession()` & `AuthenticatedUser` từ Task 4.
- Produces:
  - Kiểu `UploadPurpose = "EXAM_PDF" | "SOLUTION_PDF" | "LESSON_ASSET" | "ESSAY_PHOTO" | "TUITION_RECEIPT" | "BRAND_ASSET"` và lớp lỗi `StorageValidationError`.
  - `validateAndBuildUploadSpec(params: { user: AuthenticatedUser; purpose: UploadPurpose; contentType: string; contentLength: number }): { key: string; contentType: string; maxBytes: number }`
  - `createPresignedUpload(params): Promise<{ uploadUrl: string; key: string; expiresIn: number }>`
  - `createPresignedDownloadUrl(key: string, expiresInSeconds?: number): Promise<string>` (mặc định `expiresInSeconds = 7200`).

- [ ] **Step 1: Viết bài test kiểm tra phân quyền, MIME type, giới hạn dung lượng và chống tên file độc hại (`tests/modules/storage/r2.test.ts`)**

```typescript
import { describe, expect, it } from "vitest";
import { UserRole } from "@prisma/client";
import { validateAndBuildUploadSpec, StorageValidationError } from "@/modules/storage/r2";

describe("validateAndBuildUploadSpec", () => {
  const student = { id: "u1", role: UserRole.STUDENT, fullName: "An", phone: "0912345678", mustChangePassword: false };
  const teacher = { id: "t1", role: UserRole.TEACHER, fullName: "Cô", phone: "0909000111", mustChangePassword: false };

  it("blocks STUDENT from uploading EXAM_PDF", () => {
    expect(() =>
      validateAndBuildUploadSpec({ user: student, purpose: "EXAM_PDF", contentType: "application/pdf", contentLength: 1024 })
    ).toThrow(StorageValidationError);
  });

  it("rejects HTML/executable MIME types and oversized student essay photos (> 2MB)", () => {
    expect(() =>
      validateAndBuildUploadSpec({ user: student, purpose: "ESSAY_PHOTO", contentType: "text/html", contentLength: 5000 })
    ).toThrow(StorageValidationError);
    expect(() =>
      validateAndBuildUploadSpec({ user: student, purpose: "ESSAY_PHOTO", contentType: "image/webp", contentLength: 3 * 1024 * 1024 })
    ).toThrow(StorageValidationError);
  });

  it("generates UUID-based R2 key without user-supplied filenames", () => {
    const spec = validateAndBuildUploadSpec({
      user: teacher,
      purpose: "EXAM_PDF",
      contentType: "application/pdf",
      contentLength: 5 * 1024 * 1024,
    });
    expect(spec.key).toMatch(/^exams\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/);
  });
});
```

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `npm test -- tests/modules/storage/r2.test.ts`
Expected: FAIL do chưa có `src/modules/storage/r2.ts`.

- [ ] **Step 3: Triển khai `src/modules/storage/r2.ts` và `/api/storage/presign/route.ts`**

Cấu hình `S3Client` trỏ tới endpoint `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` (`region: "auto"`). Áp giới hạn:
- `EXAM_PDF`, `SOLUTION_PDF`, `LESSON_ASSET`: chỉ `TEACHER`, cho phép `application/pdf` hoặc ảnh (`image/webp`, `image/png`, `image/jpeg`), tối đa `25MB`.
- `BRAND_ASSET`: chỉ `TEACHER`, ảnh tối đa `5MB`.
- `ESSAY_PHOTO`, `TUITION_RECEIPT`: cho phép `STUDENT` & `TEACHER`, chỉ ảnh (`image/webp`, `image/jpeg`, `image/png`), tối đa `2MB`.
Route `POST /api/storage/presign` xác thực phiên hiện tại từ cookie, kiểm tra `mustChangePassword === false` và `phone !== null`, rồi trả về `{ uploadUrl, key, expiresIn: 900 }`.

- [ ] **Step 4: Chạy lại test xác nhận PASS**

Run: `npm test -- tests/modules/storage/r2.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/modules/storage/r2.ts src/app/api/storage/presign/route.ts tests/modules/storage/r2.test.ts
git commit -m "feat(storage): add Cloudflare R2 presigned upload/download service with strict MIME/size rules"
```

---

### Task 6: Script Khởi tạo Tài khoản Cô giáo (`seed.ts`), Khung Giao diện `/admin` & `/student`, và Chốt Sổ Bàn giao Phase 1

**Files:**
- Create: `prisma/seed.ts`
- Create: `src/app/(admin)/admin/layout.tsx`, `src/app/(admin)/admin/page.tsx`
- Create: `src/app/(student)/student/layout.tsx`, `src/app/(student)/student/page.tsx`
- Modify: `src/app/page.tsx`, `package.json`, `docs/STATUS.md`
- Test: `tests/db/seed.test.ts`

**Interfaces:**
- Consumes: `db`, `normalizeVnPhone`, `hashPassword`, `getCurrentSession`, `resolveAccessRedirect`.
- Produces:
  - Hàm `seedInitialData(db, config)` trong `prisma/seed.ts` (idempotent — chạy nhiều lần không tạo trùng, khởi tạo tài khoản `TEACHER` và dòng `SiteSetting` mặc định `id = "default"`).
  - Giao diện khung điều hướng được bảo vệ bằng `resolveAccessRedirect` tại `/admin` và `/student`.

- [ ] **Step 1: Viết bài test cho `seedInitialData` chạy lặp an toàn (`tests/db/seed.test.ts`)**

```typescript
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { seedInitialData } from "../../prisma/seed";

describe("seedInitialData", () => {
  it("creates teacher account and default SiteSetting idempotently", async () => {
    const cfg = {
      teacherPhone: "0901999888",
      teacherPassword: "StrongPassword123!",
      teacherName: "Cô Nguyễn Thị Hương",
      brandName: "Lớp Toán Cô Hương",
    };
    await seedInitialData(db, cfg);
    await seedInitialData(db, cfg);

    const teacher = await db.user.findUnique({ where: { phone: "0901999888" } });
    const setting = await db.siteSetting.findUnique({ where: { id: "default" } });
    expect(teacher?.role).toBe("TEACHER");
    expect(setting?.brandName).toBe("Lớp Toán Cô Hương");
  });
});
```

- [ ] **Step 2: Chạy test xác nhận thất bại**

Run: `npm test -- tests/db/seed.test.ts`
Expected: FAIL do chưa có `prisma/seed.ts`.

- [ ] **Step 3: Triển khai `prisma/seed.ts`, khung giao diện `/admin` & `/student`, và cập nhật `docs/STATUS.md`**

- Triển khai `seedInitialData` bằng `upsert` trong `prisma/seed.ts` và đăng ký `"prisma": { "seed": "tsx prisma/seed.ts" }` trong `package.json`.
- Trong `/admin/layout.tsx` và `/student/layout.tsx`, gọi `getCurrentSession()` + `resolveAccessRedirect(...)` để bảo vệ chặt chẽ ở tầng Server Component, dựng thanh điều hướng tiếng Việt sạch đẹp sẵn sàng cho các mục của Phase 2–6 (Khóa & Lớp, Đề & Chấm bài, Duyệt học phí, Thương hiệu & Báo cáo) kèm nút Đăng xuất.
- Cập nhật `docs/STATUS.md` đánh dấu hoàn tất Phase 1 và ghi rõ điểm bắt đầu cho Phase 2.

- [ ] **Step 4: Chạy toàn bộ test và kiểm tra build TypeScript toàn dự án**

Run: `npm test && npm run build`
Expected: Toàn bộ test suites PASS, `next build` thành công không có lỗi TypeScript.

- [ ] **Step 5: Commit hoàn tất Phase 1**

```bash
git add prisma/seed.ts "src/app/(admin)/" "src/app/(student)/" src/app/page.tsx package.json docs/STATUS.md tests/db/seed.test.ts
git commit -m "feat(shell): add idempotent teacher seed, protected admin/student layouts, and complete Phase 1"
```
