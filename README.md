# WebDayHoc — Web Dạy Học (`webdayhoc`)

Hệ thống Website **Dạy học, Chấm bài chuẩn GDPT 2018, Quản lý Học phí VietQR & Xây dựng Thương hiệu Cá nhân Giáo viên** theo kiến trúc **Multi-Tenant** tách biệt hoàn toàn giữa các không gian giáo viên trên cùng một VPS.

> **Tài liệu dành cho thành viên mới & AI Agent tham gia dự án:**
> - **Hướng dẫn Phối hợp Git, TDD & Chuẩn Chất lượng Code:** [`docs/COLLABORATOR_GUIDE.md`](./docs/COLLABORATOR_GUIDE.md)
> - Bản tóm tắt định hướng & các điểm đã chốt (PDF): [`docs/tong-quan-du-an-webdayhoc.pdf`](./docs/tong-quan-du-an-webdayhoc.pdf)
> - Đặc tả thiết kế gốc (Spec): [`docs/superpowers/specs/2026-11-29-web-cham-bai-design.md`](./docs/superpowers/specs/2026-11-29-web-cham-bai-design.md)
> - Sổ bàn giao tiến độ hiện tại: [`docs/STATUS.md`](./docs/STATUS.md)
> - Kế hoạch Kiểm thử Toàn diện 6 Tầng (E2E, Security, UI/UX/A11y & Load 500 HS): [`docs/QA_MASTER_PLAN.md`](./docs/QA_MASTER_PLAN.md)
> - Luật bất biến & quy chuẩn kỹ thuật: [`AGENTS.md`](./AGENTS.md)

---

## 1. Kiến trúc & Tech Stack

