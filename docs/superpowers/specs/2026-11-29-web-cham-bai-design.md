# Thiết kế Hệ thống Website Dạy học, Chấm bài & Thương hiệu Cá nhân Giáo viên

- **Ngày lập:** 29/11/2026
- **Quy mô công việc (Size):** Dự án phần mềm trọn gói (Full-stack Web Application)
- **Mục tiêu bàn giao:** Đưa vào giảng dạy chính thức đầu Học kỳ 2 (Tháng 01/2027) cho ~500 học sinh

---

## 1. Bối cảnh, Mục đích & Lý do xây dựng (Intent & Why)

Cô giáo dạy khối Tự nhiên (khoảng 500 học sinh, chia thành nhiều lớp/ca học) cần một nền tảng riêng thay thế cách giao bài rời rạc trên Azota, đồng thời có nhu cầu **chia sẻ nền tảng cho thêm 1 giáo viên nữa cùng sử dụng nhưng tách biệt hoàn toàn học sinh, học liệu và thương hiệu**. Bốn động lực cốt lõi của dự án:

1. **Đa không gian giáo viên tách biệt hoàn toàn (Multi-Tenant Isolation):** Mỗi giáo viên sở hữu một không gian thương hiệu độc lập (`Tenant`: tên miền/subdomain/đường dẫn riêng, logo, trang chủ, danh sách học sinh, khóa học, đề thi, tài khoản ngân hàng và tệp R2 riêng). Cùng một số điện thoại học sinh nếu học cả 2 cô sẽ có 2 tài khoản độc lập ở 2 không gian, đảm bảo cô A quản lý/reset mật khẩu/chấm bài không bao giờ nhìn thấy hay ảnh hưởng dữ liệu của cô B. Kèm cổng **`SUPER_ADMIN`** để người phát triển tạo/cấp quyền không gian giáo viên mới trên cùng 1 VPS.
2. **Tổ chức chương trình học bài bản dài hạn:** Trong mỗi không gian giáo viên, học liệu được sắp xếp xuyên suốt theo cấu trúc **Khóa học/Khối → Học kỳ → Chương → Bài học** (dùng chung cho nhiều ca học cùng khối mà không phải tải lại nhiều lần), mỗi bài có đủ lý thuyết, video giảng/chữa bài, đề luyện tập/kiểm tra và lời giải chi tiết.
3. **Đóng kín học liệu & quản lý sát sao học sinh:** Kho đề, video và lời giải là tài sản chất xám riêng của từng cô; chỉ học sinh được cô duyệt vào lớp và hoàn tất nghĩa vụ học phí mới truy cập được, chống chia sẻ tài khoản tràn lan và giúp cô lọc nhanh học sinh chưa làm bài.
4. **Xây dựng thương hiệu cá nhân cho từng giáo viên:** Vận hành trên tên miền hoặc subdomain riêng, giao diện mang dấu ấn của từng cô, có trang giới thiệu tuyển sinh, bảng vàng vinh danh, kho đề thi thử miễn phí để thu hút học sinh mới và phiếu báo điểm thương hiệu gửi phụ huynh qua Zalo.

---

## 2. Mục tiêu, Phi mục tiêu & Điều tối kỵ (Goals, Non-Goals & Anti-Goals)

### 2.1. Mục tiêu (Goals)
- Giúp cô tạo đề trong dưới 2 phút bằng cách úp file đề gốc (**PDF/Ảnh**) giữ nguyên 100% công thức Toán/Lý/Hóa/Sinh, dán nhanh bảng đáp án bằng chữ và phân phối cho nhiều ca học cùng khối chỉ với 1 lần tải lên.
- Máy chấm chính xác chuẩn thi mới (GDPT 2018): **Phần I** (ABCD), **Phần II** (Đúng/Sai 4 ý tính điểm lũy tiến), **Phần III** (Trả lời ngắn chuẩn hóa số), kết hợp nộp & chấm ảnh **Phần IV** (Tự luận, có cửa sổ bù giờ chụp ảnh vở sau khi khóa phần trắc nghiệm).
- Đảm bảo 300–500 học sinh vào thi cùng khung giờ không bị nghẽn mạng hay mất bài làm khi rớt mạng/tắt máy.
- Vận hành trọn bộ tính năng Thương hiệu, Quản lý lớp/ca, Báo cáo Excel/Zalo và Thu học phí bán tự động đa tài khoản ngân hàng (VietQR động) ngay từ Đợt 1 với chi phí máy chủ chỉ ~200.000–300.000đ/tháng.

### 2.2. Phi mục tiêu — Chủ động không làm ở phiên bản này (Non-Goals)
- **Không bóc tách câu hỏi rời từ file Word (`.docx`) hay trộn đảo câu/đáp án:** Tránh rủi ro vỡ công thức MathType/hình vẽ và giữ tốc độ úp đề nhanh nhất cho cô.
- **Không làm công cụ vẽ bút đỏ/canvas đè lên ảnh bài tự luận ở Đợt 1:** Cô xem ảnh phóng to/xoay chiều, nhập điểm từng câu tự luận và gõ lời phê bằng chữ.
- **Không dùng SMS OTP hay cổng thanh toán trung gian thu phí:** Không phụ thuộc giấy phép doanh nghiệp hay bên thứ ba đọc biến động ngân hàng (như SePay/Casso) ở giai đoạn đầu, nhưng thiết kế mã giao dịch tương thích sẵn nếu sau này muốn nối Webhook.
- **Không tự lưu trữ file video bài giảng trên máy chủ:** Toàn bộ video nhúng qua YouTube (chế độ *Không công khai / Unlisted*) để tối ưu băng thông bằng 0đ.

