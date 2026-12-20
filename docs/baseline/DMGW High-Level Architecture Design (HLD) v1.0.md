# HIGH-LEVEL ARCHITECTURE DESIGN (HLD)

**ARCHITECTURE BASELINE – MVP TECHNICAL SPECIFICATION**\
**Data Migration & Governance Workspace (DMGW) – Version 1.0 Final**

| Thuộc tính tài liệu | Thông tin chi tiết |
| :--- | :--- |
| **Tên sản phẩm** | Data Migration & Governance Workspace (DMGW) |
| **Phiên bản tài liệu** | Version 1.0 - Final Architecture Baseline |
| **Căn cứ nghiệp vụ** | Software Requirements Specification (SRS) v1.0 – Final |
| **Phạm vi áp dụng** | Kiến trúc hệ thống, lưu trữ, xử lý nền, cô lập Sandbox, đồng thời (Concurrency) và bảo mật RBAC cho phiên bản MVP |
| **Mục đích sử dụng** | Cơ sở kỹ thuật chính thức để triển khai Bước 2 (ERD & PostgreSQL Schema), Bước 3 (State Machines) và Bước 4 (API Specification) |

---

## 1. Tổng quan Kiến trúc & Nguyên tắc Thiết kế

Kiến trúc tổng thể của DMGW được thiết kế theo mô hình **Modular Monolith** kết hợp tiến trình **Worker bất đồng bộ** và môi trường thực thi **Python Sandbox cô lập**. Thiết kế này tối ưu độ tin cậy, bảo toàn tính nhất quán ACID cho quy trình quản trị dữ liệu và đáp ứng quy mô mục tiêu lên tới **500.000 bản ghi** trên mỗi Dataset mà không phát sinh độ phức tạp vận hành của Microservices.

### Nguyên tắc kiến trúc cốt lõi

* **Tách biệt rõ Metadata và Data Storage:** PostgreSQL chỉ giữ trạng thái quản trị, workflow, RBAC và Audit (ACID); dữ liệu bảng quy mô lớn và file gốc lưu bất biến trên Object Storage (S3/MinIO) dưới định dạng Apache Parquet.
* **Stateless Compute với DuckDB:** DuckDB đóng vai trò động cơ tính toán tạm thời, tuyệt đối không dùng chung một file DuckDB giữa nhiều Worker.
* **Cô lập tuyệt đối mã người dùng:** Mã Python chạy trong Docker Container tạm thời không có kết nối mạng và không có quyền truy cập trực tiếp cơ sở dữ liệu.
* **Tuần tự hóa thay đổi theo Dataset:** Mọi thao tác làm thay đổi phiên bản dữ liệu hoặc Schema đều được đồng bộ hóa bằng khóa ở tầng PostgreSQL để triệt tiêu Race Condition.

### Thành phần hệ thống & Công nghệ

| Thành phần hệ thống | Công nghệ & Vai trò kiến trúc |
| :--- | :--- |
| **Frontend Web App** | Next.js, TypeScript, TanStack Query (Smart Polling), Tailwind CSS |
| **Backend API & Worker** | NestJS (Modular Monolith), REST API, Worker Process tách biệt cùng codebase |
| **Metadata Database** | PostgreSQL (ACID, Row-Level Lock, Idempotency, Permission-based RBAC, Append-only Audit) |
| **OLAP Compute Engine** | DuckDB nhúng (Ephemeral per Job trên Worker; Stateless `httpfs` trên API) |
| **Object Storage** | S3-compatible / MinIO (Raw files bất biến, DatasetVersion Parquet, Diff Parquet, Error Reports) |
| **Message Queue** | Redis + BullMQ (3 hàng đợi chuyên biệt: `data-heavy`, `transform-exec`, `maintenance`) |
| **Transformation Runtime** | Python + Pandas DataFrame chạy trong Ephemeral Docker Container qua Docker Socket Proxy |

---

## 2. Cấu trúc Modular Monolith & Process Topology

### 2.1. Tổ chức mã nguồn (Monorepo)

Hệ thống sử dụng cấu trúc **Monorepo** (`pnpm workspaces` / `Turborepo`) để chia sẻ trực tiếp các định nghĩa TypeScript types, danh mục Permission keys, mã lỗi chuẩn và Enum trạng thái giữa Frontend và Backend:

