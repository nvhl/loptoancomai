# Hướng dẫn Triển khai Production trên VPS (Docker Compose + Caddy + Backup R2)

Tài liệu này hướng dẫn triển khai **WebDayHoc (Web Dạy Học)** (ví dụ `loptoancomai` & `loptoancokimnga`) trên VPS Ubuntu 22.04/24.04 với chi phí tối ưu (VPS 2 vCPU / 4 GB RAM trở lên, không cần Redis hay dịch vụ trả phí ngoài).

---

## 1. Kiến trúc Docker Stack (`docker-compose.yml`)

| Service | Vai trò | Cổng mở ra Internet |
| --- | --- | --- |
| `caddy` | Reverse proxy + HTTPS tự động (Let's Encrypt) + On-Demand TLS cho tên miền riêng của từng giáo viên | `80`, `443` |
| `web` | Next.js Standalone (non-root user `nextjs`), tự động chạy `prisma migrate deploy` khi khởi động, healthcheck `/api/health` | Không (nội bộ `3000`) |
| `db` | PostgreSQL 16 Alpine lưu dữ liệu trong volume `pgdata` | **Không mở cổng 5432 ra Internet** |
| `backup` | Cron chạy `03:00` sáng (`Asia/Ho_Chi_Minh`) dump PostgreSQL nén `.sql.gz` lên Cloudflare R2, tự giữ 14 bản mới nhất | Không |

---

## 2. Chuẩn bị VPS & Cài đặt Docker

```bash
# Cập nhật hệ thống & cài Docker Engine + Compose Plugin
sudo apt-get update && sudo apt-get upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker

# Mở tường lửa UFW (chỉ cho phép SSH, HTTP, HTTPS)
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
```

---

## 3. Cấu hình DNS & Tên miền Multi-Tenant

1. **Tên miền chính & Subdomain tự động:**
   - Tạo bản ghi `A` cho `webdayhoc.vn` → `<IP_VPS>`.
   - Tạo bản ghi `A` wildcard `*.webdayhoc.vn` → `<IP_VPS>`.
2. **Tên miền riêng cho từng giáo viên (ví dụ `loptoancomai.vn` và `loptoancokimnga.vn`):**
   - Mỗi giáo viên trỏ bản ghi `A` của tên miền riêng (`loptoancomai.vn`, `loptoancokimnga.vn`, hoặc subdomain dạng `loptoancokimnga.tenmienchinh.vn`) → `<IP_VPS>` (hoặc `CNAME` → `webdayhoc.vn`).
   - Super Admin nhập `customDomain` tương ứng trong `/super-admin`, hoặc dùng script bootstrap 2 giáo viên thực tế ở Mục 5.
   - Khi có người truy cập lần đầu, Caddy sẽ gọi nội bộ `http://web:3000/api/internal/caddy-ask?domain=<host>`. Nếu tên miền thuộc tenant đang `isActive = true`, Caddy tự động cấp và gia hạn chứng chỉ SSL miễn phí. Các tên miền lạ bị từ chối (`403`) để chống lạm dụng cấp chứng chỉ.

---

## 4. Cài đặt Mã nguồn & Biến môi trường `.env`

```bash
git clone https://github.com/nvhl/loptoancomai.git /opt/webdayhoc
cd /opt/webdayhoc
cp .env.example .env
nano .env
```

Các biến bắt buộc cần điền thật trong `.env`:
- `POSTGRES_USER`, `POSTGRES_PASSWORD` (mật khẩu mạnh ngẫu nhiên), `POSTGRES_DB`
- `APP_URL="https://webdayhoc.vn"`
- `BASE_DOMAIN="webdayhoc.vn"`
- `CADDY_EMAIL="your-email@domain.com"`
- `SESSION_SECRET` (tạo bằng `openssl rand -hex 32`)
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`
- `SUPER_ADMIN_PHONE`, `SUPER_ADMIN_PASSWORD`, `SUPER_ADMIN_NAME` (cho bước seed đầu tiên)

---

## 5. Khởi chạy Production Lần đầu

```bash
cd /opt/webdayhoc
docker compose build
docker compose up -d

# Kiểm tra trạng thái healthcheck các container
docker compose ps
docker compose logs -f web caddy
```

Nếu cần chạy seed tài khoản Super Admin / Tenant ban đầu (image production đã bundle sẵn script `.mjs` vào `./scripts/`):
```bash
docker compose exec web node scripts/seed.mjs
```

Để khởi tạo đồng thời 2 không gian thực tế độc lập cho **Cô Mai** (`loptoancomai` / `0983528303`) và **Cô Kim Nga** (`loptoancokimnga` / `0768247153`) kèm thông tin liên hệ/địa chỉ sẵn sàng cho production:
```bash
docker compose exec \
  -e CO_MAI_DOMAIN="loptoancomai.vn" \
  -e CO_KIM_NGA_DOMAIN="loptoancokimnga.vn" \
  -e CO_MAI_INITIAL_PASSWORD="<mat-khau-ban-dau-co-mai>" \
  -e CO_KIM_NGA_INITIAL_PASSWORD="<mat-khau-ban-dau-co-kim-nga>" \
  web node scripts/seed-production-tenants.mjs
```
*(Script chạy idempotent, không ghi đè mật khẩu giáo viên đã đổi trừ khi truyền thêm `FORCE_RESET_PASSWORD=true`.)*

Kiểm tra nhanh ứng dụng đang hoạt động:
```bash
curl -i https://webdayhoc.vn/api/health
```

---

## 6. Quy trình Cập nhật phiên bản mới (Deploy Update)

```bash
cd /opt/webdayhoc

# 1. Tạo bản sao lưu DB lên R2 ngay trước khi cập nhật
docker compose exec backup /usr/local/bin/backup.sh

# 2. Kéo mã nguồn mới & build lại image web
git pull origin main
docker compose build web

# 3. Khởi động lại web (entrypoint tự chạy `prisma migrate deploy` an toàn)
docker compose up -d --no-deps web

# 4. Xác minh healthcheck & logs
docker compose ps
docker compose logs --tail=100 web
```

---

## 7. Sao lưu (Backup) & Khôi phục (Restore) từ Cloudflare R2

### Kiểm tra danh sách bản backup trên R2
```bash
docker compose exec backup /usr/local/bin/restore.sh --list
```

### Chạy backup thủ công ngay lập tức
```bash
docker compose exec backup /usr/local/bin/backup.sh
```

### Kiểm tra toàn vẹn một file backup (chưa ghi đè DB)
```bash
docker compose exec backup /usr/local/bin/restore.sh webdayhoc_20261201_030000.sql.gz
```

### Khôi phục dữ liệu (CẢNH BÁO: ghi đè toàn bộ cơ sở dữ liệu hiện tại)
```bash
# Dừng tạm container web để tránh ghi dữ liệu song song
docker compose stop web

# Khôi phục từ file backup đã chọn
docker compose exec backup /usr/local/bin/restore.sh webdayhoc_20261201_030000.sql.gz --confirm

# Khởi động lại web
docker compose start web
```

---

## 8. Quy trình Rollback khi gặp sự cố

1. Quay lại commit ổn định trước đó:
   ```bash
   git log --oneline -n 5
   git checkout <commit-hash-on-dinh>
   ```
2. Nếu bản mới có thay đổi schema không tương thích ngược, thực hiện bước **Khôi phục dữ liệu (Mục 7)** từ bản backup tạo ngay trước khi deploy.
3. Build lại và khởi động container `web`:
   ```bash
   docker compose build web
   docker compose up -d --no-deps web
   ```
