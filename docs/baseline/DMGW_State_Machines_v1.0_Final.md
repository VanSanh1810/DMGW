**STATE MACHINES BASELINE • MVP TECHNICAL SPECIFICATION**

**STATE MACHINES & LIFECYCLE SPECIFICATION**

Data Migration & Governance Workspace (DMGW) | Version 1.0 – Final Baseline

| Thuộc tính tài liệu | Thông tin chi tiết |
| --- | --- |
| Tên sản phẩm | Data Migration & Governance Workspace (DMGW) |
| Phiên bản tài liệu | Version 1.0 – Final State Machines Baseline (12 đối tượng, 3 cụm SM) |
| Tài liệu căn cứ | DMGW_SRS_v1.0_Final.docx, DMGW HLD v1.0 Final, DMGW_Database_Design_v1.0_Final.docx & DMGW_PostgreSQL_Schema_v1.0_Final.sql |
| Phạm vi đặc tả | Ma trận chuyển đổi trạng thái, Trigger/Actor, Guard/Precondition, Concurrency Lock, Side-effects, Retry/Rollback và Audit Event |
| Mục đích sử dụng | Cơ sở kỹ thuật chính thức để triển khai Bước 4 (REST API Specification), Domain Services, BullMQ Workers và Unit/Integration Tests |

**1\. Nguyên tắc Chuyển đổi Trạng thái & Đồng bộ Kiến trúc**

| Quy tắc bắt buộc chung cho mọi State Machine trong DMGW• Bất biến trạng thái kết thúc (Terminal States): Các trạng thái kết thúc nghiệp vụ (APPLIED, REJECTED, UNAVAILABLE, CANCELLED, INVALID, FAILED của DataBatch) tuyệt đối không bị ghi đè ngược lại.• Nguyên tử hóa Metadata + Audit + Idempotency: Mọi chuyển đổi trạng thái trọng yếu đều chạy trong cùng 1 PostgreSQL Transaction (Unit of Work qua Drizzle ORM) cùng lệnh cập nhật idempotency_keys và ghi audit_events (append-only).• Tuần tự hóa cấp Dataset (HLD-4A): Mọi chuyển đổi làm thay đổi hoặc phụ thuộc trực tiếp vào phiên bản hiện tại / Active Schema của Dataset đều mở transaction bằng SELECT ... FROM datasets WHERE id = ANY($1) ORDER BY id ASC FOR UPDATE.• Phân tách lỗi & Chính sách Retry (HLD-5C): Lỗi nghiệp vụ, dữ liệu INVALID, lỗi code Python (FAILED), TIMEOUT, CANCELLED đều throw UnrecoverableError (không auto-retry). Pha 2 APPLYING không auto-retry (lỗi là rollback ngay). Các job đọc/tạo artifact (Profiling, Validation, Reconciliation, Export) auto-retry tối đa 2 lần (backoff 5s -> 15s) khi gặp lỗi hạ tầng tạm thời; transform-exec chỉ auto-retry tối đa 1 lần nếu SYSTEM_ERROR xảy ra trước lúc container chạy mã người dùng. |
| --- |

**2\. Cụm 1 (SM 1/3): Data Intake, Validation & Reconciliation**

**2.1. data\_batches.status**

_Tập trạng thái: UPLOADED, PROFILING, VALIDATING (đang xử lý) | VALID, INVALID, FAILED (kết thúc). Quyết định chốt: SM-1A (tách 2 bước tường minh), SM-1B (FAILED là trạng thái kết thúc)._

| Chuyển đổi | Trigger / Actor | Guard / Điều kiện | Side-effect (DB, Queue, S3, Audit) |
| --- | --- | --- | --- |
| (Khởi tạo) -> UPLOADED | API POST /datasets/:id/imports(Data Operator / Project Admin) | Quyền intake:upload; file đúng định dạng (.xlsx/.csv) & dung lượng <= config Project/System; Dataset có Active Schema; check Idempotency-Key. | Upload raw file bất biến lên S3 + tính file_checksum; tạo data_batches; đẩy job vào queue data-heavy; ghi Audit BATCH_UPLOADED. |
| UPLOADED -> PROFILING | Worker (data-heavy) | Job được Worker tiếp nhận xử lý. | Tải raw file về /tmp/jobs/{jobId}/; chạy DuckDB Profiling; ghi 1 dòng vào data_batch_profiles; cập nhật record_count. |
| PROFILING -> VALIDATING | Worker (data-heavy) | Profiling hoàn tất, cấu trúc file đọc được bình thường. | Tạo validation_runs (target_type = DATA_BATCH, status = RUNNING); thực thi toàn bộ rule gắn với schema_version_id. |
| VALIDATING -> VALID | Worker (data-heavy) | validation_runs.error_count == 0 (chỉ tính các rule severity = ERROR). | Cập nhật validation_runs = PASSED, data_batches = VALID; dọn /tmp/jobs/{jobId}/; ghi Audit BATCH_VALIDATED. (Không tự động chạy Reconciliation — SM-1A.) |
| VALIDATING -> INVALID | Worker (data-heavy) | validation_runs.error_count > 0 (quy tắc chặn All-or-Nothing ở cấp file). | Xuất báo cáo lỗi lên S3 (error_report_s3_key); cập nhật validation_runs = FAILED, data_batches = INVALID; không tạo CR; throw UnrecoverableError; ghi Audit BATCH_REJECTED_INVALID. |
| UPLOADED / PROFILING / VALIDATING -> FAILED | Worker (data-heavy) | Lỗi file hỏng không thể parse (UnrecoverableError) HOẶC lỗi hạ tầng sau khi hết 2 lần auto-retry (5s -> 15s). | Cập nhật data_batches = FAILED (trạng thái kết thúc — SM-1B; nếu đã tạo validation_runs thì chuyển SYSTEM_ERROR); dọn thư mục tạm; ghi Audit BATCH_FAILED. Người dùng upload lại tạo batch mới. |