### 2.3. Điều tối kỵ — Nếu xảy ra coi như thất bại (Anti-Goals)
- **Rò rỉ hoặc lẫn lộn dữ liệu giữa 2 giáo viên (Cross-Tenant Leak):** Cô A tuyệt đối không thể nhìn thấy, tải đề R2, đăng nhập nhầm phiên hay sửa mật khẩu học sinh của Cô B; cùng một SĐT học sinh học cả 2 cô phải hoạt động độc lập ở 2 không gian.
- **Mất bài làm của học sinh lúc hết giờ hoặc không kịp tải ảnh tự luận phút cuối:** Bài trắc nghiệm phải được lưu nháp chống rớt mạng và phần tự luận phải có cửa sổ bù giờ chụp ảnh riêng sau khi khóa trắc nghiệm.
- **Báo gian lận oan khi học sinh chụp ảnh nộp bài tự luận:** Mở Camera trên điện thoại làm trình duyệt ẩn đi; hệ thống tuyệt đối không được tính nhầm thao tác hợp lệ này thành vi phạm chuyển tab.
- **Lộ đáp án/lời giải chéo giữa các ca học hoặc khi chưa hết giờ:** Đáp án đúng và đường dẫn file PDF lời giải phải khóa ở tầng máy chủ (Signed URL) cho tới khi ca học (hoặc tất cả các ca thi lệch ngày) hoàn tất thời gian làm bài + bù giờ nộp ảnh.
- **Bắt cô úp lặp lại một bài giảng/đề thi cho nhiều ca cùng khối:** Một chương trình khung của Khối phải gắn được cho nhiều Lớp/Ca học với lịch mở đề độc lập.

---

## 3. Các ràng buộc thực tế (Constraints)

- **Thời gian:** Khoảng 4–5 tuần (từ cuối tháng 11/2026 tới đầu HK2 tháng 01/2027).
- **Hạ tầng & Chi phí duy trì:** Chạy gọn trên **1 VPS Linux (2 vCPU / 4GB RAM)** chi phí ~200.000đ/tháng kết hợp **Cloudflare R2** (miễn phí 10GB lưu trữ đầu và miễn phí 100% băng thông tải file).
- **Thiết bị người dùng:** Đa số học sinh làm bài trên điện thoại thông minh (Safari iOS, Chrome Android, trình duyệt nhúng trong Zalo/Messenger) bên cạnh máy tính cá nhân; giao diện phòng thi bắt buộc tối ưu tốt cho cả màn hình dọc điện thoại lẫn màn hình ngang 2 cột trên máy tính.
- **Nhân sự vận hành:** Chủ yếu một mình cô giáo trực tiếp quản lý 500 học sinh, không có đội kỹ thuật trực ca thi.

---

## 4. Các phương án kiến trúc đã cân nhắc & Lựa chọn (Approaches)

Trong khuôn khổ stack **Next.js (TypeScript) + PostgreSQL (Prisma) + Tailwind CSS / shadcn/ui + Cloudflare R2**:

1. **Phương án 1 (Đã chọn) — Modular Monolith trên Docker VPS + Offload tệp tin sang Cloudflare R2**
   - *Mô tả:* Triển khai `Caddy` (HTTPS tự động) + `Next.js App` + `PostgreSQL` qua Docker Compose trên 1 VPS. Tải đề PDF và upload ảnh bài tự luận/ảnh bill học phí đi trực tiếp giữa trình duyệt và Cloudflare R2 qua Presigned URL. Lưu nháp bài thi 2 tầng (`localStorage` tức thời + đồng bộ JSON nhẹ mỗi 45 giây) và giãn tải ngẫu nhiên `0–8 giây` khi hết giờ thu bài đồng loạt. Kèm cron backup Database hàng đêm lên R2.
   - *Đánh giá:* Tốc độ phát triển nhanh nhất cho mốc 5 tuần, ít thành phần vận hành nhất, chi phí thấp nhất (~200k/tháng) nhưng vẫn dư tải cho >1.000 học sinh thi đồng thời nhờ VPS chỉ xử lý JSON nhỏ.

2. **Phương án 2 (Loại) — Next.js + PostgreSQL + Redis + BullMQ Worker**
   - *Lý do loại:* Chiếm thêm RAM trên VPS 4GB, sinh độ trễ chờ hàng đợi khi học sinh vừa nộp bài muốn xem điểm ngay, tốn thêm công vận hành/gỡ lỗi nhiều dịch vụ không cần thiết ở quy mô 500 học sinh.

3. **Phương án 3 (Loại) — Serverless hoàn toàn (Vercel + Cloud Postgres + R2)**
   - *Lý do loại:* Gói miễn phí vướng giới hạn thương mại và timeout, trong khi nâng gói trả phí làm chi phí duy trì hàng tháng tăng gấp 3–4 lần so với VPS.

---

## 5. Thiết kế chi tiết Hệ thống (Detailed Design)

> Các mục đánh dấu **`[Builder's Call]`** là những quyết định kỹ thuật chi tiết do người thiết kế chốt để xử lý triệt để các tình huống biên mà không làm thay đổi yêu cầu sản phẩm đã thống nhất.

