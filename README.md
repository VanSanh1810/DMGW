# DMGW — Data Migration & Governance Workspace

**Data Migration & Governance Workspace (DMGW)** là nền tảng quản lý vòng đời dữ liệu cho các dự án triển khai và chuyển đổi hệ thống doanh nghiệp (EAM, ERP, CMMS, MES). Hệ thống kiểm soát dữ liệu xuyên suốt từ khâu tiếp nhận, kiểm tra chất lượng, đối soát, biến đổi bằng mã nguồn (Transformation), phê duyệt thay đổi, quản lý phiên bản đến bàn giao cho hệ thống đích.

---

## 1. Ý tưởng chính & Nguyên tắc thiết kế

Trong các dự án chuyển đổi dữ liệu doanh nghiệp, dữ liệu thường phân tán qua nhiều tệp Excel/CSV và nhiều đợt bàn giao từ nhiều phòng ban. DMGW giữ Excel/CSV làm định dạng đầu vào và đầu ra quen thuộc, nhưng chuyển toàn bộ trạng thái dữ liệu chính thức vào nền tảng quản trị có kiểm soát nhằm trả lời chính xác 7 câu hỏi cốt lõi:

1. Dữ liệu đến từ đâu?
2. Dữ liệu đã thay đổi như thế nào?
3. Ai yêu cầu thay đổi?
4. Ai thực hiện thay đổi?
5. Ai phê duyệt?
6. Thay đổi được áp dụng vào phiên bản nào?
7. Phiên bản nào đã được bàn giao?

### Các nguyên tắc bắt buộc

- **Bảo toàn dữ liệu gốc (Immutable Raw Data):** Tệp gốc tải lên được lưu trữ bất biến trên Object Storage kèm mã băm SHA-256.
- **Phiên bản bất biến (Immutable Dataset Versions):** Mọi thay đổi chính thức sau khi phê duyệt hoặc publish đều tạo `DatasetVersion` mới (lưu dạng Apache Parquet), không ghi đè dữ liệu đã phát hành.
- **Không ghi đè trực tiếp dữ liệu chính thức:** Mọi cập nhật từ người dùng hoặc tệp import đều phải đi qua quy trình kiểm soát và phê duyệt (`Change Request` / `Change Set`) hoặc quy trình kiểm tra bản nháp (`Transformation Draft` -> `Publish`).
- **Xử lý xung đột có chủ đích:** Không tự động ghi đè khi phát hiện xung đột (conflict); mọi conflict được xử lý thủ công có lưu vết.
- **Chống áp dụng trên dữ liệu lỗi thời:** Hệ thống kiểm tra khóa nguyên tử và tự động đánh dấu `UNAVAILABLE` cho các yêu cầu thay đổi khi `Base Dataset Version` hoặc `Active Schema` thay đổi; gắn cờ freshness `OUTDATED` khi dữ liệu nguồn thay đổi.
- **Truy vết bất biến (Append-Only Audit Trail):** Toàn bộ thao tác trọng yếu được ghi nhận trong cùng transaction với thay đổi dữ liệu và được khóa chỉ ghi thêm ở tầng cơ sở dữ liệu.

---

## 2. Chức năng chính của hệ thống

### Quản trị Workspace, Phân quyền & Cấu hình 2 tầng
- Quản lý **Organization**, **Project**, **Users**, **Roles** và **Permissions** theo mô hình RBAC 3 cấp (`SYSTEM`, `ORGANIZATION`, `PROJECT`) với 6 vai trò mặc định: `SYSTEM_ADMIN`, `ORG_ADMIN`, `PROJECT_ADMIN`, `DATA_OPERATOR`, `DATA_REQUESTER`, `APPROVER` (hỗ trợ gán nhiều vai trò trên cùng một thành viên).
- Quản lý cấu hình giới hạn vận hành 2 tầng (**System Config** có trần `max_ceiling_value` và **Project Config** override trong phạm vi trần cho phép) cùng danh mục **Runtime Images** cho môi trường thực thi Python.

### Dataset, Data Source & Schema Versioning
- Quản lý danh mục **Dataset**, **Data Source** (hỗ trợ tái sử dụng mã `code` sau khi `ARCHIVED`) và **Validation Rules** quản lý phiên bản độc lập (`REQUIRED`, `DATA_TYPE`, `UNIQUE`, `ENUM`, `REFERENCE`, `DATE_FORMAT`, `NUMERIC_RANGE`, `STRING_LENGTH`, `BUSINESS_KEY`).
- Quản lý **Dataset Schema Version** (`DRAFT` -> `ACTIVE` -> `ARCHIVED`) với 7 kiểu dữ liệu chuẩn (`STRING`, `INTEGER`, `DECIMAL`, `BOOLEAN`, `DATE`, `TIMESTAMP`, `JSON`) và cơ chế **Business Key Lock** khóa thay đổi khóa nghiệp vụ sau khi Dataset đã có phiên bản chính thức.

