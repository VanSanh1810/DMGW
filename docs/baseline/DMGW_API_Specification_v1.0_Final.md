**REST API BASELINE • MVP TECHNICAL SPECIFICATION**

**REST API SPECIFICATION & CONTRACT BASELINE**

Data Migration & Governance Workspace (DMGW) | Version 1.0 – Final Baseline

| Thuộc tính tài liệu | Thông tin chi tiết |
| --- | --- |
| Tên sản phẩm | Data Migration & Governance Workspace (DMGW) |
| Phiên bản tài liệu | Version 1.0 – Final REST API Baseline (113 Endpoints, 4 cụm API) |
| Tài liệu căn cứ | DMGW_SRS_v1.0_Final.docx, DMGW HLD v1.0 Final, DMGW_Database_Design_v1.0_Final.docx, DMGW_State_Machines_v1.0_Final.docx |
| Giao thức & Shared Types | RESTful JSON (/api/v1), camelCase, shared DTO/Enums/ErrorCodes tại packages/shared (Monorepo NestJS + Next.js) |
| Mục đích sử dụng | Hợp đồng giao tiếp chính thức giữa Frontend (Next.js / TanStack Query) và Backend (NestJS API Server) trong giai đoạn triển khai MVP |

**1\. Quy ước REST API Toàn hệ thống & Chuẩn Xử lý Lỗi**

| Hạng mục quy ước | Tiêu chuẩn áp dụng toàn hệ thống |
| --- | --- |
| Base Path & Versioning | /api/v1 — Mọi endpoint nghiệp vụ gắn tiền tố /api/v1. Thiết kế URL theo mô hình Shallow / Flat (API-2A) khớp với SRS 13.2. |
| Định dạng dữ liệu & Naming | JSON UTF-8, đặt tên trường theo camelCase (API-1A). Toàn bộ khóa chính/khóa ngoại BIGINT từ PostgreSQL được serialize thành kiểu string để bảo toàn độ chính xác trên JavaScript/TypeScript. Mọi mốc thời gian dùng chuẩn ISO-8601 UTC. |
| Response Envelope | • Tài nguyên đơn lẻ: { "data": { ... } }• Danh sách phân trang: { "data": [...], "meta": { "page", "limit", "total", "totalPages" } }• Tác vụ bất đồng bộ (HTTP 202 Accepted): { "data": { "jobId", "resourceId", "status": "QUEUED" \| "APPLYING" } } |
| Chiến lược Pagination (Hybrid) | • Offset Pagination (?page=1&limit=20): Áp dụng cho bảng quản trị (tối đa 100 dòng/trang) và màn hình xem dữ liệu Parquet / Diff (mặc định 50, tối đa 200 dòng/trang).• Cursor Pagination ({ cursor, limit }): Áp dụng riêng cho mở rộng đồ thị Lineage 1-hop (POST /api/v1/lineage/expand, tối đa 50 nodes/lần).• Offset tuyến tính (?afterOffset=0&limit=100): Áp dụng cho Smart Polling log thực thi Python (GET /api/v1/runs/:runId/logs). |
| Headers bắt buộc & Truy vết | • Authorization: Bearer <accessToken> (JWT 15 phút).• Idempotency-Key: <string <= 128 ký tự> — bắt buộc trên 4 nhóm ghi trọng yếu (Import, Approve CR/CS, Execute Transformation, Publish Draft); TTL mặc định 24h (cấu hình tại SystemConfig).• X-Correlation-Id: <UUID> (tùy chọn từ client; nếu không gửi, API Gateway/Middleware tự sinh) để nối dấu vết xuyên suốt vào audit_events. |
| Authentication & Token Lifecycle | Access Token (15 phút, stateless JWT) giữ trong memory ở Frontend và gửi qua Bearer header. Refresh Token (7 ngày, lưu SHA-256 hash trên refresh_tokens) truyền qua Cookie HttpOnly; SameSite=Lax; Path=/api/v1/auth với cơ chế Refresh Token Rotation & phát hiện Reuse Attack (API-1E). |
| Upload & Download File | Upload file XLSX/CSV dùng multipart/form-data stream trực tiếp qua API Server lên MinIO/S3 kèm tính SHA-256 checksum. Download báo cáo lỗi Batch/CS và file Export XLSX/CSV stream trực tiếp qua API Server sau khi kiểm tra quyền RBAC, giữ MinIO/S3 hoàn toàn kín trong mạng nội bộ (API-1D). |

**1.1. Chuẩn Error Envelope & Danh mục Mã lỗi chuẩn (packages/shared)**

| HTTP Status | Mã lỗi chuẩn (error.code) |
| --- | --- |
| 400 Bad Request | VALIDATION_ERROR, INVALID_FILE_FORMAT, FILE_SIZE_EXCEEDED, DAG_CYCLE_DETECTED, DAG_NODE_LIMIT_EXCEEDED, CONFIG_EXCEEDS_CEILING |
| 401 Unauthorized | UNAUTHORIZED, TOKEN_EXPIRED, INVALID_REFRESH_TOKEN, REFRESH_TOKEN_REUSE_DETECTED |
| 403 Forbidden | FORBIDDEN, SELF_APPROVAL_FORBIDDEN, USER_SUSPENDED |
| 404 Not Found | RESOURCE_NOT_FOUND |
| 409 Conflict | DATASET_LOCKED, IDEMPOTENCY_IN_PROGRESS, IDEMPOTENCY_PAYLOAD_MISMATCH, COMPLETENESS_CHECK_FAILED, CONCURRENT_EXECUTION_EXISTS, TARGET_VERSION_CHANGED, BUSINESS_KEY_LOCKED, INVALID_STATE_TRANSITION, STALE_BASE_VERSION, SCHEMA_MISMATCH, DUPLICATE_RESOURCE_CODE |
| 410 Gone | EXEC_TEST_RESULT_EXPIRED (kết quả preview tạm của EXEC_TEST trên Redis đã quá TTL 30 phút) |
| 422 Unprocessable Entity | OPEN_CONFLICTS_EXIST, UNRESOLVED_DELETE_CANDIDATES, OUTPUT_CONTRACT_MISMATCH, DISALLOWED_DEPENDENCY, EMPTY_CHANGE_REQUEST |