**2.2. validation\_runs.status**

_Tập trạng thái: QUEUED, RUNNING | PASSED, FAILED, SYSTEM\_ERROR (kết thúc). Dùng chung cho target\_type = DATA\_BATCH và CHANGE\_SET._

| Chuyển đổi | Trigger / Actor | Guard / Điều kiện | Side-effect |
| --- | --- | --- | --- |
| (Khởi tạo) -> QUEUED | API / Worker | Gắn đúng 1 target (data_batch_id hoặc change_set_id) theo CHECK constraint. | Đẩy job vào queue data-heavy (đối với luồng Change Set validation). |
| QUEUED -> RUNNING | Worker (data-heavy) | Worker bắt đầu thực thi DuckDB validation. | Cập nhật executed_at. |
| RUNNING -> PASSED | Worker (data-heavy) | 0 lỗi severity = ERROR. | Lưu error_count = 0, error_summary, completed_at. |
| RUNNING -> FAILED | Worker (data-heavy) | >= 1 lỗi severity = ERROR. | Xuất file báo cáo lỗi lên S3 (error_report_s3_key); lưu error_count, error_summary, completed_at; throw UnrecoverableError. |
| QUEUED / RUNNING -> SYSTEM_ERROR | Worker (data-heavy) | Lỗi hạ tầng S3/DuckDB/OOM sau khi hết 2 lần auto-retry (5s -> 15s). | Ghi completed_at; trả trạng thái tương ứng cho đối tượng cha (data_batches -> FAILED hoặc change_sets -> PENDING). |

**2.3. reconciliations.status**

_Tập trạng thái: QUEUED, RUNNING | COMPLETED, FAILED, SYSTEM\_ERROR (kết thúc). Kích hoạt chủ động sau khi batch đạt VALID (SM-1A)._

| Chuyển đổi | Trigger / Actor | Guard / Điều kiện | Side-effect |
| --- | --- | --- | --- |
| (Khởi tạo) -> QUEUED | API POST /imports/:id/reconciliations(Data Operator / Project Admin) | data_batch.status == VALID; data_batch.schema_version_id == datasets.active_schema_version_id. | Chụp base_dataset_version_id = datasets.current_version_id (có thể NULL ở lần nạp đầu); tạo reconciliations; đẩy job data-heavy. |
| QUEUED -> RUNNING | Worker (data-heavy) | Worker nhận job đối soát. | Ghi started_at; tải raw file + Base Parquet (nếu có) về /tmp/jobs/{jobId}/; áp dụng quy tắc source_scope (NULL / ENTIRE_DATASET / FILTER). |
| RUNNING -> COMPLETED | Worker (data-heavy) | Đối soát theo Business Key hoàn tất; Base Version chưa bị thay đổi tại thời điểm commit tạo CR. | Upload diff_parquet_s3_key lên S3; cập nhật 5 bộ đếm + completed_at; chèn các dòng CONFLICT vào reconciliation_conflicts (OPEN). Nếu tổng thay đổi (insert + update + delete_candidate + conflict) > 0: tự động tạo 1 change_requests (DRAFT, source_type = IMPORT) trong cùng transaction + ghi Audit. Nếu 100% UNCHANGED: báo no-change, không tạo CR. |
| RUNNING -> FAILED | Worker (data-heavy) | Lỗi nghiệp vụ không thể hoàn tất (VD: Base Version đã đổi trước khi commit kết quả tạo CR). | Ghi completed_at; throw UnrecoverableError; không tạo CR. |
| QUEUED / RUNNING -> SYSTEM_ERROR | Worker (data-heavy) | Lỗi hạ tầng sau khi hết 2 lần auto-retry (5s -> 15s). | Ghi completed_at; dọn /tmp/jobs/{jobId}/. |

**2.4. reconciliation\_conflicts.status**

_Tập trạng thái: OPEN, RESOLVED. Quyết định chốt: SM-1C (cho phép cập nhật lại quyết định khi CR vẫn ở DRAFT)._

