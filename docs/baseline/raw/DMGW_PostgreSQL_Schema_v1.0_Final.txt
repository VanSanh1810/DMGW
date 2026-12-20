-- ============================================================================
-- DATA MIGRATION & GOVERNANCE WORKSPACE (DMGW)
-- PostgreSQL Physical Schema — Version 1.0 Final Baseline (53 Tables)
-- ============================================================================
-- Căn cứ:
--   - DMGW_SRS_v1.0_Final.docx
--   - DMGW High-Level Architecture Design (HLD) v1.0 Final
-- Quy ước vật lý đã chốt:
--   - Primary Key  : BIGINT GENERATED ALWAYS AS IDENTITY (Composite PK cho bảng nối thuần)
--   - Enum / Status: VARCHAR + CHECK CONSTRAINT
--   - Soft-delete  : Không dùng deleted_at; dùng cột status tường minh + Partial Unique Index
--   - Naming       : snake_case, tên bảng số nhiều, FK dạng <singular>_id
--   - Timestamp    : TIMESTAMPTZ (UTC)
--   - ORM Target   : Drizzle ORM (mode: 'string' cho BIGINT sang API JSON)
-- ============================================================================

-- ============================================================================
-- CLUSTER 1: IAM, WORKSPACE, CONFIG & INFRASTRUCTURE (17 TABLES)
-- ============================================================================