* `apps/web`: Ứng dụng giao diện Next.js.
* `apps/backend`: Ứng dụng NestJS chứa đồng thời API Server và Worker Consumers.
* `packages/shared`: Thư viện dùng chung (DTO contracts, Permission constants, Status enums, Error codes).
* `runtime/python-sandbox`: Dockerfile xây dựng Curated Runtime Image và runner script cho Python Sandbox.

### 2.2. Phân rã 10 Domain Modules & Quy tắc giao tiếp

Mã nguồn `apps/backend` được phân rã thành 10 Domain Modules độc lập đặt trên lớp `core/infrastructure` (PostgreSQL, DuckDB, S3/MinIO, BullMQ):

| Module | Trách nhiệm nghiệp vụ chính |
| :--- | :--- |
| `iam` | Authentication (JWT/Refresh Token), User, Role, Permission-based RBAC & Guards |
| `workspace` | Quản lý Organization, Project và thành viên dự án (`ProjectMember`) |
| `config` | Cấu hình ngưỡng vận hành 2 tầng (`SystemConfig`, `ProjectConfig`) và Runtime Image Allowlist |
| `dataset` | Dataset, DataSource, `DatasetSchemaVersion` và cơ chế khóa Business Key |
| `intake` | Upload XLSX/CSV, `DataBatch`, Profiling, Validation và chặn `INVALID` ở cấp file |
| `reconciliation` | Đối soát theo Business Key, Field-level Diff và Manual Conflict Resolution |
| `change-management` | Change Request, Change Set, Completeness Check, Approval, Atomic Auto-Apply và `UNAVAILABLE` |
| `versioning` | Quản lý `DatasetVersion` bất biến, xem dữ liệu phân trang và Export/Delivery |
| `pipeline` | Pipeline DAG, `PipelineVersion`, `TransformationVersion`, Draft, Async Execution, `OUTDATED` và Lineage |
| `audit` | Ghi nhận và truy vấn `AuditEvent` theo nguyên tắc append-only |

**Quy tắc giao tiếp chéo module:** Áp dụng mô hình **Strict Service Facade + Shared DB Transaction (Unit of Work)**. Các module chỉ giao tiếp thông qua Service/Facade được export (cấm truy vấn trực tiếp bảng dữ liệu của module khác). Các luồng bắt buộc nguyên tử (như Approve CR/CS, Publish Draft, Activate Schema) truyền chung `TransactionContext` để toàn bộ thay đổi trạng thái và Audit cùng commit hoặc cùng rollback trong một giao dịch PostgreSQL duy nhất.

### 2.3. Process Topology & BullMQ Queue Topology

Từ cùng một mã nguồn NestJS, hệ thống build thành **1 Docker image duy nhất** nhưng triển khai thành **2 tiến trình riêng biệt** qua hai entrypoint:

* `main.api.ts` (API Process): Chỉ nạp HTTP Controllers, Auth/RBAC Guards và DuckDB `httpfs` reader; không chạy BullMQ Consumers.
* `main.worker.ts` (Worker Process): Chỉ nạp BullMQ Consumers, DuckDB local compute và Docker Sandbox Runner; không mở cổng HTTP.

Hệ thống tách thành **3 hàng đợi BullMQ chuyên biệt** theo đặc tính tải tài nguyên để tránh nghẽn chéo:

| Tên Queue | Nhóm tác vụ đảm nhiệm | Đặc tính vận hành |
| :--- | :--- | :--- |
| `data-heavy` | Import, Profiling, Validation, Reconciliation, Pha 2 Atomic Apply, Export XLSX/CSV | Tốn CPU/RAM DuckDB và ổ đĩa tạm cục bộ; giới hạn concurrency thấp (2–4 job/worker). |
| `transform-exec` | Exec Test và Execute mã Python Transformation | Điều phối Docker Sandbox (có thể chạy tới 10 phút); tách riêng để không làm treo job Import/Export. |
| `maintenance` | Dọn Retention 90 ngày, giải cứu Zombie Lock, dọn Container/S3/Idempotency rác | Chạy định kỳ theo lịch (cron) với tải nhẹ, độc lập với tác vụ người dùng. |