### 5.0. Kiến trúc Đa Không gian Giáo viên (`Tenant` Isolation) & `SUPER_ADMIN`

- **Thực thể `Tenant`:** Mỗi giáo viên sở hữu 1 bản ghi `Tenant` độc lập (`id`, `slug` duy nhất như `co-huong`, `co-lan`, `name`, `customDomain` duy nhất tùy chọn như `luyenthicohuong.vn`, `isActive`).
- **Định danh Không gian (3 tầng ưu tiên — `resolveTenantFromRequest`):**
  1. **Custom Domain:** Khớp header `x-forwarded-host` / `host` (bỏ cổng) với `Tenant.customDomain`.
  2. **Subdomain:** `<slug>.<BASE_DOMAIN>` hoặc `<slug>.localhost` (trừ `www` và tên miền gốc).
  3. **Liên kết chia sẻ chung tên miền (`/t/[slug]`):** Khi chưa gắn tên miền/subdomain riêng, cô gửi link `https://<domain>/t/co-huong`; route này lưu cookie ngữ cảnh `wcb_tenant=<slug>` và điều hướng về trang chủ `/` của đúng cô đó.
  - `[Builder's Call]` Khi `Tenant.isActive = false`, cả giáo viên và học sinh của không gian đó bị từ chối đăng nhập/duy trì phiên ngay lập tức; chỉ `SUPER_ADMIN` vẫn vào `/super-admin` bình thường để bật/tắt lại.
- **Cách ly Tài khoản & Dữ liệu 100% theo `tenantId`:**
  - `UserRole` bổ sung `SUPER_ADMIN` (`tenantId = null`) bên cạnh 3 vai trò gắn chặt `tenantId` (`TEACHER`, `ASSISTANT`, `STUDENT`). Ràng buộc `CHECK` ở PostgreSQL bảo đảm `SUPER_ADMIN` luôn có `tenantId IS NULL` và mọi `TEACHER`/`ASSISTANT`/`STUDENT` luôn có `tenantId IS NOT NULL`.
  - Bảng `User` dùng khóa duy nhất tổ hợp **`@@unique([tenantId, phone])`** và **`@@unique([tenantId, googleId])`** (kèm partial unique index cho SĐT của `SUPER_ADMIN` khi `tenantId IS NULL`). Cùng một học sinh học cả Cô A và Cô B sẽ có 2 tài khoản hoàn toàn độc lập ở 2 không gian; cô A reset mật khẩu hay import Excel không chạm tới tài khoản bên cô B.
  - Toàn bộ nghiệp vụ (`SiteSetting`, `Course`, `ClassGroup`, `Exam`, `BankAccount`, `TuitionInvoice`, `HonorEntry`) đều gắn cột `tenantId` bắt buộc. Đường dẫn lưu tệp trên Cloudflare R2 được phân tách theo tiền tố `tenants/<tenantId>/<prefix>/<YYYY>/<MM>/<uuid>.<ext>`, kèm kiểm tra quyền sở hữu `tenantId` trước khi cấp Presigned GET URL.
- **Phiên Đăng nhập & Google OAuth Đa Tên miền:**
  - Cookie phiên học viên/giáo viên đặt theo từng không gian (`wcb_session_<slug>`), riêng `SUPER_ADMIN` dùng cookie tách biệt (`wcb_super_session`), đồng thời `validateSessionToken` đối chiếu `session.user.tenantId === activeTenant.id`.
  - `[Builder's Call]` Luồng Google OAuth sử dụng một `redirect_uri` tập trung duy nhất tại `${APP_URL}/api/auth/google/callback` (để không phải khai báo lại Google Console mỗi khi thêm tên miền riêng cho giáo viên), truyền `state` ký HMAC-SHA256 chứa `{ nonce, tenantId, returnOrigin }` để xác thực đúng không gian và trả người dùng về đúng tên miền/subdomain xuất phát.
- **Cổng `SUPER_ADMIN` (`/super-admin`):**
  - Giao diện quản trị riêng dành cho người phát triển/vận hành: xem danh sách các không gian giáo viên, tạo nhanh 1 Không gian mới (tự khởi tạo đồng thời `Tenant` + `SiteSetting` + tài khoản `TEACHER` đầu tiên), chỉnh `slug` / `customDomain`, bật/tắt `isActive`, và đặt lại mật khẩu cho tài khoản `TEACHER`.

### 5.1. Phân quyền, Tài khoản & Giới hạn 2 thiết bị

- **Vai trò người dùng (`UserRole`):**
  - `SUPER_ADMIN`: Quản trị nền tảng (`tenantId = null`), chỉ truy cập `/super-admin`, không can thiệp vào việc dạy/chấm bài hàng ngày của các cô.
  - `TEACHER`: Cô giáo (quản trị toàn bộ không gian `tenantId` của riêng cô). `[Builder's Call]` Khai báo sẵn giá trị `ASSISTANT` trong enum Database để tương lai nếu cô thêm trợ giảng không phải sửa lược đồ gốc, nhưng chưa dựng giao diện phân quyền trợ giảng ở phiên bản đầu.
  - `STUDENT`: Học sinh chính thức trong các lớp và học sinh ngoài đăng ký làm đề thi thử miễn phí trong không gian của cô.
