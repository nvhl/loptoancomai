# Hướng dẫn Phối hợp & Chuẩn Chất lượng Code cho Collaborator & AI Agent (`WebChamBai`)

Tài liệu này giúp **thành viên mới (Collaborator)** và **AI Coding Agent** (Antigravity, Claude Code, Codex, Cursor, OpenCode, v.v.) nắm đúng quy trình Git, chuẩn kiến trúc, nguyên tắc bảo mật Multi-Tenant và cổng kiểm định chất lượng trước khi mở Pull Request (PR).

---

## 1. Tài liệu Bắt buộc Đọc trước khi Code

Mọi session AI Agent khi nhận việc **bắt buộc** đọc theo thứ tự:
1. [`AGENTS.md`](../AGENTS.md) — Tech stack, lệnh chạy local và 10 luật bất biến.
2. `docs/COLLABORATOR_GUIDE.md` *(file này)* — Quy trình Git, PR và chuẩn chất lượng code.
3. [`docs/STATUS.md`](./STATUS.md) — Trạng thái mới nhất, các module/hàm dùng chung đã có để tái sử dụng.
4. [`docs/superpowers/specs/2026-11-29-web-cham-bai-design.md`](./superpowers/specs/2026-11-29-web-cham-bai-design.md) — Đặc tả nghiệp vụ gốc (chỉ đọc các mục liên quan tới Phase đang làm).
5. File Plan của Phase được giao (ví dụ Phase 5: [`2026-11-30-phase-5-tuition-vietqr-and-paywall.md`](./superpowers/plans/2026-11-30-phase-5-tuition-vietqr-and-paywall.md)).

---

## 2. Quy trình Git & Phối hợp giữa 2 người trên GitHub

1. **Luôn đồng bộ từ `main` trước khi bắt đầu:**
   ```bash
   git checkout main
   git pull origin main
   npm install
   npx prisma generate
   ```
2. **Tạo nhánh riêng theo tính năng/phase — KHÔNG push thẳng lên `main`:**
   ```bash
   git checkout -b feat/phase-5-tuition-vietqr
   ```
   *(Có thể dùng `git worktree` nếu cần chạy song song nhiều nhánh.)*
3. **Commit theo từng Task hoàn chỉnh trong Plan:**
   - Thực hiện tuần tự từng Task (TDD: viết test đỏ → code pass → refactor sạch → commit).
   - Đặt commit message rõ ràng theo Conventional Commits: `feat(tuition): ...`, `fix(tuition): ...`, `test(tuition): ...`.
4. **Phạm vi file được chạm & phạm vi cấm đụng:**
   - Chỉ sửa/thêm các file thuộc Phase mình phụ trách.
   - **Không** sửa đè `cau-hoi-khao-sat-co-giao.html`, **không** sửa lại các file Plan của Phase đã đóng, **không** thay đổi `prisma/schema.prisma` khi Plan không yêu cầu.
   - **Không** commit `.env`, `.pglite-data/`, `.worktrees/`, `.next/`, `node_modules/`.
5. **Mở Pull Request (PR) về `main`:**
   - Sau lần chỉnh sửa cuối cùng, bắt buộc chạy đủ 3 lệnh kiểm định (`npm test`, `npx tsc --noEmit`, `npm run build`) đều **xanh 100%**.
   - Cập nhật [`docs/STATUS.md`](./STATUS.md) (đánh dấu Phase xong, ghi số lượng test files/tests pass thực tế, các key module exports vừa tạo và prompt cho Phase kế tiếp).
   - Push nhánh feature lên `origin` và tạo Pull Request về `main` để hai bên review trước khi merge.

---

## 3. Tiêu chuẩn Chất lượng Code & Bảo mật (Bắt buộc)

### 3.1. Kiến trúc Module hóa (`src/modules/*` vs `src/app/*`)
- **Nghiệp vụ thuần nằm trong `src/modules/<domain>/`:** Mọi hàm nghiệp vụ nhận `(db: PrismaClient, input)` để kiểm thử trực tiếp với PostgreSQL qua Vitest mà không phụ thuộc HTTP request.
- **Tách file gọn theo trách nhiệm:** Chia file theo miền nhỏ rõ ràng (ví dụ: `errors.ts`, `vietqr.ts`, `bank-routing.ts`, `paywall.ts`, `service.ts`), tránh nhồi nhét toàn bộ vào một file khổng lồ.
- **App Router (`src/app/api/**`) mỏng:** Route handler chỉ làm 4 việc: xác thực (`requireTeacherApiSession` hoặc `requireTenantApiSession`), validate body bằng Zod (`parseRequiredJson` / `parseOptionalJson`), gọi service trong `src/modules/*`, và trả `NextResponse` qua helper map lỗi (`*ErrorResponse`).
- **Tái sử dụng helper sẵn có:** Luôn kiểm tra [`docs/STATUS.md`](./STATUS.md) trước khi viết mới (VD: `requireTeacherApiSession`, `requireTenantApiSession`, `createPresignedDownloadUrlForTenant`, `compressEssayImageToWebP`, `parseRequiredJson`, `extractYoutubeVideoId`).