**2\. Danh mục Permission Chuẩn & Cơ chế Bảo vệ 2 Lớp**

| Kiến trúc Kiểm tra Quyền 2 Lớp tại NestJS Backend (HLD-6B)• Lớp 1 — Permission Guard (RBAC tĩnh): Gắn qua decorator @RequirePermission('<resource>:<action>') trên từng Controller handler. Với tài nguyên cấp Project/Org, Guard tự động resolve project_id / organization_id từ tài nguyên đích trong DB (chống IDOR chéo Project), gọi WorkspaceFacade lấy tập role_id đang ACTIVE (Multi-Role Union) rồi truy vấn trực tiếp role_permissions JOIN permissions trên PostgreSQL (không cache ở MVP để thu hồi quyền tức thì 100%).• Lớp 2 — Domain Policy Guard (ABAC động): Thực thi AntiSelfApprovalPolicy (cấm Requester tự phê duyệt CR độc lập hoặc CS chứa CR của mình -> 403 SELF_APPROVAL_FORBIDDEN) và DraftPublishPolicy (cho phép tự Publish ở MVP nếu có quyền transform:publish, giữ ranh giới mở rộng phê duyệt nhiều cấp sau MVP). |
| --- |

| Scope | Danh mục Permission (<resource>:<action>) |
| --- | --- |
| SYSTEM (6 quyền) | org:create, org:manage, system_config:read, system_config:update, runtime_image:manage, user:manage |
| ORGANIZATION (4 quyền) | org_member:manage, project:create, project:manage, audit:read_org |
| PROJECT (41 quyền) | project:read, project:update, project_member:manage, project_config:update, dataset:read, dataset:manage, schema:read, schema:manage, data_source:read, data_source:manage, intake:upload, intake:read, reconciliation:run, reconciliation:read, conflict:resolve, cr:read, cr:create, cr:update, cr:submit, cr:cancel, cr:approve, cr:reject, cs:read, cs:manage, cs:validate, cs:approve, cs:reject, cs:reject_member, pipeline:read, pipeline:manage, transform:read, transform:manage, transform:execute, transform:cancel, transform:publish, transform:reject_draft, version:read, lineage:read, audit:read, export:create, export:read |

**3\. Đặc tả Chi tiết 113 REST API Endpoints**

**3.1. Nhóm 1: Authentication & Permission Catalog (6 endpoints — Module iam)**

| Method & Path | Permission | Idemp. | HTTP | Mô tả nghiệp vụ & Contract chính |
| --- | --- | --- | --- | --- |
| POST /api/v1/auth/login | Public | — | 200 | Body { email, password }. Kiểm tra users.status == ACTIVE; cấp JWT Access Token (15m) trong JSON + Refresh Token (7d, token_family_id mới) qua HttpOnly Cookie; cập nhật last_login_at; ghi Audit USER_LOGIN. |
| POST /api/v1/auth/refresh | HttpOnly Cookie | — | 200 | Kiểm tra token_hash trong refresh_tokens. Nếu token đã revoked -> phát hiện Reuse Attack, thu hồi toàn bộ token_family_id (401). Nếu hợp lệ -> Rotate tạo token mới, ghi replaced_by_token_id. |
| POST /api/v1/auth/logout | Authenticated | — | 204 | Thu hồi Refresh Token hiện tại (revoked_at = NOW()), xóa HttpOnly Cookie; ghi Audit USER_LOGOUT. |
| GET /api/v1/auth/me | Authenticated | — | 200 | Trả thông tin User hiện tại, systemPermissions, danh sách organizations và projects tham gia kèm roles/permissions hiệu lực. |
| GET /api/v1/permissions | Authenticated | — | 200 | Trả danh mục toàn bộ Permission chuẩn <resource>:<action> phân theo 3 Scope (SYSTEM, ORGANIZATION, PROJECT). |
| GET /api/v1/roles | Authenticated | — | 200 | Query ?scope=SYSTEM\|ORGANIZATION\|PROJECT. Trả danh sách Role kèm danh mục Permission thuộc Role. |

**3.2. Nhóm 2A: Users, Organizations, Projects, Config & Runtime Images (24 endpoints)**