---

## 3. Chiến lược Lưu trữ Dữ liệu & Cô lập DuckDB

### 3.1. Lưu trữ Snapshot của DatasetVersion

Mỗi `DatasetVersion` đã publish được lưu trữ thành một file **Apache Parquet bất biến** trên Object Storage (S3/MinIO). PostgreSQL chỉ lưu bản ghi metadata gồm `version_id`, `s3_key`, `content_hash`, `record_count`, `schema_version_id` và thông tin truy vết nguồn gốc. Định dạng Parquet giúp nén dung lượng cao, đọc/ghi trực tiếp tốc độ cao từ cả DuckDB và Python Pandas, đồng thời giữ PostgreSQL gọn nhẹ khi số lượng phiên bản tăng lên.

### 3.2. Cơ chế cô lập và vận hành DuckDB

* **Luồng Worker (Ephemeral DuckDB per Job):** Mỗi BullMQ Job khởi tạo một instance DuckDB hoàn toàn riêng biệt (`:memory:` kèm `memory_limit` và `temp_directory = /tmp/jobs/{jobId}/duckdb` để tự spill-to-disk khi cần). Worker tải các file input từ S3/MinIO về `/tmp/jobs/{jobId}/`, xử lý cục bộ để đạt tốc độ cao và ổn định cho các phép JOIN nhiều lượt, đẩy file kết quả lên S3/MinIO rồi đóng DuckDB và xóa sạch thư mục tạm. Cơ chế này triệt tiêu hoàn toàn lỗi single-writer lock của DuckDB.
* **Luồng API Server (Stateless `httpfs`):** Khi người dùng xem bảng dữ liệu phân trang (tối đa 200 dòng/trang), lọc hoặc sắp xếp trên UI, API Server sử dụng DuckDB in-memory kết hợp extension `httpfs` đọc trực tiếp trên file Parquet tại S3/MinIO. Nhờ Column Pruning và Predicate Pushdown của Parquet, API chỉ đọc đúng các cột và Row Group cần thiết mà không cần lưu disk cache cục bộ, giúp API Server hoàn toàn stateless.

### 3.3. Lưu trữ ValidationResult, ReconciliationItem và ChangeRequestItem

* **ValidationResult (`DataBatch` bị từ chối `INVALID`):** Toàn bộ chi tiết dòng lỗi được Worker xuất thành file CSV/Parquet lưu trên S3/MinIO (`error_report_s3_key`) để người dùng tải về sửa file nguồn; PostgreSQL chỉ lưu `error_count` và `error_summary` theo từng loại rule. File báo cáo lỗi được dọn tự động theo chính sách Retention (mặc định 90 ngày).
* **ReconciliationItem & ChangeRequestItem (Mô hình Hybrid):**
  * **Manual CR (tạo thủ công):** Lưu trực tiếp từng item thay đổi trong bảng PostgreSQL.
  * **Import CR (quy mô lớn tới 500.000 dòng):** Toàn bộ tập dòng diff được lưu dưới dạng file Parquet trên S3/MinIO (`business_key`, `classification`, `old_values`, `new_values`). PostgreSQL chỉ lưu bảng thống kê (summary counts) cùng các bản ghi cần tương tác nghiệp vụ của người dùng (quyết định xử lý `CONFLICT` và lựa chọn Confirm Delete / Keep cho `DELETE_CANDIDATE`). Khi chạy CS Validation hoặc Atomic Apply, DuckDB đọc trực tiếp Base Parquet kết hợp các Diff Parquet và Manual Items để xử lý tổng hợp trong vài giây.

---

## 4. Kiến trúc Python Sandbox Runner

### 4.1. Cơ chế cô lập (Ephemeral Docker Container)

Mỗi lần chạy Exec Test hoặc Execute được Worker khởi tạo thành một **Docker Container tạm thời** riêng biệt thông qua **Docker Socket Proxy** (giới hạn API tối thiểu, không cấp quyền root Docker daemon trực tiếp cho Worker). Container chạy với các cờ bảo mật bắt buộc:

* `--network=none`: Ngắt hoàn toàn kết nối mạng; mã người dùng không thể gọi Internet, không thể truy cập PostgreSQL, Redis hay S3/MinIO.
* `--read-only` và user `non-root`: Hệ thống tệp gốc chỉ đọc, ngăn ghi đè môi trường runtime.
* `--cpus`, `--memory`, `--pids-limit`: Áp cứng giới hạn CPU, RAM theo cấu hình System/Project (mặc định 2 vCPU, 4 GB RAM) và chặn fork-bomb.
* Gắn Docker labels quản lý (`dmgw.managed=true`, `dmgw.execution_id`, `dmgw.expires_at`) phục vụ giám sát và dọn rác tự động.

### 4.2. Cơ chế truyền nhận DataFrame (Bind Mount)

Worker chuẩn bị thư mục cô lập `/tmp/dmgw-jobs/{jobId}/` gồm các file Input Parquet tải từ S3/MinIO, tệp `context.json` và mã nguồn `user_code.py`. Khi khởi tạo Sandbox, Worker mount `/inputs` ở chế độ `read-only` và `/outputs` ở chế độ `read-write`. Runner script bên trong container nạp từng file Input Parquet vào Pandas DataFrame theo đúng tên trong Input Contract, gọi hàm `transform(inputs, context)` và ghi các DataFrame đầu ra thành `/outputs/{output_name}.parquet` kèm `manifest.json`. Sau khi container kết thúc, Worker kiểm tra Output Contract và Active Schema, đẩy artifact lên S3/MinIO (với Execute) và xóa sạch thư mục tạm.

### 4.3. Quản lý Python Dependency Allowlist (Hybrid Policy)

Hệ thống áp dụng mô hình **Single Curated Immutable Runtime Image + Import Guard**. System Admin quản trị danh sách package được phê duyệt (kèm phiên bản cố định) và build thành các Runtime Image bất biến gắn tag phiên bản (ví dụ `dmgw-py-runtime:1.0.0`). Mỗi `TransformationVersion` lưu cố định `runtime_image_tag` và `dependency_manifest` (tập con package được chọn). Khi thực thi, Runner script kích hoạt Import Guard chặn import mọi thư viện nằm ngoài manifest đã khai báo, đảm bảo không cài đặt package từ Internet lúc chạy và tái lập chính xác 100% kết quả lịch sử.

---

## 5. Kiểm soát Đồng thời (Concurrency), Locking & Idempotency

### 5.1. Cơ chế khóa cấp Dataset (PostgreSQL Row-Level Lock)

Mọi thao tác làm thay đổi hoặc phụ thuộc trực tiếp vào phiên bản hiện tại của Dataset (Submit CR, Approve CR/CS, Publish Transformation Draft, Activate Schema Version) đều bắt đầu giao dịch PostgreSQL bằng lệnh khóa dòng độc quyền trên bảng `datasets`:

```sql
SELECT id, current_version_id, active_schema_version_id, pending_commit_id
FROM datasets
WHERE id = ANY ($1)
ORDER BY id ASC
FOR UPDATE;
```

Việc ép thứ tự khóa `ORDER BY id ASC` khi Publish Draft ghi đồng thời vào nhiều Output Dataset giúp triệt tiêu hoàn toàn nguy cơ deadlock. Khóa vật lý chỉ được giữ trong thời gian cực ngắn (< 100ms) cho các kiểm tra và cập nhật metadata; tuyệt đối không chạy DuckDB hoặc upload S3 bên trong transaction đang giữ `FOR UPDATE`.

### 5.2. Two-Phase Async Commit cho Atomic Approve CR/CS

Để xử lý việc dựng file Parquet mới (tốn 5–30 giây) mà không giữ DB lock lâu hay gây timeout HTTP, thao tác Approve CR/CS vận hành theo mô hình **Two-Phase Async Commit** sử dụng trạng thái nội bộ `APPLYING` và khóa logic trên bảng `datasets`:

1. **Pha 1 – API Accept (< 100ms):** Khóa dòng `datasets` bằng `FOR UPDATE`; kiểm tra `pending_commit_id IS NULL`, quyền Approver, chống tự phê duyệt, Base Version còn mới nhất, Completeness Check đạt 100% và không còn conflict. Cập nhật `datasets.pending_commit_id = commit_id`, `lock_expires_at = NOW() + 2 phút`, chuyển CR/CS sang `APPLYING`, đẩy job vào queue `data-heavy`, commit transaction và trả về `202 Accepted`. Trong thời gian khóa logic đang bật, mọi thao tác ghi khác trên cùng Dataset bị từ chối nhanh với mã `409 Conflict`.
2. **Pha 2 – Worker Materialize (Async, không giữ DB lock):** Worker tải Base Parquet và các Diff Parquet / Manual Items, chạy DuckDB dựng file `DatasetVersion` Parquet mới, tính `content_hash` và upload lên S3/MinIO.
3. **Pha 3 – Finalize DB Commit (< 100ms):** Worker mở DB transaction, khóa dòng `datasets` bằng `FOR UPDATE`, thực hiện Fencing Check (`pending_commit_id == commit_id`), tạo bản ghi `DatasetVersion` (`PUBLISHED`), cập nhật `current_version_id`, chuyển CR/CS thành `APPLIED`, chuyển các CR/CS cũ sang `UNAVAILABLE`, gắn cờ `OUTDATED` cho output transformation liên quan, giải phóng `pending_commit_id` và ghi Audit Event.

### 5.3. Kiến trúc Idempotency-Key

Áp dụng bắt buộc cho các thao tác ghi trọng yếu (Import, Approve CR/CS, Execute, Publish) thông qua bảng `idempotency_keys` trên PostgreSQL với khóa duy nhất `(idempotency_key, actor_id, method, endpoint)`:

* **Khi tiếp nhận request:** Chèn bản ghi `IN_PROGRESS` kèm `request_hash` (SHA-256). Nếu trùng key nhưng khác payload trả về `422`/`409`; nếu đang `IN_PROGRESS` trả về `409 Conflict`; nếu đã `COMPLETED` trả lại nguyên vẹn `response_status` và `response_body` đã lưu.
* **Cập nhật nguyên tử:** Lệnh cập nhật sang `COMPLETED` được thực thi chung DB transaction với giao dịch nghiệp vụ để triệt tiêu lỗi dual-write. Nếu lỗi hạ tầng 5xx, bản ghi `IN_PROGRESS` được giải phóng để Client có thể retry.
* **TTL & Dọn dẹp:** Thời hạn lưu giữ (TTL) mặc định là **24 giờ** và cho phép cấu hình động tại `SystemConfig`; bản ghi hết hạn được dọn định kỳ qua queue `maintenance`.

---

## 6. Giao tiếp Bất đồng bộ (Async UX), Cancel & Phục hồi Lỗi Worker

### 6.1. Cập nhật trạng thái & Hủy tác vụ

* **Smart Polling (Frontend):** Next.js sử dụng TanStack Query (`refetchInterval` 2–3 giây) để cập nhật trạng thái khi job ở `QUEUED`, `RUNNING` hoặc `APPLYING`, và tự động dừng polling khi về trạng thái kết thúc. Màn hình xem log thực thi poll theo offset để chỉ tải phần log mới phát sinh.
* **Hủy tác vụ (Cancel):** Với job đang `QUEUED`, API chuyển trạng thái DB sang `CANCELLED` và gỡ khỏi BullMQ. Với job đang `RUNNING`, API đặt trạng thái `CANCELLING`; Worker thực hiện heartbeat kiểm tra cờ này mỗi 1–2 giây, ngay khi phát hiện sẽ gọi `docker kill`, dọn thư mục tạm và cập nhật DB sang `CANCELLED` (giữ nguyên Draft cũ).

### 6.2. Chính sách Technical Retry & Lease Extension

