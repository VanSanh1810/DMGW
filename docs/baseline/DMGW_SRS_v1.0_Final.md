| OFFICIAL PRODUCT BASELINE • MVP SPECIFICATION |
| --- |

**SOFTWARE REQUIREMENTS SPECIFICATION**

**DATA MIGRATION &
GOVERNANCE WORKSPACE**

Mã sản phẩm: DMGW | Phiên bản tài liệu: Version 1.0 – Final

Tài liệu đặc tả yêu cầu phần mềm chính thức (Final Baseline) dành cho phiên bản MVP của nền tảng Data Migration & Governance Workspace. Tài liệu hợp nhất toàn bộ quy tắc nghiệp vụ, mô hình dữ liệu, phân quyền, quy trình quản trị thay đổi, hệ thống Transformation/Pipeline DAG, Data Lineage, yêu cầu phi chức năng và tiêu chí nghiệm thu làm cơ sở thiết kế, phát triển và kiểm thử ứng dụng.

| Thuộc tính tài liệu | Thông tin chi tiết |
| --- | --- |
| Tên sản phẩm | Data Migration & Governance Workspace (DMGW) |
| Phiên bản tài liệu | Version 1.0 – Final |
| Trạng thái | Official Product Baseline – MVP Specification |
| Đối tượng sử dụng | Product Owner, Business Analyst, Solution Architect, Backend/Frontend Developer, QA |
| Mục đích sử dụng | Cơ sở chính thức để thiết kế kiến trúc, phát triển và nghiệm thu phiên bản MVP |

**1\. Tổng quan sản phẩm**

**1.1. Mục tiêu**

Data Migration & Governance Workspace (DMGW) là nền tảng quản lý vòng đời dữ liệu trong các dự án triển khai hệ thống doanh nghiệp như EAM, ERP, CMMS và MES. Hệ thống hỗ trợ đội triển khai quản lý dữ liệu xuyên suốt từ lúc tiếp nhận, kiểm tra, chuẩn hóa, đối soát, biến đổi bằng mã nguồn (Transformation), xử lý thay đổi, phê duyệt, quản lý phiên bản đến khi bàn giao cho hệ thống đích.

**1.2. Vấn đề cần giải quyết**

Trong các dự án triển khai hệ thống doanh nghiệp, dữ liệu thường được cung cấp từ nhiều phòng ban, nhiều nguồn và nhiều đợt khác nhau, dẫn đến các vấn đề phổ biến:

**•** Dữ liệu được quản lý phân tán qua nhiều file Excel và thư mục riêng lẻ.

**•** Khó xác định phiên bản dữ liệu chính thức mới nhất.

**•** Không truy vết đầy đủ nguồn gốc và lịch sử thay đổi.

**•** Khó phân biệt thay đổi do khách hàng yêu cầu với thay đổi do đội triển khai thực hiện.

**•** Khó phát hiện các thay đổi cạnh tranh hoặc xung đột giữa nhiều nguồn.

**•** Khó kiểm soát dữ liệu đã được phê duyệt và bàn giao.

**1.3. Giá trị cốt lõi và Nguyên tắc thiết kế**

Hệ thống phải giúp trả lời chính xác 7 câu hỏi cốt lõi: Dữ liệu đến từ đâu? Dữ liệu đã thay đổi như thế nào? Ai yêu cầu thay đổi? Ai thực hiện thay đổi? Ai phê duyệt? Thay đổi được áp dụng vào phiên bản nào? Phiên bản nào đã được bàn giao? Excel vẫn được hỗ trợ làm định dạng đầu vào/đầu ra, nhưng không phải nơi lưu trữ trạng thái dữ liệu chính thức.

| NGUYÊN TẮC THIẾT KẾ BẮT BUỘC• Dữ liệu gốc (Raw Data) phải được bảo toàn bất biến (immutable).• Dataset Version đã publish có tính bất biến; mọi thay đổi chính thức sau đó phải tạo phiên bản mới.• Không ghi đè trực tiếp dữ liệu chính thức khi chưa đi qua quy trình kiểm soát và phê duyệt.• Không tự động ghi đè dữ liệu khi phát hiện xung đột (conflict); mọi conflict được xử lý thủ công có lưu vết.• Không áp dụng thay đổi dựa trên phiên bản dữ liệu hoặc cấu trúc Schema đã lỗi thời.• Mọi thao tác trọng yếu đều được ghi nhận Audit Event theo nguyên tắc append-only. |
| --- |

**2\. Phạm vi sản phẩm (MVP)**

**2.1. Trong phạm vi (In Scope – MVP)**

**•** Quản lý Organization, Project, Dataset, Data Source và Dataset Schema (hỗ trợ phiên bản Schema).

**•** Quản lý người dùng và phân quyền RBAC theo kiến trúc Permission-based sẵn sàng mở rộng.

**•** Tiếp nhận dữ liệu từ file (XLSX, CSV) theo chế độ Full Import và Delta Import.

**•** Profiling dữ liệu và Validation (chặn dữ liệu lỗi INVALID ở cấp file).

**•** Reconciliation dựa trên Business Key, Field-level Diff và giải quyết Conflict thủ công.

**•** Quy trình Change Request (CR), Change Set (CS), gom nhóm bắt buộc, kiểm tra completeness, Approval và Atomic Auto-Apply tạo Dataset Version mới.

**•** Cơ chế tự động chuyển trạng thái UNAVAILABLE khi Base Dataset Version hoặc Active Schema thay đổi.

**•** Code-defined Transformation với Code Editor tích hợp (Python Runtime, Pandas DataFrame, Sandbox cô lập, Dependency Allowlist).

**•** Pipeline đồ thị DAG (hỗ trợ nối tiếp, phân nhánh, hội tụ; cấm chu trình) và Pipeline Version bất biến.

**•** Thực thi bất đồng bộ từng Transformer Node độc lập (Exec Test, Execute tạo Draft, Publish tạo Dataset Version và Execution History), cờ cảnh báo freshness (OUTDATED).

**•** Data Lineage Viewer cơ bản (chỉ đọc, truy vết ngược theo lịch sử thực thi thực tế, lazy expansion).

**•** Dataset Versioning, Audit History và Export/Delivery (XLSX, CSV).

**•** Cấu hình ngưỡng vận hành và giới hạn tài nguyên 2 tầng (System và Project).

**2.2. Ngoài phạm vi (Out of Scope – MVP)**

**•** Customer Portal và quyền khách hàng đăng nhập trực tiếp chỉnh sửa dữ liệu.

**•** Visual ETL Designer dạng kéo-thả.

**•** Tự động giải quyết mọi conflict hoặc sử dụng Machine Learning để tự động mapping dữ liệu.

**•** Kiến trúc Distributed Microservices.

**•** Partial Approval hoặc Partial Apply trong Change Set.

**•** Tự động Rebase Change Request khi Base Dataset Version thay đổi.

**•** Đồng bộ hai chiều tự động với hệ thống EAM/ERP và Workflow Designer tùy biến.

**•** Runtime SQL/C# và thư viện Polars (chỉ duy trì adapter boundary để mở rộng sau MVP).

**•** Tự động chạy upstream/downstream, Pipeline Execution container và tự động chạy lại Pipeline khi OUTDATED.

**•** Advanced Lineage Analytics, column-level lineage và phân tích tác động đa tầng (multi-hop impact analysis).

