# Hướng dẫn Triển khai & Vận hành Production DMGW (Ubuntu 64 GB chung GitLab Omnibus)

- **Phạm vi:** Đóng gói Production Docker Compose cho DMGW (từ mốc `v1.0.0-mvp`), chạy trên 1 máy chủ Ubuntu CLI (64 GB RAM) dùng chung với GitLab Omnibus trong mạng nội bộ/VPN.
- **Kiến trúc triển khai:**
  - **1 Backend Image / 2 Entrypoints (`HLD-2C`):** `dmgw-backend` phục vụ `api` (`dist/main.api.js`), `worker` (`dist/main.worker.js`), và các lệnh one-shot `migrate` / `seed`.
  - **Same-Origin Edge (`nginx`):** `/` -> `web:3000`, `/api/` -> `api:3001`, giữ cookie `HttpOnly; SameSite=Lax` (`dmgw_refresh_token`, path `/api/v1/auth`) hoạt động ổn định.
  - **3 mạng cô lập:**
    - `dmgw-edge`: `nginx`, `web`, `api`
    - `dmgw-internal` (`internal: true`): `postgres`, `redis`, `minio`, `minio-init`, `migrate`, `seed`, `api`, `worker`
    - `dmgw-sandbox-ctl` (`internal: true`): **chỉ** `worker` và `docker-socket-proxy` (`api`/`web`/`nginx` không thể chạm Docker API)
  - **DuckDB offline-ready:** Extension `httpfs` được cài sẵn trong `apps/backend/Dockerfile` vào `/home/dmgw/.duckdb`, giúp `api` đọc Parquet qua MinIO 100% offline dù nằm trong mạng `internal: true`.

---

## 1. Phân bổ Tài nguyên & Quy hoạch Cổng (Chung sống với GitLab Omnibus)

### Quy hoạch Cổng
GitLab Omnibus thường chiếm `80`, `443`, `22`, `8080`, `9090`. DMGW chỉ mở duy nhất container `nginx`:

| Cổng Host | Mặc định | Mục đích | Ghi chú |
| --- | --- | --- | --- |
| `${NGINX_BIND_ADDR}:${NGINX_HTTP_PORT}` | `0.0.0.0:8088` | HTTP redirect -> HTTPS (hoặc HTTP nội bộ nếu đứng sau Nginx GitLab) | Nên giới hạn `NGINX_BIND_ADDR=<IP_VPN>` nếu host có nhiều NIC |
| `${NGINX_BIND_ADDR}:${NGINX_HTTPS_PORT}` | `0.0.0.0:8443` | HTTPS TLS trực tiếp cho người dùng VPN | Tránh hoàn toàn `443` của GitLab |
| `postgres`, `redis`, `minio`, `docker-socket-proxy`, `api`, `web` | **Không publish** | Chỉ giao tiếp nội bộ trong Docker networks | Không mở ra host/LAN |

### Phân bổ Tài nguyên (`docker-compose.prod.yml` trên host 64 GB RAM)
Tổng trần tĩnh của stack DMGW là **~14.4 GB RAM / 9.75 vCPU** (thực tế lúc idle ~1.5–2 GB), để trống ~49 GB cho GitLab Omnibus và các container Python Sandbox phát sinh động (mỗi run tối đa `4 GB RAM / 2 vCPU` theo `SystemConfig`):

- `postgres`: `4g` / `2.0` vCPU (`shared_buffers=1GB`, `effective_cache_size=3GB`, `max_connections=150`)
- `redis`: `1g` / `1.0` vCPU (`--appendonly yes --maxmemory 768mb --maxmemory-policy noeviction` — bắt buộc `noeviction` cho BullMQ)
- `minio`: `2g` / `1.0` vCPU
- `api`: `2g` / `2.0` vCPU (`NODE_OPTIONS=--max-old-space-size=1536`)
- `worker`: `4g` / `2.0` vCPU (`DUCKDB_WORKER_MEMORY_LIMIT=2GB`)
- `web`: `1g` / `1.0` vCPU
- `nginx`: `256m` / `0.5` vCPU | `docker-socket-proxy`: `128m` / `0.25` vCPU

---

## 2. Chuẩn bị Máy chủ Ubuntu (Thực hiện 1 lần)