| Chuyển đổi | Trigger / Actor | Guard / Điều kiện | Side-effect |
| --- | --- | --- | --- |
| (Khởi tạo) -> OPEN | Worker (cuối Reconciliation) | Phát hiện xung đột giá trị trên (business_key_hash, field_name). | Lưu current_value, incoming_value, existing_proposed_value. |
| OPEN -> RESOLVED | API POST /reconciliations/:id/resolve-conflicts(Data Operator / Project Admin) | CR gắn với Reconciliation đang ở trạng thái DRAFT; bắt buộc có resolution_value và resolution_reason. | Cập nhật status = RESOLVED, resolution_value, resolution_reason, previous_state, resolved_by, resolved_at; ghi Audit CONFLICT_RESOLVED. |
| RESOLVED -> RESOLVED(Cập nhật khi CR DRAFT) | API POST /reconciliations/:id/resolve-conflicts(Data Operator / Project Admin) | CR gắn với Reconciliation vẫn đang ở trạng thái DRAFT (SM-1C); bắt buộc có resolution_reason. | Lưu giá trị cũ vào previous_state; cập nhật resolution_value, resolution_reason, resolved_by, resolved_at; ghi Audit CONFLICT_RESOLUTION_UPDATED (đủ before_value/after_value). |

**3\. Cụm 2 (SM 2/3): Change Management, Two-Phase Async Commit & UNAVAILABLE**

**3.1. change\_requests.status**

_Đang hoạt động: DRAFT, SUBMITTED, IN\_CHANGE\_SET, APPLYING | Kết thúc (bất biến): APPLIED, REJECTED, UNAVAILABLE, CANCELLED._

| Chuyển đổi | Trigger / Actor | Guard / Điều kiện | Side-effect (DB, Lock, Queue, Audit) |
| --- | --- | --- | --- |
| (Khởi tạo) -> DRAFT | API POST /change-requests (Manual) hoặc Worker sau Reconciliation (Import) | Dataset có Active Schema; nếu Import thì reconciliation = COMPLETED và có ít nhất 1 thay đổi nghiệp vụ. | Tạo change_requests gắn base_dataset_version_id & schema_version_id; ghi Audit CR_CREATED. |
| DRAFT -> SUBMITTED | API POST /change-requests/:id/submit(Project Admin / Data Operator / Data Requester) | SELECT ... FROM datasets FOR UPDATE; pending_commit_id IS NULL; Base Version & Active Schema còn mới nhất; nếu Import: 0 conflict OPEN và 100% DELETE_CANDIDATE đã chọn CONFIRM_DELETE/KEEP; nếu Manual: >= 1 change_request_items. | Ghi submitted_at; đếm toàn cục CR SUBMITTED cùng (dataset_id, base_dataset_version_id): nếu >= 2 trả cảnh báo tạo nhanh CS + ghi Audit CS_GROUPING_WARNING; ghi Audit CR_SUBMITTED. |
| DRAFT / SUBMITTED -> CANCELLED | API POST /change-requests/:id/cancel | Cấm thực hiện khi IN_CHANGE_SET (CR đã khóa trạng thái bởi CS). | Chuyển CANCELLED; ghi Audit CR_CANCELLED. |
| SUBMITTED -> REJECTED | API POST /change-requests/:id/reject(Approver) | CR chưa thuộc CS; bắt buộc có reason. | Ghi approvals (CHANGE_REQUEST, REJECTED); ghi Audit CR_REJECTED. |
| SUBMITTED -> IN_CHANGE_SET | Thêm CR vào Change Set | CS cùng (dataset_id, base_dataset_version_id, schema_version_id) và đang ở DRAFT / PENDING / READY_FOR_APPROVAL. | Chèn change_set_members (ACTIVE); khóa trạng thái CR; nếu CS đang READY_FOR_APPROVAL thì chuyển CS về PENDING; ghi Audit CS_MEMBER_ADDED. |
| IN_CHANGE_SET -> SUBMITTED | Gỡ CR khỏi Change Set | CS đang ở DRAFT / PENDING / READY_FOR_APPROVAL (cấm khi VALIDATING / APPLYING / kết thúc). | Cập nhật change_set_members -> REMOVED (giữ nguyên dòng lịch sử); mở khóa CR; nếu CS đang READY_FOR_APPROVAL thì chuyển CS về PENDING; ghi Audit CS_MEMBER_REMOVED. |
| IN_CHANGE_SET -> REJECTED | Reject Member ở cấp CS hoặc Reject toàn bộ CS (Approver) | Điều phối qua CS; bắt buộc có reason. | Cập nhật change_set_members -> REJECTED; ghi approvals; ghi Audit. |
| SUBMITTED -> APPLYING(Pha 1 Approve CR độc lập) | API POST /change-requests/:id/approve(Approver) | Check Idempotency-Key; SELECT ... FROM datasets FOR UPDATE; pending_commit_id IS NULL; quyền Approver + AntiSelfApproval (actor_id != requester_id); Base Version & Schema còn mới nhất; duy nhất 1 CR SUBMITTED trên (dataset_id, base_dataset_version_id). | Đặt datasets.pending_commit_id = commit_id, lock_expires_at = NOW() + 2 phút; chuyển CR -> APPLYING; đẩy job data-heavy; commit & trả 202 Accepted. |
| APPLYING -> APPLIED(Pha 3 Finalize Commit) | Worker (data-heavy) | SELECT ... FROM datasets FOR UPDATE; Fencing Check (pending_commit_id == commit_id). | Tạo dataset_versions (PUBLISHED), chuyển bản cũ -> SUPERSEDED; cập nhật datasets.current_version_id, bật is_business_key_locked = TRUE, nhả pending_commit_id = NULL; ghi approvals (APPROVED); cập nhật applied_dataset_version_id; kích hoạt UNAVAILABLE cho CR/CS cũ; gắn cờ is_outdated = TRUE (1-hop); ghi Audit CR_APPROVED_APPLIED. |
| APPLYING -> SUBMITTED(Rollback / Zombie Lock) | Worker (Pha 2 lỗi — không auto-retry) hoặc Cron giải cứu khóa sau 2 phút | Pha 2 gặp lỗi S3/DuckDB hoặc lock_expires_at < NOW(). | Đưa Parquet dở dang (nếu có) vào pending_artifact_cleanups (APPLY_FAILED); nhả datasets.pending_commit_id = NULL; trả CR về SUBMITTED; ghi Audit CR_APPLY_ROLLBACK. |
| DRAFT / SUBMITTED / IN_CHANGE_SET -> UNAVAILABLE | Hệ thống tự động (trong cùng transaction) | Dataset tạo PUBLISHED DatasetVersion mới hoặc kích hoạt Active Schema Version mới. | Ghi 4 cột unavailable_* (lý do, thời điểm, version/schema gây outdate); ghi Audit CR_MARKED_UNAVAILABLE. Không ghi đè APPLIED, REJECTED, CANCELLED. |