**•** Quy trình phê duyệt nhiều cấp cho Transformation Draft (chỉ thiết kế sẵn authorization boundary để mở rộng sau MVP).

**3\. Người dùng và Phân quyền (RBAC)**

**3.1. Vai trò cốt lõi**

Hệ thống MVP phục vụ đội triển khai nội bộ với 4 vai trò cốt lõi:

**• Project Admin:** Quản lý cấu hình dự án, Dataset, Schema, Data Source, thành viên dự án và toàn bộ vận hành trong Project.

**• Data Operator:** Nhân viên triển khai trực tiếp nạp dữ liệu, chạy Profiling/Validation/Reconciliation, xử lý conflict, xây dựng Pipeline/Transformation, tạo CR/CS và xuất dữ liệu.

**• Data Requester:** Người tạo yêu cầu thay đổi dữ liệu (Change Request), nhập lý do và theo dõi trạng thái xử lý.

**• Approver:** Vai trò quản lý (Manager) xem xét Field-level Diff, kết quả validation/conflict và phê duyệt hoặc từ chối CR/CS.

**3.2. Ma trận phân quyền chi tiết**

| Nhóm chức năng | Project Admin | Data Operator | Data Requester | Approver |
| --- | --- | --- | --- | --- |
| Quản lý Project, Thành viên, Cấu hình giới hạn Project | Có | Không | Không | Không |
| Quản lý Dataset, Schema, Data Source | Có | Chỉ xem | Chỉ xem | Chỉ xem |
| Upload dữ liệu, Profiling, Validation, Reconciliation | Có | Có | Không | Không |
| Xem & Giải quyết Conflict thủ công | Có | Có | Không | Chỉ xem |
| Tạo, sửa (DRAFT), Submit, Cancel Change Request | Có | Có | Có | Không |
| Tạo & Quản lý Change Set (gom CR, chạy Validation) | Có | Có | Không | Chỉ xem |
| Reject Member ở cấp CS; Approve / Reject CR & CS | Không* | Không | Không | Có |
| Quản lý Pipeline & DAG (Tạo, Sửa, Restore Version) | Có | Có | Chỉ xem | Chỉ xem |
| Code Editor & Transformation Version (Code, Contract) | Có | Có | Chỉ xem | Chỉ xem |
| Chạy Exec Test, Execute, Cancel Transformation | Có | Có | Không | Không |
| Review, Reject & Publish Draft Transformation | Có | Có | Không | Có |
| Xem Dataset Version, Execution History, Lineage Viewer | Có | Có | Có | Có |
| Xem Audit History | Có | Theo quyền | Theo quyền | Có |
| Tạo Export & Delivery | Có | Có | Không | Chỉ xem |

\*Ghi chú: Project Admin chỉ có quyền Approve CR/CS khi được gán đồng thời vai trò Approver.

**3.3. Quy tắc phân quyền bắt buộc**

**• Chống tự phê duyệt CR/CS:** Requester không được tự Approve Change Request hoặc Change Set có chứa Change Request do chính mình tạo.

**• Tự Publish Transformation Draft:** Trong MVP, người thực hiện Execute được phép tự Review và Publish Draft nếu có quyền Publish (Project Admin, Data Operator, Approver). Domain Model và authorization boundary phải thiết kế sẵn sàng để bổ sung luồng phê duyệt nhiều cấp trong tương lai.

**• Quản trị Dependency Allowlist:** Danh sách package Python được phê duyệt chỉ do cấp System / Organization Admin quản trị (hoặc cố định khi build Runtime Image). Project Admin và Data Operator chỉ được chọn package nằm trong allowlist.

**• Kiến trúc RBAC sẵn sàng mở rộng:** Hệ thống RBAC phải được thiết kế theo mô hình Permission-based (tách biệt danh mục Permission chi tiết khỏi Role và kiểm tra quyền theo Permission ở tầng Backend thay vì hard-code tên Role) nhằm dễ dàng mở rộng thêm vai trò mới hoặc custom role sau MVP.

**4\. Cấu trúc nghiệp vụ và Quản lý Schema**

**4.1. Cấu trúc phân cấp dữ liệu**

**• Organization:** Đại diện tổ chức sử dụng hệ thống; một Organization có thể chứa nhiều Project.

**• Project:** Đại diện một dự án triển khai hệ thống doanh nghiệp; chứa nhiều Dataset và nhiều Pipeline (mỗi Pipeline thuộc duy nhất một Project).

**• Dataset:** Đại diện một tập dữ liệu có phạm vi quản lý cụ thể trong Project (ví dụ: Asset Master – Plant A, Location Master – Plant A, Spare Parts – Warehouse B). Phân loại bằng thuộc tính domain\_type (không tạo entity Data Domain độc lập). Mỗi Dataset có Schema, Business Key và chuỗi Dataset Version riêng.

**• Data Source:** Đại diện nguồn cung cấp dữ liệu (ví dụ: Customer Excel, Legacy System Export, Manual Correction, External System).

**4.2. Dataset Schema và Schema Evolution**

Dataset Schema định nghĩa cấu trúc dữ liệu gồm: Field name, Data type, Required, Nullable, Default value, Business Key, Reference constraint và Validation configuration. Schema được quản lý theo phiên bản (DatasetSchemaVersion) để truy xuất chính xác cấu trúc tại từng thời điểm.

**• Một Active Schema duy nhất:** Tại mọi thời điểm, mỗi Dataset chỉ có duy nhất một DatasetSchemaVersion ở trạng thái ACTIVE. Các DatasetVersion lịch sử vẫn giữ tham chiếu tới SchemaVersion tại thời điểm tạo để phục vụ xem, export và truy vết.

**• Khóa Business Key:** Khi Dataset đã có ít nhất một PUBLISHED Dataset Version, hệ thống khóa không cho phép chỉnh sửa định nghĩa Business Key nhằm bảo toàn tính nhất quán của Reconciliation và lịch sử đối soát cấp record.

**• Tác động khi cập nhật Schema:** Khi Project Admin tạo và kích hoạt Active Schema Version mới:

**◦** Toàn bộ CR (DRAFT, SUBMITTED, IN\_CHANGE\_SET) và CS (DRAFT, PENDING, VALIDATING, READY\_FOR\_APPROVAL) chưa kết thúc đang bám Schema cũ tự động chuyển sang UNAVAILABLE (không ghi đè trạng thái kết thúc lịch sử).

**◦** Các Transformation Draft đang chờ Publish phải kiểm tra lại Output Contract với Active Schema Version mới tại thời điểm Publish; nếu không tương thích, hệ thống chặn Publish và yêu cầu Execute lại.

**5\. Quy trình nghiệp vụ tổng thể**

Workflow trong DMGW vận hành theo sự kiện, hỗ trợ hai luồng chính thức tạo ra một PUBLISHED Dataset Version mới:

**1\. Luồng Tiếp nhận & Quản trị Thay đổi (Import / Manual → CR/CS):** Data Intake → Staging & Profiling → Validation (Chặn INVALID cấp file) → Reconciliation → Change Request (DRAFT) → Xử lý Conflict & Xác nhận DELETE\_CANDIDATE → Submit CR → Change Set (nếu ≥ 2 CR SUBMITTED) → Approval & Atomic Auto-Apply → Dataset Version mới → Export & Delivery.