- **Đăng ký & Đăng nhập:**
  - Hỗ trợ song song **Số điện thoại + Mật khẩu** (chuẩn hóa SĐT Việt Nam về 10 chữ số `0xxxxxxxxx`, băm mật khẩu bằng `argon2`/`bcryptjs`) và **Google OAuth**.
  - `[Builder's Call]` Học sinh đăng nhập lần đầu qua Google OAuth sẽ qua bước cập nhật nhanh **Họ và tên thật + Số điện thoại + Trường/Khối** trước khi vào lớp để cô luôn có SĐT liên hệ và tự khớp khi Import Excel.
- **Vào lớp & Quản lý danh sách học sinh (theo từng `tenantId`):**
  - **Cách 1 (Học sinh tự tham gia):** Học sinh nhập `Mã Lớp` (`joinCode` trên `ClassGroup`, duy nhất trong phạm vi `tenantId`, VD `TOAN12A`) → tạo bản ghi `Enrollment` ở trạng thái `PENDING` chờ cô duyệt (hoặc `ACTIVE` nếu lớp bật tự động duyệt). Cô có nút **Duyệt tất cả** và **Duyệt từng em**.
  - **Cách 2 (Cô Import từ Excel):** Cô tải file `.xlsx` gồm `Họ tên`, `Số điện thoại`, `Trường/Lớp` (tùy chọn), `Mật khẩu ban đầu` (để trống mặc định là `123456` kèm cờ `mustChangePassword = true`). Nếu SĐT đã tồn tại **trong cùng không gian `tenantId` của cô**, tự động gắn tài khoản đó vào `ClassGroup` với trạng thái `ACTIVE` (không đụng chạm tài khoản ở không gian cô khác).
  - **Quên mật khẩu:** Nút **Đặt lại mật khẩu (`123456`)** 1-click ngay trên dòng học sinh trong danh sách lớp.
- **Giới hạn tối đa 2 thiết bị đăng nhập đồng thời:**
  - Lưu phiên đăng nhập trong bảng `Session` (`id`, `userId`, `tokenHash`, `userAgent`, `deviceLabel`, `lastActiveAt`, `expiresAt`).
  - `[Builder's Call]` Tài khoản `STUDENT` giữ tối đa **2 phiên hợp lệ hoạt động gần nhất** (tính theo `lastActiveAt`, không khóa cứng loại thiết bị để học sinh dùng 2 ĐT hoặc 2 máy tính vẫn thuận tiện). Khi đăng nhập trên thiết bị thứ 3, phiên có `lastActiveAt` cũ nhất tự động bị thu hồi. Tài khoản `TEACHER` không giới hạn số phiên.

### 5.2. Mô hình Tách "Khóa học/Khối" (`Course`) và "Lớp/Ca học" (`ClassGroup`)

- **`Course` (Khóa học / Chương trình Khối — VD: *"Toán 12 Năm học 2026–2027"*):**
  - Chứa cây học liệu chuẩn gồm 3 cấp dưới nó: `Term` (Học kỳ) → `Chapter` (Chương) → `Lesson` (Bài học) → `Exam` (Đề gốc).
  - Cô chỉ cần tải tài liệu lý thuyết, video và đề kiểm tra **1 lần duy nhất** vào `Course`.
  - Nếu một khối cô chỉ dạy 1 lớp duy nhất, khi tạo Khóa học hệ thống tự tạo sẵn 1 `ClassGroup` mặc định để cô không phải thao tác 2 lần.
- **`ClassGroup` (Lớp / Ca học — VD: *"Toán 12 - Ca A (T2-T5)"*, *"Toán 12 - Ca B (T3-T6)"*):**
  - Thuộc về 1 `Course`, quản lý riêng: danh sách học sinh (`Enrollment`), `joinCode`, lịch học cố định hàng tuần (`scheduleText`, VD *"Thứ 2 & Thứ 5 · 17:30–19:30 · Phòng 2"* để hiển thị lên trang chủ tuyển sinh và gắn điểm danh offline), chế độ thu học phí (`billingMode`), cấu hình tài khoản ngân hàng nhận phí, và lịch mở/đóng đề riêng cho từng ca (`ClassExamOverride`).
  - **Kế thừa & Ghi đè lịch làm đề (`ClassExamOverride`):** Mặc định mọi `ClassGroup` thuộc cùng `Course` dùng chung cấu hình của `Exam` gốc (tiện cho kỳ thi thử chung toàn khối 300–500 em cùng tối Chủ nhật). Khi các ca học lệch ngày (Ca A kiểm tra tối Thứ 2, Ca B kiểm tra tối Thứ 3), cô có thể đặt `openAt`, `closeAt` hoặc bật/tắt ẩn hiện riêng cho từng `ClassGroup` ngay trên màn hình cài đặt đề.
  - **Chống lộ đáp án chéo giữa các ca & chế độ đạt chuẩn mới mở lời giải:** Khi đề dùng chế độ mở đáp án sau giờ đóng (`AFTER_CLOSE`), hoặc khi dùng chế độ luyện tập theo ngưỡng đạt (`ON_PASS_OR_MAX_ATTEMPTS`), cô chọn được phạm vi khóa:
    - `AFTER_ALL_GROUPS_CLOSE` *(Mặc định an toàn khi các ca thi lệch giờ)*: Chỉ mở đáp án & lời giải sau khi ca thi muộn nhất của đề đó đã kết thúc (bao gồm cả thời gian bù giờ nộp ảnh tự luận).
    - `AFTER_OWN_GROUP_CLOSE`: Mở ngay khi ca học của học sinh đó đóng đề (dùng khi các ca thi đồng loạt cùng giờ).
    - `ON_PASS_OR_MAX_ATTEMPTS` *(Cho bài `PRACTICE` / BTVN)*: Cô đặt điểm chuẩn Đạt (`passScore`, VD `8.0/10`) và số lượt tối đa (`maxAttempts`). Học sinh nộp bài thấy ngay điểm & câu đúng/sai, nhưng chỉ được mở đáp án đúng & lời giải chi tiết khi đạt `>= passScore` hoặc đã dùng hết `maxAttempts` (tránh bấm bừa 1 lượt để chép đáp án).

