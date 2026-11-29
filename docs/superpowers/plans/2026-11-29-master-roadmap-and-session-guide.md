# Lộ trình Tổng thể 6 Giai đoạn & Cẩm nang Quản lý Đa Session (Context Optimization Guide)

- **Dự án:** Hệ thống Website Dạy học, Chấm bài & Thương hiệu Cá nhân Giáo viên (`WebChamBai`)
- **Tài liệu Thiết kế gốc (Spec):** `docs/superpowers/specs/2026-11-29-web-cham-bai-design.md`
- **Mục tiêu tiến độ:** Hoàn thành trọn gói trước đầu Học kỳ 2 (Tháng 01/2027 — ~5 tuần)

---

## 1. Chiến lược Chống tràn Context Window & Phát triển Ổn định Dài hạn

Khi xây dựng một hệ thống Full-stack lớn qua nhiều tuần, sai lầm phổ biến nhất là nhồi toàn bộ quá trình thảo luận, viết code và sửa lỗi vào một cuộc trò chuyện kéo dài hàng trăm lượt — làm giảm độ chính xác của AI và tốn token đọc lại lịch sử cũ.

Dự án này áp dụng kiến trúc **"Trí nhớ nằm trong Kho mã nguồn, không nằm trong Lịch sử Chat" (Externalized Repo Memory)** gồm 3 tầng:

| Tầng trí nhớ | Đường dẫn file | Độ dài mục tiêu | Vai trò trong mỗi Session mới |
|---|---|---|---|
| **1. Luật bất biến** | `AGENTS.md` (gốc dự án) | `< 120 dòng` | Antigravity **tự động nạp** vào đầu mọi cuộc trò chuyện. Chứa Tech Stack, lệnh chạy test/DB, các quy tắc bảo mật/nghiệp vụ cốt lõi không bao giờ được phá vỡ. |
| **2. Sổ bàn giao ca** | `docs/STATUS.md` | `< 80 dòng` | Cập nhật vào cuối mỗi session. Ghi rõ Phase/Task nào đã `[x]`, biến môi trường/hàm dùng chung mới thêm, và việc đầu tiên của session kế tiếp. |
| **3. Đặc tả & Kế hoạch từng Phase** | `docs/superpowers/specs/...` & `docs/superpowers/plans/phase-X-...md` | Đọc theo nhu cầu | Mỗi session chỉ đọc đúng file Plan của Phase đang làm, **không đọc lại Plan của các Phase đã đóng**. |

---

## 2. Quy hoạch các Phase Độc lập (Mỗi Phase = 1 Phần mềm chạy được & Kiểm thử được)

Toàn bộ yêu cầu trong Design Spec được chia thành **các Phase tuần tự** (Phase 1, 1.5, 2, 3, 4, 5, 5.5, 6 — khoảng **8–11 Session chat** tổng cộng). Phần lớn lược đồ cơ sở dữ liệu (`prisma/schema.prisma`) được thiết kế từ **Phase 1**, và các bổ sung về sau (như `passScore`, `ClassSession`/`AttendanceRecord`, hay các trường trang chủ mới) được thêm gọn qua các migration SQL tăng dần (`0002+`).

