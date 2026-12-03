/* V003 - the tender aggregate: tenders, CPVs, validation issues, attachments, revisions,
          collaboration (comments, mentions) and annotations */
CREATE TABLE tender.Tenders (
    Id                  BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Tenders PRIMARY KEY,
    DedupKey            NVARCHAR(2200) NULL,
    DedupKeyHash        BINARY(32)     NULL,            -- SHA-256 of the engine dedup key (index-key safe)
    SourceId            SMALLINT       NULL CONSTRAINT FK_Tenders_Sources REFERENCES registry.Sources (Id),
    ScriptName          NVARCHAR(64)   NOT NULL,
    DocKind             NVARCHAR(8)    NOT NULL,
    ContentHash         CHAR(40)       NULL,
    RawRecordId         BIGINT         NULL CONSTRAINT FK_Tenders_RawRecords REFERENCES ingest.RawRecords (Id),
    Identifier          NVARCHAR(4000) NULL,
    NoticeNo            NVARCHAR(500)  NULL,
    LocalTitle          NVARCHAR(4000) NULL,
    NoticeTitle         NVARCHAR(MAX)  NULL,
    OrganizationName    NVARCHAR(1000) NULL,
    PerformanceCountry  CHAR(2)        NULL,
    MainLanguage        NVARCHAR(8)    NULL,
    PublishDate         DATETIME2(0)   NULL,
    NoticeDeadline      DATETIME2(0)   NULL,
    IsDeadlineAssumed   BIT            NOT NULL CONSTRAINT DF_Tenders_IsDeadlineAssumed DEFAULT 0,
    EstAmount           DECIMAL(19,2)  NULL,
    Currency            CHAR(3)        NULL,
    EarnestMoneyDeposit NVARCHAR(500)  NULL,
    ContractDuration    NVARCHAR(500)  NULL,
    NoticeType          TINYINT        NULL,
    NoticeContractType  NVARCHAR(32)   NULL,
    CpvSummary          NVARCHAR(400)  NULL,
    Status              NVARCHAR(12)   NOT NULL,
    OpenIssueCount      INT            NOT NULL CONSTRAINT DF_Tenders_OpenIssueCount DEFAULT 0,
    SchemaErrorCount    INT            NOT NULL CONSTRAINT DF_Tenders_SchemaErrorCount DEFAULT 0,
    AttachmentStatus    NVARCHAR(16)   NULL,
    NoticeUrl           NVARCHAR(2000) NULL,
    RecordJson          NVARCHAR(MAX)  NOT NULL,        -- engine output, notice_text replaced by a placeholder
    NoticeTextMode      NVARCHAR(12)   NOT NULL CONSTRAINT DF_Tenders_NoticeTextMode DEFAULT N'reconstruct',
    AttachmentText      NVARCHAR(MAX)  NULL,
    LatestResultId      BIGINT         NULL CONSTRAINT FK_Tenders_LatestResult REFERENCES pipeline.ExtractionResults (Id),
    ParentTenderId      BIGINT         NULL CONSTRAINT FK_Tenders_ParentTender REFERENCES tender.Tenders (Id),
    CorrigendumPending  BIT            NOT NULL CONSTRAINT DF_Tenders_CorrigendumPending DEFAULT 0,
    IsManual            BIT            NOT NULL CONSTRAINT DF_Tenders_IsManual DEFAULT 0,
    IsManuallyEdited    BIT            NOT NULL CONSTRAINT DF_Tenders_IsManuallyEdited DEFAULT 0,
    AssignedTo          INT            NULL CONSTRAINT FK_Tenders_AssignedTo REFERENCES iam.Users (Id),
    AssignedAt          DATETIME2(3)   NULL,
    AssignmentDueAt     DATETIME2(3)   NULL,
    ReviewedBy          INT            NULL CONSTRAINT FK_Tenders_ReviewedBy REFERENCES iam.Users (Id),
    ReviewedAt          DATETIME2(3)   NULL,
    DecisionNote        NVARCHAR(1000) NULL,
    EngineFingerprint   CHAR(64)       NULL,
    DeletedAt           DATETIME2(3)   NULL,
    DeletedBy           INT            NULL CONSTRAINT FK_Tenders_DeletedBy REFERENCES iam.Users (Id),
    RowVer              ROWVERSION     NOT NULL,
    CreatedAt           DATETIME2(3)   NOT NULL CONSTRAINT DF_Tenders_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3)   NOT NULL CONSTRAINT DF_Tenders_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_Tenders_Status CHECK (Status IN (N'valid', N'review', N'approved', N'rejected')),
    CONSTRAINT CK_Tenders_RecordJson CHECK (ISJSON(RecordJson) = 1)
);
CREATE UNIQUE INDEX UQ_Tenders_DedupKeyHash ON tender.Tenders (DedupKeyHash) WHERE DedupKeyHash IS NOT NULL;
CREATE INDEX IX_Tenders_Status_PublishDate ON tender.Tenders (Status, PublishDate DESC) INCLUDE (SourceId, DeletedAt);
CREATE INDEX IX_Tenders_Source_Status ON tender.Tenders (SourceId, Status);
CREATE INDEX IX_Tenders_NoticeDeadline ON tender.Tenders (NoticeDeadline) INCLUDE (Status, DeletedAt);
CREATE INDEX IX_Tenders_NoticeNo ON tender.Tenders (NoticeNo);
CREATE INDEX IX_Tenders_AssignedTo ON tender.Tenders (AssignedTo, Status);
CREATE INDEX IX_Tenders_CreatedAt ON tender.Tenders (CreatedAt DESC);
GO