### 5.3. Thương hiệu, Trang chủ công khai & Kho đề thi thử Freemium

- **Cấu hình thương hiệu (`SiteSetting` — gắn 1-1 theo `tenantId`):** Tên thương hiệu/Lớp học, Logo, Ảnh chân dung & Tiểu sử cô giáo, Thông báo chiêu sinh, Số Zalo/Facebook liên hệ, ảnh QR Zalo, link/tọa độ Google Map lớp offline, các chỉ số thành tích nổi bật (KPI), danh mục tài liệu miễn phí theo khối, và Tông màu chủ đạo của riêng cô đó.
- **Trang chủ công khai (`/`):**
  1. Hồ sơ cô giáo, thành tích giảng dạy & khối **Con số nổi bật (KPI)** (năm kinh nghiệm, số HS đỗ trường chuyên/điểm cao, điểm trung bình...).
  2. Danh sách các Lớp/Khóa đang tuyển sinh kèm **Bảng Lịch học cố định trong tuần** (lấy từ `ClassGroup.scheduleText`) và nút Đăng ký tham gia.
  3. **Bảng vàng vinh danh (che tên bảo mật):** Gồm Top N học sinh điểm cao từ các kỳ thi được cô chọn hiển thị công khai (gộp xuyên các ca học cùng khối hoặc từng lớp) và danh sách vinh danh thủ công; công khai tên viết tắt/che nhẹ một phần họ tên để bảo vệ riêng tư học sinh.
  4. **Bảng tin ảnh hoạt động lớp học:** Album ảnh lớp học, phát thưởng, ôn thi do cô đăng để tăng uy tín với phụ huynh.
  5. **Kho Tài liệu miễn phí & Kho Đề thi thử Freemium:**
     - Cho phép gắn danh mục tài liệu miễn phí theo khối (Google Drive hoặc file `isFreePreview`) ngay trên trang chủ.
     - `[Builder's Call]` Cho phép `Exam.lessonId` và `Exam.courseId` nhận giá trị `null` để cô tạo các đề thi thử tuyển sinh độc lập ngoài cây Khóa học trả phí (hoặc bật cờ `isPublicTrial = true` cho bất kỳ đề nào).
     - **Phễu Freemium cho đề thi thử:** Khách/học sinh ngoài làm thử xong được chấm điểm ngay (`X/10`) và xem trạng thái Đúng/Sai từng câu, nhưng **khóa đáp án đúng các câu sai, PDF lời giải chi tiết & video chữa đề** sau bước đăng ký tài khoản nhanh (Họ tên, SĐT, Trường/Khối) hoặc nút nhắn Zalo cô. Thông tin các em tự động gom vào danh sách **"Học sinh thi thử (Tiềm năng)"** trong Admin.
  6. **Khối Liên hệ 1-chạm:** Hotline/Zalo, thẻ **QR Zalo** kết bạn nhanh, Facebook Fanpage và nhúng **Google Map** địa chỉ lớp học offline.
- **Chủ động không làm ở Đợt 1:** Không làm Widget xem trước cổng phụ huynh (dữ liệu mẫu) và không làm hệ thống thi đua tích Sao / Huy hiệu / Thách đấu 1v1 để giữ tiến độ bàn giao đầu Học kỳ 2.

### 5.4. Học phí Bán tự động, Đa tài khoản Ngân hàng & Quy tắc Mở khóa Học liệu

- **Quản lý Tài khoản Ngân hàng (`BankAccount`):**
  - Không giới hạn số lượng tài khoản: `bankBin` (mã Napas), `bankShortName`, `accountNumber`, `accountHolder`, `monthlyTargetCap` (trần thu mong muốn trong tháng dương lịch, tùy chọn), `priorityOrder`, `isActive`.
- **Chế độ thu học phí trên từng `ClassGroup`:**
  - `FREE`: Lớp miễn phí.
  - `ONE_TIME`: Thu trọn gói 1 lần cho cả khóa/học kỳ/năm (`tuitionAmount`).
  - `MONTHLY`: Phát hành từng đợt thu theo tháng (`BillingCycle`, có số tiền, hạn nộp `dueDate`, và số ngày ân hạn `graceDays` mặc định `5 ngày`).