**2\. Luồng Biến đổi Dữ liệu (Pipeline Transformation):** Thiết kế Pipeline DAG & Code Python → Exec Test (tùy chọn) → Execute (Async → Draft) → Review & Atomic Publish → Dataset Version mới + Execution History → Data Lineage → Export & Delivery.

Một lần tiếp nhận dữ liệu hoặc chạy Transformation không tự động tạo Dataset Version chính thức. Dataset Version mới chỉ được sinh ra khi thao tác Approve CR/CS hoặc Publish Transformation Draft commit thành công.

**6\. Data Intake, Profiling và Validation**

**6.1. Định dạng đầu vào và Data Batch**

**• Định dạng hỗ trợ:** Hỗ trợ file .xlsx và .csv. File gốc phải được lưu trữ bất biến (immutable) trên Object Storage.

**• Data Batch Metadata:** Mỗi lần import tạo một DataBatch lưu tối thiểu: Batch ID, Dataset ID, Data Source ID, Import Mode, Original File Name, File Checksum, Uploaded By, Uploaded At, Import Status, Source Scope, Record Count, Error Summary.

**6.2. Chế độ Import**

**• FULL\_IMPORT:** File đại diện cho một snapshot đầy đủ trong một Source Scope xác định. Hệ thống đọc toàn bộ record trong phạm vi import, so sánh với Dataset hiện tại để phát hiện INSERT, UPDATE, UNCHANGED và DELETE\_CANDIDATE (đối với record hiện tại thuộc cùng Source Scope nhưng vắng mặt trong snapshot). Không tự động xóa record. Nếu không khai báo Source Scope, hệ thống tuyệt đối không tạo DELETE\_CANDIDATE.

**• DELTA\_IMPORT:** File chỉ chứa các record mới hoặc thay đổi. Hệ thống chỉ phát hiện INSERT, UPDATE, UNCHANGED và tuyệt đối không tạo DELETE\_CANDIDATE từ record vắng mặt.

**6.3. Profiling, Validation và Quy tắc chặn INVALID**

**• Data Profiling:** Thống kê dữ liệu đầu vào gồm: tổng số record, số lượng null, số lượng distinct, kiểu dữ liệu thực tế, giá trị min/max với dữ liệu phù hợp, trùng lặp Business Key và các giá trị không đúng định dạng.

**• Validation Rules:** Hỗ trợ các loại rule: Required, Data Type, Unique, Enum, Reference, Date Format, Numeric Range, String Length và Business Key Validation.

**• Validation Result:** Lưu Dataset ID, Data Batch / Dataset Version, Record Identifier, Field, Rule ID, Rule Version, Severity, Error Message, Execution Time. Validation Result không được xem là trạng thái thay đổi dữ liệu.

**• Quy tắc chặn INVALID ở cấp File (All-or-Nothing):** Nếu Data Batch chứa bất kỳ bản ghi INVALID nào (lỗi cấu trúc file, sai kiểu dữ liệu, thiếu trường bắt buộc, trùng hoặc sai Business Key, vi phạm rule), hệ thống từ chối toàn bộ Data Batch, không tạo Change Request và cung cấp báo cáo lỗi chi tiết cho phép tải về để Data Operator chỉnh sửa trên file nguồn rồi upload lại. Do đó, Change Request hợp lệ không chứa bản ghi INVALID.

**7\. Reconciliation Engine và Xử lý Conflict**

**7.1. Đối soát theo Business Key**

Reconciliation so sánh dữ liệu đầu vào với một Base Dataset Version xác định dựa trên Business Key (hỗ trợ Single-column hoặc Composite Business Key như plant\_code + asset\_code), không sử dụng Row Number làm định danh record. Không được áp dụng kết quả reconciliation dựa trên Base Version đã lỗi thời mà không kiểm tra lại.

| Classification | Ý nghĩa và Xử lý |
| --- | --- |
| INSERT | Record mới chưa tồn tại trong Base Dataset Version. |
| UPDATE | Record đã tồn tại và có thay đổi giá trị ở ít nhất một trường. |
| UNCHANGED | Record không thay đổi (hiển thị trong kết quả đối soát, không tạo Change Item). |
| DELETE_CANDIDATE | Record hiện tại thuộc cùng Source Scope nhưng vắng mặt trong FULL_IMPORT. |
| CONFLICT | Thay đổi cạnh tranh hoặc không thể áp dụng an toàn; phải xử lý thủ công. |
| INVALID | Dữ liệu vi phạm điều kiện hợp lệ (chặn toàn bộ Data Batch ở cấp file). |

**7.2. Field-level Diff và Manual Conflict Resolution**

**• Field-level Diff:** Đối với record UPDATE hoặc CONFLICT, hệ thống hiển thị đầy đủ: Field, Current Value, Incoming Value, Existing Proposed Value (nếu có), Change Source và Classification.

**• Manual Conflict Resolution:** Hệ thống không tự động ghi đè Current Value khi phát hiện conflict. Mọi conflict được xử lý thủ công bởi người có quyền và lưu đầy đủ lịch sử không được xóa gồm: Current Value, Incoming Value, Existing Proposed Value, Resolution Value, Resolution Reason, Resolved By, Resolved At, Previous State.

**7.3. Chuyển kết quả Import thành Change Request**

Import dữ liệu vào DataNode không bao giờ ghi đè trực tiếp dữ liệu chính thức hoặc tự tạo Dataset Version đã publish.

**• Trường hợp có thay đổi:** Khi Data Batch hợp lệ (không có INVALID) và Reconciliation phát hiện có thay đổi nghiệp vụ, hệ thống tự động tạo một Change Request ở trạng thái DRAFT gắn với Dataset/DataNode, Base Dataset Version ID, Source Batch ID và Reconciliation ID.

**• Trường hợp không có thay đổi:** Khi Reconciliation không phát hiện thay đổi nghiệp vụ nào (100% UNCHANGED), hệ thống hiển thị kết quả không có thay đổi (no-change) và không tạo CR rỗng.

**8\. Change Request (CR), Change Set (CS) và Approval Workflow**

**8.1. Change Request (CR)**

**• Nguồn tạo:** Tạo từ kết quả Reconciliation của Import, Manual Correction, Conflict Resolution hoặc yêu cầu do Data Requester/Data Operator ghi nhận.

**• Thông tin CR:** CR ID, Dataset ID, Base Dataset Version ID, Requester ID, Request Reason, Created At, Submitted At, Status, Change Items, Source Batch ID (nếu có), Related Reconciliation ID (nếu có). Một CR có thể chứa nhiều record thuộc cùng Dataset.

**• Thông tin Change Item:** Record Business Key, Field, Old Value, Proposed Value, Change Type (INSERT, UPDATE, DELETE), Source, Reason.

**• Vòng đời CR:** DRAFT → SUBMITTED → IN\_CHANGE\_SET (nếu thuộc CS) → APPLIED / REJECTED / UNAVAILABLE / CANCELLED.

**• Quy tắc biên tập & Submit:** Quy tắc chỉnh sửa và Submit CR:

**◦** Chỉ được chỉnh sửa nội dung khi CR ở trạng thái DRAFT. Sau khi SUBMITTED, không được sửa trực tiếp; muốn thay đổi phải hủy và tạo CR mới.

**◦** Không cho phép Submit CR khi còn bản ghi CONFLICT chưa giải quyết hoặc còn DELETE\_CANDIDATE chưa chọn hành động.