CREATE TABLE tender.TenderCpvs (
    TenderId  BIGINT   NOT NULL CONSTRAINT FK_TenderCpvs_Tenders REFERENCES tender.Tenders (Id),
    CpvCode   CHAR(8)  NOT NULL,
    CONSTRAINT PK_TenderCpvs PRIMARY KEY (TenderId, CpvCode)
);
CREATE INDEX IX_TenderCpvs_Code ON tender.TenderCpvs (CpvCode);

CREATE TABLE tender.ValidationIssues (
    Id              BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ValidationIssues PRIMARY KEY,
    TenderId        BIGINT         NOT NULL CONSTRAINT FK_ValidationIssues_Tenders REFERENCES tender.Tenders (Id),
    ResultId        BIGINT         NULL CONSTRAINT FK_ValidationIssues_Results REFERENCES pipeline.ExtractionResults (Id),
    Field           NVARCHAR(128)  NOT NULL,
    Path            NVARCHAR(400)  NULL,
    Reason          NVARCHAR(80)   NOT NULL,
    Detail          NVARCHAR(2000) NULL,
    Severity        NVARCHAR(8)    NOT NULL,
    Origin          NVARCHAR(10)   NOT NULL,
    IsResolved      BIT            NOT NULL CONSTRAINT DF_ValidationIssues_IsResolved DEFAULT 0,
    ResolvedBy      INT            NULL CONSTRAINT FK_ValidationIssues_Users REFERENCES iam.Users (Id),
    ResolvedAt      DATETIME2(3)   NULL,
    ResolutionNote  NVARCHAR(1000) NULL,
    CreatedAt       DATETIME2(3)   NOT NULL CONSTRAINT DF_ValidationIssues_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)   NOT NULL CONSTRAINT DF_ValidationIssues_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_ValidationIssues_Severity CHECK (Severity IN (N'review', N'info')),
    CONSTRAINT CK_ValidationIssues_Origin CHECK (Origin IN (N'schema', N'rule', N'system', N'manual'))
);
CREATE INDEX IX_ValidationIssues_Tender ON tender.ValidationIssues (TenderId, IsResolved, Severity);
CREATE INDEX IX_ValidationIssues_Reason ON tender.ValidationIssues (Reason) INCLUDE (IsResolved, Severity);

CREATE TABLE tender.Attachments (
    Id                BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Attachments PRIMARY KEY,
    TenderId          BIGINT         NOT NULL CONSTRAINT FK_Attachments_Tenders REFERENCES tender.Tenders (Id),
    Url               NVARCHAR(2000) NOT NULL,
    UrlHash           CHAR(40)       NOT NULL,            -- sha1(url) = the engine's cache file name
    FileName          NVARCHAR(400)  NULL,
    FileDescription   NVARCHAR(400)  NULL,
    FileType          NVARCHAR(32)   NULL,
    Role              NVARCHAR(16)   NOT NULL CONSTRAINT DF_Attachments_Role DEFAULT N'other',
    Processable       BIT            NOT NULL CONSTRAINT DF_Attachments_Processable DEFAULT 0,
    Status            NVARCHAR(16)   NOT NULL CONSTRAINT DF_Attachments_Status DEFAULT N'not_required',
    Detail            NVARCHAR(1000) NULL,
    Source            NVARCHAR(16)   NULL,
    Attempts          INT            NOT NULL CONSTRAINT DF_Attachments_Attempts DEFAULT 0,
    LastAttemptAt     DATETIME2(3)   NULL,
    SizeBytes         BIGINT         NULL,
    Sha256            CHAR(64)       NULL,
    CacheFile         NVARCHAR(100)  NULL,
    ManualDocumentId  INT            NULL CONSTRAINT FK_Attachments_ManualDocument REFERENCES ingest.Documents (Id),
    OcrText           NVARCHAR(MAX)  NULL,
    CreatedAt         DATETIME2(3)   NOT NULL CONSTRAINT DF_Attachments_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt         DATETIME2(3)   NOT NULL CONSTRAINT DF_Attachments_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Attachments_Tender_Url UNIQUE (TenderId, UrlHash),
    CONSTRAINT CK_Attachments_Role CHECK (Role IN (N'nit_pdf', N'tender_zip', N'other')),
    CONSTRAINT CK_Attachments_Status CHECK (Status IN (N'not_required', N'pending', N'downloaded', N'cached', N'manual',
        N'failed', N'blocked', N'archived', N'scanned', N'unreadable', N'no_boq', N'skipped'))
);
CREATE INDEX IX_Attachments_Sha256 ON tender.Attachments (Sha256) WHERE Sha256 IS NOT NULL;
CREATE INDEX IX_Attachments_Status ON tender.Attachments (Status) INCLUDE (TenderId);