- **Quy tắc Mở khóa Học liệu (Paywall & Mid-term Rules):**
  1. **Nhãn Học thử (`isFreePreview`):** Cô có thể bật cờ `isFreePreview = true` trên một số Bài học / Chương đầu để học sinh mới xem thử trước khi đóng phí. Ngoài ra cô có nút cấp đặc cách tạm mở khóa riêng cho từng học sinh (`manualAccessUntil`) nếu cần cho học trước đóng sau.
  2. **Lớp thu trọn gói (`ONE_TIME`):** Khóa ngay toàn bộ bài học/đề (trừ mục `isFreePreview = true`) cho tới khi hóa đơn khóa học của em đó được duyệt (`APPROVED` / `PAID_OFFLINE` / `WAIVED`).
  3. **Lớp thu theo tháng (`MONTHLY`):**
     - *Lần đóng đầu tiên khi học sinh mới vào lớp:* Khóa học liệu (trừ mục `isFreePreview`) cho tới khi hóa đơn đợt đầu tiên của học sinh đó được duyệt (không áp ân hạn tự động cho kỳ đầu tiên để tránh người lạ vào tải hết tài liệu rồi nghỉ).
     - *Từ đợt thu tháng thứ 2 trở đi:* Áp dụng thời gian ân hạn `graceDays` (mặc định `5 ngày` sau `dueDate`). Nếu quá `dueDate + graceDays` mà chưa hoàn tất, hệ thống **khóa mềm** các bài học/đề mới (vẫn cho xem lại lịch sử bài thi cũ & điểm của bản thân) và điều hướng sang màn hình đóng học phí.
     - *Học sinh vào học muộn giữa kỳ (VD vào từ Tháng 3):* Khi hoàn tất học phí từ đợt tham gia trở đi, học sinh được mở khóa xem lại trọn bộ các Chương/Bài trước đó của Khóa học để tự bù kiến thức (cô có công tắc khóa riêng từng Chương nếu muốn giới hạn).
- **Điều phối Đa tài khoản Ngân hàng (`FIXED` & `ROTATE_BY_CAP`) & Luồng VietQR:**
  - `FIXED`: Lớp gắn cố định 1 tài khoản ngân hàng.
  - `ROTATE_BY_CAP`: `[Builder's Call]` Để tránh lỗi cả 500 hóa đơn bị dồn vào Tài khoản #1 khi cô phát hành đợt thu hàng loạt (lúc tổng tiền `APPROVED` đầu đợt còn bằng `0đ`), hóa đơn `TuitionInvoice` khi mới phát hành sẽ để `bankAccountId = null`. Ngay khi học sinh mở màn hình đóng học phí lấy mã VietQR, hệ thống tính tổng tiền trong tháng dương lịch hiện tại của từng `BankAccount` gồm (`APPROVED` + `PENDING_REVIEW` + các hóa đơn `UNPAID` đang ghim QR trong `72 giờ` gần nhất), chọn tài khoản đầu tiên theo `priorityOrder` chưa chạm `monthlyTargetCap` (nếu tất cả đã chạm trần thì xoay vòng đều), rồi **ghim (`pin`) `bankAccountId` + `qrPinnedAt`** vào hóa đơn đó. Lịch sử các STK từng ghim trên hóa đơn được lưu lại để dù phụ huynh chuyển khoản muộn từ ảnh chụp màn hình cũ cô vẫn đối chiếu chính xác.
  - Hệ thống sinh mã **VietQR động chuẩn Napas EMVCo** điền sẵn đúng Số tiền & Nội dung chuyển khoản duy nhất không dấu (VD: `HP 948210`).
  - Học sinh tải ảnh chụp màn hình bill (nén WebP `~150KB` lên Cloudflare R2) và bấm **"Gửi xác nhận đã đóng"** (`PENDING_REVIEW`) → Cô xem ảnh bill ngay trên bảng **Duyệt học phí nhanh** và bấm **Duyệt 1-click / Duyệt hàng loạt** (`APPROVED`), hoặc đánh dấu **Đã thu tiền mặt/ngoài** (`PAID_OFFLINE`), hoặc **Miễn học phí** (`WAIVED`).

### 5.5. Tạo đề nhanh, Cấu trúc Đề & Quy tắc Chấm điểm Chuẩn mới

- **Học liệu trong mỗi Bài học (`Lesson`):**
  1. **Tài liệu lý thuyết / Phiếu bài tập (`LessonDocument`):** PDF hoặc ảnh trên Cloudflare R2, xem trực tiếp trên web (tùy chọn cho phép/chặn tải file).
  2. **Video bài giảng (`LessonVideo`):** Nhúng link YouTube (*Unlisted* / thường).
  3. **Danh sách Đề luyện tập / Đề kiểm tra (`Exam`).**
- **Luồng cô giáo tạo đề (`Exam`):**
  1. Tải lên **1 file PDF đề gốc** (hoặc bộ ảnh trang đề) lên R2 → xem trước trực tiếp ở cột trái.
  2. (Tùy chọn) Tải kèm **File PDF lời giải chi tiết** và/hoặc **Link YouTube video chữa đề**.
  3. Nhập đáp án ở cột phải bằng **công cụ dán nhanh văn bản (Regex Parser)** cho Phần I (`1A 2C 3D...`), Phần II (`1: ĐSĐĐ; 2: SĐSĐ`), Phần III (mỗi dòng `1: -2,5`) kết hợp chỉnh trực tiếp trên lưới đáp án và thang điểm.