### Data Intake (Tiếp nhận, Profiling & Validation)
- Tải lên tệp `.xlsx` và `.csv` theo chế độ **Full Import** hoặc **Delta Import** (kèm `sourceScope` toàn bộ hoặc theo điều kiện lọc).
- Xử lý bất đồng bộ bằng DuckDB cô lập theo từng job: tính **Data Profiling** (tổng số dòng, trùng Business Key, thống kê từng cột) và chạy toàn bộ **Validation Rules** (phân biệt `ERROR` chặn tệp All-or-Nothing và `WARNING` cảnh báo).
- Tự động sinh và cho phép tải xuống **Error Report** chi tiết khi batch ở trạng thái `INVALID`.

### Reconciliation & Manual Conflict Resolution
- Đối soát batch hợp lệ với `DatasetVersion` hiện hành dựa trên Business Key (hỗ trợ cả khóa đơn và khóa tổ hợp), phân loại từng bản ghi: `INSERT`, `UPDATE`, `DELETE_CANDIDATE`, `UNCHANGED`, `CONFLICT`.
- Xem **Field-level Diff** trực tiếp trên tệp Diff Parquet (phân trang, lọc, tìm kiếm) và giải quyết từng conflict thủ công trước khi khởi tạo Change Request.

### Change Management (CR, Change Set, Approval & Atomic Apply)
- Hỗ trợ cả **Manual Change Request** (chỉnh sửa trực tiếp ở mức field/record) và **Import Change Request** (sinh từ kết quả đối soát, kèm quyết định xử lý `DELETE_CANDIDATE`).
- Gom nhóm các CR đã gửi vào **Change Set**, chạy kiểm tra hợp lệ tổng hợp (**Completeness & Validation**), áp dụng quy tắc **chống tự phê duyệt (Anti-Self-Approval)** và khóa hàng mức Dataset để thực thi **Two-Phase Atomic Apply** tạo phiên bản dữ liệu mới.

### Transformation, Pipeline DAG & Data Lineage
- Thiết kế **Pipeline DAG** (hỗ trợ nối tiếp, fan-in, fan-out; kiểm tra chống chu trình) kèm **Save-to-Version**, lưu tọa độ layout độc lập và **Restore** phiên bản cũ.
- Soạn thảo và quản lý phiên bản mã **Python / Pandas** với 2 lớp bảo mật cô lập:
  1. **Hybrid Dependency Allowlist:** kiểm tra AST và cô lập import trong ngữ cảnh thực thi theo danh sách thư viện cho phép của từng `RuntimeImage`.
  2. **Hardened Docker Sandbox:** thực thi container không mạng (`--network=none`), filesystem chỉ đọc (`--read-only`), chạy user non-root (`10001:10001`), giới hạn CPU/RAM/PIDs và mount `/inputs:ro`, `/outputs:rw` thông qua Docker Socket Proxy tối thiểu quyền.
- Hỗ trợ chạy thử **`EXEC_TEST`** (xem trước kết quả trên Redis với TTL 30 phút, xem log tăng dần và hủy run đang chạy) và chạy chính thức **`EXECUTE`** tạo **Multi-Output Draft** để kiểm duyệt trước khi **Atomic Publish** sang nhiều Dataset đích cùng lúc.
- **Data Lineage Viewer** dạng truy vết mở rộng từng bước (lazy expansion) theo lịch sử thực thi thực tế và chuỗi phiên bản.

### Dataset Versioning, Data Viewer, Audit, Export & Retention
- **Dataset Version History & Stateless Data Viewer:** truy vấn, lọc, sắp xếp trực tiếp dữ liệu Parquet từ S3/MinIO qua DuckDB `httpfs` mà không cache đĩa trên API server.
- **Audit History:** tra cứu sự kiện theo ngữ cảnh System / Organization / Project với đầy đủ actor, hành động, thực thể đích và `correlationId`.
- **Export & Delivery:** xuất phiên bản dữ liệu bất biến sang **XLSX** (streaming kèm sheet `_Delivery_Metadata`) hoặc **CSV** (UTF-8 BOM chuẩn RFC-4180), lưu vết **Delivery Metadata** và checksum SHA-256.
- **Retention Cleanup:** tác vụ định kỳ hàng ngày tự động dọn log kỹ thuật (`transformation_run_logs`) và báo cáo lỗi (`error_report`) quá ngưỡng `retention.days` (mặc định 90 ngày, có thể tùy chỉnh theo Project) trong khi bảo toàn tuyệt đối toàn bộ dữ liệu chính thức bất biến.

---