| Phase | Tên phân hệ | Mục Spec được giải quyết | Số Session dự kiến | Sản phẩm bàn giao kiểm thử được cuối Phase |
|---|---|---|---|---|
| **Phase 1** | **Foundation, Core DB Schema, Auth & R2 Storage** | Mục `5.1` (Role, SĐT+Pass, Google OAuth, giới hạn 2 thiết bị), Hạ tầng R2 & Khung Admin/Student | **1 Session** *(Đã hoàn tất)* | Đăng ký/Đăng nhập SĐT & Google chạy mượt; đăng nhập thiết bị thứ 3 tự thu hồi phiên cũ nhất; ký Presigned URL lên R2 thành công; Pass toàn bộ test nền tảng. |
| **Phase 1.5** | **Multi-Tenant Isolation & Super Admin (`/super-admin`)** | Mục `5.0` (Tách không gian độc lập cho nhiều giáo viên trên 1 VPS: Custom Domain/Subdomain/`/t/[slug]`, `tenantId` trên User/Auth/R2, `SUPER_ADMIN`) | **1 Session** *(Đã hoàn tất)* | 2+ cô giáo dùng chung 1 VPS nhưng tách biệt 100% thương hiệu, học sinh (cùng SĐT/Google dùng độc lập), phiên đăng nhập và tệp R2; cổng `/super-admin` tạo & quản lý giáo viên mới trong 10 giây. |
| **Phase 2** | **Khóa học (`Course`), Lớp/Ca (`ClassGroup`), Học sinh & Cây Học liệu** | Mục `5.1` (Mã lớp, Duyệt HS, Import Excel, Reset MK), Mục `5.2` (`Course`/`ClassGroup`), Mục `5.4` (`Term → Chapter → Lesson`, PDF lý thuyết, Video YouTube) — *toàn bộ truy vấn khóa theo `tenantId`* | **1–2 Sessions** *(Đã hoàn tất)* | Cô tạo Khóa học + nhiều Ca học, Import 500 HS từ file Excel trong vài giây, đăng bài học có PDF xem trực tiếp & Video YouTube ẩn. |
| **Phase 3** | **Tạo Đề nhanh, Regex Đáp án & Bộ Chấm điểm GDPT 2018** | Mục `5.5` (Úp PDF đề/lời giải, Regex dán nhanh đáp án 3 phần, Chấm Phần I/II lũy tiến/III chuẩn hóa số, Lịch mở/đóng theo ca, Khóa đáp án chéo `AFTER_ALL_GROUPS_CLOSE`, Ngưỡng đạt `ON_PASS_OR_MAX_ATTEMPTS` & cấu hình Đề thi thử Freemium) — *khóa theo `tenantId`* | **1 Session** | Cô tải file PDF đề và dán chuỗi đáp án tạo xong đề chuẩn mới trong < 2 phút; bộ chấm điểm & khóa lời giải đạt 100% unit test. |
| **Phase 4** | **Phòng thi 2 khung, Đồng hồ 2 pha (Bù giờ Tự luận), Chống gian lận & Chấm Tự luận** | Mục `5.5` (Phần IV ảnh WebP + Cô chấm tự luận 3 cột), Mục `5.6` (Split-screen PC/Mobile, thanh tiến độ dính đáy mobile, nút `±` đổi dấu Phần III, lưu nháp 2 tầng, khóa trắc nghiệm `00:00` + bù giờ `+5p` chụp tự luận, miễn trừ Camera khi đếm chuyển tab, tự chốt bài mồ côi, khóa lời giải theo ngưỡng đạt / Freemium) — *khóa theo `tenantId`* | **2 Sessions** *(4A: Phòng thi & 2 pha nộp bài; 4B: Upload ảnh & Chấm tự luận)* | 500 học sinh thi đồng loạt an toàn (mất mạng không mất bài, chụp ảnh vở không bị phạt oan); cô phóng to/xoay ảnh chấm điểm & phê bài tự luận. |
| **Phase 5** | **Học phí Bán tự động Đa tài khoản (VietQR) & Khóa/Mở Học liệu** | Mục `5.4` (`BankAccount`, thu trọn gói `ONE_TIME` & theo tháng `MONTHLY`, xoay vòng hạn mức `ROTATE_BY_CAP` ghim 72h, sinh VietQR EMVCo, gửi ảnh bill, duyệt 1-click/hàng loạt, quy tắc khóa bài & HS vào giữa kỳ) — *khóa theo `tenantId`* | **1 Session** | Tự động điều phối nhiều STK ngân hàng sinh mã VietQR chuẩn số tiền/nội dung; cô duyệt bill 1-click; tự động khóa/mở bài học đúng quy tắc. |
| **Phase 5.5** | **Điểm danh Lớp Offline, Lịch học Tuần & Quản lý Chuyên cần** | Mục `5.2` (`ClassGroup.scheduleText`) & Mục `5.7` (`ClassSession`, `AttendanceRecord`: Có mặt/Vắng/Có phép/Muộn/Học bù, điểm danh nhanh 1 chạm, gắn `Lesson` xem bù, cảnh báo vắng liên tiếp ≥ 2 buổi, Copy báo vắng Zalo 1-click, chuyên cần theo tháng) — *khóa theo `tenantId`* | **1 Session** | Cô mở điểm danh & chạm hoàn tất cho cả ca học trong 30 giây, copy danh sách báo vắng gửi Zalo ngay; HS vắng thấy link bài học cần xem bù. |
| **Phase 6** | **Thương hiệu Cô giáo, Đề thi thử Freemium, Tiến bộ HS, Phiếu điểm Zalo, Excel & Docker VPS** | Mục `5.3` (Trang chủ: KPI nổi bật, Lịch học tuần, Bảng vàng che tên, Bảng tin ảnh lớp, Tài liệu miễn phí, QR Zalo + Google Map, Kho đề thi thử Freemium thu Leads), Mục `5.7` (Biểu đồ tiến bộ & chuyên cần HS, Thống kê câu sai, Nhắc Zalo, Xuất Excel kèm chuyên cần, Ảnh phiếu điểm Zalo), Mục `5.8` (`Docker Compose + Caddy + Cron Backup R2`) — *khóa theo `tenantId`* | **2 Sessions** *(6A: Trang chủ Thương hiệu, Bảng tin & Thi thử Freemium; 6B: Tiến bộ HS, Báo cáo Excel/Zalo & VPS)* | Hoàn chỉnh giao diện thương hiệu riêng từng cô, biểu đồ tiến bộ HS, xuất Excel & ảnh phiếu điểm nét căng, đóng gói Docker + SSL + Backup tự động sẵn sàng chạy trên VPS. |