**◦** Đối với mỗi DELETE\_CANDIDATE trên CR DRAFT, Data Operator bắt buộc chọn (đơn lẻ hoặc hàng loạt): Confirm Delete (đưa vào Change Item loại DELETE để gửi Approver duyệt) hoặc Keep / Dismiss (giữ lại record, không xóa).

**8.2. Change Set (CS) và Gom nhóm bắt buộc**

Change Set là đơn vị tập hợp, kiểm tra tổng hợp, phê duyệt và áp dụng nhiều Change Request có cùng Dataset ID và Base Dataset Version ID mà vẫn bảo toàn nguyên vẹn danh tính và lịch sử riêng của từng CR gốc.

**• Thông tin CS:** CS ID, Dataset ID, Base Dataset Version ID, Created By, Created At, Submitted At, Status, Member Change Requests (lưu lịch sử membership, không xóa quan hệ lịch sử), Validation Result, Approval Result, Rejection Reason, Applied Dataset Version ID.

**• Vòng đời CS:** DRAFT → PENDING → VALIDATING → READY\_FOR\_APPROVAL → APPLIED / REJECTED / UNAVAILABLE.

**• Phạm vi CR đủ điều kiện (Eligible CR):** Chỉ các CR đang ở trạng thái SUBMITTED mới được tính là Eligible CR (kiểm tra trên toàn bộ hệ thống theo cặp Dataset ID + Base Dataset Version ID, không giới hạn ở dữ liệu phân trang trên UI). Các CR đang ở trạng thái DRAFT không kích hoạt cảnh báo gom nhóm và không chặn Approve CS.

**• Cảnh báo tạo CS nhanh:** Khi tồn tại từ 2 CR SUBMITTED trở lên cùng Dataset và Base Version, hệ thống bắt buộc xử lý theo nhóm qua CS, hiển thị cảnh báo cho người dùng và đề xuất thao tác tạo nhanh CS để gom toàn bộ CR đủ điều kiện. Hệ thống không tự động tạo CS hoặc tự đưa CR vào CS khi người dùng chưa chủ động xác nhận.

**• Khóa trạng thái CR (CR Status Locking):** Khi CR được đưa vào CS (IN\_CHANGE\_SET), trạng thái CR bị khóa. Không được trực tiếp Approve, Reject, Cancel hoặc đổi trạng thái CR; mọi chuyển đổi trạng thái phải do CS điều phối.

**• Quy tắc từ chối (Reject):** Mọi thao tác Reject bắt buộc có lý do và lưu Audit:

**◦** Trước khi vào CS: cho phép Reject CR trực tiếp.

**◦** Sau khi thuộc CS: thực hiện Reject Member ở cấp CS (chuyển CR thành viên sang REJECTED, lưu lý do/actor/timestamp và chạy lại validation tổng hợp trên tập CR còn hiệu lực).

**◦** Reject toàn bộ CS: chuyển CS và các CR thành viên còn hiệu lực sang REJECTED; giữ nguyên trạng thái REJECTED của các CR đã bị Reject riêng lẻ trước đó.

**8.3. Validation tổng hợp, Completeness Check và Atomic Auto-Apply**

Trước khi phê duyệt, Approver phải xem được đầy đủ: CR/CS, Requester, Request Reason, Base Dataset Version, Field-level Diff, Validation Result, Conflict Result và Change History.

**• Chặn Approve khi thiếu CR (Completeness Check):** Trước và ngay tại thời điểm Approve/commit CS (được bảo vệ chống race condition), hệ thống kiểm tra toàn bộ CR SUBMITTED có cùng Dataset ID và Base Dataset Version ID. Nếu tồn tại ít nhất một CR SUBMITTED chưa liên kết vào CS phù hợp, hệ thống chặn thao tác Approve, hiển thị số lượng và danh sách CR còn thiếu, yêu cầu bổ sung toàn bộ vào CS và chạy lại validation tổng hợp. Không cho phép Approver bỏ qua cảnh báo hoặc Approve một phần.

**• Đơn vị phê duyệt:** Một CR SUBMITTED duy nhất (xác nhận duy nhất tại thời điểm commit) được phép Approve trực tiếp hoặc qua CS một thành viên. Từ 2 CR SUBMITTED trở lên bắt buộc Approve thông qua CS.

**• Approve tự động Apply (Atomic Commit):** Thao tác Approve (CR độc lập hoặc CS, kể cả CS một thành viên) tự động áp dụng toàn bộ thay đổi còn hiệu lực và tạo đúng một PUBLISHED Dataset Version mới trong cùng một giao dịch nguyên tử (không tách thao tác Apply riêng). Trước khi commit, hệ thống kiểm tra đồng bộ: quyền Approver, không tự phê duyệt, Base Version còn là phiên bản hiện tại, tập CR đầy đủ, thành viên CS hợp lệ, không còn conflict và đạt toàn bộ validation.

**◦** Khi commit thành công: tạo Dataset Version mới liên kết ngược tới CR/CS nguồn; với Change Item loại DELETE, bản ghi bị xóa không xuất hiện trong snapshot của Version mới nhưng vẫn bảo toàn ở các Version cũ và Audit (nếu cùng Business Key xuất hiện lại ở đợt Import sau sẽ tính là INSERT); ghi nhận sự kiện APPROVED và kết thúc CR/CS cùng các CR thành viên còn hiệu lực ở trạng thái APPLIED.

**◦** Khi commit thất bại: rollback hoàn toàn, không tạo Dataset Version một phần và không ghi nhận trạng thái thành công giả.

**9\. Quy tắc Base Version và Xử lý UNAVAILABLE**

Mỗi CR và CS phải tham chiếu đúng một Base Dataset Version và một Active Schema Version. Hệ thống không thực hiện tự động rebase trong MVP.

**• Điều kiện kích hoạt:** Trạng thái UNAVAILABLE được kích hoạt tự động khi xảy ra một trong hai sự kiện: (1) Dataset tạo và publish thành công một Dataset Version mới (từ luồng Approve CR/CS hoặc từ luồng Publish Transformation Draft), hoặc (2) Dataset kích hoạt một Active Schema Version mới.

**• Phạm vi chuyển trạng thái:** Thực thi nhất quán trong cùng transaction hoặc cơ chế đảm bảo nhất quán tương đương cho toàn bộ đối tượng chưa kết thúc đang bám phiên bản/Schema cũ:

**◦** CR ở trạng thái: DRAFT, SUBMITTED, IN\_CHANGE\_SET.

**◦** CS ở trạng thái: DRAFT, PENDING, VALIDATING, READY\_FOR\_APPROVAL (đồng thời chuyển các CR thành viên còn hoạt động sang UNAVAILABLE).

**• Bảo toàn trạng thái kết thúc:** Tuyệt đối không ghi đè trạng thái lịch sử của các đối tượng đã kết thúc gồm REJECTED, APPLIED và CANCELLED. Ghi nhận đầy đủ nguyên nhân, thời điểm và Dataset Version / Schema Version mới gây outdate.

**• Hành vi UNAVAILABLE:** UNAVAILABLE là trạng thái kết thúc trong MVP. Đối tượng UNAVAILABLE chỉ cho xem lịch sử và audit; không được Approve, Reject, Apply hay chỉnh sửa. Người dùng phải tạo CR mới dựa trên Dataset Version và Schema hiện tại nếu vẫn cần thực hiện thay đổi.