## 3. Kiến trúc & Công nghệ

DMGW được tổ chức theo kiến trúc **Modular Monolith** (tách biệt tiến trình **HTTP API** và **Background Worker**) trong monorepo `pnpm workspaces` + `Turborepo`:

| Thành phần | Công nghệ | Vai trò |
| --- | --- | --- |
| Backend API (`apps/backend`) | NestJS, TypeScript, Drizzle ORM, Zod, DuckDB (`httpfs`) | REST API (`/api/v1`, Swagger `/api/docs`), Auth JWT + Refresh Cookie, RBAC, truy vấn Parquet stateless |
| Background Worker (`apps/backend`) | NestJS Application Context, BullMQ, DuckDB Ephemeral, ExcelJS | Xử lý bất đồng bộ hàng đợi `data-heavy`, `transform-exec`, `maintenance` (không mở cổng HTTP) |
| Web App (`apps/web`) | Next.js 15 (App Router), React 19, Tailwind CSS v4, TanStack Query | Giao diện quản trị workspace, schema, intake, diff/conflict, CR/CS, DAG editor, workbench, lineage, export |
| Shared Package (`packages/shared`) | TypeScript | DTOs, Status enums, Permission catalog, Error codes, API envelopes |
| Python Sandbox (`runtime/python-sandbox`) | Python 3.12, Pandas, PyArrow, NumPy | Image runtime bất biến cho thực thi Transformation cô lập |
| E2E Tests (`e2e`) | Playwright (Chromium) | Kiểm thử tích hợp đầu cuối |
| Hạ tầng dữ liệu & Proxy | PostgreSQL 17, Redis 7, MinIO (S3), Docker Socket Proxy, Nginx 1.27 | Lưu trữ quan hệ, hàng đợi/cache, Object Storage Parquet, điều phối sandbox an toàn, reverse proxy same-origin |

### Cấu trúc thư mục

```text
.
├── apps/
│   ├── backend/                # NestJS API + Worker, Drizzle schema & SQL migrations, Dockerfile
│   └── web/                    # Next.js App Router frontend, Dockerfile
├── packages/
│   └── shared/                 # Hợp đồng kiểu dữ liệu, enums, quyền, mã lỗi dùng chung
├── runtime/
│   └── python-sandbox/         # Dockerfile & runner.py của curated Python runtime
├── deploy/
│   ├── nginx/                  # Cấu hình Nginx Production (HTTPS TLS) & HTTP-only
│   └── scripts/                # Scripts vận hành Ubuntu (prod-up, backup-db, restore-db, TLS)
├── docs/
│   ├── baseline/               # Tài liệu đặc tả SRS, HLD, Database Design, State Machines, API Spec
│   └── ops/                    # Hướng dẫn triển khai & vận hành Production
├── e2e/                        # Bộ kiểm thử Playwright E2E
├── scripts/                    # Scripts tiện ích cho môi trường dev & build sandbox
├── docker-compose.dev.yml      # Hạ tầng phát triển cục bộ (PostgreSQL Dev/Test, Redis, MinIO, Proxy)
└── docker-compose.prod.yml     # Stack triển khai Production hoàn chỉnh (3 mạng cô lập)
```

---

## 4. Cài đặt & Chạy môi trường phát triển (Local Development)

### Yêu cầu môi trường
- **Node.js** `>= 22.0.0` (khuyến nghị LTS 22.x)
- **pnpm** `12.x` (`corepack enable` hoặc `npm install -g pnpm@12.30.1`)
- **Docker** và **Docker Compose** (Linux / macOS / Windows Docker Desktop)

### Khởi chạy nhanh (1 lệnh)

```bash
# 1. Cài đặt dependencies
pnpm install

# 2. Build image Python Sandbox cục bộ (cần chạy 1 lần hoặc khi đổi runtime/python-sandbox)
pnpm sandbox:build

# 3. Khởi động toàn bộ hạ tầng Docker, chạy migrate + seed, và mở API + Worker + Web
pnpm dev
```

Sau khi khởi chạy thành công:
- **Web App:** `http://localhost:3000`
- **API Health:** `http://localhost:3001/api/v1/health`
- **Swagger / OpenAPI Docs:** `http://localhost:3001/api/docs`
- **MinIO Console:** `http://localhost:9001` (`dmgw_minio` / `dmgw_minio_password`)
- **Tài khoản System Admin mặc định (môi trường dev):** `admin@dmgw.local` / `ChangeMe123!`

### Chạy từng thành phần riêng lẻ