---

## 3. Cấu trúc Thư mục Chuẩn của Dự án (Khóa cứng cho mọi Session)

Tất cả các session tuân thủ cấu trúc **chia theo miền nghiệp vụ (`src/modules/*`)** thay vì gom chung một thư mục khổng lồ, giúp mỗi tệp tin luôn nhỏ gọn (`< 250 dòng`), dễ đọc trọn vẹn trong context:

```text
e:\!Jobs\WebChamBai\
├── AGENTS.md                          # Luật dự án (Antigravity tự nạp đầu mỗi session)
├── docs/
│   ├── STATUS.md                      # Sổ bàn giao trạng thái giữa các session
│   └── superpowers/
│       ├── specs/                     # Bản Thiết kế hệ thống gốc
│       └── plans/                     # Roadmap này + các file Plan từng Phase
├── prisma/
│   ├── schema.prisma                  # Lược đồ PostgreSQL toàn hệ thống
│   └── seed.ts                        # Khởi tạo tài khoản Cô giáo & cấu hình mặc định
├── src/
│   ├── app/                           # Next.js App Router (chỉ chứa routing, page/layout mỏng & API routes)
│   │   ├── (public)/                  # Trang chủ thương hiệu, Bảng vàng, Kho đề thi thử
│   │   ├── (auth)/                    # Đăng nhập, Đăng ký, Hoàn tất SĐT, Đổi mật khẩu bắt buộc
│   │   ├── (student)/student/         # Khu vực học tập, Phòng thi, Đóng học phí, Lịch sử điểm
│   │   ├── (admin)/admin/             # Khu vực quản trị của Cô giáo
│   │   └── api/                       # Route Handlers (Auth, Presigned R2, Exam Sync/Submit...)
│   ├── modules/                       # Toàn bộ nghiệp vụ cốt lõi (dễ viết Unit/Integration Test độc lập)
│   │   ├── auth/                      # Chuẩn hóa SĐT, mật khẩu, OAuth, giới hạn 2 phiên thiết bị
│   │   ├── storage/                   # Cloudflare R2 Presigned PUT/GET & kiểm tra MIME/dung lượng
│   │   ├── courses/                   # Khóa học, Lớp/Ca, Mã lớp, Import Excel, Cây Kỳ-Chương-Bài
│   │   ├── exams/                     # Tạo đề, Regex parser đáp án, Bộ chấm GDPT 2018, Máy trạng thái 2 pha
│   │   ├── tuition/                   # Đa tài khoản ngân hàng, xoay vòng hạn mức, VietQR EMVCo, Paywall guard
│   │   ├── attendance/                # Điểm danh lớp offline, lịch buổi học, chuyên cần & nhắc vắng Zalo
│   │   ├── reports/                   # Xuất Excel (điểm + chuyên cần), lọc HS chưa nộp, thống kê sai, Phiếu điểm & Tiến bộ
│   │   └── branding/                  # Cấu hình thương hiệu, Lịch học tuần, Bảng vàng che tên, Bảng tin & Leads thi thử
│   ├── components/ui/                 # Thành phần giao diện dùng chung (shadcn/ui)
│   └── lib/                           # Prisma singleton (`db.ts`), biến môi trường (`env.ts`), tiện ích nhỏ
├── tests/                             # Kiểm thử tự động (Vitest) phản chiếu theo `modules/`
├── docker/                            # Cấu hình Caddyfile & script backup pg_dump lên R2
└── docker-compose.yml                 # Môi trường PostgreSQL dev & cấu hình chạy VPS production
```