| Method & Path | Permission | Idemp. | HTTP | Mô tả nghiệp vụ & Contract chính |
| --- | --- | --- | --- | --- |
| GET /api/v1/users | user:manage (SYS) | — | 200 | Liệt kê/tìm kiếm User phân trang (?page, ?limit, ?status, ?search). |
| POST /api/v1/users | user:manage (SYS) | — | 201 | Tạo User ({ email, fullName, password, systemRoleIds? }). Ghi Audit USER_CREATED. |
| PATCH /api/v1/users/:userId | user:manage (SYS) | — | 200 | Cập nhật thông tin, khóa/mở khóa (status) hoặc đổi System Roles. Khóa tài khoản tự động thu hồi toàn bộ refresh_tokens. |
| GET /api/v1/organizations | Authenticated | — | 200 | System Admin xem toàn bộ; user thường xem các Organization là member ACTIVE. |
| POST /api/v1/organizations | org:create (SYS) | — | 201 | Tạo Organization ({ code, name }). Ghi Audit ORG_CREATED. |
| GET /api/v1/organizations/:orgId | Org Member / SYS | — | 200 | Chi tiết Organization. |
| PATCH /api/v1/organizations/:orgId | org:manage (SYS) | — | 200 | Cập nhật name hoặc status (ACTIVE/ARCHIVED). |
| GET /api/v1/organizations/:orgId/members | org_member:manage (ORG) | — | 200 | Danh sách thành viên Organization kèm danh sách Org Roles. |
| POST /api/v1/organizations/:orgId/members | org_member:manage (ORG) | — | 201 | Thêm User vào Organization kèm roleIds (scope ORGANIZATION). |
| PATCH /api/v1/organizations/:orgId/members/:memberId | org_member:manage (ORG) | — | 200 | Đổi status hoặc thay thế tập roleIds của thành viên Org. |
| GET /api/v1/projects | Authenticated | — | 200 | Flat URL (API-2A). Query ?organizationId, ?status, ?page, ?limit. Chỉ trả các Project user có quyền truy cập. |
| POST /api/v1/projects | project:create (ORG) | — | 201 | Body { organizationId, code, name, description? }. Ghi Audit PROJECT_CREATED. |
| GET /api/v1/projects/:projectId | project:read | — | 200 | Chi tiết Project kèm tóm tắt số Dataset, Pipeline. |
| PATCH /api/v1/projects/:projectId | project:update | — | 200 | Cập nhật name, description, status (ACTIVE/ARCHIVED). |
| GET /api/v1/projects/:projectId/members | project:read | — | 200 | Danh sách thành viên Project kèm mảng roles (Multi-Role Union). |
| POST /api/v1/projects/:projectId/members | project_member:manage | — | 201 | Thêm User (member ACTIVE của Org) vào Project kèm roleIds (scope PROJECT). |
| PATCH /api/v1/projects/:projectId/members/:memberId | project_member:manage | — | 200 | Cập nhật status hoặc tập roleIds (có hiệu lực tức thì nhờ query DB trực tiếp). |
| GET /api/v1/system/config | system_config:read (SYS) | — | 200 | Trả toàn bộ system_configs (configValue, maxCeilingValue, isOverridableByProject). |
| PATCH /api/v1/system/config | system_config:update (SYS) | — | 200 | Cập nhật ngưỡng hệ thống (upload limits, sandbox CPU/RAM, timeout, retention 90d, Idempotency TTL 24h). Ghi Audit SYSTEM_CONFIG_UPDATED. |
| GET /api/v1/projects/:projectId/config | project:read | — | 200 | Trả cấu hình hiệu lực của Project (merge system_configs + project_configs + maxCeilingValue). |
| PATCH /api/v1/projects/:projectId/config | project_config:update | — | 200 | Ghi đè khóa có isOverridableByProject = true; chặn 400 CONFIG_EXCEEDS_CEILING nếu vượt trần System. Ghi Audit PROJECT_CONFIG_UPDATED. |
| GET /api/v1/runtime-images | Authenticated | — | 200 | Danh sách runtime_images kèm allowedPackages (user thường chỉ thấy ACTIVE; System Admin thấy tất cả). |
| POST /api/v1/system/runtime-images | runtime_image:manage (SYS) | — | 201 | Đăng ký Curated Immutable Runtime Image mới ({ imageTag, pythonVersion, allowedPackages, isDefault? }). |
| PATCH /api/v1/system/runtime-images/:imageId | runtime_image:manage (SYS) | — | 200 | Đổi status (ACTIVE/DEPRECATED/DISABLED) hoặc isDefault. Không cho sửa allowedPackages của image đã đăng ký. |

**3.3. Nhóm 2B: Dataset, DataSource, Validation Rules, Schema & DatasetVersion (18 endpoints)**