| Thành phần | Công nghệ / Lựa chọn đã chốt |
|---|---|
| **Framework** | Next.js 15 (App Router, `output: "standalone"`, `--turbopack`), React 19, TypeScript (`strict: true`) |
| **Giao diện** | Tailwind CSS v4 (`@tailwindcss/postcss`) + `lucide-react` |
| **Cơ sở dữ liệu** | PostgreSQL 16 + Prisma 6 (`@prisma/client`); Dev/Test local dùng `@electric-sql/pglite` & `@electric-sql/pglite-socket` |
| **Lưu trữ tệp** | Cloudflare R2 Private Bucket (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`), truy cập qua Presigned URL ngắn hạn |
| **Xác thực & Kiểm thử** | Zod 3, `bcryptjs`, HTTP-only session cookies, Vitest 3 (`environment: "node"`, `fileParallelism: false`) |
| **Triển khai mục tiêu** | Modular Monolith trên 1 VPS (`Docker Compose`: `Caddy` + `Next.js` + `PostgreSQL 16` + cron `pg_dump` lên R2) |

### Các nguyên tắc kiến trúc cốt lõi (Không thay đổi)
- **Multi-Tenant khép kín (`tenantId`):** Mỗi giáo viên sở hữu 1 `Tenant` độc lập (`customDomain` → `<slug>.<BASE_DOMAIN>` → `/t/[slug]`). Cùng một SĐT hoặc tài khoản Google học ở 2 cô sẽ là 2 tài khoản hoàn toàn tách biệt; cookie phiên (`wdh_session_<slug>`) và tiền tố lưu trữ R2 (`tenants/<tenantId>/...`) cách ly tuyệt đối. Cổng `/super-admin` (`SUPER_ADMIN`, `tenantId = null`) chỉ dùng để tạo/quản lý không gian giáo viên.
- **Tách `Course` (Khóa học/Khối) và `ClassGroup` (Lớp/Ca học):** Học liệu (`Term → Chapter → Lesson → Exam`) đăng 1 lần ở `Course` và dùng chung cho nhiều ca học có `joinCode`, học phí và lịch mở/đóng đề (`ClassExamOverride`) độc lập.
- **Không parse `.docx` / Không đảo đề / Không tự host video:** Đề thi dùng trực tiếp PDF/ảnh gốc để giữ nguyên công thức Toán/Lý/Hóa/Sinh; video bài giảng & chữa đề nhúng qua YouTube *Unlisted*.
- **Độ tin cậy phòng thi & chống gian lận oan:** Lưu nháp 2 tầng (`localStorage` + PostgreSQL 45s), jitter nộp bài `0–8s`, đồng hồ 2 pha (`MCQ_LOCKED_UPLOADING_ESSAY` bù giờ chụp tự luận), miễn trừ chuyển tab/blur khi mở camera chọn ảnh (tối đa 90s) và trong pha bù giờ tự luận.
- **Không dùng Redis/BullMQ, SMS OTP hay Webhook ngân hàng trả phí:** Giữ chi phí vận hành VPS tối thiểu nhưng vẫn đáp ứng quy mô ~500 học sinh/giáo viên.

---

## 2. Lộ trình Triển khai & Trạng thái hiện tại

| Phase | Nội dung chính | Trạng thái |
|---|---|---|
| **Phase 1** | Nền móng, Prisma Schema trọn gói (19 models, 9 enums), Auth SĐT + Google OAuth, giới hạn 2 thiết bị HS, R2 Presigned Storage | **Hoàn tất** (`main`) |
| **Phase 1.5** | Multi-Tenant Isolation (3 tầng resolve, `CHECK` + partial index PostgreSQL, R2 namespace) & Cổng `/super-admin` | **Hoàn tất** (`main` — 14/14 test files, 112/112 tests pass) |
| **Phase 2** | Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Mã lớp, Duyệt HS, Import Excel, Reset MK & Cây Học liệu (`Term → Chapter → Lesson`) | **Hoàn tất** (`main` — 19/19 test files, 148/148 tests pass) |
| **Phase 3** | Tạo đề nhanh từ PDF, Regex Parser đáp án, Bộ chấm điểm GDPT 2018, Khóa đáp án chéo ca, Ngưỡng đạt `ON_PASS_OR_MAX_ATTEMPTS` & Đề thi thử Freemium | **Hoàn tất** (`main` — 24/24 test files, 197/197 tests pass) |
| **Phase 4** | Phòng thi 2 khung, Đồng hồ 2 pha (bù giờ tự luận), Nút `±` Phần III, Thanh tiến độ dính đáy mobile, Miễn trừ Camera & Chấm tự luận 3 cột | **Hoàn tất** (`main` — 31/31 test files, 275/275 tests pass) |
| **Phase 5** | Học phí VietQR đa tài khoản (`FIXED` / `ROTATE_BY_CAP` ghim 72h), duyệt bill 1-click & Paywall mở khóa học liệu | **Hoàn tất** (`main` — 36/36 test files, 297/297 tests pass) |
| **Phase 5.5** | Điểm danh Lớp Offline (`ClassSession` / `AttendanceRecord`), Lịch học tuần (`scheduleText`), Gắn bài học bù, Cảnh báo vắng & Copy báo vắng Zalo | **Hoàn tất** (`main` — 39/39 test files, 314/314 tests pass) |
| **Phase 6** | Trang chủ thương hiệu (KPI, Lịch học, Bảng vàng che tên, Bảng tin ảnh lớp, QR Zalo/Map), Thi thử Freemium, Tiến bộ HS, Phiếu điểm Zalo, Excel & Docker VPS | **Hoàn tất** (`main` — 43/43 test files, 330/330 tests pass) |
| **Phase 6.5** | Phản hồi thực tế giáo viên: Nhận xét bài tự động + thủ công mọi đề, SĐT phụ huynh & Zalo cá nhân hóa, TKB Math House + `/lich-hoc` + TKB lớp, Điều chỉnh học phí lẻ, Ma trận tổng hợp làm bài & Seed 2 cô giáo | **Hoàn tất** (`main` — 47/47 test files, 344/344 tests pass) |
| **Prod Cleanup & Rebrand** | Đổi thương hiệu `WebDayHoc` (`wdh`), xóa 4 route/UI dư thừa, Rate Limit Auth/Join-Class, dọn session hết hạn & file R2 mồ côi, tối ưu `Dockerfile` (seed `.mjs` + `icon.tsx`) & Dashboard tác vụ `/admin` | **Hoàn tất** (`main` — 47/47 test files, 346/346 tests pass) |

---

## 3. Cấu trúc Thư mục

```text
├── AGENTS.md                  # Luật dự án (tự nạp ở mọi session)
├── docs/
│   ├── STATUS.md              # Sổ bàn giao trạng thái mới nhất
│   ├── tong-quan-du-an-webdayhoc.pdf   # Bản tóm tắt dự án gửi thành viên
│   └── superpowers/           # Spec thiết kế gốc & Plan chi tiết từng Phase
├── prisma/
│   ├── schema.prisma          # Lược đồ PostgreSQL toàn hệ thống
│   ├── migrations/            # Các SQL migration 0001..0005 kèm CHECK & partial indexes
│   └── seed.ts                # Seed Super Admin & Tenant/Cô giáo mặc định
├── scripts/
│   ├── dev-db.ts              # Khởi chạy PGlite PostgreSQL socket local (127.0.0.1:5433)
│   └── seed-production-tenants.ts # Bootstrap 2 tenant thực tế (Cô Mai & Cô Kim Nga) cho production
├── src/
│   ├── app/                   # Next.js App Router (pages, layouts, API routes)
│   ├── modules/               # Logic nghiệp vụ thuần (auth, tenant, storage, super-admin, courses, exams, ...)
│   └── lib/                   # Prisma singleton (db.ts) & kiểm tra env (env.ts)
└── tests/                     # Bộ kiểm thử tự động Vitest (chạy trên PGlite PostgreSQL)
```

---

## 4. Hướng dẫn Cài đặt & Chạy Local

### Yêu cầu môi trường
- Node.js `>= 20` (khuyến nghị Node 22 LTS) và `npm`
- Git

### Các bước khởi chạy nhanh (dùng PGlite local — không cần cài PostgreSQL ngoài)

1. **Clone repo & cài dependencies:**
   ```bash
   git clone https://github.com/nvhl/loptoancomai.git
   cd loptoancomai
   npm install
   ```

2. **Tạo file `.env` từ mẫu:**
   ```bash
   cp .env.example .env
   ```
   Cập nhật trong `.env`:
   - `DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5433/postgres?sslmode=disable&connection_limit=1&pgbouncer=true"`
   - `SESSION_SECRET`: chuỗi ngẫu nhiên tối thiểu **32 ký tự**.
   - `R2_*`: giữ nguyên giá trị mẫu nếu chỉ chạy local auth/DB (hoặc điền thông tin Cloudflare R2 thật nếu test upload/download).
   - *(Tùy chọn)* Điền `SUPER_ADMIN_PHONE`, `SUPER_ADMIN_PASSWORD`, `SUPER_ADMIN_NAME` nếu muốn seed tài khoản `/super-admin`.

3. **Khởi động PostgreSQL local (PGlite) ở Terminal 1:**
   ```bash
   npm run db:local
   ```
   *(Lần đầu chạy sẽ tự tạo `.pglite-data/` và tự chạy tuần tự các migration SQL trong `prisma/migrations/`.)*

4. **Generate Prisma Client, Seed dữ liệu & Chạy app ở Terminal 2:**
   ```bash
   npx prisma generate
   npx prisma db seed
   npm run dev
   ```
   - Mặc định khi không cấu hình biến `INITIAL_*`, seed sẽ tạo tenant slug `co-giao` và tài khoản giáo viên `0901000001` / mật khẩu `123456`.
   - Khi dev local không dùng subdomain, truy cập `/t/co-giao` để gắn ngữ cảnh tenant rồi vào `/login` hoặc `/admin`.

5. **Các lệnh kiểm tra chất lượng (chạy trước khi commit/PR):**
   ```bash
   npm test             # Chạy toàn bộ Vitest suite
   npx tsc --noEmit     # Kiểm tra TypeScript strict
   npm run build        # Build standalone Next.js (--turbopack)
   ```

*(Nếu muốn chạy bằng PostgreSQL 16 thật qua Docker: `docker compose up -d db` và trỏ `DATABASE_URL` về cổng `5432` trong `.env.example`.)*

---

## 5. Quy tắc Phối hợp khi Làm chung

> Xem hướng dẫn đầy đủ cho Collaborator & AI Agent tại [`docs/COLLABORATOR_GUIDE.md`](./docs/COLLABORATOR_GUIDE.md).

- **Phân nhánh & PR:** Luôn tạo nhánh mới từ `main` cho từng tính năng/phase; **không push trực tiếp lên `main`** — chỉ mở PR sau khi pass 100% `npm test`, `npx tsc --noEmit` và `npm run build`.
- **Không sửa đè tài liệu gốc:** Giữ nguyên `cau-hoi-khao-sat-co-giao.html` và `docs/superpowers/*` (trừ khi thống nhất cập nhật đặc tả/plan mới).
- **Bảo mật:** Tuyệt đối không commit file `.env`, khóa R2 thật, hay thư mục dữ liệu local (`.pglite-data/`, `.worktrees/`).
- **Chất lượng UI & Code:** Tuân thủ Rule #9 và Rule #10 trong [`AGENTS.md`](./AGENTS.md) cùng checklist trong [`docs/COLLABORATOR_GUIDE.md`](./docs/COLLABORATOR_GUIDE.md).