---

## 4. Hướng dẫn Thực hành Chia & Chuyển Session Hàng ngày cho Bạn

### 4.1. Khi nào nên mở Session mới?
1. **Ngay bây giờ (Sau khi duyệt Plan Phase 1):** Session hiện tại đã hoàn thành xuất sắc vai trò *Tư vấn + Khảo sát + Chốt Spec + Lập Kế hoạch*. Bạn nên **mở một Session mới tinh** để bắt đầu thực thi code Phase 1 với 100% bộ nhớ trống.
2. **Mỗi khi xong trọn vẹn 1 Phase** (hoặc nửa Phase lớn như `Phase 4A` và `Phase 4B`).
3. **Khi phát sinh một việc phụ tách biệt** (ví dụ: muốn sửa lại giao diện phiếu báo giá gửi cô, hoặc tinh chỉnh riêng màu sắc trang chủ).

### 4.2. Khi nào dùng `/compact` ngay trong Session đang mở?
- Khi bạn đang đi được 2/3 chặng đường của một Phase (khoảng 25–30 lượt tin nhắn, vừa chạy nhiều lệnh test/log dài) và chỉ còn 1–2 task cuối của Phase đó: hãy gõ **`/compact`** vào ô chat để Antigravity tóm tắt gọn ngữ cảnh cũ rồi làm nốt Phase đó cho trọn vẹn trước khi đóng session.

### 4.3. Chọn Chế độ Thực thi nào để giữ Context sạch nhất?
- Khi bắt đầu chạy một file Plan, ưu tiên chọn **Subagent-driven (`subagent-driven-development`)**:
  - Cuộc trò chuyện chính của bạn chỉ đóng vai **Điều phối viên**, hầu như không bị rác log/code làm đầy bộ nhớ.
  - Từng Task trong Plan sẽ do một **Subagent mới tinh** nhận việc → viết test → viết code → chạy pass → commit → gửi báo cáo ngắn về cho Điều phối viên kiểm tra.

### 4.4. Mẫu câu lệnh Copy-Paste mở đầu & kết thúc mỗi Session

- **Mẫu 1 — Mở Session mới để CODE Phase 1 (dùng ngay ở Session tiếp theo):**
  > `Đọc docs/superpowers/plans/2026-11-29-phase-1-foundation-and-auth.md và docs/superpowers/specs/2026-11-29-web-cham-bai-design.md. Hãy dùng skill subagent-driven-development để thực thi lần lượt từng Task của Phase 1.`

- **Mẫu 2 — Mở Session mới để LẬP KẾ HOẠCH & CODE các Phase tiếp theo (Phase 2 → 6):**
  > `Đọc AGENTS.md, docs/STATUS.md, docs/superpowers/plans/2026-11-29-master-roadmap-and-session-guide.md và mục tương ứng trong docs/superpowers/specs/2026-11-29-web-cham-bai-design.md. Hãy dùng skill writing-plans để lập kế hoạch chi tiết cho Phase [X] khớp với codebase hiện tại.`

- **Mẫu 3 — Câu chốt trước khi đóng bất kỳ Session code nào:**
  > `Hãy chạy lại toàn bộ test để đảm bảo xanh 100%, cập nhật tiến độ vào docs/STATUS.md và git commit gọn gàng để mình đóng session nhé.`