**10\. Code-defined Transformation, Pipeline DAG và Execution Model**

**10.1. Transformation và Transformation Version**

**• Định nghĩa:** Transformation là mã nguồn Python được viết và quản lý trực tiếp trong Integrated Code Editor tích hợp, gắn với một TransformerNode cụ thể trong một Pipeline.

**• Entry point và Contract:** Entry point theo mẫu def transform(inputs, context): ... return {"output\_name": dataframe}, sử dụng Pandas DataFrame làm engine duy nhất trong MVP. Input Contract và Output Contract đều định danh bằng tên (mapping dictionary, không dùng mảng positional). Output phải được khai báo trước (tên output, Dataset đích, schema dự kiến); mã nguồn không được tự ý sinh output ngoài contract.

**• Transformation Version:** Mỗi thay đổi logic code tạo một Transformation Version bất biến mới trên cùng TransformerNode, lưu tối thiểu: mã nguồn, runtime, dependency manifest đã pin phiên bản, Input Contract, Output Contract, người tạo, thời điểm tạo và trạng thái.

**10.2. Python Runtime và Sandbox**

**• Dependency Policy (Hybrid):** Runtime image được build sẵn và bất biến theo version, cung cấp tập package mặc định kết hợp với danh sách allowlist do System/Org Admin phê duyệt và pin phiên bản theo Transformation Version. Không hỗ trợ cài package từ Internet lúc chạy.

**• Cô lập và Cleanup:** Mã Transformation chạy cô lập ngoài API process trong Sandbox có giới hạn CPU, RAM và timeout; kiểm soát filesystem và network theo policy; không cấp database credential trực tiếp cho mã người dùng. Vùng làm việc tạm phải được cleanup sau mọi trạng thái kết thúc (SUCCESS, FAILED, TIMEOUT, CANCELLED, SYSTEM\_ERROR).

**10.3. Pipeline, Cấu trúc DAG và Pipeline Version**

**• Đa Pipeline:** Một Project có thể chứa một hoặc nhiều Pipeline; mỗi Pipeline thuộc duy nhất một Project. Các Pipeline độc lập về execution, không tự động trigger nhau.

**• Quy tắc đồ thị DAG:** Gồm DataNode (tham chiếu Dataset bình thường của DMGW, kể cả Dataset trung gian), TransformerNode và PipelineEdge có hướng. Hỗ trợ đầy đủ luồng nối tiếp, phân nhánh (fan-out) và hội tụ (fan-in):

**1\.** Một TransformerNode có thể nhận input từ một hoặc nhiều Dataset.

**2\.** Một TransformerNode có thể tạo ra một hoặc nhiều Dataset Output.

**3\.** Một Dataset có thể được sử dụng làm input cho nhiều TransformerNode.

**4\.** Một Pipeline có thể có nhiều nhánh xử lý độc lập.

**5\.** Các nhánh có thể hội tụ tại một TransformerNode để kết hợp dữ liệu.

**6\.** Nghiêm cấm chu trình (cycle); hệ thống kiểm tra DAG khi lưu graph và trước khi thực thi.

**• Vòng đời Pipeline Version (Save-to-Version):** Pipeline Version là snapshot bất biến lưu toàn bộ Nodes, Edges, cấu hình và Transformation Version được tham chiếu. Không tách trạng thái Draft riêng cho Pipeline: khi người dùng lưu thay đổi có ý nghĩa (DAG, Node config, Edge, Transformation Version; không tính thay đổi bố cục hiển thị thuần túy) và đạt kiểm tra DAG, hệ thống tự động tạo Pipeline Version mới làm bản ACTIVE. Thao tác Restore phiên bản cũ tạo một Pipeline Version mới sao chép cấu trúc từ bản lịch sử được chọn.

**10.4. Cơ chế thực thi (Async Execution), Draft và Publish**

Hệ thống chỉ hỗ trợ thực thi thủ công từng TransformerNode độc lập (không tự chạy upstream/downstream, không có Pipeline Execution container). Trước khi chạy, người dùng bắt buộc chọn đích danh một Dataset Version cho từng input theo Input Contract (không tự chọn latest; chấp nhận mọi Dataset Version hợp lệ từ Import, CR/CS hay Pipeline khác).

**• Thực thi bất đồng bộ (Async):** Cả Exec Test và Execute chạy bất đồng bộ qua hàng đợi nền (Redis + BullMQ); API trả về Job ID và UI cập nhật qua polling/SSE. Trạng thái vận hành tạm thời: QUEUED → RUNNING → kết thúc (SUCCESS, FAILED, TIMEOUT, CANCELLED, SYSTEM\_ERROR). Hỗ trợ Cancel thủ công khi QUEUED hoặc RUNNING (dừng sandbox, dọn tài nguyên tạm, giữ nguyên Draft cũ). Retry thực hiện thủ công (tạo lần chạy mới); không auto-retry với FAILED/TIMEOUT, chỉ cho phép worker retry kỹ thuật có giới hạn khi gặp SYSTEM\_ERROR trước lúc chạy mã người dùng.

**Phân biệt 3 thao tác thực thi**

**1\. Exec Test:** Chạy thử trong Sandbox để kiểm tra code. Kết quả chỉ hiển thị tạm trong phiên làm việc, không tạo Draft, không tạo Execution History và không tạo Dataset Version; tự động giải phóng tài nguyên tạm khi kết thúc.

**2\. Execute (Tạo Draft):** Lưu kết quả thành Draft để Review, chưa tạo Dataset Version hay Execution History nghiệp vụ. Mỗi TransformerNode giữ tối đa 1 Draft hiện hành (lưu đầy đủ Pipeline Version, TransformerNode, Transformation Version, Input Dataset Versions, parameters, actor, thời điểm, runtime/dependency metadata, kết quả Output Contract validation và output artifacts). Với multi-output, tất cả output phải được tạo đủ và đạt validation thì Draft mới mới thay thế atomic Draft cũ (xóa artifact/metadata tạm của Draft cũ sau khi commit). Nếu bất kỳ output nào lỗi hoặc lần chạy thất bại/bị hủy, Draft thành công gần nhất được giữ nguyên. Khi Reject Draft, xóa toàn bộ artifact và metadata tạm của Draft đó (không ảnh hưởng dữ liệu nguồn).

**3\. Publish (Tạo Dataset Version & Execution History):** Kiểm tra lại Output Contract với Active Schema Version hiện tại của các Dataset đích (Draft tạo từ Pipeline Version cũ vẫn được Review/Publish nếu điều kiện Publish còn hợp lệ). Nếu Dataset đích đã có Dataset Version mới hơn kể từ thời điểm Execute, hệ thống vẫn cho phép Publish nhưng bắt buộc hiển thị cảnh báo xác nhận tường minh trước khi commit. Trong một giao dịch nguyên tử (Atomic Publish), hệ thống tạo đồng thời PUBLISHED Dataset Version mới cho toàn bộ output của Draft, ghi nhận Execution History nghiệp vụ bất biến (tham chiếu đầy đủ Pipeline Version, TransformerNode, Transformation Version, Input Dataset Versions, parameters, actor, thời điểm, runtime/dependency metadata và Output Dataset Versions), đồng thời chuyển UNAVAILABLE các CR/CS đang mở trên các Dataset đích. Nếu bất kỳ bước nào lỗi, không tạo trạng thái publish một phần và giữ Draft để xử lý lại.