**3.2. change\_sets.status**

_Đang hoạt động: DRAFT, PENDING, VALIDATING, READY\_FOR\_APPROVAL, APPLYING | Kết thúc: APPLIED, REJECTED, UNAVAILABLE. Quyết định chốt: SM-2A (CR giữ IN\_CHANGE\_SET suốt Pha 2), SM-2B (tự động REJECTED nếu còn 0 member ACTIVE), SM-2C (phân tách DRAFT vs PENDING)._

| Chuyển đổi | Trigger / Actor | Guard / Điều kiện | Side-effect (DB, Lock, Queue, Audit) |
| --- | --- | --- | --- |
| (Khởi tạo) -> DRAFT | API POST /change-sets(Data Operator / Project Admin) | Tập CR được chọn đều ở SUBMITTED, cùng (dataset_id, base_dataset_version_id, schema_version_id), chưa thuộc CS ACTIVE nào. | Tạo change_sets (DRAFT — chưa từng validate); chèn change_set_members (ACTIVE); chuyển các CR -> IN_CHANGE_SET; ghi Audit CS_CREATED. |
| DRAFT / PENDING / READY_FOR_APPROVAL -> VALIDATING | API POST /change-sets/:id/validate(Data Operator / Project Admin) | CS có >= 1 member ACTIVE; Base Version & Active Schema còn mới nhất. | Tạo validation_runs (target_type = CHANGE_SET, status = QUEUED); cập nhật latest_validation_run_id; đẩy job data-heavy; ghi Audit CS_VALIDATION_STARTED. |
| VALIDATING -> READY_FOR_APPROVAL | Worker (data-heavy) | validation_runs = PASSED; không còn xung đột chéo giữa các CR thành viên. | Ghi submitted_at (nếu chưa có); ghi Audit CS_READY_FOR_APPROVAL. |
| VALIDATING -> PENDING | Worker (data-heavy) | validation_runs IN (FAILED, SYSTEM_ERROR). | Lưu error_report_s3_key trên validation_runs; ghi Audit CS_VALIDATION_FAILED. |
| READY_FOR_APPROVAL -> PENDING | Thêm CR thiếu / Gỡ CR / Reject Member (còn >= 1 member ACTIVE) | Mọi thay đổi tập member ACTIVE đều làm mất hiệu lực kết quả validation cũ (SM-2C). | Chuyển CS về PENDING; bắt buộc chạy lại validate trước khi được Approve. |
| DRAFT / PENDING / READY_FOR_APPROVAL -> REJECTED(Auto-close SM-2B) | API POST /change-sets/:id/reject-member(Approver) | Thao tác Reject Member làm số lượng thành viên ACTIVE của CS giảm về 0 (SM-2B). | Tự động đóng CS sang REJECTED (lý do: toàn bộ CR thành viên đã bị từ chối); ghi approvals; ghi Audit CS_AUTO_REJECTED_EMPTY. |
| READY_FOR_APPROVAL -> APPLYING(Pha 1 Approve CS) | API POST /change-sets/:id/approve(Approver) | Check Idempotency-Key; SELECT ... FROM datasets FOR UPDATE; pending_commit_id IS NULL; quyền Approver + AntiSelfApproval (không có CR ACTIVE nào do chính Approver tạo); Base Version & Schema còn mới nhất; Completeness Check = 100% (0 CR SUBMITTED nằm ngoài CS — nếu thiếu chặn Approve + ghi Audit CS_APPROVE_BLOCKED_INCOMPLETE); >= 1 member ACTIVE. | Đặt datasets.pending_commit_id = commit_id, lock_expires_at = NOW() + 2 phút; chuyển CS -> APPLYING (các CR thành viên giữ nguyên IN_CHANGE_SET — SM-2A); đẩy job data-heavy; commit & trả 202 Accepted. |
| APPLYING -> APPLIED(Pha 3 Finalize Commit) | Worker (data-heavy) | SELECT ... FROM datasets FOR UPDATE; Fencing Check (pending_commit_id == commit_id). | Tạo đúng 1 dataset_versions (PUBLISHED), chuyển bản cũ -> SUPERSEDED; cập nhật datasets.current_version_id, bật is_business_key_locked = TRUE, nhả lock; chuyển CS và toàn bộ CR thành viên ACTIVE -> APPLIED (giữ nguyên CR đã REJECTED trước đó); ghi approvals; kích hoạt UNAVAILABLE cho CR/CS cũ khác; gắn cờ is_outdated = TRUE (1-hop); ghi Audit CS_APPROVED_APPLIED. |
| APPLYING -> READY_FOR_APPROVAL(Rollback / Zombie Lock) | Worker (Pha 2 lỗi — không auto-retry) hoặc Cron giải cứu khóa sau 2 phút | Pha 2 thất bại hoặc lock_expires_at < NOW(). | Đẩy artifact dở dang vào pending_artifact_cleanups (APPLY_FAILED); nhả datasets.pending_commit_id = NULL; trả CS về READY_FOR_APPROVAL (CR vẫn ở IN_CHANGE_SET); ghi Audit CS_APPLY_ROLLBACK. |
| DRAFT / PENDING / VALIDATING / READY_FOR_APPROVAL -> REJECTED | API POST /change-sets/:id/reject(Approver) | Cấm Reject khi APPLYING; bắt buộc có reason. | Chuyển CS -> REJECTED; chuyển các CR thành viên ACTIVE -> REJECTED và change_set_members -> REJECTED (giữ nguyên CR đã Reject riêng trước đó); ghi approvals; ghi Audit CS_REJECTED. |
| DRAFT / PENDING / VALIDATING / READY_FOR_APPROVAL -> UNAVAILABLE | Hệ thống tự động (trong cùng transaction) | Dataset tạo PUBLISHED DatasetVersion mới hoặc kích hoạt Active Schema Version mới. | Ghi 4 cột unavailable_* trên CS; đồng thời chuyển toàn bộ CR thành viên còn hoạt động sang UNAVAILABLE; ghi Audit CS_MARKED_UNAVAILABLE. |