| Method & Path | Permission | Idemp. | HTTP | Mô tả nghiệp vụ & Contract chính |
| --- | --- | --- | --- | --- |
| GET /api/v1/datasets | dataset:read | — | 200 | Flat URL (API-2A). Query ?projectId, ?domainType, ?status, ?page, ?limit. Kèm currentVersion, activeSchemaVersion, isOutdated, isBusinessKeyLocked, hasPendingCommit. |
| POST /api/v1/datasets | dataset:manage | — | 201 | Body { projectId, code, name, domainType, description? }. |
| GET /api/v1/datasets/:datasetId | dataset:read | — | 200 | Chi tiết Dataset kèm Freshness isOutdated, Active Schema và Current Version. |
| PATCH /api/v1/datasets/:datasetId | dataset:manage | — | 200 | Cập nhật name, domainType, description, status. |
| GET /api/v1/data-sources | data_source:read | — | 200 | Flat URL (API-2A). Query ?projectId, ?status, ?page, ?limit. |
| POST /api/v1/data-sources | data_source:manage | — | 201 | Body { projectId, code, name, sourceType, description? }. |
| PATCH /api/v1/data-sources/:dataSourceId | data_source:manage | — | 200 | Cập nhật thông tin hoặc lưu trữ (ARCHIVED) DataSource. |
| GET /api/v1/datasets/:datasetId/validation-rules | schema:read | — | 200 | Danh sách validation_rules kèm các validation_rule_versions của Dataset. |
| POST /api/v1/datasets/:datasetId/validation-rules | schema:manage | — | 201 | Tạo validation_rule cùng version 1 ({ code, name, fieldName?, ruleType, severity, ruleConfig, errorMessageTemplate? }). |
| POST /api/v1/datasets/:datasetId/validation-rules/:ruleId/versions | schema:manage | — | 201 | Tạo phiên bản bất biến mới (versionNumber + 1) cho validation_rule. |
| GET /api/v1/datasets/:datasetId/schemas | schema:read | — | 200 | Lịch sử dataset_schema_versions kèm bản đang ACTIVE. |
| POST /api/v1/datasets/:datasetId/schemas | schema:manage | — | 201 | Tạo Schema Version ở DRAFT ({ fieldsDefinition, businessKeyColumns, validationRuleVersionIds, changeNote? }) (API-2C). Chặn 409 BUSINESS_KEY_LOCKED nếu đổi Business Key sau khi đã khóa. |
| GET /api/v1/datasets/:datasetId/schemas/:schemaVersionId | schema:read | — | 200 | Chi tiết Schema Version gồm cấu trúc cột, Business Key và tập Validation Rule Versions. |
| POST /api/v1/datasets/:datasetId/schemas/:schemaVersionId/activate | schema:manage | — | 200 | Khóa datasets (FOR UPDATE), chuyển Schema DRAFT -> ACTIVE (bản cũ -> ARCHIVED), chuyển UNAVAILABLE toàn bộ CR/CS mở bám Schema cũ, ghi Audit SCHEMA_VERSION_ACTIVATED. |
| GET /api/v1/datasets/:datasetId/versions | version:read | — | 200 | Lịch sử dataset_versions (versionNumber DESC), kèm status, isOutdated, operationType, recordCount, nguồn gốc. |
| GET /api/v1/versions/:versionId | version:read | — | 200 | Chi tiết metadata DatasetVersion, tham chiếu SchemaVersion lúc tạo và provenance (CR/CS/Execution). |
| POST /api/v1/versions/:versionId/rows/query | version:read | — | 200 | Đọc dữ liệu phân trang (mặc định 50, tối đa 200 dòng/trang) từ Parquet trên S3 qua DuckDB httpfs stateless. Body { page, limit, sort?, filters? } (API-2B). |
| GET /api/v1/versions/:versionId/changes | version:read | — | 200 | Trả changeSummary và thông tin truy xuất diff của phiên bản so với parentVersionId. |

**3.4. Nhóm 3: Data Intake, Reconciliation, Change Request & Change Set (33 endpoints)**