**11\. Dataset Versioning, Freshness Flag và Data Lineage Viewer**

**11.1. Dataset Versioning**

Dataset Version đại diện cho một trạng thái dữ liệu logic tại một thời điểm và bất biến sau khi PUBLISHED. Metadata tối thiểu: Dataset Version ID, Dataset ID, Parent Version ID, Operation Type, Source Batch ID / CR-CS ID / Execution ID, Schema Version ID, Transformation Version ID (nếu có), Created By, Created At, Content Hash, Status (DRAFT, VALIDATING, PUBLISHED, SUPERSEDED), Change Summary.

**11.2. Freshness Flag cho Output Transformation (OUTDATED)**

**•** Hệ thống theo dõi chính xác các Input Dataset Version trực tiếp tạo ra từng Output Dataset Version.

**•** Khi một Input Dataset phát sinh phiên bản PUBLISHED mới, hệ thống đánh dấu cờ freshness OUTDATED cho tất cả Output Dataset Version được tạo trực tiếp (1-hop) từ Input Dataset Version cũ đó.

**•** OUTDATED là thuộc tính freshness độc lập (không ghi đè trạng thái lịch sử PUBLISHED/SUPERSEDED), hiển thị trên Dataset Detail và Pipeline DAG để người dùng chủ động quyết định có Execute lại Transformer hay không. Cơ chế này không tự động chạy lại Pipeline và không thay thế quy tắc UNAVAILABLE của CR/CS.

**11.3. Data Lineage Viewer (Chỉ đọc)**

**• Điểm khởi đầu:** Điểm bắt đầu truy vấn là một DataNode cùng Dataset Version cụ thể (không bắt đầu từ TransformerNode).

**• Nguồn dữ liệu:** Dựng từ lịch sử thực thi thực tế (ExecutionInput / ExecutionOutput), không suy diễn từ DAG hiện tại để đảm bảo thay đổi cấu trúc Pipeline không làm sai lệch lineage của dữ liệu cũ.

**• Truy vết & Deduplication:** Hiển thị TransformerNode, Transformation Version, Execution và danh sách chính xác các Input Dataset Version đã sử dụng; cho phép truy ngược đệ quy và dừng tại thông tin Source/Import. Khi nhiều nhánh hội tụ về cùng một Dataset Version, chỉ biểu diễn thành một graph node duy nhất (deduplication).

**• Lazy Expansion & Read-only:** Chỉ tải root và mở rộng theo yêu cầu (1-hop) có cursor/pagination và kiểm tra chống lặp vô hạn. Collapse chỉ thay đổi hiển thị. Màn hình hoàn toàn chỉ đọc, không cung cấp thao tác sửa/xóa lịch sử.

**12\. Audit History và Data Export / Delivery**

**12.1. Audit History**

Audit Event được lưu theo nguyên tắc append-only ở tầng ứng dụng, gồm: Event ID, Actor / System Actor ID, Action, Resource Type, Resource ID, Before Value, After Value, Reason, Timestamp, Correlation ID. Hệ thống ghi nhận đầy đủ các sự kiện: Import & tạo CR, từ chối Batch INVALID, tạo/cập nhật Schema, tạo CS, cảnh báo gom nhóm, thêm/loại/reject thành viên CS, kiểm tra completeness & chặn Approve, chuyển UNAVAILABLE, Approve thành công, tạo Dataset Version, Publish Transformation Draft, Export/Delivery. Audit ghi nhận bằng chứng khách quan, không tự quy kết trách nhiệm.

**12.2. Data Export & Delivery**

Hỗ trợ xuất dữ liệu định dạng XLSX và CSV từ các Dataset Version hợp lệ theo quyền truy cập. Mỗi lần xuất lưu Delivery Metadata liên kết chặt chẽ với Dataset Version nguồn: Delivery ID, Dataset ID, Dataset Version ID, Export Format, Exported By, Exported At, File Name, File Checksum, Record Count.

**13\. Backend Domain Model và REST API Surface**

**13.1. Domain Entities cốt lõi**

| Phân nhóm | Danh sách Domain Entities |
| --- | --- |
| Quản trị & Cấu hình | Organization, User, Project, ProjectMember, Role, Permission, SystemConfig, ProjectConfig |
| Dữ liệu & Schema | Dataset, DataSource, DatasetSchema, DatasetSchemaVersion, DataBatch, DatasetVersion |
| Kiểm tra & Đối soát | ValidationRule, ValidationRuleVersion, ValidationRun, ValidationResult, Reconciliation, ReconciliationItem |
| Quản trị thay đổi | ChangeRequest, ChangeRequestItem, ChangeSet, ChangeSetMember (lưu lịch sử membership), Approval |
| Pipeline & Transformation | Pipeline, PipelineVersion, PipelineNode, DataNode, TransformerNode, PipelineEdge, Transformation, TransformationVersion, TransformationDraft, Execution, ExecutionInput, ExecutionOutput |
| Truy vết & Bàn giao | AuditEvent, Delivery, DeliveryArtifact |

**13.2. Các nhóm REST API chính và Nguyên tắc thiết kế**

**• Authentication & Authorization:** POST /auth/login, POST /auth/refresh, GET /auth/me, GET /permissions

**• Organization, Project & Config:** CRUD /organizations, CRUD /projects, CRUD /projects/{id}/members, GET/PATCH /system/config, GET/PATCH /projects/{id}/config

**• Dataset & Schema:** CRUD /datasets, GET/POST /datasets/{id}/schema, GET /datasets/{id}/versions, GET /versions/{id}, GET /versions/{id}/changes

**• Import & Profiling:** POST /datasets/{id}/imports, GET /imports/{id}, GET /imports/{id}/profiling, GET /imports/{id}/error-report

**• Reconciliation:** POST /imports/{id}/reconciliations, GET /reconciliations/{id}, GET /reconciliations/{id}/items, POST /reconciliations/{id}/resolve-conflicts

**• Change Request:** POST /change-requests, GET/PATCH /change-requests/{id}, POST /change-requests/{id}/{submit|approve|reject|cancel}

**• Change Set:** POST /change-sets, GET /change-sets/{id}, GET /change-sets/{id}/members, POST /change-sets/{id}/{validate|reject-member|approve|reject}

**• Pipeline, Transformation & Execution:** CRUD /pipelines, GET/PUT /pipelines/{id}/graph, POST /pipelines/{id}/versions/{versionId}/restore, POST /pipelines/{id}/transformers/{nodeId}/{exec-test|execute}, GET /executions/{id}, POST /executions/{id}/cancel, GET/POST /transformers/{nodeId}/draft/{publish|reject}

**• Lineage, Audit & Export:** GET /data-nodes/{nodeId}/versions/{versionId}/lineage, POST /lineage/expand, GET /audit-events, POST /datasets/{id}/exports, GET /exports/{id}

Nguyên tắc thiết kế API: Tuân thủ chuẩn RESTful JSON, cấu trúc mã lỗi thống nhất, kiểm tra Permission ở backend và bắt buộc hỗ trợ Idempotency-Key cho các thao tác ghi trọng yếu (Import, Approve CR/CS, Execute, Publish). Đặc tả schema payload và danh mục mã lỗi chi tiết được quy định tại tài liệu API Specification / Technical Design.