- **4 Dạng câu hỏi & Thuật toán chấm điểm:**
  1. **Phần I — Trắc nghiệm 4 lựa chọn (`SINGLE_CHOICE`):** Chọn 1 trong `A, B, C, D`. Mặc định `0.25đ`/câu.
  2. **Phần II — Trắc nghiệm Đúng/Sai 4 ý (`TRUE_FALSE_GROUP`):** Mỗi câu 4 ý `a, b, c, d`, mỗi ý chọn `Đúng` hoặc `Sai` (bỏ trống tính sai). Hỗ trợ 2 chế độ tính điểm trên điểm tối đa `M` của câu (mặc định `M = 1.0đ`):
     - `PROGRESSIVE_2018` *(Mặc định chuẩn Bộ GD&ĐT)*: Đúng 1 ý = `0.1 × M`; 2 ý = `0.25 × M`; 3 ý = `0.5 × M`; cả 4 ý = `1.0 × M`; 0 ý = `0đ`.
     - `EQUAL_SPLIT`: Mỗi ý đúng được `0.25 × M`.
  3. **Phần III — Trả lời ngắn (`SHORT_ANSWER`):** Học sinh điền kết quả ngắn (tối đa 30 ký tự). `[Builder's Call]` Tự cắt khoảng trắng thừa, không phân biệt hoa/thường, hỗ trợ nhiều đáp án đúng cách nhau bởi `;` (VD `0.5; 1/2`), tự chuẩn hóa dấu thập phân `,` và `.` về cùng giá trị số học (VD `-2,5` khớp cả `-2,5`, `-2.5`, `-2.50`).
  4. **Phần IV — Tự luận chụp ảnh (`ESSAY_PHOTO`):** Cô khai báo các câu tự luận và điểm tối đa từng câu. Học sinh chụp/tải tối đa 10 ảnh bài làm (trình duyệt tự xoay chuẩn EXIF, nén WebP tối đa `1800px` ~`150–250KB/ảnh`, tải thẳng lên R2). Cô chấm trên giao diện 3 cột (Danh sách bài nộp — Khung phóng to/kéo/xoay ảnh 90° — Nhập điểm từng câu & lời phê chữ + nút *"Lưu & Chuyển bài tiếp"*).

### 5.6. Phòng làm bài, Máy trạng thái 2 pha (Trắc nghiệm + Bù giờ Tự luận) & Chống gian lận

- **Bố cục Phòng thi thích ứng thiết bị:**
  - **Máy tính / Tablet ngang:** Chia 2 cột kéo chỉnh độ rộng (Trái: Đề PDF sắc nét — Phải: Phiếu trả lời + Đồng hồ).
  - **Điện thoại dọc:** Nửa trên xem đề PDF vuốt mượt, nửa dưới là ngăn Phiếu trả lời gọn nhẹ không phải cuộn trang dài, kèm **thanh tiến độ & nút nộp bài dính đáy màn hình** (`Đã làm X/Y câu · Nộp bài`) luôn nằm trong tầm ngón tay cái.
  - **Tiện ích nhập Trả lời ngắn Phần III trên di động:** Đặt nút **`±` (Đổi dấu âm/dương)** ngay cạnh ô nhập Phần III và gợi ý nhập thập phân bằng dấu `,` hoặc `.` để học sinh thao tác nhanh khi bàn phím số trên điện thoại ẩn dấu `-`.
- **Lưu nháp 2 tầng chống mất bài:**
  1. Lưu tức thời 0ms vào `localStorage` trên thiết bị học sinh sau mỗi thao tác.
  2. Đồng bộ nháp nhẹ (`answersJson` ~1KB) lên PostgreSQL mỗi **45 giây** khi có thay đổi.
- **Máy trạng thái 2 pha lúc hết giờ (`TIMED_EXAM`):**
  - Mỗi đề có Phần IV Tự luận sẽ có cấu hình **`essayUploadGraceMinutes`** (mặc định **`5 phút`**, cô chỉnh hoặc đặt về `0` được).
  - **Pha 1 (`IN_PROGRESS` — Trong thời gian làm bài chính):** Học sinh làm cả Phần I–III và có thể tải trước ảnh Phần IV nếu xong sớm.
  - **Khi đồng hồ chính chạm `00:00`:**
    - *Trường hợp đề không có Phần IV (hoặc `essayUploadGraceMinutes = 0`):* Khóa toàn bộ giao diện ngay ở `00:00`, gửi lệnh nộp bài rải ngẫu nhiên trong `0–8 giây` (cửa sổ ân hạn nhận gói tự thu trên server là `30 giây`) → chuyển sang `GRADED` / `WAITING_ESSAY`.
    - *Trường hợp đề có Phần IV và `essayUploadGraceMinutes > 0`:* Hệ thống **khóa cứng ngay lập tức Phần I, II, III** ở `00:00` (gửi chốt đáp án trắc nghiệm lên server với jitter `0–8 giây`, server từ chối mọi chỉnh sửa Phần I–III sau mốc này) và chuyển phiên sang pha **`MCQ_LOCKED_UPLOADING_ESSAY`**. Màn hình hiển thị thông báo rõ *"Đã khóa phần Trắc nghiệm — Bạn còn 05:00 để chụp & tải ảnh bài Tự luận"*, chỉ mở khu vực tải ảnh Phần IV và nút **"Hoàn tất nộp bài"**. Hết cửa sổ bù giờ này, hệ thống tự chốt bài hoàn toàn.
  - **Tự chốt bài mồ côi (mất mạng hẳn):** Các phiên quá hạn hoàn tất (đã cộng bù giờ tự luận + 60 giây) mà chưa bấm nộp sẽ được hệ thống tự động chốt điểm từ bản nháp đồng bộ gần nhất và danh sách ảnh tự luận đã tải lên R2.