* **Phân tách lỗi:** Mọi lỗi nghiệp vụ, dữ liệu `INVALID`, lỗi code Python (`FAILED`), `TIMEOUT`, `CANCELLED` đều throw `UnrecoverableError` (tuyệt đối không auto-retry).
* **Quy tắc Retry theo loại job:**
  * **Pha 2 `APPLYING`:** Không auto-retry. Gặp bất kỳ lỗi nào là rollback trạng thái về `READY_FOR_APPROVAL` / `SUBMITTED` và nhả khóa Dataset ngay lập tức để Approver chủ động thao tác lại.
  * **Nhóm `data-heavy` đọc/tạo artifact (Profiling, Validation, Reconciliation, Export):** Auto-retry tối đa 2 lần (backoff 5s → 15s) khi gặp lỗi hạ tầng tạm thời.
  * **Nhóm `transform-exec`:** Chỉ auto-retry tối đa 1 lần nếu gặp `SYSTEM_ERROR` xảy ra trước thời điểm container Sandbox bắt đầu chạy mã người dùng.
* **Heartbeat Lease Extension cho khóa `APPLYING`:** Đặt `lock_expires_at` ban đầu là 2 phút. Trong suốt Pha 2, Worker định kỳ gia hạn thêm 2 phút sau mỗi 30 giây. Nếu Worker bị crash/OOM kill đột ngột, tối đa sau 2 phút Cron sẽ giải cứu khóa; nếu job hợp lệ chạy lâu hơn 2 phút, khóa vẫn được gia hạn liên tục và bảo vệ bằng Fencing Check ở Pha 3.

### 6.3. Cơ chế dọn rác 3 tầng & Quản lý Log kỹ thuật

* **Tầng Docker Sandbox:** Cron trong queue `maintenance` chạy mỗi 5 phút quét các container gắn label `dmgw.managed=true` đã quá hạn `dmgw.expires_at` để gọi `docker rm -f` và đánh dấu các Execution treo sang `SYSTEM_ERROR`.
* **Tầng đĩa tạm Worker:** Mỗi Worker process tự dọn thư mục rác tại `/tmp/jobs` và `/tmp/dmgw-jobs` khi khởi động lại và theo lịch mỗi 15 phút.
* **Tầng S3/MinIO (Outbox Sweeper):** Sử dụng bảng `pending_artifact_cleanups` trong PostgreSQL theo dõi các file tạm/artifact Draft bị thay thế hoặc từ lần Apply thất bại. Cron trong queue `maintenance` gọi `DeleteObject` tới S3 cho đến khi dọn sạch.
* **Log kỹ thuật & Failed Jobs:** Stacktrace kỹ thuật đẩy ra stdout/file log cho hệ thống logging bên ngoài (không lưu vào PostgreSQL). BullMQ giữ failed jobs trong Redis giới hạn ngắn (tối đa 7 ngày hoặc 1.000 jobs) phục vụ chẩn đoán nhanh.

---

## 7. Kiến trúc Phân quyền (RBAC) & Authentication

### 7.1. Phân tầng Scope & Quan hệ Multi-Role

Hệ thống RBAC thiết kế theo mô hình **Permission-based** tách biệt **3 Scope**:

* `SYSTEM`: System Admin quản trị `SystemConfig`, Runtime Allowlist, Organization.
* `ORGANIZATION`: Org Admin quản trị user và tạo Project.
* `PROJECT`: 4 vai trò MVP (`Project Admin`, `Data Operator`, `Data Requester`, `Approver`; sẵn sàng mở rộng Custom Role sau MVP).

Một `ProjectMember` được phép gán **nhiều Role đồng thời** trong cùng một Project; quyền hiệu lực là phép hợp (**Union**) của toàn bộ Permission thuộc các Role đó.

### 7.2. Kiểm tra quyền 2 lớp ở Backend

* **Lớp 1 – Permission Guard (RBAC tĩnh):** Kiểm tra mã quyền dạng `<resource>:<action>` (ví dụ `dataset:read`, `cs:approve`, `transform:publish`) gắn qua decorator trên Controller. Guard tự động resolve `project_id` từ tài nguyên đích để chống lỗ hổng IDOR giữa các Project.
* **Lớp 2 – Domain Policy Guard (ABAC động):** Thực thi các quy tắc phụ thuộc ngữ cảnh dữ liệu như `AntiSelfApprovalPolicy` (cấm Requester tự phê duyệt CR/CS của mình) và `DraftPublishPolicy` (cho phép tự Publish ở MVP, sẵn sàng bật kiểm soát phê duyệt nhiều cấp sau MVP).

### 7.3. Authentication & Chiến lược tải quyền