### 3.2. TypeScript Strict & Xử lý Lỗi
- Tuân thủ `"strict": true`: **cấm dùng `any`**, cấm `@ts-ignore` / `@ts-expect-error`, không ép kiểu `as any` để vượt qua lỗi type.
- Kiểm tra đầu vào bằng Zod ở biên API/service; chuẩn hóa và trả lỗi tiếng Việt rõ ràng qua custom error class (`400`, `401`, `403`, `404`, `409`, tránh văng `500` khi người dùng nhập sai).
- Khối xử lý song song hoặc tạo bản ghi trùng khóa (`P2002`) phải map sang mã lỗi nghiệp vụ `409` rõ ràng.

### 3.3. Multi-Tenant Isolation & Bảo mật R2 (Cực kỳ quan trọng)
- **Mọi query đều phải lọc `tenantId`:** Khi dùng `findFirst`, `findMany`, `updateMany`, `deleteMany`, hoặc nối bảng (`course`, `classGroup`, `enrollment`, `exam`, `bankAccount`, `tuitionInvoice`), luôn khóa chặt `tenantId` từ `session`/`tenant` đã xác thực — tuyệt đối không tin `tenantId` do client gửi lên.
- **Phân quyền vai trò chặt chẽ:**
  - Mọi route `/api/admin/**` bắt buộc dùng `requireTeacherApiSession(request)` (chỉ `TEACHER`).
  - Mọi route `/api/student/**` bắt buộc kiểm tra `session.user.role === UserRole.STUDENT` và kiểm tra quyền sở hữu đối tượng (`userId === session.user.id`).
- **Bảo mật R2:** Mọi `r2Key` lưu vào DB phải kiểm tra đúng tiền tố `tenants/${tenantId}/<prefix>/` (VD ảnh bill học phí dùng `TUITION_RECEIPT` → `tenants/${tenantId}/receipts/...`), không chứa `..`/`\`/`\0`, và chỉ cấp Presigned GET URL qua `createPresignedDownloadUrlForTenant(tenantId, key)`.

### 3.4. An toàn Đồng thời (Concurrency & PostgreSQL Transactions)
- Các nghiệp vụ thay đổi nhiều bảng hoặc có điều kiện kiểm tra trước khi ghi (như xoay vòng hạn mức `ROTATE_BY_CAP`, duyệt hàng loạt, cập nhật trạng thái có điều kiện) bắt buộc chạy trong `db.$transaction(...)`.
- Khi nhiều học sinh có thể thao tác cùng lúc (VD: 500 học sinh cùng mở QR để ghim tài khoản ngân hàng), dùng `pg_advisory_xact_lock` theo `tenantId` hoặc `updateMany` kèm điều kiện trạng thái để tránh race condition.

### 3.5. Chuẩn Giao diện UI (`Rule #9` trong `AGENTS.md`)
- Nếu môi trường của bạn có các skill UI (`impeccable`, `ui-ux-pro-max`, `design-taste-frontend`/`frontend-design`), **bắt buộc đọc và áp dụng** trước khi làm UI trong `src/app/**`.
- Nếu dùng Agent không có sẵn các skill trên, **bắt buộc bám sát hệ thiết kế hiện hữu của dự án**:
  - **Bảng màu học thuật ấm:** Nền trang `#F8F7F4`, bề mặt phụ/sidebar `#F2F0EA`, thẻ trắng `#FFFFFF`, viền mảnh `#E4E3DD`, chữ chính `#18181B`, chữ phụ `#52525B`, màu nhấn `#1D4ED8` (hover `#1E40AF`), trạng thái thành công `#047857`/`#ECFDF5`, cảnh báo `#B45309`/`#FFFBEB`, lỗi `#B91C1C`/`#FEF2F2`.
  - **Typography & Số liệu:** Dùng class `tabular-nums` (và `font-mono` cho mã/tiền/STK khi phù hợp) để cột số tiền VND và bảng biểu thẳng hàng.
  - **Responsive Mobile-first:** Toàn bộ nút bấm/link tương tác có chiều cao tối thiểu `min-h-[44px]` trên di động (giảm xuống `sm:min-h-[36px]` trên desktop nếu cần gọn), không tràn ngang trên màn hình `375px`.
  - **An toàn trạng thái UI:** Khóa nút khi đang gửi (`disabled={submitting}`) chống double-submit; dùng `AbortController` + request sequence ref khi lọc/fetch bất đồng bộ để tránh dữ liệu cũ ghi đè dữ liệu mới; mọi câu chữ giao diện tiếng Việt tự nhiên, có dấu chuẩn xác.