| Method & Path | Permission | Idemp. | HTTP | Mô tả nghiệp vụ & Contract chính |
| --- | --- | --- | --- | --- |
| POST /api/v1/datasets/:datasetId/imports | intake:upload | Bắt buộc | 202 | multipart/form-data: file (.xlsx/.csv), dataSourceId, importMode, sourceScope? (JSON string). Stream thẳng lên MinIO/S3 (API-1D), tính SHA-256, tạo data_batch, đẩy job data-heavy. |
| GET /api/v1/datasets/:datasetId/imports | intake:read | — | 200 | Danh sách data_batches phân trang (?page, ?limit, ?status, ?importMode). |
| GET /api/v1/imports/:batchId | intake:read | — | 200 | Chi tiết data_batch kèm kết quả validation_runs mới nhất (status, errorCount, errorSummary). |
| GET /api/v1/imports/:batchId/profiling | intake:read | — | 200 | Trả data_batch_profiles (totalRecords, duplicateBkCount, columnStats). |
| GET /api/v1/imports/:batchId/error-report | intake:read | — | 200 | Stream trực tiếp file báo cáo lỗi (error_report_s3_key) từ MinIO/S3 qua API Server (API-1D). |
| POST /api/v1/imports/:batchId/reconciliations | reconciliation:run | — | 202 | Kích hoạt đối soát chủ động sau khi batch đạt VALID (SM-1A). Kiểm tra Active Schema; chụp baseDatasetVersionId; đẩy job data-heavy. |
| GET /api/v1/reconciliations/:reconciliationId | reconciliation:read | — | 200 | Trả trạng thái, 5 bộ đếm phân loại và changeRequestId (null nếu 100% UNCHANGED). |
| POST /api/v1/reconciliations/:reconciliationId/items/query | reconciliation:read | — | 200 | Truy vấn Field-level Diff phân trang (tối đa 200 dòng/trang) bằng JSON body (API-3B). Đọc Diff Parquet qua DuckDB httpfs kết hợp trạng thái conflict/decision. |
| GET /api/v1/reconciliations/:reconciliationId/conflicts | reconciliation:read | — | 200 | Danh sách reconciliation_conflicts (?status=OPEN\|RESOLVED, ?page, ?limit). |
| POST /api/v1/reconciliations/:reconciliationId/resolve-conflicts | conflict:resolve | — | 200 | Body { resolutions: [{ conflictId, resolutionValue, resolutionReason }] }. Cho phép cập nhật lại khi CR còn DRAFT (SM-1C). |
| GET /api/v1/change-requests | cr:read | — | 200 | Lọc theo ?datasetId, ?baseDatasetVersionId, ?status, ?sourceType, ?requesterId, ?page, ?limit. |
| POST /api/v1/change-requests | cr:create | — | 201 | Tạo Manual CR (DRAFT): { datasetId, requestReason, items? }. Tự động gắn baseDatasetVersionId & schemaVersionId hiện hành. |
| GET /api/v1/change-requests/:crId | cr:read | — | 200 | Chi tiết CR, tiến độ conflict OPEN & DELETE_CANDIDATE, bulkDeleteCandidateAction, unavailable* và lịch sử approvals. |
| PATCH /api/v1/change-requests/:crId | cr:update | — | 200 | Chỉ cập nhật requestReason khi status == DRAFT (API-3A). |
| POST /api/v1/change-requests/:crId/items | cr:update | — | 200 | Thêm/upsert batch Change Items cho Manual CR (DRAFT) (API-3A). |
| DELETE /api/v1/change-requests/:crId/items/:itemId | cr:update | — | 204 | Xóa 1 Change Item trên Manual CR (DRAFT) (API-3A). |
| POST /api/v1/change-requests/:crId/items/query | cr:read | — | 200 | Truy vấn Change Items / Field-level Diff phân trang (tối đa 200 dòng/trang) bằng JSON body (API-3B) cho cả Manual CR và Import CR. |
| POST /api/v1/change-requests/:crId/delete-candidates/decide | cr:update | — | 200 | Xử lý DELETE_CANDIDATE trên Import CR (DRAFT): mode BULK (cập nhật bulk_delete_candidate_action) hoặc INDIVIDUAL (upsert cr_delete_decisions). |
| POST /api/v1/change-requests/:crId/submit | cr:submit | — | 200 | Kiểm tra 0 conflict OPEN, 100% DELETE_CANDIDATE đã chọn, Base Version & Schema mới nhất. Trả kèm meta.groupingWarning nếu >= 2 CR SUBMITTED. |
| POST /api/v1/change-requests/:crId/approve | cr:approve | Bắt buộc | 202 | Pha 1 Approve CR độc lập: AntiSelfApproval, khóa datasets FOR UPDATE, xác nhận duy nhất 1 CR SUBMITTED. Chuyển APPLYING, đẩy job data-heavy. |
| POST /api/v1/change-requests/:crId/reject | cr:reject | — | 200 | Body { reason } (bắt buộc). Chỉ khi status == SUBMITTED (chưa vào CS). |
| POST /api/v1/change-requests/:crId/cancel | cr:cancel | — | 200 | Hủy CR khi DRAFT hoặc SUBMITTED (409 nếu đang IN_CHANGE_SET). |
| GET /api/v1/change-sets | cs:read | — | 200 | Lọc theo ?datasetId, ?baseDatasetVersionId, ?status, ?page, ?limit. |
| POST /api/v1/change-sets | cs:manage | — | 201 | Tạo CS (DRAFT): { datasetId, baseDatasetVersionId, changeRequestIds } hoặc { ..., bundleAllEligible: true } (nút Tạo nhanh CS). |
| GET /api/v1/change-sets/:csId | cs:read | — | 200 | Chi tiết CS, latestValidationRun, cảnh báo & danh sách CR SUBMITTED còn thiếu, unavailable* và approvals. |
| GET /api/v1/change-sets/:csId/members | cs:read | — | 200 | Toàn bộ lịch sử change_set_members (ACTIVE, REMOVED, REJECTED) kèm tóm tắt CR. |
| POST /api/v1/change-sets/:csId/members | cs:manage | — | 200 | Thêm CR SUBMITTED vào CS ({ changeRequestIds }). Nếu CS đang READY_FOR_APPROVAL -> tụt về PENDING. |
| DELETE /api/v1/change-sets/:csId/members/:crId | cs:manage | — | 200 | Gỡ CR khỏi CS (ACTIVE -> REMOVED, CR về SUBMITTED). Nếu CS đang READY_FOR_APPROVAL -> tụt về PENDING. |
| POST /api/v1/change-sets/:csId/validate | cs:validate | — | 202 | Chạy Validation tổng hợp (DuckDB) trên toàn bộ member ACTIVE. Chuyển VALIDATING, đẩy job data-heavy. |
| GET /api/v1/change-sets/:csId/validation-error-report | cs:read | — | 200 | Stream file báo cáo lỗi từ latestValidationRun.errorReportS3Key qua API Server (API-1D). |
| POST /api/v1/change-sets/:csId/reject-member | cs:reject_member | — | 200 | Body { changeRequestId, reason } (bắt buộc). Chuyển member -> REJECTED; còn >= 1 ACTIVE thì CS về PENDING; còn 0 ACTIVE thì tự động đóng CS sang REJECTED (SM-2B). |
| POST /api/v1/change-sets/:csId/approve | cs:approve | Bắt buộc | 202 | Pha 1 Approve CS: AntiSelfApproval, khóa datasets FOR UPDATE, Completeness Check 100% (409 COMPLETENESS_CHECK_FAILED nếu thiếu CR). Chuyển APPLYING, đẩy job data-heavy. |
| POST /api/v1/change-sets/:csId/reject | cs:reject | — | 200 | Body { reason } (bắt buộc). Chuyển CS và toàn bộ CR thành viên ACTIVE sang REJECTED. |

**3.5. Nhóm 4: Pipeline DAG, Transformation, Runs/Draft, Lineage, Audit & Export (32 endpoints)**