```bash
# 1. Kiểm tra Docker Engine & Docker Compose plugin
docker --version
docker compose version

# 2. Tạo thư mục trao đổi Sibling Container cho Python Sandbox (UID/GID 10001:10001 khớp worker & dmgw-py-runtime)
sudo mkdir -p /var/lib/dmgw/sandbox-work /var/backups/dmgw/postgres
sudo chown 10001:10001 /var/lib/dmgw/sandbox-work
sudo chmod 750 /var/lib/dmgw/sandbox-work

# 3. Cấp quyền thực thi cho scripts vận hành
chmod +x deploy/scripts/*.sh
```

---

## 3. Cấu hình `.env.prod` & Chứng chỉ TLS

```bash
cp .env.prod.example .env.prod
chmod 600 .env.prod
```

Sinh mật khẩu ngẫu nhiên và điền vào `.env.prod` (tất cả biến đánh dấu `REQUIRED` sẽ bị Docker Compose chặn nếu bỏ trống):

```bash
openssl rand -hex 32   # dùng cho JWT_ACCESS_SECRET, REDIS_PASSWORD, POSTGRES_PASSWORD
openssl rand -hex 24   # dùng cho MINIO_ROOT_PASSWORD, BOOTSTRAP_ADMIN_PASSWORD
```

### Chọn 1 trong 2 phương án TLS:

- **Phương án 1 (Khuyến nghị — HTTPS trực tiếp trên cổng `8443`):**
  - Đặt `NGINX_CONF_PATH=./deploy/nginx/nginx.prod.conf`, `COOKIE_SECURE=true`, `CORS_ORIGIN=https://<vpn-host-hoac-ip>:8443`.
  - Chép `server.crt` + `server.key` từ CA nội bộ vào `./deploy/nginx/certs/`, hoặc tạo chứng chỉ tự ký cho VPN:
    ```bash
    ./deploy/scripts/generate-self-signed-tls.sh dmgw.internal 10.x.x.x
    ```
- **Phương án 2 (Dùng chung cổng `443` qua Nginx sẵn có của GitLab Omnibus):**
  - Đặt `NGINX_BIND_ADDR=127.0.0.1`, `NGINX_HTTP_PORT=8088`, `NGINX_CONF_PATH=./deploy/nginx/nginx.http.conf`, `COOKIE_SECURE=true`, `CORS_ORIGIN=https://dmgw.company.local`.
  - Thêm vhost trên GitLab Omnibus (`/etc/gitlab/gitlab.rb` -> `nginx['custom_nginx_config']`) proxy về `http://127.0.0.1:8088` kèm `client_max_body_size 110m;`, `proxy_buffering off;`, `proxy_request_buffering off;`, và header `X-Forwarded-Proto https`.

---

## 4. Build Image & Khởi chạy Lần đầu (Bootstrap)

```bash
# 1. Build curated Python Sandbox runtime image (bắt buộc có sẵn trên Docker daemon host)
docker build -t dmgw-py-runtime:1.0.0 runtime/python-sandbox

# 2. Build app images, chạy migrate + seed lần đầu và khởi động toàn bộ stack
./deploy/scripts/prod-up.sh --env-file .env.prod --build --seed
```

**Kiểm tra ngay sau khi chạy xong:**
1. Truy cập `https://<vpn-host>:8443` (hoặc domain vhost GitLab) -> màn hình đăng nhập hiển thị.
2. Kiểm tra health API qua same-origin:
   ```bash
   curl -k https://127.0.0.1:8443/api/v1/health
   ```
   Tất cả 4 thành phần (`postgres`, `redis`, `minio`, `duckdb`) phải trả `"status": "up"`.
3. Đăng nhập bằng `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD`, sau đó **đổi mật khẩu ngay** và cập nhật/xóa mật khẩu mặc định khỏi lịch sử shell.

> **Lưu ý vận hành Sandbox:** Mỗi lần nâng cấp `runtime/python-sandbox`, build tag mới (ví dụ `dmgw-py-runtime:1.1.0`), nạp image lên host, sau đó đăng ký bản ghi mới trong màn hình **System Admin -> Runtime Images** thay vì ghi đè tag đang chạy.

---

## 5. Backup & Restore