CREATE TABLE tender.Revisions (
    Id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Revisions PRIMARY KEY,
    TenderId      BIGINT         NOT NULL CONSTRAINT FK_Revisions_Tenders REFERENCES tender.Tenders (Id),
    Action        NVARCHAR(24)   NOT NULL,
    FieldPath     NVARCHAR(400)  NULL,
    OldValueJson  NVARCHAR(MAX)  NULL,                 -- JSON-encoded value (may be a scalar)
    NewValueJson  NVARCHAR(MAX)  NULL,
    Comment       NVARCHAR(2000) NULL,
    EvidenceJson  NVARCHAR(MAX)  NULL,
    RevisedBy     INT            NULL CONSTRAINT FK_Revisions_Users REFERENCES iam.Users (Id),
    RevisedAt     DATETIME2(3)   NOT NULL CONSTRAINT DF_Revisions_RevisedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_Revisions_Action CHECK (Action IN (N'create', N'edit', N'approve', N'reject', N'revalidate', N'resolve_issue',
        N'link_parent', N'apply_candidate', N'assign', N'reprocess', N'source_update', N'delete', N'restore')),
    CONSTRAINT CK_Revisions_EvidenceJson CHECK (EvidenceJson IS NULL OR ISJSON(EvidenceJson) = 1)
);
CREATE INDEX IX_Revisions_Tender ON tender.Revisions (TenderId, RevisedAt DESC);

CREATE TABLE tender.Comments (
    Id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Comments PRIMARY KEY,
    TenderId   BIGINT         NOT NULL CONSTRAINT FK_Comments_Tenders REFERENCES tender.Tenders (Id),
    AuthorId   INT            NOT NULL CONSTRAINT FK_Comments_Users REFERENCES iam.Users (Id),
    ParentId   BIGINT         NULL CONSTRAINT FK_Comments_Parent REFERENCES tender.Comments (Id),
    Body       NVARCHAR(4000) NOT NULL,
    EditedAt   DATETIME2(3)   NULL,
    DeletedAt  DATETIME2(3)   NULL,
    CreatedAt  DATETIME2(3)   NOT NULL CONSTRAINT DF_Comments_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt  DATETIME2(3)   NOT NULL CONSTRAINT DF_Comments_UpdatedAt DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_Comments_Tender ON tender.Comments (TenderId, CreatedAt);

CREATE TABLE tender.CommentMentions (
    CommentId  BIGINT  NOT NULL CONSTRAINT FK_CommentMentions_Comments REFERENCES tender.Comments (Id),
    UserId     INT     NOT NULL CONSTRAINT FK_CommentMentions_Users REFERENCES iam.Users (Id),
    CONSTRAINT PK_CommentMentions PRIMARY KEY (CommentId, UserId)
);

CREATE TABLE tender.Annotations (
    Id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Annotations PRIMARY KEY,
    TenderId      BIGINT         NOT NULL CONSTRAINT FK_Annotations_Tenders REFERENCES tender.Tenders (Id),
    AttachmentId  BIGINT         NULL CONSTRAINT FK_Annotations_Attachments REFERENCES tender.Attachments (Id),
    Target        NVARCHAR(16)   NOT NULL,
    PageNumber    INT            NULL,
    ShapesJson    NVARCHAR(MAX)  NOT NULL,
    Note          NVARCHAR(1000) NULL,
    Color         NVARCHAR(16)   NULL,
    CreatedBy     INT            NOT NULL CONSTRAINT FK_Annotations_Users REFERENCES iam.Users (Id),
    CreatedAt     DATETIME2(3)   NOT NULL CONSTRAINT DF_Annotations_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt     DATETIME2(3)   NOT NULL CONSTRAINT DF_Annotations_UpdatedAt DEFAULT SYSUTCDATETIME(),
    DeletedAt     DATETIME2(3)   NULL,
    CONSTRAINT CK_Annotations_Target CHECK (Target IN (N'pdf', N'notice_text')),
    CONSTRAINT CK_Annotations_ShapesJson CHECK (ISJSON(ShapesJson) = 1)
);
CREATE INDEX IX_Annotations_Tender ON tender.Annotations (TenderId, AttachmentId, PageNumber);
GO

/* foreign keys that close the ingest <-> pipeline <-> tender cycle */
ALTER TABLE ingest.Documents ADD
    CONSTRAINT FK_Documents_Tenders FOREIGN KEY (TenderId) REFERENCES tender.Tenders (Id),
    CONSTRAINT FK_Documents_Attachments FOREIGN KEY (AttachmentId) REFERENCES tender.Attachments (Id);
ALTER TABLE ingest.RawRecords ADD CONSTRAINT FK_RawRecords_Tenders FOREIGN KEY (TenderId) REFERENCES tender.Tenders (Id);
ALTER TABLE pipeline.ExtractionResults ADD CONSTRAINT FK_ExtractionResults_Tenders FOREIGN KEY (TenderId) REFERENCES tender.Tenders (Id);