---

## 4. Quy trình Kiểm thử (TDD) & Cổng Kiểm định Bắt buộc trước PR

1. **Test chạy trên PostgreSQL thật (PGlite):** Vitest suite sử dụng `tests/setup/global-db.ts` khởi chạy PGlite PostgreSQL tự động. Tuyệt đối không mock `PrismaClient` để qua mặt logic DB.
2. **Phủ toàn bộ mục `Review Focus` trong Plan:** Mỗi bài test nghiệp vụ và API route phải kiểm thử cả:
   - Trường hợp thành công chuẩn (happy path).
   - **Cross-tenant IDOR (`403`/`404`):** User/Teacher Tenant B thử đọc/sửa/xóa dữ liệu hoặc key R2 của Tenant A.
   - **Sai vai trò (`403`):** Học sinh gọi API của Giáo viên; Giáo viên gọi API chỉ dành cho Học sinh; Học sinh A thao tác lên hóa đơn/bài làm của Học sinh B.
   - **Các ca biên nghiệp vụ (edge cases)** ghi trong `Review Focus` của Plan (VD: concurrency `Promise.all` trong `ROTATE_BY_CAP`, mốc ghim `72h`, kỳ đầu `NO graceDays` vs kỳ 2 `graceDays`, `isFreePreview`, `manualAccessUntil`).
3. **3 lệnh bắt buộc chạy sau lần sửa code cuối cùng (phải pass 100% mới được mở PR):**
   ```bash
   npm test             # Toàn bộ file test cũ + mới đều PASS
   npx tsc --noEmit     # 0 errors
   npm run build        # next build --turbopack thoát mã 0
   ```
   *(Lưu ý trên Windows: dự án dùng `--turbopack` trong `npm run dev` và `npm run build` để tránh lỗi đường dẫn chứa `!` hoặc ký tự đặc biệt.)*

---

## 5. Hướng dẫn Chạy Local cho Thành viên Mới

```bash
cp .env.example .env
# Sửa .env: đặt SESSION_SECRET (>= 32 ký tự) và DATABASE_URL trỏ PGlite local:
# DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5433/postgres?sslmode=disable&connection_limit=1&pgbouncer=true"

# Terminal 1: bật PostgreSQL local (PGlite)
npm run db:local

# Terminal 2: generate client, seed dữ liệu mẫu & chạy dev server
npx prisma generate
npx prisma db seed
npm run dev
```
- Tenant mặc định sau seed: `/t/co-giao` · SĐT Cô giáo: `0901000001` · Mật khẩu: `123456`.

---

## 6. Prompt Mẫu gửi cho AI Agent của Bạn để Thực thi Phase 5

Hãy mở một **session chat mới** trong repo đã checkout nhánh mới từ `main` (`feat/phase-5-tuition-vietqr`) và dán prompt sau cho Agent của bạn:

```text
Hãy đọc kỹ các tài liệu sau trước khi viết bất kỳ dòng code nào:
1. AGENTS.md
2. docs/COLLABORATOR_GUIDE.md
3. docs/STATUS.md
4. docs/superpowers/plans/2026-11-30-phase-5-tuition-vietqr-and-paywall.md
5. Mục 5.0, 5.2, 5.4 trong docs/superpowers/specs/2026-11-29-web-cham-bai-design.md

Nhiệm vụ của bạn là thực thi lần lượt từng Task (Task 1 → Task 6) của Phase 5 trên nhánh feature hiện tại (tuyệt đối không commit lên main). Tuân thủ nghiêm ngặt quy trình TDD (viết test fail trước → triển khai tối thiểu → chạy pass → review các ca biên trong mục Review Focus → commit từng task), khóa chặt mọi truy vấn & R2 key (tenants/<tenantId>/receipts/...) theo tenantId, giữ TypeScript strict (0 any), và áp dụng Rule #9 cùng hệ thiết kế trong docs/COLLABORATOR_GUIDE.md cho toàn bộ UI mới.

Sau khi hoàn thành Task 6, hãy chạy lại toàn bộ `npm test`, `npx tsc --noEmit`, `npm run build` đều phải xanh 100%, cập nhật `docs/STATUS.md` (ghi kết quả kiểm thử thực tế, key exports và prompt chuyển sang Phase 5.5), rồi báo cáo rõ ràng để tôi review và tạo Pull Request về `main`.
```