```bash
# Khởi động hạ tầng cục bộ (PostgreSQL Dev :5434, Test tmpfs :5435, Redis :6379, MinIO :9000/:9001, Proxy :2375)
docker compose -f docker-compose.dev.yml up -d

# Tạo tệp .env từ mẫu (nếu chưa chạy `pnpm dev`)
cp apps/backend/.env.example apps/backend/.env
cp apps/web/.env.example apps/web/.env

# Chạy migration và seed dữ liệu nền (idempotent)
pnpm db:migrate
pnpm db:seed

# Chạy riêng từng tiến trình ở các terminal tách biệt
pnpm dev:api
pnpm dev:worker
pnpm dev:web

# Tắt hạ tầng Docker dev
pnpm dev:down
```

### Lệnh kiểm tra chất lượng & kiểm thử

```bash
pnpm typecheck     # Kiểm tra kiểu TypeScript trên toàn monorepo
pnpm lint          # ESLint trên toàn monorepo
pnpm build         # Build @dmgw/shared, @dmgw/backend và @dmgw/web
pnpm test          # Unit tests (shared + backend)
pnpm test:int      # Backend integration tests (trên PostgreSQL test tmpfs + MinIO + Sandbox thật)
pnpm test:e2e      # Playwright Chromium E2E tests
```

---

## 5. Triển khai Production (Docker Compose trên Linux/Ubuntu)

Stack Production tại `docker-compose.prod.yml` đóng gói đầy đủ **PostgreSQL 17**, **Redis 7**, **MinIO**, **Docker Socket Proxy**, **API**, **Worker**, **Web** và **Nginx Reverse Proxy** với 3 mạng cô lập (`dmgw-edge`, `dmgw-internal`, `dmgw-sandbox-ctl`). Chỉ duy nhất `nginx` mở cổng ra host (`NGINX_HTTP_PORT=8088`, `NGINX_HTTPS_PORT=8443` mặc định, có thể tùy chỉnh để tránh trùng cổng `80`/`443` với dịch vụ khác trên cùng máy chủ).

### Các bước triển khai nhanh trên máy chủ Ubuntu

```bash
# 1. Tạo thư mục trao đổi cho Python Sandbox (UID/GID 10001 khớp user runtime của worker & sandbox)
sudo mkdir -p /var/lib/dmgw/sandbox-work /var/backups/dmgw/postgres
sudo chown 10001:10001 /var/lib/dmgw/sandbox-work
sudo chmod 750 /var/lib/dmgw/sandbox-work
chmod +x deploy/scripts/*.sh

# 2. Tạo cấu hình môi trường Production và điền đầy đủ secrets ngẫu nhiên (openssl rand -hex 32)
cp .env.prod.example .env.prod
chmod 600 .env.prod
# Chỉnh sửa .env.prod: POSTGRES_PASSWORD, REDIS_PASSWORD, MINIO_ROOT_PASSWORD,
# JWT_ACCESS_SECRET, BOOTSTRAP_ADMIN_PASSWORD, CORS_ORIGIN, cổng Nginx...

# 3. Cung cấp chứng chỉ TLS vào deploy/nginx/certs/ (server.crt & server.key)
#    hoặc tạo chứng chỉ tự ký cho mạng VPN nội bộ:
./deploy/scripts/generate-self-signed-tls.sh dmgw.internal <IP_SERVER>

# 4. Build image Python Sandbox trên Docker host
docker build -t dmgw-py-runtime:1.0.0 runtime/python-sandbox

# 5. Build app images, chạy migrate + seed lần đầu và khởi chạy toàn bộ stack
./deploy/scripts/prod-up.sh --env-file .env.prod --build --seed
```

Sau khi triển khai lần đầu, đăng nhập bằng tài khoản `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` và **đổi mật khẩu ngay**.

### Sao lưu & Khôi phục

```bash
# Sao lưu PostgreSQL (định dạng custom + checksum SHA-256, tự dọn bản cũ hơn 14 ngày)
./deploy/scripts/backup-db.sh --env-file .env.prod --backup-dir /var/backups/dmgw/postgres --retention-days 14

# Khôi phục PostgreSQL (có bước xác nhận trước khi ghi đè)
./deploy/scripts/restore-db.sh /var/backups/dmgw/postgres/<ten-file>.dump --env-file .env.prod
```

Xem hướng dẫn chi tiết về quy hoạch tài nguyên, cấu hình reverse proxy sau Nginx khác, nâng cấp phiên bản, rollback và backup MinIO tại [docs/ops/PRODUCTION_DEPLOY.md](docs/ops/PRODUCTION_DEPLOY.md).

---

## 6. Tài liệu kỹ thuật tham chiếu

- **Đặc tả sản phẩm & kiến trúc:** thư mục [docs/baseline/](docs/baseline/) (SRS, HLD, Database Design, State Machines, API Specification)
- **Hướng dẫn triển khai & vận hành Production:** [docs/ops/PRODUCTION_DEPLOY.md](docs/ops/PRODUCTION_DEPLOY.md)