| Method & Path | Permission | Idemp. | HTTP | Mô tả nghiệp vụ & Contract chính |
| --- | --- | --- | --- | --- |
| GET /api/v1/pipelines | pipeline:read | — | 200 | Danh sách Pipeline (?projectId, ?status, ?page, ?limit) kèm activeVersionNumber. |
| POST /api/v1/pipelines | pipeline:manage | — | 201 | Tạo Pipeline ({ projectId, code, name, description? }). |
| GET /api/v1/pipelines/:pipelineId | pipeline:read | — | 200 | Chi tiết Pipeline và activeVersion. |
| PATCH /api/v1/pipelines/:pipelineId | pipeline:manage | — | 200 | Cập nhật name, description, status (ACTIVE/ARCHIVED). |
| GET /api/v1/pipelines/:pipelineId/graph | pipeline:read | — | 200 | Query ?versionId= (mặc định activeVersion). Trả Nodes (posX/posY, isOutdated trên DataNode, hasDraft trên TransformerNode) và Edges. |
| PUT /api/v1/pipelines/:pipelineId/graph | pipeline:manage | — | 200 | Save-to-Version: kiểm tra DAG không chu trình (400 DAG_CYCLE_DETECTED) và <= giới hạn node (400 DAG_NODE_LIMIT_EXCEEDED); tạo pipeline_versions mới ở ACTIVE. |
| PATCH /api/v1/pipelines/:pipelineId/layout | pipeline:manage | — | 200 | Chỉ cập nhật tọa độ posX, posY trên pipeline_nodes — không tạo pipeline_version mới (API-4A). |
| GET /api/v1/pipelines/:pipelineId/versions | pipeline:read | — | 200 | Lịch sử pipeline_versions bất biến (versionNumber DESC). |
| POST /api/v1/pipelines/:pipelineId/versions/:versionId/restore | pipeline:manage | — | 201 | Tạo pipeline_versions mới ở ACTIVE sao chép cấu trúc từ versionId lịch sử. |
| GET /api/v1/transformers/:nodeId/versions | transform:read | — | 200 | Danh sách transformation_versions của TransformerNode. |
| GET /api/v1/transformers/:nodeId/versions/:versionId | transform:read | — | 200 | Chi tiết mã nguồn Python, runtimeImageTag, dependencyManifest, inputContract, outputContract. |
| POST /api/v1/transformers/:nodeId/versions | transform:manage | — | 201 | Tạo transformation_version bất biến mới. Kiểm tra runtimeImage ACTIVE và dependencyManifest thuộc allowedPackages (422 DISALLOWED_DEPENDENCY). |
| POST /api/v1/pipelines/:pipelineId/transformers/:nodeId/exec-test | transform:execute | — | 202 | Chạy thử Sandbox (EXEC_TEST). Body bắt buộc truyền đích danh inputVersions, parameters?. Cho phép chạy song song (SM-3A). |
| POST /api/v1/pipelines/:pipelineId/transformers/:nodeId/execute | transform:execute | Bắt buộc | 202 | Chạy tạo Draft (EXECUTE). Chặn 409 CONCURRENT_EXECUTION_EXISTS nếu đang có run EXECUTE hoạt động trên cùng Node (SM-3A). |
| GET /api/v1/transformers/:nodeId/runs | transform:read | — | 200 | Danh sách transformation_runs (?runMode, ?status, ?page, ?limit). |
| GET /api/v1/runs/:runId | transform:read | — | 200 | Polling trạng thái transformation_runs (API-4B). Trả status, errorSummary, queuedAt/startedAt/completedAt. |
| GET /api/v1/runs/:runId/logs | transform:read | — | 200 | Smart Polling log theo offset tuyến tính (?afterOffset=0&limit=100), trả chunks và nextOffset (API-4B). |
| GET /api/v1/runs/:runId/test-result | transform:read | — | 200 | Đọc preview tạm của EXEC_TEST từ Redis TTL 30 phút (trả 410 Gone khi hết hạn) (API-4C). |
| POST /api/v1/runs/:runId/cancel | transform:cancel | — | 200 | Hủy run bất đồng bộ (QUEUED -> CANCELLED hoặc RUNNING -> CANCELLING để Worker heartbeat docker kill) (API-4B). |
| GET /api/v1/transformers/:nodeId/draft | transform:read | — | 200 | Xem Draft hiện hành duy nhất của Node kèm inputs, outputs, outputValidationResult và cảnh báo staleTargetDatasets. |
| POST /api/v1/transformers/:nodeId/draft/outputs/:outputName/rows/query | transform:read | — | 200 | Xem trước dữ liệu phân trang (tối đa 200 dòng/trang) của Draft Parquet trên S3 qua DuckDB httpfs. |
| POST /api/v1/transformers/:nodeId/draft/publish | transform:publish | Bắt buộc | 200 | Atomic Multi-output Publish: khóa Target Datasets ORDER BY id ASC FOR UPDATE; kiểm tra Active Schema; trả 409 TARGET_VERSION_CHANGED nếu chưa khớp acknowledgedTargetVersions (SM-3B). |
| POST /api/v1/transformers/:nodeId/draft/reject | transform:reject_draft | — | 200 | Xóa Draft và ghi artifact_s3_key sang pending_artifact_cleanups (DRAFT_REJECTED). |
| GET /api/v1/transformers/:nodeId/executions | version:read | — | 200 | Danh sách Execution History nghiệp vụ bất biến (bảng executions đã Publish) (API-4B). |
| GET /api/v1/executions/:executionId | version:read | — | 200 | Chi tiết 1 Execution nghiệp vụ (kèm inputs, outputs, runtimeImageTag, dependencyManifest, parameters) (API-4B). |
| GET /api/v1/data-nodes/:nodeId/versions/:versionId/lineage | lineage:read | — | 200 | Tải root (DataNode + DatasetVersion) và 1-hop upstream đầu tiên từ Execution History (chỉ đọc, tối đa 50 nodes/lần, dừng tại Source/Import). |
| POST /api/v1/lineage/expand | lineage:read | — | 200 | Mở rộng lazy 1-hop bằng Cursor Pagination: { datasetVersionId, cursor?, limit?, visitedVersionIds?, currentDepth }. Chặn độ sâu > 50, deduplicate nhánh hội tụ. |
| GET /api/v1/audit-events | audit:read / read_org / SYS | — | 200 | Truy vấn audit_events phân trang (?projectId, ?organizationId, ?resourceType, ?resourceId, ?actorId, ?action, ?correlationId, ?from, ?to). |
| POST /api/v1/datasets/:datasetId/exports | export:create | — | 202 | Body { datasetVersionId, exportFormat: XLSX \| CSV }. Kiểm tra version hợp lệ (PUBLISHED/SUPERSEDED), đẩy job data-heavy. |
| GET /api/v1/datasets/:datasetId/exports | export:read | — | 200 | Danh sách lịch sử deliveries của Dataset. |
| GET /api/v1/exports/:deliveryId | export:read | — | 200 | Trạng thái delivery và danh sách delivery_artifacts (fileName, fileSizeBytes, fileChecksum, recordCount). |
| GET /api/v1/exports/:deliveryId/download | export:read | — | 200 | Stream trực tiếp file xuất XLSX/CSV từ MinIO/S3 qua API Server (API-1D). |