**3.3. change\_set\_members.membership\_status**

_Tập trạng thái: ACTIVE -> REMOVED | REJECTED. Không bao giờ DELETE bản ghi lịch sử membership._

| Chuyển đổi | Trigger / Actor | Guard / Điều kiện | Side-effect |
| --- | --- | --- | --- |
| (Khởi tạo) -> ACTIVE | Tạo CS hoặc Thêm CR vào CS | CR ở trạng thái SUBMITTED; UNIQUE INDEX (change_request_id) WHERE membership_status = ACTIVE. | Ghi added_by, added_at; khóa trạng thái CR sang IN_CHANGE_SET. |
| ACTIVE -> REMOVED | Gỡ CR khỏi CS | CS ở DRAFT / PENDING / READY_FOR_APPROVAL. | Ghi removed_by, removed_at; trả CR về SUBMITTED. Nếu nạp lại CR sau đó sẽ tạo dòng mới ACTIVE để bảo toàn lịch sử. |
| ACTIVE -> REJECTED | Reject Member hoặc Reject CS (Approver) | Bắt buộc có rejection_reason. | Ghi rejected_by, rejected_at, rejection_reason; chuyển CR sang REJECTED. |

**4\. Cụm 3 (SM 3/3): Transformation, Versioning, Schema/Pipeline & Delivery**

**4.1. transformation\_runs.status (EXEC\_TEST & EXECUTE)**

_Đang hoạt động: QUEUED, RUNNING, CANCELLING | Kết thúc: SUCCESS, FAILED, TIMEOUT, CANCELLED, SYSTEM\_ERROR. Quyết định chốt: SM-3A (chặn chạy đồng thời EXECUTE trên cùng 1 TransformerNode — trả 409 Conflict; cho phép EXEC\_TEST song song)._