-- 1.1 Module: iam (6 tables)
CREATE TABLE users (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email           VARCHAR(255) NOT NULL,
    password_hash   VARCHAR(255) NOT NULL,
    full_name       VARCHAR(255) NOT NULL,
    status          VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                    CHECK (status IN ('ACTIVE', 'SUSPENDED', 'INACTIVE')),
    last_login_at   TIMESTAMPTZ  NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_users_email_lower ON users (LOWER(email));

CREATE TABLE refresh_tokens (
    id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id              BIGINT       NOT NULL REFERENCES users(id),
    token_hash           CHAR(64)     NOT NULL UNIQUE,
    token_family_id      UUID         NOT NULL,
    expires_at           TIMESTAMPTZ  NOT NULL,
    revoked_at           TIMESTAMPTZ  NULL,
    replaced_by_token_id BIGINT       NULL REFERENCES refresh_tokens(id),
    user_agent           TEXT         NULL,
    ip_address           VARCHAR(45)  NULL,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_refresh_tokens_user_revoked ON refresh_tokens (user_id, revoked_at);
CREATE INDEX idx_refresh_tokens_family       ON refresh_tokens (token_family_id);
CREATE INDEX idx_refresh_tokens_expires_at   ON refresh_tokens (expires_at);

CREATE TABLE roles (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code              VARCHAR(64)  NOT NULL UNIQUE,
    name              VARCHAR(128) NOT NULL,
    scope             VARCHAR(20)  NOT NULL
                      CHECK (scope IN ('SYSTEM', 'ORGANIZATION', 'PROJECT')),
    is_system_defined BOOLEAN      NOT NULL DEFAULT TRUE,
    description       TEXT         NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE permissions (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code        VARCHAR(100) NOT NULL UNIQUE,
    scope       VARCHAR(20)  NOT NULL
                CHECK (scope IN ('SYSTEM', 'ORGANIZATION', 'PROJECT')),
    resource    VARCHAR(50)  NOT NULL,
    action      VARCHAR(50)  NOT NULL,
    description TEXT         NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE role_permissions (
    role_id       BIGINT      NOT NULL REFERENCES roles(id),
    permission_id BIGINT      NOT NULL REFERENCES permissions(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE user_system_roles (
    user_id     BIGINT      NOT NULL REFERENCES users(id),
    role_id     BIGINT      NOT NULL REFERENCES roles(id),
    assigned_by BIGINT      NULL REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, role_id)
);

-- 1.2 Module: workspace (6 tables)
CREATE TABLE organizations (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code        VARCHAR(64)  NOT NULL,
    name        VARCHAR(255) NOT NULL,
    status      VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    created_by  BIGINT       NOT NULL REFERENCES users(id),
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_organizations_code_active ON organizations (code) WHERE status != 'ARCHIVED';

CREATE TABLE organization_members (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id BIGINT      NOT NULL REFERENCES organizations(id),
    user_id         BIGINT      NOT NULL REFERENCES users(id),
    status          VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                    CHECK (status IN ('ACTIVE', 'INACTIVE')),
    joined_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, user_id)
);
CREATE INDEX idx_org_members_user_status ON organization_members (user_id, status);

CREATE TABLE organization_member_roles (
    organization_member_id BIGINT      NOT NULL REFERENCES organization_members(id),
    role_id                BIGINT      NOT NULL REFERENCES roles(id),
    assigned_by            BIGINT      NULL REFERENCES users(id),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (organization_member_id, role_id)
);

CREATE TABLE projects (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id BIGINT       NOT NULL REFERENCES organizations(id),
    code            VARCHAR(64)  NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT         NULL,
    status          VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                    CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    created_by      BIGINT       NOT NULL REFERENCES users(id),
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_projects_org_code_active ON projects (organization_id, code) WHERE status != 'ARCHIVED';

CREATE TABLE project_members (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id BIGINT      NOT NULL REFERENCES projects(id),
    user_id    BIGINT      NOT NULL REFERENCES users(id),
    status     VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
               CHECK (status IN ('ACTIVE', 'INACTIVE')),
    joined_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, user_id)
);
CREATE INDEX idx_project_members_active_lookup ON project_members (user_id, project_id) WHERE status = 'ACTIVE';

CREATE TABLE project_member_roles (
    project_member_id BIGINT      NOT NULL REFERENCES project_members(id),
    role_id           BIGINT      NOT NULL REFERENCES roles(id),
    assigned_by       BIGINT      NULL REFERENCES users(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_member_id, role_id)
);

-- 1.3 Module: config (3 tables)
CREATE TABLE system_configs (
    id                        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    config_key                VARCHAR(100) NOT NULL UNIQUE,
    config_value              JSONB        NOT NULL,
    max_ceiling_value         JSONB        NULL,
    is_overridable_by_project BOOLEAN      NOT NULL DEFAULT FALSE,
    description               TEXT         NULL,
    updated_by                BIGINT       NULL REFERENCES users(id),
    created_at                TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at                TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE project_configs (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id   BIGINT       NOT NULL REFERENCES projects(id),
    config_key   VARCHAR(100) NOT NULL REFERENCES system_configs(config_key),
    config_value JSONB        NOT NULL,
    updated_by   BIGINT       NULL REFERENCES users(id),
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, config_key)
);

CREATE TABLE runtime_images (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    image_tag        VARCHAR(128) NOT NULL UNIQUE,
    python_version   VARCHAR(32)  NOT NULL,
    allowed_packages JSONB        NOT NULL,
    status           VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                     CHECK (status IN ('ACTIVE', 'DEPRECATED', 'DISABLED')),
    is_default       BOOLEAN      NOT NULL DEFAULT FALSE,
    created_by       BIGINT       NULL REFERENCES users(id),
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_runtime_images_default ON runtime_images (is_default) WHERE is_default = TRUE;

-- 1.4 Module: core/infra (2 tables)
CREATE TABLE idempotency_keys (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    idempotency_key VARCHAR(128) NOT NULL,
    actor_id        BIGINT       NOT NULL REFERENCES users(id),
    method          VARCHAR(10)  NOT NULL,
    endpoint        VARCHAR(255) NOT NULL,
    request_hash    CHAR(64)     NOT NULL,
    status          VARCHAR(20)  NOT NULL
                    CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
    response_status SMALLINT     NULL,
    response_body   JSONB        NULL,
    expires_at      TIMESTAMPTZ  NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (idempotency_key, actor_id, method, endpoint)
);
CREATE INDEX idx_idempotency_keys_expires_at ON idempotency_keys (expires_at);

CREATE TABLE pending_artifact_cleanups (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bucket        VARCHAR(128)  NOT NULL,
    s3_key        VARCHAR(1024) NOT NULL,
    reason_type   VARCHAR(50)   NOT NULL
                  CHECK (reason_type IN ('DRAFT_REPLACED', 'DRAFT_REJECTED', 'APPLY_FAILED', 'RETENTION_EXPIRED', 'EXEC_TEST_TEMP')),
    status        VARCHAR(20)   NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING', 'CLEANED', 'DEAD_LETTER')),
    retry_count   SMALLINT      NOT NULL DEFAULT 0,
    max_retries   SMALLINT      NOT NULL DEFAULT 5,
    next_retry_at TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    last_error    TEXT          NULL,
    created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    cleaned_at    TIMESTAMPTZ   NULL
);
CREATE INDEX idx_pending_cleanups_due ON pending_artifact_cleanups (next_retry_at) WHERE status = 'PENDING';


-- ============================================================================
-- CLUSTER 2: DATASET, SCHEMA VERSIONING, DATA INTAKE & VERSIONING (10 TABLES)
-- ============================================================================

-- 2.1 Module: dataset (6 tables)
CREATE TABLE datasets (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id               BIGINT       NOT NULL REFERENCES projects(id),
    code                     VARCHAR(64)  NOT NULL,
    name                     VARCHAR(255) NOT NULL,
    domain_type              VARCHAR(64)  NOT NULL,
    description              TEXT         NULL,
    status                   VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                             CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    current_version_id       BIGINT       NULL, -- Deferred FK -> dataset_versions(id)
    active_schema_version_id BIGINT       NULL, -- Deferred FK -> dataset_schema_versions(id)
    is_business_key_locked   BOOLEAN      NOT NULL DEFAULT FALSE,
    pending_commit_id        UUID         NULL,
    lock_expires_at          TIMESTAMPTZ  NULL,
    created_by               BIGINT       NOT NULL REFERENCES users(id),
    created_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_datasets_project_code_active ON datasets (project_id, code) WHERE status != 'ARCHIVED';
CREATE INDEX idx_datasets_pending_lock              ON datasets (lock_expires_at) WHERE pending_commit_id IS NOT NULL;

CREATE TABLE data_sources (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id  BIGINT       NOT NULL REFERENCES projects(id),
    code        VARCHAR(64)  NOT NULL,
    name        VARCHAR(255) NOT NULL,
    source_type VARCHAR(50)  NOT NULL,
    description TEXT         NULL,
    status      VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    created_by  BIGINT       NOT NULL REFERENCES users(id),
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_data_sources_project_code_active ON data_sources (project_id, code) WHERE status != 'ARCHIVED';

CREATE TABLE dataset_schema_versions (
    id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_id           BIGINT      NOT NULL REFERENCES datasets(id),
    version_number       INT         NOT NULL,
    status               VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
                         CHECK (status IN ('DRAFT', 'ACTIVE', 'ARCHIVED')),
    fields_definition    JSONB       NOT NULL,
    business_key_columns JSONB       NOT NULL,
    change_note          TEXT        NULL,
    activated_by         BIGINT      NULL REFERENCES users(id),
    activated_at         TIMESTAMPTZ NULL,
    created_by           BIGINT      NOT NULL REFERENCES users(id),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (dataset_id, version_number)
);
CREATE UNIQUE INDEX uq_dataset_schema_versions_active ON dataset_schema_versions (dataset_id) WHERE status = 'ACTIVE';

CREATE TABLE validation_rules (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_id  BIGINT       NOT NULL REFERENCES datasets(id),
    code        VARCHAR(64)  NOT NULL,
    name        VARCHAR(255) NOT NULL,
    field_name  VARCHAR(128) NULL,
    rule_type   VARCHAR(32)  NOT NULL
                CHECK (rule_type IN ('REQUIRED', 'DATA_TYPE', 'UNIQUE', 'ENUM', 'REFERENCE', 'DATE_FORMAT', 'NUMERIC_RANGE', 'STRING_LENGTH', 'BUSINESS_KEY')),
    status      VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    created_by  BIGINT       NOT NULL REFERENCES users(id),
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (dataset_id, code)
);

CREATE TABLE validation_rule_versions (
    id                     BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    validation_rule_id     BIGINT      NOT NULL REFERENCES validation_rules(id),
    version_number         INT         NOT NULL,
    severity               VARCHAR(20) NOT NULL DEFAULT 'ERROR'
                           CHECK (severity IN ('ERROR', 'WARNING')),
    rule_config            JSONB       NOT NULL,
    error_message_template TEXT        NULL,
    created_by             BIGINT      NOT NULL REFERENCES users(id),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (validation_rule_id, version_number)
);

CREATE TABLE schema_version_validation_rules (
    schema_version_id          BIGINT      NOT NULL REFERENCES dataset_schema_versions(id),
    validation_rule_version_id BIGINT      NOT NULL REFERENCES validation_rule_versions(id),
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (schema_version_id, validation_rule_version_id)
);

-- 2.2 Module: intake (3 tables)
CREATE TABLE data_batches (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_id         BIGINT        NOT NULL REFERENCES datasets(id),
    data_source_id     BIGINT        NOT NULL REFERENCES data_sources(id),
    schema_version_id  BIGINT        NOT NULL REFERENCES dataset_schema_versions(id),
    import_mode        VARCHAR(20)   NOT NULL
                       CHECK (import_mode IN ('FULL_IMPORT', 'DELTA_IMPORT')),
    original_file_name VARCHAR(512)  NOT NULL,
    file_format        VARCHAR(10)   NOT NULL
                       CHECK (file_format IN ('XLSX', 'CSV')),
    file_size_bytes    BIGINT        NOT NULL CHECK (file_size_bytes >= 0),
    file_checksum      CHAR(64)      NOT NULL,
    raw_file_s3_key    VARCHAR(1024) NOT NULL,
    source_scope       JSONB         NULL,
    record_count       INT           NULL CHECK (record_count IS NULL OR record_count >= 0),
    status             VARCHAR(20)   NOT NULL DEFAULT 'UPLOADED'
                       CHECK (status IN ('UPLOADED', 'PROFILING', 'VALIDATING', 'VALID', 'INVALID', 'FAILED')),
    uploaded_by        BIGINT        NOT NULL REFERENCES users(id),
    uploaded_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_data_batches_dataset_uploaded ON data_batches (dataset_id, uploaded_at DESC);

CREATE TABLE data_batch_profiles (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    data_batch_id      BIGINT      NOT NULL UNIQUE REFERENCES data_batches(id),
    total_records      INT         NOT NULL CHECK (total_records >= 0),
    duplicate_bk_count INT         NOT NULL DEFAULT 0 CHECK (duplicate_bk_count >= 0),
    column_stats       JSONB       NOT NULL,
    profiled_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE validation_runs (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_id          BIGINT        NOT NULL REFERENCES datasets(id),
    schema_version_id   BIGINT        NOT NULL REFERENCES dataset_schema_versions(id),
    target_type         VARCHAR(20)   NOT NULL
                        CHECK (target_type IN ('DATA_BATCH', 'CHANGE_SET')),
    data_batch_id       BIGINT        NULL REFERENCES data_batches(id),
    change_set_id       BIGINT        NULL, -- Deferred FK -> change_sets(id)
    status              VARCHAR(20)   NOT NULL DEFAULT 'QUEUED'
                        CHECK (status IN ('QUEUED', 'RUNNING', 'PASSED', 'FAILED', 'SYSTEM_ERROR')),
    error_count         INT           NOT NULL DEFAULT 0 CHECK (error_count >= 0),
    error_summary       JSONB         NULL,
    error_report_s3_key VARCHAR(1024) NULL,
    executed_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    completed_at        TIMESTAMPTZ   NULL,
    CHECK (
        (target_type = 'DATA_BATCH' AND data_batch_id IS NOT NULL AND change_set_id IS NULL) OR
        (target_type = 'CHANGE_SET' AND change_set_id IS NOT NULL AND data_batch_id IS NULL)
    )
);
CREATE INDEX idx_validation_runs_batch      ON validation_runs (data_batch_id) WHERE data_batch_id IS NOT NULL;
CREATE INDEX idx_validation_runs_change_set ON validation_runs (change_set_id) WHERE change_set_id IS NOT NULL;

-- 2.3 Module: versioning - Part 1 (1 table)
CREATE TABLE dataset_versions (
    id                        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_id                BIGINT        NOT NULL REFERENCES datasets(id),
    version_number            INT           NOT NULL,
    parent_version_id         BIGINT        NULL REFERENCES dataset_versions(id),
    schema_version_id         BIGINT        NOT NULL REFERENCES dataset_schema_versions(id),
    operation_type            VARCHAR(30)   NOT NULL
                              CHECK (operation_type IN ('CR_APPLY', 'CS_APPLY', 'TRANSFORMATION_PUBLISH')),
    source_change_request_id  BIGINT        NULL, -- Deferred FK -> change_requests(id)
    source_change_set_id      BIGINT        NULL, -- Deferred FK -> change_sets(id)
    source_execution_id       BIGINT        NULL, -- Deferred FK -> executions(id)
    transformation_version_id BIGINT        NULL, -- Deferred FK -> transformation_versions(id)
    s3_key                    VARCHAR(1024) NOT NULL,
    content_hash              CHAR(64)      NOT NULL,
    record_count              INT           NOT NULL CHECK (record_count >= 0),
    status                    VARCHAR(20)   NOT NULL
                              CHECK (status IN ('DRAFT', 'VALIDATING', 'PUBLISHED', 'SUPERSEDED')),
    is_outdated               BOOLEAN       NOT NULL DEFAULT FALSE,
    outdated_at               TIMESTAMPTZ   NULL,
    change_summary            JSONB         NULL,
    created_by                BIGINT        NOT NULL REFERENCES users(id),
    created_at                TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    UNIQUE (dataset_id, version_number),
    CHECK (
        (operation_type = 'CR_APPLY' AND source_change_request_id IS NOT NULL AND source_change_set_id IS NULL AND source_execution_id IS NULL) OR
        (operation_type = 'CS_APPLY' AND source_change_set_id IS NOT NULL AND source_change_request_id IS NULL AND source_execution_id IS NULL) OR
        (operation_type = 'TRANSFORMATION_PUBLISH' AND source_execution_id IS NOT NULL AND source_change_request_id IS NULL AND source_change_set_id IS NULL)
    )
);
CREATE UNIQUE INDEX uq_dataset_versions_published ON dataset_versions (dataset_id) WHERE status = 'PUBLISHED';
CREATE INDEX idx_dataset_versions_history         ON dataset_versions (dataset_id, version_number DESC);
CREATE INDEX idx_dataset_versions_outdated        ON dataset_versions (dataset_id) WHERE is_outdated = TRUE;


-- ============================================================================
-- CLUSTER 3: RECONCILIATION, CHANGE REQUEST, CHANGE SET & APPROVAL (8 TABLES)
-- ============================================================================

-- 3.1 Module: reconciliation (2 tables)
CREATE TABLE reconciliations (
    id                      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_id              BIGINT        NOT NULL REFERENCES datasets(id),
    data_batch_id           BIGINT        NOT NULL REFERENCES data_batches(id),
    base_dataset_version_id BIGINT        NULL REFERENCES dataset_versions(id),
    schema_version_id       BIGINT        NOT NULL REFERENCES dataset_schema_versions(id),
    status                  VARCHAR(20)   NOT NULL DEFAULT 'QUEUED'
                            CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'SYSTEM_ERROR')),
    diff_parquet_s3_key     VARCHAR(1024) NULL,
    insert_count            INT           NOT NULL DEFAULT 0,
    update_count            INT           NOT NULL DEFAULT 0,
    unchanged_count         INT           NOT NULL DEFAULT 0,
    delete_candidate_count  INT           NOT NULL DEFAULT 0,
    conflict_count          INT           NOT NULL DEFAULT 0,
    started_at              TIMESTAMPTZ   NULL,
    completed_at            TIMESTAMPTZ   NULL,
    created_by              BIGINT        NOT NULL REFERENCES users(id),
    created_at              TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_reconciliations_batch        ON reconciliations (data_batch_id);
CREATE INDEX idx_reconciliations_dataset_base ON reconciliations (dataset_id, base_dataset_version_id);

CREATE TABLE reconciliation_conflicts (
    id                      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reconciliation_id       BIGINT       NOT NULL REFERENCES reconciliations(id),
    business_key_hash       CHAR(64)     NOT NULL,
    business_key_values     JSONB        NOT NULL,
    field_name              VARCHAR(128) NOT NULL,
    current_value           JSONB        NULL,
    incoming_value          JSONB        NULL,
    existing_proposed_value JSONB        NULL,
    status                  VARCHAR(20)  NOT NULL DEFAULT 'OPEN'
                            CHECK (status IN ('OPEN', 'RESOLVED')),
    resolution_value        JSONB        NULL,
    resolution_reason       TEXT         NULL,
    previous_state          JSONB        NULL,
    resolved_by             BIGINT       NULL REFERENCES users(id),
    resolved_at             TIMESTAMPTZ  NULL,
    created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (reconciliation_id, business_key_hash, field_name),
    CHECK (status = 'OPEN' OR (resolution_reason IS NOT NULL AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL))
);
CREATE INDEX idx_reconciliation_conflicts_open ON reconciliation_conflicts (reconciliation_id) WHERE status = 'OPEN';

-- 3.2 Module: change-management (6 tables)
CREATE TABLE change_requests (
    id                               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_id                       BIGINT      NOT NULL REFERENCES datasets(id),
    base_dataset_version_id          BIGINT      NULL REFERENCES dataset_versions(id),
    schema_version_id                BIGINT      NOT NULL REFERENCES dataset_schema_versions(id),
    source_type                      VARCHAR(20) NOT NULL
                                     CHECK (source_type IN ('IMPORT', 'MANUAL')),
    source_batch_id                  BIGINT      NULL REFERENCES data_batches(id),
    reconciliation_id                BIGINT      NULL REFERENCES reconciliations(id),
    requester_id                     BIGINT      NOT NULL REFERENCES users(id),
    request_reason                   TEXT        NOT NULL,
    status                           VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
                                     CHECK (status IN ('DRAFT', 'SUBMITTED', 'IN_CHANGE_SET', 'APPLYING', 'APPLIED', 'REJECTED', 'UNAVAILABLE', 'CANCELLED')),
    bulk_delete_candidate_action     VARCHAR(20) NULL
                                     CHECK (bulk_delete_candidate_action IS NULL OR bulk_delete_candidate_action IN ('CONFIRM_DELETE', 'KEEP')),
    applied_dataset_version_id       BIGINT      NULL REFERENCES dataset_versions(id),
    unavailable_reason               VARCHAR(50) NULL,
    unavailable_at                   TIMESTAMPTZ NULL,
    unavailable_by_version_id        BIGINT      NULL REFERENCES dataset_versions(id),
    unavailable_by_schema_version_id BIGINT      NULL REFERENCES dataset_schema_versions(id),
    submitted_at                     TIMESTAMPTZ NULL,
    created_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (source_type = 'IMPORT' AND source_batch_id IS NOT NULL AND reconciliation_id IS NOT NULL) OR
        (source_type = 'MANUAL' AND source_batch_id IS NULL AND reconciliation_id IS NULL)
    )
);
CREATE UNIQUE INDEX uq_change_requests_reconciliation ON change_requests (reconciliation_id) WHERE reconciliation_id IS NOT NULL;
CREATE INDEX idx_cr_completeness                      ON change_requests (dataset_id, base_dataset_version_id, status);
CREATE INDEX idx_cr_open_for_unavailable              ON change_requests (dataset_id) WHERE status IN ('DRAFT', 'SUBMITTED', 'IN_CHANGE_SET');

CREATE TABLE change_request_items (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    change_request_id   BIGINT       NOT NULL REFERENCES change_requests(id),
    business_key_hash   CHAR(64)     NOT NULL,
    business_key_values JSONB        NOT NULL,
    change_type         VARCHAR(20)  NOT NULL
                        CHECK (change_type IN ('INSERT', 'UPDATE', 'DELETE')),
    field_name          VARCHAR(128) NULL,
    old_value           JSONB        NULL,
    proposed_value      JSONB        NULL,
    source              VARCHAR(50)  NOT NULL,
    reason              TEXT         NULL,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CHECK (
        (change_type = 'UPDATE' AND field_name IS NOT NULL) OR
        (change_type IN ('INSERT', 'DELETE') AND field_name IS NULL)
    )
);
CREATE UNIQUE INDEX uq_cr_items_bk_field ON change_request_items (change_request_id, business_key_hash, COALESCE(field_name, ''));

CREATE TABLE cr_delete_decisions (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    change_request_id   BIGINT      NOT NULL REFERENCES change_requests(id),
    business_key_hash   CHAR(64)    NOT NULL,
    business_key_values JSONB       NOT NULL,
    decision            VARCHAR(20) NOT NULL
                        CHECK (decision IN ('CONFIRM_DELETE', 'KEEP')),
    reason              TEXT        NULL,
    decided_by          BIGINT      NOT NULL REFERENCES users(id),
    decided_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (change_request_id, business_key_hash)
);

CREATE TABLE change_sets (
    id                               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_id                       BIGINT      NOT NULL REFERENCES datasets(id),
    base_dataset_version_id          BIGINT      NULL REFERENCES dataset_versions(id),
    schema_version_id                BIGINT      NOT NULL REFERENCES dataset_schema_versions(id),
    status                           VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
                                     CHECK (status IN ('DRAFT', 'PENDING', 'VALIDATING', 'READY_FOR_APPROVAL', 'APPLYING', 'APPLIED', 'REJECTED', 'UNAVAILABLE')),
    latest_validation_run_id         BIGINT      NULL REFERENCES validation_runs(id),
    applied_dataset_version_id       BIGINT      NULL REFERENCES dataset_versions(id),
    unavailable_reason               VARCHAR(50) NULL,
    unavailable_at                   TIMESTAMPTZ NULL,
    unavailable_by_version_id        BIGINT      NULL REFERENCES dataset_versions(id),
    unavailable_by_schema_version_id BIGINT      NULL REFERENCES dataset_schema_versions(id),
    created_by                       BIGINT      NOT NULL REFERENCES users(id),
    submitted_at                     TIMESTAMPTZ NULL,
    created_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_cs_dataset_base_status  ON change_sets (dataset_id, base_dataset_version_id, status);
CREATE INDEX idx_cs_open_for_unavailable ON change_sets (dataset_id) WHERE status IN ('DRAFT', 'PENDING', 'VALIDATING', 'READY_FOR_APPROVAL');

CREATE TABLE change_set_members (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    change_set_id     BIGINT      NOT NULL REFERENCES change_sets(id),
    change_request_id BIGINT      NOT NULL REFERENCES change_requests(id),
    membership_status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                      CHECK (membership_status IN ('ACTIVE', 'REMOVED', 'REJECTED')),
    added_by          BIGINT      NOT NULL REFERENCES users(id),
    added_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    removed_by        BIGINT      NULL REFERENCES users(id),
    removed_at        TIMESTAMPTZ NULL,
    rejected_by       BIGINT      NULL REFERENCES users(id),
    rejected_at       TIMESTAMPTZ NULL,
    rejection_reason  TEXT        NULL,
    CHECK (membership_status != 'REJECTED' OR (rejection_reason IS NOT NULL AND rejected_by IS NOT NULL AND rejected_at IS NOT NULL))
);
CREATE UNIQUE INDEX uq_change_set_members_active_cr ON change_set_members (change_request_id) WHERE membership_status = 'ACTIVE';
CREATE INDEX idx_change_set_members_cs_status       ON change_set_members (change_set_id, membership_status);

CREATE TABLE approvals (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    target_type       VARCHAR(30) NOT NULL
                      CHECK (target_type IN ('CHANGE_REQUEST', 'CHANGE_SET', 'CHANGE_SET_MEMBER')),
    change_request_id BIGINT      NULL REFERENCES change_requests(id),
    change_set_id     BIGINT      NULL REFERENCES change_sets(id),
    decision          VARCHAR(20) NOT NULL
                      CHECK (decision IN ('APPROVED', 'REJECTED')),
    actor_id          BIGINT      NOT NULL REFERENCES users(id),
    reason            TEXT        NULL,
    decided_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (decision = 'APPROVED' OR reason IS NOT NULL),
    CHECK (
        (target_type = 'CHANGE_REQUEST' AND change_request_id IS NOT NULL AND change_set_id IS NULL) OR
        (target_type = 'CHANGE_SET' AND change_set_id IS NOT NULL AND change_request_id IS NULL) OR
        (target_type = 'CHANGE_SET_MEMBER' AND change_set_id IS NOT NULL AND change_request_id IS NOT NULL)
    )
);
CREATE INDEX idx_approvals_cr ON approvals (change_request_id) WHERE change_request_id IS NOT NULL;
CREATE INDEX idx_approvals_cs ON approvals (change_set_id)     WHERE change_set_id IS NOT NULL;


-- ============================================================================
-- CLUSTER 4: PIPELINE DAG, TRANSFORMATION, DRAFT, EXECUTION & LINEAGE (15 TABLES)
-- ============================================================================

-- Module: pipeline (15 tables)
CREATE TABLE pipelines (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id        BIGINT       NOT NULL REFERENCES projects(id),
    code              VARCHAR(64)  NOT NULL,
    name              VARCHAR(255) NOT NULL,
    description       TEXT         NULL,
    status            VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                      CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    active_version_id BIGINT       NULL, -- Deferred FK -> pipeline_versions(id)
    created_by        BIGINT       NOT NULL REFERENCES users(id),
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_pipelines_project_code_active ON pipelines (project_id, code) WHERE status != 'ARCHIVED';

CREATE TABLE pipeline_versions (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pipeline_id              BIGINT      NOT NULL REFERENCES pipelines(id),
    version_number           INT         NOT NULL,
    status                   VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                             CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    restored_from_version_id BIGINT      NULL REFERENCES pipeline_versions(id),
    change_note              TEXT        NULL,
    created_by               BIGINT      NOT NULL REFERENCES users(id),
    created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (pipeline_id, version_number)
);
CREATE UNIQUE INDEX uq_pipeline_versions_active ON pipeline_versions (pipeline_id) WHERE status = 'ACTIVE';

CREATE TABLE pipeline_nodes (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pipeline_id BIGINT           NOT NULL REFERENCES pipelines(id),
    node_key    VARCHAR(64)      NOT NULL,
    node_type   VARCHAR(20)      NOT NULL
                CHECK (node_type IN ('DATA_NODE', 'TRANSFORMER_NODE')),
    dataset_id  BIGINT           NULL REFERENCES datasets(id),
    name        VARCHAR(255)     NOT NULL,
    pos_x       DOUBLE PRECISION NOT NULL DEFAULT 0,
    pos_y       DOUBLE PRECISION NOT NULL DEFAULT 0,
    status      VARCHAR(20)      NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    created_at  TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
    UNIQUE (pipeline_id, node_key),
    CHECK (
        (node_type = 'DATA_NODE' AND dataset_id IS NOT NULL) OR
        (node_type = 'TRANSFORMER_NODE' AND dataset_id IS NULL)
    )
);

CREATE TABLE transformations (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transformer_node_id BIGINT      NOT NULL UNIQUE REFERENCES pipeline_nodes(id),
    latest_version_id   BIGINT      NULL, -- Deferred FK -> transformation_versions(id)
    created_by          BIGINT      NOT NULL REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE transformation_versions (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transformation_id   BIGINT       NOT NULL REFERENCES transformations(id),
    version_number      INT          NOT NULL,
    source_code         TEXT         NOT NULL,
    runtime_image_id    BIGINT       NOT NULL REFERENCES runtime_images(id),
    runtime_image_tag   VARCHAR(128) NOT NULL,
    dependency_manifest JSONB        NOT NULL,
    input_contract      JSONB        NOT NULL,
    output_contract     JSONB        NOT NULL,
    status              VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                        CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    created_by          BIGINT       NOT NULL REFERENCES users(id),
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (transformation_id, version_number)
);

CREATE TABLE pipeline_version_nodes (
    id                        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pipeline_version_id       BIGINT       NOT NULL REFERENCES pipeline_versions(id),
    pipeline_node_id          BIGINT       NOT NULL REFERENCES pipeline_nodes(id),
    node_type                 VARCHAR(20)  NOT NULL
                              CHECK (node_type IN ('DATA_NODE', 'TRANSFORMER_NODE')),
    dataset_id                BIGINT       NULL REFERENCES datasets(id),
    transformation_version_id BIGINT       NULL REFERENCES transformation_versions(id),
    node_name                 VARCHAR(255) NOT NULL,
    config_snapshot           JSONB        NULL,
    created_at                TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (pipeline_version_id, pipeline_node_id),
    CHECK (
        (node_type = 'DATA_NODE' AND dataset_id IS NOT NULL AND transformation_version_id IS NULL) OR
        (node_type = 'TRANSFORMER_NODE' AND dataset_id IS NULL)
    )
);

CREATE TABLE pipeline_version_edges (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pipeline_version_id BIGINT       NOT NULL REFERENCES pipeline_versions(id),
    source_node_id      BIGINT       NOT NULL REFERENCES pipeline_nodes(id),
    target_node_id      BIGINT       NOT NULL REFERENCES pipeline_nodes(id),
    edge_role           VARCHAR(20)  NOT NULL
                        CHECK (edge_role IN ('INPUT', 'OUTPUT')),
    contract_key        VARCHAR(128) NULL,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CHECK (source_node_id != target_node_id)
);
CREATE UNIQUE INDEX uq_pipeline_version_edges_key
    ON pipeline_version_edges (pipeline_version_id, source_node_id, target_node_id, COALESCE(contract_key, ''));

CREATE TABLE transformation_runs (
    id                        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pipeline_version_id       BIGINT       NOT NULL REFERENCES pipeline_versions(id),
    transformer_node_id       BIGINT       NOT NULL REFERENCES pipeline_nodes(id),
    transformation_version_id BIGINT       NOT NULL REFERENCES transformation_versions(id),
    run_mode                  VARCHAR(20)  NOT NULL
                              CHECK (run_mode IN ('EXEC_TEST', 'EXECUTE')),
    status                    VARCHAR(20)  NOT NULL DEFAULT 'QUEUED'
                              CHECK (status IN ('QUEUED', 'RUNNING', 'CANCELLING', 'SUCCESS', 'FAILED', 'TIMEOUT', 'CANCELLED', 'SYSTEM_ERROR')),
    input_versions_snapshot   JSONB        NOT NULL,
    parameters                JSONB        NULL,
    bullmq_job_id             VARCHAR(128) NULL,
    container_id              VARCHAR(128) NULL,
    error_summary             TEXT         NULL,
    triggered_by              BIGINT       NOT NULL REFERENCES users(id),
    queued_at                 TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    started_at                TIMESTAMPTZ  NULL,
    completed_at              TIMESTAMPTZ  NULL,
    updated_at                TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_transformation_runs_node_queued ON transformation_runs (transformer_node_id, queued_at DESC);
CREATE INDEX idx_transformation_runs_active      ON transformation_runs (status) WHERE status IN ('QUEUED', 'RUNNING', 'CANCELLING');

CREATE TABLE transformation_run_logs (
    id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transformation_run_id BIGINT      NOT NULL REFERENCES transformation_runs(id) ON DELETE CASCADE,
    seq_offset            INT         NOT NULL,
    stream_type           VARCHAR(10) NOT NULL
                          CHECK (stream_type IN ('STDOUT', 'STDERR')),
    content               TEXT        NOT NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (transformation_run_id, seq_offset)
);
CREATE INDEX idx_transformation_run_logs_created_at ON transformation_run_logs (created_at);

CREATE TABLE transformation_drafts (
    id                        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transformer_node_id       BIGINT       NOT NULL UNIQUE REFERENCES pipeline_nodes(id),
    source_run_id             BIGINT       NOT NULL REFERENCES transformation_runs(id),
    pipeline_version_id       BIGINT       NOT NULL REFERENCES pipeline_versions(id),
    transformation_version_id BIGINT       NOT NULL REFERENCES transformation_versions(id),
    runtime_image_tag         VARCHAR(128) NOT NULL,
    dependency_manifest       JSONB        NOT NULL,
    parameters                JSONB        NULL,
    output_validation_result  JSONB        NOT NULL,
    created_by                BIGINT       NOT NULL REFERENCES users(id),
    created_at                TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE transformation_draft_inputs (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    draft_id           BIGINT       NOT NULL REFERENCES transformation_drafts(id) ON DELETE CASCADE,
    input_name         VARCHAR(128) NOT NULL,
    dataset_id         BIGINT       NOT NULL REFERENCES datasets(id),
    dataset_version_id BIGINT       NOT NULL REFERENCES dataset_versions(id),
    UNIQUE (draft_id, input_name)
);

CREATE TABLE transformation_draft_outputs (
    id                          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    draft_id                    BIGINT        NOT NULL REFERENCES transformation_drafts(id) ON DELETE CASCADE,
    output_name                 VARCHAR(128)  NOT NULL,
    target_dataset_id           BIGINT        NOT NULL REFERENCES datasets(id),
    expected_base_version_id    BIGINT        NULL REFERENCES dataset_versions(id),
    validated_schema_version_id BIGINT        NOT NULL REFERENCES dataset_schema_versions(id),
    artifact_s3_key             VARCHAR(1024) NOT NULL,
    content_hash                CHAR(64)      NOT NULL,
    record_count                INT           NOT NULL CHECK (record_count >= 0),
    validation_summary          JSONB         NULL,
    UNIQUE (draft_id, output_name)
);

CREATE TABLE executions (
    id                        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pipeline_version_id       BIGINT       NOT NULL REFERENCES pipeline_versions(id),
    transformer_node_id       BIGINT       NOT NULL REFERENCES pipeline_nodes(id),
    transformation_version_id BIGINT       NOT NULL REFERENCES transformation_versions(id),
    source_run_id             BIGINT       NULL REFERENCES transformation_runs(id),
    runtime_image_tag         VARCHAR(128) NOT NULL,
    dependency_manifest       JSONB        NOT NULL,
    parameters                JSONB        NULL,
    published_by              BIGINT       NOT NULL REFERENCES users(id),
    published_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_executions_node_published ON executions (transformer_node_id, published_at DESC);

CREATE TABLE execution_inputs (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    execution_id       BIGINT       NOT NULL REFERENCES executions(id),
    input_name         VARCHAR(128) NOT NULL,
    dataset_id         BIGINT       NOT NULL REFERENCES datasets(id),
    dataset_version_id BIGINT       NOT NULL REFERENCES dataset_versions(id),
    UNIQUE (execution_id, input_name)
);
CREATE INDEX idx_execution_inputs_version ON execution_inputs (dataset_version_id);

CREATE TABLE execution_outputs (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    execution_id       BIGINT       NOT NULL REFERENCES executions(id),
    output_name        VARCHAR(128) NOT NULL,
    dataset_id         BIGINT       NOT NULL REFERENCES datasets(id),
    dataset_version_id BIGINT       NOT NULL UNIQUE REFERENCES dataset_versions(id),
    UNIQUE (execution_id, output_name)
);


-- ============================================================================
-- CLUSTER 5: AUDIT HISTORY & EXPORT / DELIVERY (3 TABLES)
-- ============================================================================

-- 5.1 Module: audit (1 table + Append-only Trigger)
CREATE TABLE audit_events (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id   BIGINT       NULL REFERENCES organizations(id),
    project_id        BIGINT       NULL REFERENCES projects(id),
    actor_type        VARCHAR(20)  NOT NULL
                      CHECK (actor_type IN ('USER', 'SYSTEM')),
    actor_id          BIGINT       NULL REFERENCES users(id),
    system_actor_name VARCHAR(64)  NULL,
    action            VARCHAR(100) NOT NULL,
    resource_type     VARCHAR(64)  NOT NULL,
    resource_id       BIGINT       NULL,
    before_value      JSONB        NULL,
    after_value       JSONB        NULL,
    reason            TEXT         NULL,
    correlation_id    UUID         NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CHECK (
        (actor_type = 'USER' AND actor_id IS NOT NULL AND system_actor_name IS NULL) OR
        (actor_type = 'SYSTEM' AND actor_id IS NULL AND system_actor_name IS NOT NULL)
    )
);
CREATE INDEX idx_audit_events_project     ON audit_events (project_id, created_at DESC)      WHERE project_id IS NOT NULL;
CREATE INDEX idx_audit_events_org         ON audit_events (organization_id, created_at DESC) WHERE organization_id IS NOT NULL;
CREATE INDEX idx_audit_events_resource    ON audit_events (resource_type, resource_id, created_at DESC);
CREATE INDEX idx_audit_events_correlation ON audit_events (correlation_id)                   WHERE correlation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION prevent_audit_events_modification()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is append-only; UPDATE and DELETE operations are prohibited.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_events_append_only
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION prevent_audit_events_modification();

-- 5.2 Module: versioning - Part 2 (2 tables)
CREATE TABLE deliveries (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dataset_id         BIGINT       NOT NULL REFERENCES datasets(id),
    dataset_version_id BIGINT       NOT NULL REFERENCES dataset_versions(id),
    export_format      VARCHAR(10)  NOT NULL
                       CHECK (export_format IN ('XLSX', 'CSV')),
    status             VARCHAR(20)  NOT NULL DEFAULT 'QUEUED'
                       CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
    bullmq_job_id      VARCHAR(128) NULL,
    error_summary      TEXT         NULL,
    exported_by        BIGINT       NOT NULL REFERENCES users(id),
    exported_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    completed_at       TIMESTAMPTZ  NULL,
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_deliveries_dataset_exported ON deliveries (dataset_id, exported_at DESC);
CREATE INDEX idx_deliveries_version          ON deliveries (dataset_version_id);

CREATE TABLE delivery_artifacts (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    delivery_id     BIGINT        NOT NULL REFERENCES deliveries(id),
    file_name       VARCHAR(512)  NOT NULL,
    s3_key          VARCHAR(1024) NOT NULL,
    file_size_bytes BIGINT        NOT NULL CHECK (file_size_bytes >= 0),
    file_checksum   CHAR(64)      NOT NULL,
    record_count    INT           NOT NULL CHECK (record_count >= 0),
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_delivery_artifacts_delivery ON delivery_artifacts (delivery_id);


-- ============================================================================
-- DEFERRED FOREIGN KEYS (RESOLVING CIRCULAR / CROSS-CLUSTER REFERENCES)
-- ============================================================================

ALTER TABLE datasets
    ADD CONSTRAINT fk_datasets_current_version
        FOREIGN KEY (current_version_id) REFERENCES dataset_versions(id),
    ADD CONSTRAINT fk_datasets_active_schema_version
        FOREIGN KEY (active_schema_version_id) REFERENCES dataset_schema_versions(id);

ALTER TABLE validation_runs
    ADD CONSTRAINT fk_validation_runs_change_set
        FOREIGN KEY (change_set_id) REFERENCES change_sets(id);

ALTER TABLE dataset_versions
    ADD CONSTRAINT fk_dataset_versions_source_cr
        FOREIGN KEY (source_change_request_id) REFERENCES change_requests(id),
    ADD CONSTRAINT fk_dataset_versions_source_cs
        FOREIGN KEY (source_change_set_id) REFERENCES change_sets(id),
    ADD CONSTRAINT fk_dataset_versions_source_execution
        FOREIGN KEY (source_execution_id) REFERENCES executions(id),
    ADD CONSTRAINT fk_dataset_versions_transformation_version
        FOREIGN KEY (transformation_version_id) REFERENCES transformation_versions(id);

ALTER TABLE pipelines
    ADD CONSTRAINT fk_pipelines_active_version
        FOREIGN KEY (active_version_id) REFERENCES pipeline_versions(id);

ALTER TABLE transformations
    ADD CONSTRAINT fk_transformations_latest_version
        FOREIGN KEY (latest_version_id) REFERENCES transformation_versions(id);