**4\. Mẫu Contract Payload cho Các Luồng Trọng yếu**

| 4.1. Error Response chuẩn (Ví dụ: Chặn Approve CS do Completeness Check — HTTP 409){"error": {"code": "COMPLETENESS_CHECK_FAILED","message": "Còn 2 Change Request ở trạng thái SUBMITTED chưa được đưa vào Change Set.","details": {"datasetId": "101","baseDatasetVersionId": "12","missingCount": 2,"missingChangeRequestIds": ["42", "45"]},"correlationId": "550e8400-e29b-41d4-a716-446655440000","timestamp": "2026-12-19T14:20:00.000Z"}} |
| --- |

| 4.2. Truy vấn dữ liệu Parquet / Diff phân trang (POST /versions/:id/rows/query & POST .../items/query)// Request Body{"page": 1,"limit": 50,"sort": [{ "field": "asset_code", "direction": "ASC" }],"filters": [{ "field": "plant_code", "op": "EQ", "value": "PLANT_A" },{ "field": "status", "op": "IN", "value": ["ACTIVE", "MAINTENANCE"] }]}// Response Body (HTTP 200){"data": {"columns": ["plant_code", "asset_code", "asset_name", "status"],"rows": [{ "plant_code": "PLANT_A", "asset_code": "EQ-001", "asset_name": "Pump A", "status": "ACTIVE" }]},"meta": { "page": 1, "limit": 50, "total": 1240, "totalPages": 25 }} |
| --- |

| 4.3. Xử lý DELETE_CANDIDATE trên Import CR (POST /change-requests/:crId/delete-candidates/decide)// Chế độ hàng loạt (BULK — không chèn hàng chục nghìn dòng vào cr_delete_decisions){ "mode": "BULK", "decision": "KEEP", "reason": "Giữ toàn bộ thiết bị cũ chưa xuất hiện trong file đợt 1" }// Chế độ chi tiết từng bản ghi (INDIVIDUAL — upsert cr_delete_decisions ghi đè quyết định hàng loạt){"mode": "INDIVIDUAL","decisions": [{ "businessKeyValues": { "plant_code": "PLANT_A", "asset_code": "EQ-099" }, "decision": "CONFIRM_DELETE", "reason": "Đã thanh lý theo biên bản số 15" }]} |
| --- |

| 4.4. Xác nhận 2 bước khi Publish Draft mà Dataset đích có Version mới hơn (SM-3B)// Lần gọi 1: POST /api/v1/transformers/88/draft/publish (Header: Idempotency-Key: pub-001)// Response HTTP 409 Conflict{"error": {"code": "TARGET_VERSION_CHANGED","message": "Dataset đích đã phát sinh phiên bản mới hơn kể từ thời điểm Execute. Vui lòng xác nhận trước khi Publish.","details": {"changedTargets": [{ "outputName": "clean_assets", "targetDatasetId": "101", "expectedBaseVersionId": "12", "currentVersionId": "13" }]},"correlationId": "...","timestamp": "2026-12-19T14:25:00.000Z"}}// Lần gọi 2 (sau khi người dùng xác nhận trên UI — Header: Idempotency-Key: pub-002){ "acknowledgedTargetVersions": { "101": "13" } } |
| --- |

| 4.5. Mở rộng Lazy Lineage 1-hop bằng Cursor (POST /api/v1/lineage/expand)// Request Body{ "datasetVersionId": "55", "cursor": null, "limit": 50, "visitedVersionIds": ["55", "40"], "currentDepth": 1 }// Response Body (HTTP 200){"data": {"execution": { "id": "19", "transformerNodeId": "88", "transformationVersionId": "4", "publishedAt": "2026-12-19T10:00:00.000Z" },"upstreamNodes": [{ "datasetId": "10", "datasetVersionId": "31", "inputName": "raw_assets", "originType": "IMPORT_CR", "hasMoreUpstream": false, "isDeduplicated": false }],"nextCursor": null,"hasMore": false}} |
| --- |

**5\. Bảng Đối chiếu các Điểm Tinh chỉnh so với SRS Mục 13.2**

| Mục đích đối chiếu truy vết (SRS Traceability)• SRS Mục 13.2 mô tả bề mặt REST API ở mức tổng quan trước khi thiết kế DB vật lý (Bước 2) và State Machines (Bước 3). Bảng dưới đây ghi nhận tường minh toàn bộ các điểm tinh chỉnh đường dẫn/HTTP method có chủ đích trong bản REST API Specification v1.0 Final nhằm đảm bảo nhất quán 100% với 53 bảng PostgreSQL và hợp đồng truyền dữ liệu phức tạp. |
| --- |