| Chuyển đổi | Trigger / Actor | Guard / Điều kiện | Side-effect (DB, Docker, S3, Audit) |
| --- | --- | --- | --- |
| (Khởi tạo) -> QUEUED | API POST /pipelines/:id/transformers/:nodeId/{exec-test\|execute}(Data Operator / Project Admin) | Check Idempotency-Key (với EXECUTE); truyền đích danh dataset_version_id cho từng input; DAG hợp lệ; Runtime Image ACTIVE; nếu EXECUTE thì không có run EXECUTE nào khác trên cùng Node đang ở QUEUED/RUNNING/CANCELLING (SM-3A). | Tạo transformation_runs; đẩy job vào queue transform-exec; trả 202 Accepted kèm run_id. |
| QUEUED -> RUNNING | Worker (transform-exec) | Worker nhận job; tải Input Parquets về /tmp/dmgw-jobs/{jobId}/inputs; khởi tạo Ephemeral Docker Container (--network=none, --read-only, cgroups, non-root, labels dmgw.managed/expires_at). | Ghi container_id, started_at; stream stdout/stderr vào transformation_run_logs theo seq_offset; heartbeat kiểm tra CANCELLING mỗi 1-2 giây. |
| QUEUED -> CANCELLED | API POST /executions/:id/cancel | Job chưa được Worker kéo chạy. | Gỡ job khỏi BullMQ; ghi CANCELLED, completed_at; giữ nguyên Draft cũ; ghi Audit TRANSFORM_RUN_CANCELLED. |
| RUNNING -> CANCELLING | API POST /executions/:id/cancel | Container đang chạy trong Sandbox. | Đặt cờ CANCELLING trong DB để Worker heartbeat đọc sau 1-2 giây. |
| CANCELLING -> CANCELLED | Worker (transform-exec) | Heartbeat phát hiện CANCELLING. | Gọi docker kill & docker rm -f; dọn /tmp/dmgw-jobs/{jobId}/; giữ nguyên Draft cũ; ghi completed_at; throw UnrecoverableError; ghi Audit TRANSFORM_RUN_CANCELLED. |
| RUNNING -> SUCCESS | Worker (transform-exec) | Container thoát mã 0; đủ 100% output theo Output Contract và đạt Active Schema Validation của tất cả Target Datasets. | EXEC_TEST: trả preview tạm, dọn thư mục tạm (không tạo Draft/Execution History). EXECUTE: upload toàn bộ Output Parquet lên S3; mở DB transaction ghi artifact_s3_key của Draft cũ vào pending_artifact_cleanups (DRAFT_REPLACED), thay thế atomic transformation_drafts + inputs/outputs; dọn thư mục tạm; ghi Audit TRANSFORM_DRAFT_CREATED. |
| RUNNING -> FAILED | Worker (transform-exec) | Lỗi code Python (exit code != 0), vi phạm Import Guard, thiếu output, hoặc bất kỳ output nào sai Contract/Active Schema. | Dọn container + thư mục tạm; nếu đã upload dở 1 phần output lên S3 thì đưa vào pending_artifact_cleanups; giữ nguyên Draft cũ; throw UnrecoverableError; ghi error_summary, completed_at. |
| RUNNING -> TIMEOUT | Worker (transform-exec) | Vượt timeout cấu hình Project/System (mặc định 60s EXEC_TEST, 10 phút EXECUTE). | docker kill + dọn thư mục tạm; giữ nguyên Draft cũ; throw UnrecoverableError; ghi completed_at. |
| QUEUED / RUNNING -> SYSTEM_ERROR | Worker (transform-exec) hoặc Cron dọn container treo (mỗi 5 phút) | Lỗi hạ tầng trước lúc chạy user code (auto-retry tối đa 1 lần) HOẶC container quá hạn dmgw.expires_at. | docker rm -f + dọn thư mục tạm; giữ nguyên Draft cũ; ghi error_summary, completed_at. |

**4.2. Vòng đời transformation\_drafts (Reject & Atomic Multi-output Publish)**

_Mỗi TransformerNode giữ tối đa 1 Draft hiện hành (UNIQUE transformer\_node\_id). Quyết định chốt: SM-3B (xác nhận 2 bước có khóa phiên bản khi Target Dataset có Version mới hơn)._

| Thao tác | Trigger / Actor | Guard / Precondition | Side-effect nguyên tử (1 DB Transaction) |
| --- | --- | --- | --- |
| Reject Draft(Xóa Draft) | API POST /transformers/:nodeId/draft/reject(Project Admin / Data Operator / Approver) | Đang tồn tại Draft trên TransformerNode. | Ghi toàn bộ artifact_s3_key của transformation_draft_outputs vào pending_artifact_cleanups (DRAFT_REJECTED); xóa dòng transformation_drafts (CASCADE inputs/outputs); không ảnh hưởng dữ liệu nguồn; ghi Audit TRANSFORM_DRAFT_REJECTED. |
| Publish Draft(Atomic Multi-output) | API POST /transformers/:nodeId/draft/publish(Project Admin / Data Operator / Approver) | Check Idempotency-Key; pass DraftPublishPolicy; khóa đồng thời toàn bộ Target Datasets theo ORDER BY id ASC FOR UPDATE; mọi Target Dataset có pending_commit_id IS NULL; Output Contract khớp Active Schema hiện tại của từng Target Dataset; nếu expected_base_version_id != current_version_id trên bất kỳ Target Dataset nào mà chưa khớp acknowledged_target_versions thì trả 409 TARGET_VERSION_CHANGED (SM-3B). | Trong 1 DB transaction duy nhất: (1) Tạo executions + execution_inputs + execution_outputs; (2) Với từng Target Dataset: chuyển bản PUBLISHED cũ -> SUPERSEDED, tạo dataset_versions mới (PUBLISHED, TRANSFORMATION_PUBLISH), cập nhật current_version_id và bật is_business_key_locked = TRUE; (3) Chuyển UNAVAILABLE các CR/CS đang mở trên các Target Datasets; (4) Bật is_outdated = TRUE (1-hop) cho các Output phụ thuộc bản vừa bị SUPERSEDED; (5) Xóa transformation_drafts (không đưa artifact vào cleanup vì đã thuộc dataset_versions mới); (6) Ghi Audit TRANSFORM_DRAFT_PUBLISHED. |