### PostgreSQL (Bắt buộc cài Cron hằng ngày)
```bash
# Chạy thủ công (xuất file .dump định dạng custom + .sha256, tự xóa bản > 14 ngày)
./deploy/scripts/backup-db.sh --env-file .env.prod --backup-dir /var/backups/dmgw/postgres --retention-days 14

# Gợi ý crontab (02:00 UTC mỗi ngày)
# 0 2 * * * /opt/dmgw/deploy/scripts/backup-db.sh --env-file /opt/dmgw/.env.prod >> /var/log/dmgw-backup.log 2>&1
```

Khôi phục PostgreSQL (script sẽ yêu cầu gõ `RESTORE` để xác nhận, tự dừng `api`/`worker` trước khi restore):
```bash
./deploy/scripts/restore-db.sh /var/backups/dmgw/postgres/dmgw_dmgw_YYYYMMDDTHHMMSSZ.dump --env-file .env.prod
```

### MinIO Object Storage (`dmgw_minio_data`)
MinIO lưu toàn bộ raw file import, Parquet version bất biến và delivery artifact. Đồng bộ định kỳ ra ổ đĩa backup/NAS bằng `mc mirror` hoặc snapshot volume Docker `dmgw_minio_data`:
```bash
# Ví dụ snapshot tar volume MinIO khi ít tải
docker run --rm -v dmgw_minio_data:/data:ro -v /var/backups/dmgw/minio:/backup alpine \
  tar czf "/backup/minio_$(date -u +%Y%m%dT%H%M%SZ).tar.gz" -C /data .
```

---

## 6. Nâng cấp Phiên bản & Rollback

### Nâng cấp (Thủ công trước khi có CI/CD)
1. Chạy `./deploy/scripts/backup-db.sh --env-file .env.prod` trước khi nâng cấp.
2. Checkout tag phát hành mới (ví dụ `git fetch --tags && git checkout PROD_V1.0.1`).
3. Chạy:
   ```bash
   ./deploy/scripts/prod-up.sh --env-file .env.prod --build
   ```
   *(Không cần truyền `--seed` khi nâng cấp; `migrate` chạy idempotent tự động trước khi khởi động `api` và `worker`).*

### Rollback
1. Dừng stack ứng dụng: `docker compose -f docker-compose.prod.yml --env-file .env.prod stop api worker web nginx`.
2. Nếu bản nâng cấp có migration DB mới không tương thích ngược, khôi phục bản dump trước khi nâng cấp bằng `./deploy/scripts/restore-db.sh`.
3. Trỏ lại `DMGW_BACKEND_IMAGE` / `DMGW_WEB_IMAGE` (hoặc checkout tag cũ và rebuild) rồi chạy `./deploy/scripts/prod-up.sh --env-file .env.prod`.

---

## 7. Mục chờ ghép CI/CD (GitLab Runner & Registry — Bước tiếp theo)

`docker-compose.prod.yml` và `deploy/scripts/prod-up.sh` đã khóa sẵn giao diện để nối `.gitlab-ci.yml` sau này mà **không cần sửa lại Compose**:

- **Trigger dự kiến:** Git tag dạng `PROD_V*` trên nhánh `main` (ví dụ `PROD_V1.0.0`).
- **Quy ước Image & Tag (truyền qua `.env.prod` hoặc biến môi trường khi deploy):**
  - `DMGW_BACKEND_IMAGE=<gitlab-registry>/<group>/dmgw/backend:<CI_COMMIT_TAG>`
  - `DMGW_WEB_IMAGE=<gitlab-registry>/<group>/dmgw/web:<CI_COMMIT_TAG>`
  - `SANDBOX_DEFAULT_IMAGE_TAG=<gitlab-registry>/<group>/dmgw/py-runtime:<SANDBOX_TAG>` (hoặc tag cục bộ `dmgw-py-runtime:1.0.0`)
- **Luồng Deploy chuẩn mà GitLab CI job sẽ gọi trên Ubuntu host:**
  ```bash
  docker compose -f docker-compose.prod.yml --env-file .env.prod pull api web
  ./deploy/scripts/prod-up.sh --env-file .env.prod
  ```
- **Lưu ý bảo mật cho CI/CD:** Giữ `.env.prod` và `deploy/nginx/certs/*` chỉ tồn tại trên host (hoặc GitLab Protected File Variables), tuyệt đối không đưa vào Git repository.