| Mã & Hạng mục | Mô tả tại SRS 13.2 | Đặc tả chính thức tại API Spec v1.0 | Lý do kỹ thuật |
| --- | --- | --- | --- |
| API-2BDatasetVersion Data Viewer | SRS 13.2 không tách đường dẫn đọc dòng riêng (chỉ liệt kê GET /versions/{id}). | POST /api/v1/versions/:versionId/rows/query | Sử dụng POST kèm JSON Body để truyền cấu trúc lọc/sắp xếp nhiều cột động (DuckDB httpfs) an toàn, tránh giới hạn URL encode và tương thích 100% với Swagger/OpenAPI cùng Reverse Proxy doanh nghiệp. |
| API-3AChỉnh sửa Manual CR Items | PATCH /change-requests/{id} | PATCH /api/v1/change-requests/:crId (chỉ sửa requestReason) + POST /change-requests/:crId/items + DELETE /change-requests/:crId/items/:itemId | Tách sub-resource cho Change Items giúp UI thêm/sửa/xóa từng dòng trên Manual CR DRAFT mà không phải gửi lại toàn bộ mảng items mỗi lần lưu. |
| API-3BĐọc danh sách Diff & Change Items | GET /reconciliations/{id}/items | POST /api/v1/reconciliations/:reconciliationId/items/query và POST /api/v1/change-requests/:crId/items/query | Đồng bộ hóa cơ chế truy vấn JSON Body theo API-2B cho các màn hình bảng dữ liệu lớn (tối đa 500.000 dòng Diff Parquet trên S3, lọc nhiều trường và Business Key ghép). |
| API-4ALưu tọa độ giao diện Pipeline DAG | PUT /pipelines/{id}/graph | Giữ PUT /api/v1/pipelines/:pipelineId/graph cho Save-to-Version; bổ sung PATCH /api/v1/pipelines/:pipelineId/layout | Tách rạch ròi giữa thao tác kéo thả bố cục hiển thị (posX, posY trên pipeline_nodes — không tạo PipelineVersion) và thao tác Save thay đổi cấu trúc DAG (tạo PipelineVersion mới bất biến). |
| API-4BTách Async Job Runs và Execution History | GET /executions/{id} và POST /executions/{id}/cancel | Chuyển nhóm job chạy bất đồng bộ sang /api/v1/runs/:runId (GET, /logs, /test-result, /cancel); giữ /api/v1/executions/:executionId và /transformers/:nodeId/executions cho Execution History nghiệp vụ bất biến | Khớp 1:1 với quyết định DB-4C tách 2 bảng vật lý độc lập transformation_runs (vòng đời BullMQ/Docker có PK riêng) và executions (lịch sử nghiệp vụ bất biến sau Publish dùng cho Lineage), triệt tiêu tuyệt đối rủi ro nhầm ID giữa 2 bảng. |

**6\. Bảng Tổng hợp Quyết định Thiết kế REST API (API-ADR Summary)**

| Mã | Hạng mục thiết kế API | Quyết định cuối cùng đã chốt (Confirmed) |
| --- | --- | --- |
| API-1A | JSON Field Naming | Sử dụng camelCase toàn bộ trong Request/Response JSON; Drizzle ORM tự map cột snake_case sang camelCase; BIGINT serialize dạng string. |
| API-1B | Envelope & Pagination | Envelope { data, meta }; Hybrid Pagination (Offset page/limit cho quản trị/bảng dữ liệu; Cursor cho POST /lineage/expand; afterOffset cho GET /runs/:runId/logs). |
| API-1C | Error Format & Error Codes | Error Envelope thống nhất { error: { code, message, details, correlationId, timestamp } } kèm bộ Error Codes chuẩn tại packages/shared. |
| API-1D | Upload & Download File | Upload XLSX/CSV qua API stream (multipart/form-data) lên MinIO/S3; Download Error Report và Export XLSX/CSV stream trực tiếp qua API Server sau khi kiểm tra RBAC. |
| API-1E | Refresh Token Transport | Refresh Token (7 ngày) lưu trong HttpOnly; SameSite=Lax; Path=/api/v1/auth Cookie với Rotation & Reuse Detection; Access Token (15 phút) gửi qua Bearer Header. |
| API-2A | URL Structure tài nguyên cấp Project | Mô hình Shallow / Flat (/projects, /datasets, /data-sources kèm query/body projectId/organizationId), khớp với SRS 13.2; Permission Guard tự resolve scope. |
| API-2B | DatasetVersion Data Viewer | POST /api/v1/versions/:versionId/rows/query dùng JSON Body (tương thích 100% Swagger/OpenAPI và Proxy nội bộ thay vì HTTP QUERY RFC 10008). |
| API-2C | Gắn Validation Rules vào Schema | API tách biệt thuần: quản trị rule tại /datasets/:id/validation-rules trước, sau đó truyền mảng validationRuleVersionIds khi gọi POST /datasets/:id/schemas. |
| API-3A | Chỉnh sửa Manual CR Items | Tách sub-resource riêng: PATCH /change-requests/:crId sửa requestReason; POST .../items và DELETE .../items/:itemId thao tác từng item. |
| API-3B | Đọc Diff & Change Items | Đồng bộ cơ chế POST + JSON Body (/reconciliations/:id/items/query và /change-requests/:id/items/query); đã đối chiếu rõ sai khác với SRS 13.2 tại Mục 5. |
| API-4A | Lưu tọa độ Pipeline Graph | Tách riêng PATCH /api/v1/pipelines/:pipelineId/layout để cập nhật posX/posY không sinh PipelineVersion; PUT .../graph dành riêng cho Save-to-Version. |
| API-4B | Đường dẫn Runs vs Executions | Dùng /api/v1/runs/:runId cho bảng transformation_runs (Async Job/Logs/Cancel/Test Result) và /api/v1/executions/:executionId cho bảng executions (Execution History nghiệp vụ bất biến). |
| API-4C | Lưu Preview tạm của EXEC_TEST | Worker lưu kết quả mẫu preview của EXEC_TEST vào Redis với TTL 30 phút (key dmgw:exec-test:{runId}); GET /runs/:runId/test-result đọc từ Redis và trả 410 Gone khi hết hạn. |