**4.3. dataset\_versions.status & Cờ Freshness is\_outdated**

_Tập giá trị CHECK trong PostgreSQL: DRAFT, VALIDATING, PUBLISHED, SUPERSEDED. Luồng vận hành thực tế ở MVP: (Khởi tạo) -> PUBLISHED -> SUPERSEDED._

| Chuyển đổi | Trigger | Guard / Điều kiện | Side-effect & Bất biến |
| --- | --- | --- | --- |
| (Khởi tạo) -> PUBLISHED | Pha 3 Approve CR/CS hoặc Atomic Publish Transformation Draft | Đạt 100% validation & completeness; Parquet đã upload lên S3 kèm content_hash, record_count; đang giữ khóa FOR UPDATE trên datasets. | Tạo bản ghi dataset_versions (PUBLISHED); ràng buộc uq_dataset_versions_published đảm bảo duy nhất 1 bản PUBLISHED mỗi Dataset; file Parquet bất biến trọn vòng đời Project. |
| PUBLISHED -> SUPERSEDED | Khi cùng Dataset tạo bản PUBLISHED mới (trong cùng transaction) | Phiên bản kế tiếp commit thành công. | Chuyển bản cũ sang SUPERSEDED; bảo toàn nguyên vẹn dữ liệu, metadata và file Parquet cho Lineage, Audit và Export. |
| is_outdated:FALSE -> TRUE | Khi Input Dataset trong execution_inputs phát sinh bản PUBLISHED mới | Bản Input DatasetVersion cũ vừa chuyển sang SUPERSEDED (truy vết trực tiếp 1-hop). | Cập nhật is_outdated = TRUE, outdated_at = NOW() trên các Output DatasetVersion liên quan. Thuộc tính freshness độc lập: tuyệt đối không ghi đè status (PUBLISHED/SUPERSEDED), không tự chạy lại Pipeline và không thay thế cơ chế UNAVAILABLE của CR/CS. |

| GHI CHÚ BẮT BUỘC (SM-3C — Phương án 1): Trạng thái bảo lưu DRAFT & VALIDATING trên dataset_versions• Lý do bảo lưu trong DB CHECK: Theo SRS 11.1, tập giá trị trạng thái của DatasetVersion gồm 4 mức (DRAFT, VALIDATING, PUBLISHED, SUPERSEDED). Tầng PostgreSQL (DMGW_PostgreSQL_Schema_v1.0_Final.sql) giữ nguyên đủ 4 giá trị này để đồng bộ 100% với đặc tả SRS và sẵn sàng mở rộng cho các luồng tạo Staging/Direct Snapshot sau MVP mà không cần sửa DDL.• Hành vi bắt buộc ở phiên bản MVP: Trong kiến trúc MVP, mọi trạng thái nháp và kiểm tra đã được tách rạch ròi sang change_requests / change_sets / validation_runs (luồng Import/Manual) và transformation_drafts (luồng Transformation). Do đó, tầng ứng dụng NestJS KHÔNG BAO GIỜ insert bản ghi dataset_versions ở trạng thái DRAFT hoặc VALIDATING; mọi DatasetVersion chỉ được tạo mới trực tiếp ở trạng thái PUBLISHED tại thời điểm commit nguyên tử (Pha 3 Approve CR/CS hoặc Atomic Publish Draft) và chuyển sang SUPERSEDED khi có phiên bản kế tiếp.• Quy tắc Guard ở tầng Code: Repository/Service của module versioning phải chặn (throw error) nếu có bất kỳ lệnh gọi nội bộ nào cố tình ghi status IN ('DRAFT', 'VALIDATING') trong phạm vi MVP. Việc này tránh phát sinh trạng thái kép (dual state), tránh nhảy cóc version_number khi Pha 2 rollback và bảo toàn tuyệt đối nguyên tắc NOT NULL cho s3_key, content_hash, record_count. |
| --- |

**4.4. dataset\_schema\_versions, pipeline\_versions & deliveries**