- **Bảo mật đáp án & Signed URL:** Mọi file PDF đề và PDF lời giải nằm trong bucket Private trên Cloudflare R2, chỉ cấp Presigned GET URL ngắn hạn (`2 giờ`) qua API kiểm tra quyền. Với chế độ `AFTER_CLOSE`, máy chủ tuyệt đối không trả đáp án đúng, file lời giải và link video chữa bài cho tới khi qua mốc đóng đề cuối cùng (đã cộng `essayUploadGraceMinutes`).
- **Chống gian lận thông minh (`5C`):**
  - Chặn chuột phải/sao chép vùng đề; ghi nhận số lần & thời điểm rời tab (`visibilitychange`, `blur`).
  - **Miễn trừ Camera thông minh:** Tự động tạm ngưng đếm rời màn hình khi học sinh bấm nút chụp/chọn ảnh Phần IV (tối đa `90 giây` mỗi lần mở hộp thoại chọn ảnh) và trong suốt pha bù giờ `MCQ_LOCKED_UPLOADING_ESSAY`.
  - Tùy chọn trên từng đề: *Chỉ cảnh báo & báo số lần thoát tab cho cô* (mặc định) hoặc *Tự động khóa bài nếu vượt quá N lần*.

### 5.7. Điểm danh Lớp Offline, Biểu đồ Tiến bộ, Báo cáo Excel & Phiếu điểm Zalo

- **Điểm danh Lớp học Offline (`ClassSession` & `AttendanceRecord` — gắn chặt `tenantId`):**
  - **Mở buổi học & Điểm danh 1 chạm tại lớp:** Cô chọn `ClassGroup`, bấm **"Mở điểm danh"** cho ngày học (mặc định nạp toàn bộ học sinh `ACTIVE` ở trạng thái **Có mặt** `PRESENT`, cô chỉ cần chạm nhanh vài em **Vắng không phép** `ABSENT`, **Vắng có phép** `EXCUSED`, **Đi muộn** `LATE`, hoặc **Học bù ca khác** `MAKEUP` kèm ghi chú ngắn như xin phép, quên BTVN...).
  - **Gắn bài học & hỗ trợ học bù:** Mỗi `ClassSession` có thể gắn tùy chọn tới 1 `Lesson` (hoặc ghi chú nội dung buổi dạy) để học sinh vắng tự động thấy link bài lý thuyết/video cần xem bù trong cổng học tập.
  - **Báo vắng Zalo 1-click & Cảnh báo chuyên cần:** Sau khi lưu điểm danh, cô có nút **"Copy danh sách báo vắng/đi muộn Zalo"** để gửi phụ huynh/nhóm lớp; hệ thống gắn cờ cảnh báo học sinh **vắng không phép liên tiếp ≥ 2 buổi** và tổng hợp số buổi đi học theo tháng hỗ trợ đối chiếu lúc thu học phí `MONTHLY`.
- **Biểu đồ Tiến bộ & Nhận xét trong Cổng Học sinh (`/student`):**
  - Hiển thị biểu đồ đường tiến bộ điểm số qua các bài kiểm tra (`ExamAttempt.totalScore`), lịch sử nhận xét của cô (`teacherComment`), và bảng **Lịch sử chuyên cần** (tổng buổi có mặt, các ngày vắng/muộn và bài học cần xem bù) — phụ huynh có thể đăng nhập trên thiết bị thứ 2 của tài khoản con để theo dõi sát sao.
- **Báo cáo & Xuất dữ liệu cho Cô giáo:**
  - Thống kê phổ điểm, điểm trung bình, tỷ lệ đúng từng câu trên đề để cô biết câu học sinh hay sai nhất.
  - Bộ lọc 1-click **"Học sinh chưa làm bài"** theo từng lớp/ca kèm nút **"Copy danh sách nhắc bài Zalo"**.
  - Xuất bảng điểm ra Excel (`.xlsx`) theo Đề, Chương hoặc Học kỳ, kèm tùy chọn xuất sheet/cột **Chuyên cần điểm danh**.
  - **Xuất ảnh Phiếu báo điểm thương hiệu (`6C`):** Tạo thẻ điểm sắc nét ngay trên trình duyệt (`html-to-image`) gồm Logo & Tên thương hiệu cô, Họ tên học sinh, Lớp, Tên đề, Tổng điểm, Điểm từng phần (I–IV), Xếp hạng (nếu bật) và Lời phê của cô để lưu ảnh/gửi Zalo phụ huynh.

### 5.8. Triển khai, Bảo mật & Sao lưu tự động

- Docker Compose trên VPS gồm: `caddy` (HTTPS tự động cho tên miền riêng của cô), `web` (Next.js standalone), `db` (PostgreSQL 16 Alpine), và tiến trình `backup` tự động chạy `pg_dump` nén `.sql.gz` lúc 03:00 sáng mỗi ngày đẩy lên thư mục sao lưu riêng trên Cloudflare R2 (giữ 14 bản gần nhất).

---

## 6. Phần giao cho Người xây dựng tự quyết định (Left to the Builder)

- Chi tiết bảng màu giao diện cụ thể (ưu tiên phong cách học thuật sáng sủa, chữ rõ nét trên điện thoại), bố cục các thẻ thống kê trong trang Admin.
- Cấu trúc thư mục chi tiết trong dự án Next.js App Router, tên cột chi tiết trong `schema.prisma`, bộ kiểm thử tự động (Unit/Integration tests cho bộ chấm điểm GDPT 2018, máy trạng thái 2 pha nộp bài, phân bổ hạn mức ngân hàng và quyền truy cập học liệu).
- Cấu hình chi tiết script khởi tạo VPS và `docker-compose.yml`.