**14\. Yêu cầu phi chức năng (NFR), Ngưỡng cấu hình và Kiến trúc**

**14.1. Yêu cầu phi chức năng cốt lõi**

**• Data Integrity:** Không ghi đè dữ liệu chưa được phê duyệt; không apply trên Base Version/Schema lỗi thời; không tạo trạng thái nửa hoàn tất; không sửa Dataset Version đã publish; không làm mất lịch sử CR/CS/Execution.

**• Concurrency:** Áp dụng Optimistic Concurrency Control; bảo vệ chống race condition khi kiểm tra completeness và tạo Dataset Version cạnh tranh từ cùng Base Version; không cho nhiều worker ghi đồng thời vào cùng một shared DuckDB file (phải có cơ chế cô lập hoặc sở hữu file riêng biệt).

**• Security:** Kiểm tra Permission ở tầng Backend; chống tự phê duyệt CR/CS; cô lập hoàn toàn Python Sandbox khỏi API process và database credentials.

**• Performance & Reliability:** Xử lý bất đồng bộ qua worker cho Import, Profiling, Reconciliation, Transformation và Export; hỗ trợ streaming/batch cho dữ liệu lớn; đảm bảo idempotency, lưu File Checksum và cleanup tài nguyên Sandbox ở mọi trạng thái kết thúc.

**14.2. Ngưỡng vận hành cấu hình được (2 tầng System & Project) và Retention Policy**

Mọi ngưỡng vận hành và giới hạn tài nguyên không được hard-code. Hệ thống cung cấp cấu hình mặc định ở cấp System và cho phép ghi đè ở cấp Project (giá trị cấp Project không được vượt quá trần giới hạn hạ tầng do System Admin thiết lập):

| Hạng mục | Giá trị mặc định (MVP) | Phạm vi cấu hình |
| --- | --- | --- |
| Kích thước file upload | Tối đa 50 MB (.xlsx), 100 MB (.csv) | System & Project |
| Quy mô Dataset mục tiêu | 500.000 records / Dataset | System (năng lực hạ tầng) |
| Tài nguyên Python Sandbox / lần chạy | 2 vCPU, 4 GB RAM | System & Project (≤ trần System) |
| Timeout thực thi Transformation | 60 giây (Exec Test), 10 phút (Execute) | System & Project (≤ trần System) |
| Giới hạn số lượng Node trên Pipeline DAG | 100 nodes / Pipeline | System & Project |
| Data Lineage Viewer | Expand 1-hop, tối đa 50 nodes/lần, độ sâu tối đa 50 cấp | System |
| Pagination chuẩn | Mặc định 20–50 dòng/trang, tối đa 100 (Diff/Dữ liệu tối đa 200) | System |
| Retention log kỹ thuật & báo cáo lỗi Batch | 90 ngày (tự động dọn theo lịch) | System & Project |

Chính sách lưu trữ dữ liệu chính thức: Raw file gốc (immutable), Published Dataset Versions, CR/CS, Execution History nghiệp vụ và Audit Events được lưu trọn vòng đời Project và không tự động xóa. Artifact tạm của Exec Test và Draft bị Reject/thay thế được giải phóng ngay sau khi kết thúc/commit.

**14.3. Kiến trúc hệ thống (MVP)**

| Thành phần | Công nghệ / Định hướng triển khai |
| --- | --- |
| Mô hình kiến trúc | Modular Monolith (không triển khai Microservices), có Worker process riêng trong cùng codebase |
| Frontend | Next.js, TypeScript, TanStack Query, Tailwind CSS |
| Backend | NestJS, REST API, Python Sandbox Runner (Pandas DataFrame) |
| Lưu trữ & Xử lý dữ liệu | PostgreSQL (metadata, workflow, audit, RBAC, config); DuckDB (data processing & reconciliation); S3-compatible / MinIO (raw files & artifacts) |
| Hàng đợi tác vụ nền | Redis + BullMQ |
| Triển khai (Deployment) | Docker |

**15\. Danh sách màn hình giao diện (UI Screens – MVP)**

**1\.** Login.

**2\.** Organization Dashboard & System Config.

**3\.** Project List & Project Detail (bao gồm cấu hình giới hạn Project).

**4\.** Dataset List & Dataset Detail (hiển thị trạng thái Freshness OUTDATED).

**5\.** Dataset Version History.

**6\.** Schema Management.

**7\.** Data Source Management.

**8\.** Import Data & Batch Error Report.

**9\.** Profiling & Validation Result.

**10\.** Reconciliation Result.

**11\.** Conflict Resolution.

**12\.** Change Request List & Change Request Detail (hỗ trợ xử lý DELETE\_CANDIDATE).

**13\.** Change Set List, Change Set Detail & Change Set Review/Approval (hiển thị Base Version, danh sách CR thành viên, trạng thái từng CR, Field-level Diff, Conflict, Validation tổng hợp, lịch sử membership, cảnh báo CR chưa liên kết).

**14\.** Pipeline List & Pipeline Detail.

**15\.** Pipeline Graph View (DAG, trạng thái OUTDATED, quản lý Pipeline Version).

**16\.** Transformer Detail & Integrated Code Editor (Python, Contracts, Dependency Allowlist).

**17\.** Run Panel (chọn Dataset Version cho từng input, Exec Test / Execute) & Execution Detail (QUEUED/RUNNING, Cancel, logs).

**18\.** Transformation Draft Review & Publish.

**19\.** Data Lineage Viewer (chỉ đọc, lazy expand/collapse).

**20\.** Audit History.

**21\.** Export & Delivery.

**16\. Tiêu chí nghiệm thu (Acceptance Criteria)**

**Nhóm A — Data Intake, Profiling, Validation & Reconciliation**

**• AC-01:** Hệ thống cho phép upload XLSX/CSV, kiểm tra giới hạn dung lượng theo cấu hình và lưu file gốc bất biến kèm checksum.

**• AC-02:** Data Batch chứa bất kỳ bản ghi INVALID nào bị từ chối toàn bộ ở cấp file, không tạo CR và xuất được báo cáo lỗi chi tiết.

**• AC-03:** FULL\_IMPORT chỉ tạo DELETE\_CANDIDATE trong cùng Source Scope và không tự xóa; DELTA\_IMPORT không suy luận xóa từ record vắng mặt.

**• AC-04:** Reconciliation phân loại theo Business Key, hiển thị Field-level Diff và không tự động ghi đè Current Value khi có CONFLICT.

**• AC-05:** Import hợp lệ có thay đổi nghiệp vụ tạo CR ở trạng thái DRAFT gắn với Batch, Reconciliation và Base Version; Import không có thay đổi báo no-change và không tạo CR rỗng.

**Nhóm B — Change Request, Change Set, Approval & Versioning**

**• AC-06:** Không cho phép Submit CR DRAFT khi còn CONFLICT chưa giải quyết hoặc DELETE\_CANDIDATE chưa chọn hành động (Confirm Delete / Keep). CR sau SUBMITTED không được sửa trực tiếp.

**• AC-07:** Chỉ CR ở trạng thái SUBMITTED mới kích hoạt cảnh báo tạo CS nhanh (khi ≥ 2 CR cùng Dataset + Base Version) và chặn Approve CS; hệ thống không tự tạo CS khi người dùng chưa xác nhận. CR DRAFT không chặn Approve CS.