* **Token Lifecycle:** Sử dụng JWT Access Token ngắn hạn (15 phút, stateless, chỉ chứa `user_id` và `system_role`) kết hợp Refresh Token dài hạn (7 ngày, lưu dạng hash trong bảng `refresh_tokens` trên PostgreSQL, hỗ trợ Refresh Token Rotation và thu hồi tức thì khi đăng xuất hoặc khóa tài khoản).
* **Tải Permission trực tiếp (Không cache ở MVP):** Trên mỗi request cần kiểm tra quyền Project, Backend truy vấn trực tiếp bảng phân quyền trong PostgreSQL (có composite index). Phương án này đảm bảo mọi thay đổi hoặc thu hồi quyền có hiệu lực tức thì 100% mà không phát sinh rủi ro lệch cache.

---

## 8. Bảng Tổng hợp Quyết định Kiến trúc (ADR Summary)

| Mã | Hạng mục kiến trúc | Phương án cuối cùng đã chốt (Confirmed) |
| :--- | :--- | :--- |
| **HLD-1A** | Lưu trữ `DatasetVersion` Snapshot | Apache Parquet bất biến trên S3/MinIO; PostgreSQL lưu metadata, `s3_key`, `content_hash`. |
| **HLD-1B** | Cô lập & Vận hành DuckDB | Worker dùng Ephemeral DuckDB per Job tải file về đĩa tạm cục bộ; API dùng DuckDB `httpfs` stateless. |
| **HLD-1C** | Lưu trữ Validation & Diff Items | Batch Error Report xuất file lên S3/MinIO; Diff & CR Items dùng mô hình Hybrid (Manual CR trong Postgres, Import CR dạng Parquet Diff + quyết định tương tác trong Postgres). |
| **HLD-2A** | Tổ chức Repository | Monorepo (`pnpm workspaces` / `Turborepo`) chia sẻ types, permissions và enums. |
| **HLD-2B** | Giao tiếp Modular Monolith | 10 Domain Modules giao tiếp qua Strict Service Facade + Shared DB Transaction (Unit of Work). |
| **HLD-2C** | Process & Queue Topology | 1 Docker image, 2 entrypoint (`main.api.ts`, `main.worker.ts`); 3 queue BullMQ (`data-heavy`, `transform-exec`, `maintenance`). |
| **HLD-3A** | Cô lập Python Sandbox | Ephemeral Docker Container per Execution qua Docker Socket Proxy (`--network=none`, `read-only`, cgroups limits, `non-root`). |
| **HLD-3B** | Truyền nhận DataFrame | Bind mount thư mục tạm theo job (`/inputs` read-only, `/outputs` read-write). |
| **HLD-3C** | Python Dependency Allowlist | Single Curated Immutable Runtime Image theo version nền tảng + Import Guard theo manifest. |
| **HLD-4A** | Khóa chống Race Condition | PostgreSQL Row-Level Lock (`SELECT ... FOR UPDATE` trên `datasets`, `ORDER BY id ASC`). |
| **HLD-4B** | Atomic Approve CR/CS | Two-Phase Async Commit với trạng thái `APPLYING` và khóa logic `pending_commit_id`. |
| **HLD-4C** | Kiến trúc Idempotency-Key | Bảng `idempotency_keys` trên PostgreSQL cập nhật chung DB transaction; TTL mặc định 24h, cấu hình ở cấp System. |
| **HLD-5A/B** | Async UX & Cancel Signal | Smart Polling (TanStack Query 2–3s, log theo offset); Worker Heartbeat kiểm tra `CANCELLING` mỗi 1–2s. |
| **HLD-5C** | Retry, Lease & Cleanup | Không auto-retry Pha 2 `APPLYING`; Heartbeat Lease Extension (2 phút, gia hạn 30s) + Fencing Check; dọn rác 3 tầng kèm `pending_artifact_cleanups`; stacktrace ra stdout/file log. |
| **HLD-6A-D** | RBAC & Authentication | 3 Scope + Multi-Role (Union); 2 lớp Guard (Permission + Domain Policy); JWT Access (15m) + Refresh Token Rotation (7d trên Postgres); query quyền trực tiếp Postgres. |