| Đối tượng & Vòng đời | Quy tắc chuyển đổi, Guard & Side-effect |
| --- | --- |
| dataset_schema_versions(DRAFT -> ACTIVE -> ARCHIVED) | • (Khởi tạo) -> DRAFT: Project Admin tạo phiên bản Schema mới. Nếu datasets.is_business_key_locked == TRUE, chặn ngay nếu business_key_columns khác bản đang ACTIVE.• DRAFT -> ACTIVE: Khóa datasets (FOR UPDATE), kiểm tra pending_commit_id IS NULL; chuyển bản ACTIVE cũ -> ARCHIVED; cập nhật datasets.active_schema_version_id; tự động chuyển UNAVAILABLE toàn bộ CR/CS đang mở bám Schema cũ; ghi Audit SCHEMA_VERSION_ACTIVATED. |
| pipeline_versions(ACTIVE -> ARCHIVED) | • Save-to-Version (không có DRAFT): Khi lưu thay đổi có ý nghĩa (Nodes, Edges, TransformationVersion — không tính kéo tọa độ pos_x/pos_y) và đạt kiểm tra DAG không chu trình + tổng số node <= ngưỡng cấu hình (mặc định 100): chuyển bản ACTIVE cũ -> ARCHIVED, tạo pipeline_versions mới ở ACTIVE, cập nhật pipelines.active_version_id, ghi Audit PIPELINE_VERSION_CREATED.• Restore: Tạo pipeline_versions mới (version_number + 1, restored_from_version_id = target_id) ở ACTIVE, chuyển bản hiện tại -> ARCHIVED. |
| deliveries(QUEUED -> RUNNING -> COMPLETED \| FAILED) | • (Khởi tạo) -> QUEUED: API POST /datasets/:id/exports kiểm tra dataset_version_id hợp lệ (PUBLISHED hoặc SUPERSEDED); đẩy job vào queue data-heavy.• QUEUED -> RUNNING: Worker (data-heavy) dùng DuckDB đọc Parquet từ S3 và xuất XLSX/CSV tại đĩa tạm.• RUNNING -> COMPLETED: Upload file xuất lên S3; ghi delivery_artifacts (file_name, s3_key, file_checksum, record_count); cập nhật completed_at; dọn đĩa tạm; ghi Audit DATASET_EXPORTED.• QUEUED / RUNNING -> FAILED: Lỗi hạ tầng sau khi hết 2 lần auto-retry (5s -> 15s); ghi error_summary, completed_at; dọn đĩa tạm. |

**5\. Bảng Tổng hợp Quyết định Thiết kế State Machines (SM-ADR Summary)**

| Mã | Hạng mục State Machine | Quyết định cuối cùng đã chốt (Confirmed) |
| --- | --- | --- |
| SM-1A | Kích hoạt Reconciliation sau khi Batch VALID | Tách 2 bước tường minh theo đúng API SRS 13.2: sau khi Batch đạt VALID, Data Operator xem Profiling/Validation rồi chủ động gọi POST /imports/:id/reconciliations. |
| SM-1B | Xử lý FAILED trên data_batches | FAILED là trạng thái kết thúc (không retry trên cùng data_batch_id); khi gặp sự cố hạ tầng vượt 2 lần auto-retry, người dùng upload lại file tạo batch mới. |
| SM-1C | Sửa quyết định trên reconciliation_conflicts | Cho phép cập nhật lại resolution_value/resolution_reason (RESOLVED -> RESOLVED) khi CR vẫn ở trạng thái DRAFT; cập nhật previous_state và ghi đầy đủ Audit. |
| SM-2A | Trạng thái CR thành viên khi CS đang APPLYING | Giữ nguyên các CR thành viên ở trạng thái IN_CHANGE_SET trong suốt Pha 2; Pha 3 thành công mới chuyển đồng loạt CS + CR thành viên ACTIVE sang APPLIED. |
| SM-2B | Reject Member làm CS còn 0 member ACTIVE | Hệ thống tự động đóng Change Set sang trạng thái REJECTED kèm lý do toàn bộ thành viên đã bị từ chối và ghi Audit. |
| SM-2C | Ranh giới DRAFT vs PENDING trên change_sets | DRAFT = CS mới tạo, chưa từng validate; PENDING = CS chờ validate lại sau lỗi validation hoặc sau bất kỳ biến động thành viên nào. Chỉ cho thêm/gỡ CR khi CS ở DRAFT, PENDING hoặc READY_FOR_APPROVAL. |
| SM-3A | Chạy đồng thời trên cùng 1 TransformerNode | Chặn chạy đồng thời EXECUTE trên cùng 1 Node (trả 409 Conflict khi đang có run EXECUTE ở QUEUED/RUNNING/CANCELLING); cho phép EXEC_TEST chạy song song. |
| SM-3B | Xác nhận cảnh báo Publish khi Target có Version mới | Cơ chế 2 bước có khóa phiên bản: API trả 409 TARGET_VERSION_CHANGED kèm danh sách version hiện tại; Client gửi lại kèm acknowledged_target_versions và Backend đối chiếu lại bên trong FOR UPDATE trước khi commit. |
| SM-3C | Trạng thái DRAFT / VALIDATING trên dataset_versions | Bảo lưu trong PostgreSQL CHECK constraint để khớp SRS 11.1 và sẵn sàng mở rộng sau MVP; trên MVP chỉ vận hành tuyến tính (Khởi tạo) -> PUBLISHED -> SUPERSEDED và đặt Guard ứng dụng chặn insert DRAFT/VALIDATING. |