**• AC-08:** CR sau khi đưa vào CS (IN\_CHANGE\_SET) bị khóa trạng thái; mọi chuyển đổi trạng thái (bao gồm Reject thành viên) phải điều phối qua CS.

**• AC-09:** Trước và ngay tại thời điểm Approve/commit CS, hệ thống kiểm tra completeness trên toàn bộ CR SUBMITTED cùng Dataset + Base Version; nếu còn CR chưa liên kết thì chặn Approve và liệt kê các CR thiếu.

**• AC-10:** Requester không được tự Approve CR/CS. Approver có thể Reject CR độc lập (trước CS), Reject Member trong CS hoặc Reject toàn bộ CS (bắt buộc nhập lý do).

**• AC-11:** Approve CR độc lập (duy nhất đủ điều kiện) hoặc Approve CS tự động thực thi Atomic Apply tạo đúng 1 PUBLISHED Dataset Version mới và kết thúc ở APPLIED; không cho phép partial apply. Nếu lỗi, rollback hoàn toàn.

**• AC-12:** Bản ghi DELETE sau Apply không xuất hiện trong snapshot Version mới nhưng vẫn tồn tại ở Version cũ và Audit; xuất hiện lại ở Import sau tính là INSERT.

**• AC-13:** Khi Dataset phát sinh Version mới (từ CR/CS hoặc Transformation Publish) hoặc kích hoạt Active Schema Version mới, mọi CR (DRAFT, SUBMITTED, IN\_CHANGE\_SET) và CS (DRAFT, PENDING, VALIDATING, READY\_FOR\_APPROVAL) cũ tự động chuyển UNAVAILABLE; các trạng thái REJECTED, APPLIED, CANCELLED không bị ghi đè.

**• AC-14:** Mỗi Dataset chỉ có 1 Active Schema Version; khóa không cho sửa Business Key khi Dataset đã có ít nhất 1 PUBLISHED Dataset Version. Dataset Version đã publish là bất biến.

**Nhóm C — Transformation, Pipeline DAG, Execution & Lineage**

**• AC-15:** Một Project hỗ trợ nhiều Pipeline. DAG hỗ trợ nối tiếp, phân nhánh (fan-out), hội tụ (fan-in) và từ chối mọi đồ thị có chu trình. Lưu thay đổi có ý nghĩa tự tạo Pipeline Version bất biến mới làm ACTIVE.

**• AC-16:** Python Runtime sử dụng Pandas DataFrame và dependency theo allowlist đã pin phiên bản; Sandbox được cô lập và tự động cleanup sau SUCCESS, FAILED, TIMEOUT, CANCELLED và SYSTEM\_ERROR.

**• AC-17:** Thực thi thủ công 1 TransformerNode độc lập, bắt buộc chọn đích danh Dataset Version cho từng input (không tự chọn latest), chạy bất đồng bộ qua QUEUED → RUNNING và hỗ trợ Cancel thủ công.

**• AC-18:** Exec Test chạy trong Sandbox nhưng không tạo Draft, Execution History hay Dataset Version.

**• AC-19:** Execute thành công tạo/thay thế atomic 1 Draft duy nhất trên TransformerNode (chưa tạo Dataset Version hay Execution History); Execute thất bại/bị hủy giữ nguyên Draft cũ. Nếu bất kỳ output nào trong nhóm multi-output sai contract/schema, toàn bộ lần chạy thất bại và không thay thế Draft cũ.

**• AC-20:** Người có quyền Publish được tự Review & Publish Draft (kiểm tra lại Active Schema; cảnh báo xác nhận nếu Dataset đích đã có Version mới hơn từ lúc Execute). Publish tạo atomic toàn bộ Output Dataset Versions và Execution History nghiệp vụ.

**• AC-21:** Khi Input Dataset có phiên bản PUBLISHED mới, toàn bộ Output Dataset Version tạo trực tiếp từ Input Version cũ được gắn cờ OUTDATED hiển thị trên Dataset Detail và Pipeline DAG mà không sửa trạng thái lịch sử.

**• AC-22:** Lineage Viewer bắt đầu từ DataNode + Dataset Version, dựng từ Execution History thực tế (không bị ảnh hưởng khi sửa DAG), dừng tại Source/Import, deduplicate nhánh hội tụ, tải lazy 1-hop và chỉ đọc.

**Nhóm D — RBAC, Audit, Export & NFR**

**• AC-23:** Phân quyền tuân thủ ma trận RBAC tại Mục 3.2, kiểm tra theo Permission ở tầng Backend.

**• AC-24:** Mọi thao tác trọng yếu (Import, Schema, CR, CS, Completeness Block, UNAVAILABLE, Approve/Apply, Transformation Publish, Export) đều ghi Audit Event dạng append-only.

**• AC-25:** Export XLSX/CSV gắn đầy đủ Delivery Metadata và liên kết Dataset Version nguồn.

**• AC-26:** Các ngưỡng giới hạn vận hành đọc từ cấu hình System/Project (Project không vượt trần System); các thao tác ghi trọng yếu hỗ trợ Idempotency-Key và bảo vệ chống race condition.

**17\. Lộ trình triển khai (MVP Roadmap) và Definition of Done**

**17.1. Lộ trình 8 giai đoạn**

| Giai đoạn | Phạm vi triển khai chính |
| --- | --- |
| Phase 1 – Foundation | Authentication, Organization, Project, Permission-based RBAC, System/Project Config, Dataset, Schema Versioning & Business Key Lock. |
| Phase 2 – Data Intake | Upload XLSX/CSV, Data Batch, Raw Storage, Profiling, Validation & File-level INVALID Blocking. |
| Phase 3 – Reconciliation | Business Key, Full/Delta Import, Reconciliation Engine, Field-level Diff, Manual Conflict Resolution, Import-to-CR (DRAFT). |
| Phase 4 – Change Management | CR, DELETE_CANDIDATE Handling, CS Grouping, Completeness Check, CR Locking, Individual/CS Reject, Approval & Atomic Auto-Apply, Automatic UNAVAILABLE. |
| Phase 5 – Versioning & Audit | Dataset Versioning, Version History, Append-only Audit Events, Concurrency Control & Idempotency. |
| Phase 6 – Transformation Foundation | Code Editor, Transformation Version, Python/Pandas Runtime, Hybrid Allowlist, Isolated Sandbox & Async Worker (QUEUED/RUNNING/Cancel). |
| Phase 7 – Pipeline, Draft & Lineage | Pipeline DAG (fan-in/fan-out, Save-to-Version), Exec Test, Atomic Multi-output Draft & Publish, Execution History, Freshness Flag OUTDATED, Read-only Lazy Lineage Viewer. |
| Phase 8 – Export & Delivery | XLSX/CSV Export, Delivery Metadata, End-to-End Integration & Acceptance Testing. |

**17.2. Definition of Done**

Một tính năng được xem là hoàn thành khi đáp ứng đầy đủ các tiêu chí sau: Business Rule và kiểm tra Permission được triển khai ở backend; có validation đầu vào, xử lý lỗi và hỗ trợ Idempotency-Key (đối với thao tác ghi trọng yếu); ghi nhận đầy đủ Audit Event; đảm bảo Data Integrity và Concurrency; có tài liệu API (nếu cung cấp endpoint); có giao diện UI (nếu thuộc phạm vi frontend); và vượt qua toàn bộ kiểm thử nghiệp vụ tương ứng tại Mục 16.