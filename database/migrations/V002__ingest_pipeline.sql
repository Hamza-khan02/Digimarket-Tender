/* V002 - ingestion (uploaded documents, raw scraper records) and the extraction pipeline */
CREATE TABLE ingest.Documents (
    Id                   INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Documents PRIMARY KEY,
    OriginalName         NVARCHAR(260)  NOT NULL,
    StoragePath          NVARCHAR(500)  NOT NULL,
    Sha256               CHAR(64)       NOT NULL,
    SizeBytes            BIGINT         NOT NULL,
    Extension            NVARCHAR(10)   NOT NULL,
    MimeType             NVARCHAR(100)  NULL,
    DocumentType         NVARCHAR(20)   NOT NULL,
    Purpose              NVARCHAR(20)   NOT NULL,
    Status               NVARCHAR(20)   NOT NULL CONSTRAINT DF_Documents_Status DEFAULT N'uploaded',
    RecordCount          INT            NULL,
    DetectedScriptNames  NVARCHAR(1000) NULL,
    ExpectedRecordCount  INT            NULL,
    ManifestJson         NVARCHAR(MAX)  NULL,
    ValidationMessage    NVARCHAR(1000) NULL,
    InspectionJson       NVARCHAR(MAX)  NULL,
    TenderId             BIGINT         NULL,          -- FK added in V003 (attachment uploads)
    AttachmentId         BIGINT         NULL,          -- FK added in V003
    UploadedBy           INT            NOT NULL CONSTRAINT FK_Documents_Users REFERENCES iam.Users (Id),
    CreatedAt            DATETIME2(3)   NOT NULL CONSTRAINT DF_Documents_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt            DATETIME2(3)   NOT NULL CONSTRAINT DF_Documents_UpdatedAt DEFAULT SYSUTCDATETIME(),
    DeletedAt            DATETIME2(3)   NULL,
    CONSTRAINT CK_Documents_DocumentType CHECK (DocumentType IN (N'scraper_json', N'pdf', N'zip', N'xls', N'xlsx')),
    CONSTRAINT CK_Documents_Purpose CHECK (Purpose IN (N'extraction', N'attachment', N'inspection')),
    CONSTRAINT CK_Documents_Status CHECK (Status IN (N'uploaded', N'parsed', N'invalid', N'queued', N'processing', N'processed', N'failed')),
    CONSTRAINT CK_Documents_ManifestJson CHECK (ManifestJson IS NULL OR ISJSON(ManifestJson) = 1),
    CONSTRAINT CK_Documents_InspectionJson CHECK (InspectionJson IS NULL OR ISJSON(InspectionJson) = 1)
);
CREATE INDEX IX_Documents_Sha256 ON ingest.Documents (Sha256);
CREATE INDEX IX_Documents_CreatedAt ON ingest.Documents (CreatedAt DESC) INCLUDE (Status, Purpose);

CREATE TABLE ingest.RawRecords (
    Id                BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_RawRecords PRIMARY KEY,
    DocumentId        INT             NOT NULL CONSTRAINT FK_RawRecords_Documents REFERENCES ingest.Documents (Id),
    RecordIndex       INT             NOT NULL,
    ScriptName        NVARCHAR(64)    NOT NULL,
    SourceId          SMALLINT        NULL CONSTRAINT FK_RawRecords_Sources REFERENCES registry.Sources (Id),
    NoticeUrl         NVARCHAR(2000)  NULL,
    CrawledAtRaw      NVARCHAR(64)    NULL,            -- verbatim: the engine copies it into the output
    AttachmentsJson   NVARCHAR(MAX)   NULL,            -- verbatim JSON text of the input attachments
    NoticeTextZ       VARBINARY(MAX)  NULL,            -- GZIP of UTF-16LE: CAST(DECOMPRESS(NoticeTextZ) AS NVARCHAR(MAX))
    NoticeTextLength  INT             NULL,
    DedupKey          NVARCHAR(2200)  NULL,
    DedupKeyHash      BINARY(32)      NULL,
    ContentHash       CHAR(40)        NULL,
    ProcessingStatus  NVARCHAR(16)    NOT NULL CONSTRAINT DF_RawRecords_ProcessingStatus DEFAULT N'pending',
    TenderId          BIGINT          NULL,            -- FK added in V003
    LastRunId         INT             NULL,
    ErrorMessage      NVARCHAR(2000)  NULL,
    CreatedAt         DATETIME2(3)    NOT NULL CONSTRAINT DF_RawRecords_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt         DATETIME2(3)    NOT NULL CONSTRAINT DF_RawRecords_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_RawRecords_Document_Index UNIQUE (DocumentId, RecordIndex),
    CONSTRAINT CK_RawRecords_ProcessingStatus CHECK (ProcessingStatus IN (N'pending', N'valid', N'review', N'failed', N'duplicate', N'unchanged')),
    CONSTRAINT CK_RawRecords_AttachmentsJson CHECK (AttachmentsJson IS NULL OR ISJSON(AttachmentsJson) = 1)
);
CREATE INDEX IX_RawRecords_Status ON ingest.RawRecords (ProcessingStatus) INCLUDE (DocumentId);
CREATE INDEX IX_RawRecords_DedupKeyHash ON ingest.RawRecords (DedupKeyHash);
GO

CREATE TABLE pipeline.Runs (
    Id                 INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Runs PRIMARY KEY,
    RunType            NVARCHAR(16)   NOT NULL CONSTRAINT DF_Runs_RunType DEFAULT N'extract',
    ParentRunId        INT            NULL CONSTRAINT FK_Runs_ParentRun REFERENCES pipeline.Runs (Id),
    Status             NVARCHAR(24)   NOT NULL CONSTRAINT DF_Runs_Status DEFAULT N'queued',
    OptionsJson        NVARCHAR(MAX)  NOT NULL CONSTRAINT DF_Runs_OptionsJson DEFAULT N'{}',
    TotalRecords       INT            NOT NULL CONSTRAINT DF_Runs_Total DEFAULT 0,
    ValidRecords       INT            NOT NULL CONSTRAINT DF_Runs_Valid DEFAULT 0,
    ReviewRecords      INT            NOT NULL CONSTRAINT DF_Runs_Review DEFAULT 0,
    FailedRecords      INT            NOT NULL CONSTRAINT DF_Runs_Failed DEFAULT 0,
    DuplicateRecords   INT            NOT NULL CONSTRAINT DF_Runs_Duplicate DEFAULT 0,
    UnchangedRecords   INT            NOT NULL CONSTRAINT DF_Runs_Unchanged DEFAULT 0,
    PendingRecords     INT            NOT NULL CONSTRAINT DF_Runs_Pending DEFAULT 0,
    ExpectedRecords    INT            NULL,
    ReconciliationJson NVARCHAR(MAX)  NULL,
    CancelRequested    BIT            NOT NULL CONSTRAINT DF_Runs_CancelRequested DEFAULT 0,
    ProcessId          INT            NULL,
    HeartbeatAt        DATETIME2(3)   NULL,
    QueuedAt           DATETIME2(3)   NOT NULL CONSTRAINT DF_Runs_QueuedAt DEFAULT SYSUTCDATETIME(),
    StartedAt          DATETIME2(3)   NULL,
    CompletedAt        DATETIME2(3)   NULL,
    ErrorMessage       NVARCHAR(4000) NULL,
    LogPath            NVARCHAR(500)  NULL,
    EngineFingerprint  CHAR(64)       NULL,
    EngineVersion      NVARCHAR(32)   NULL,
    CreatedBy          INT            NULL CONSTRAINT FK_Runs_Users REFERENCES iam.Users (Id),
    CreatedAt          DATETIME2(3)   NOT NULL CONSTRAINT DF_Runs_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt          DATETIME2(3)   NOT NULL CONSTRAINT DF_Runs_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_Runs_RunType CHECK (RunType IN (N'extract', N'retry', N'reprocess')),
    CONSTRAINT CK_Runs_Status CHECK (Status IN (N'queued', N'running', N'completed', N'completed_with_errors', N'failed', N'cancelled')),
    CONSTRAINT CK_Runs_OptionsJson CHECK (ISJSON(OptionsJson) = 1),
    CONSTRAINT CK_Runs_ReconciliationJson CHECK (ReconciliationJson IS NULL OR ISJSON(ReconciliationJson) = 1)
);
CREATE INDEX IX_Runs_Status_Queue ON pipeline.Runs (Status, QueuedAt, Id);
CREATE INDEX IX_Runs_CreatedAt ON pipeline.Runs (CreatedAt DESC);

CREATE TABLE pipeline.RunDocuments (
    RunId       INT  NOT NULL CONSTRAINT FK_RunDocuments_Runs REFERENCES pipeline.Runs (Id),
    DocumentId  INT  NOT NULL CONSTRAINT FK_RunDocuments_Documents REFERENCES ingest.Documents (Id),
    SortOrder   INT  NOT NULL CONSTRAINT DF_RunDocuments_SortOrder DEFAULT 0,
    CONSTRAINT PK_RunDocuments PRIMARY KEY (RunId, DocumentId)
);
CREATE INDEX IX_RunDocuments_Document ON pipeline.RunDocuments (DocumentId);

CREATE TABLE pipeline.RunItems (
    RunId         INT            NOT NULL CONSTRAINT FK_RunItems_Runs REFERENCES pipeline.Runs (Id),
    RawRecordId   BIGINT         NOT NULL CONSTRAINT FK_RunItems_RawRecords REFERENCES ingest.RawRecords (Id),
    Outcome       NVARCHAR(16)   NOT NULL CONSTRAINT DF_RunItems_Outcome DEFAULT N'pending',
    ErrorMessage  NVARCHAR(2000) NULL,
    DurationMs    INT            NULL,
    UpdatedAt     DATETIME2(3)   NOT NULL CONSTRAINT DF_RunItems_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_RunItems PRIMARY KEY (RunId, RawRecordId),
    CONSTRAINT CK_RunItems_Outcome CHECK (Outcome IN (N'pending', N'valid', N'review', N'failed', N'duplicate', N'unchanged'))
);
CREATE INDEX IX_RunItems_Outcome ON pipeline.RunItems (RunId, Outcome);

CREATE TABLE pipeline.ExtractionResults (
    Id                 BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ExtractionResults PRIMARY KEY,
    RunId              INT            NOT NULL CONSTRAINT FK_ExtractionResults_Runs REFERENCES pipeline.Runs (Id),
    RawRecordId        BIGINT         NOT NULL CONSTRAINT FK_ExtractionResults_RawRecords REFERENCES ingest.RawRecords (Id),
    TenderId           BIGINT         NULL,          -- FK added in V003
    Outcome            NVARCHAR(16)   NOT NULL,
    AttachmentStatus   NVARCHAR(16)   NULL,
    AttachmentDetail   NVARCHAR(1000) NULL,
    AttachmentText     NVARCHAR(MAX)  NULL,
    OcrText            NVARCHAR(MAX)  NULL,
    RecordJson         NVARCHAR(MAX)  NULL,
    NoticeTextMode     NVARCHAR(12)   NULL,
    ReviewReasonsJson  NVARCHAR(MAX)  NULL,
    NotesJson          NVARCHAR(MAX)  NULL,
    FetchesJson        NVARCHAR(MAX)  NULL,
    ErrorMessage       NVARCHAR(2000) NULL,
    DurationMs         INT            NULL,
    EngineFingerprint  CHAR(64)       NULL,
    CreatedAt          DATETIME2(3)   NOT NULL CONSTRAINT DF_ExtractionResults_CreatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_ExtractionResults_RecordJson CHECK (RecordJson IS NULL OR ISJSON(RecordJson) = 1),
    CONSTRAINT CK_ExtractionResults_ReviewReasonsJson CHECK (ReviewReasonsJson IS NULL OR ISJSON(ReviewReasonsJson) = 1),
    CONSTRAINT CK_ExtractionResults_NotesJson CHECK (NotesJson IS NULL OR ISJSON(NotesJson) = 1),
    CONSTRAINT CK_ExtractionResults_FetchesJson CHECK (FetchesJson IS NULL OR ISJSON(FetchesJson) = 1)
);
CREATE INDEX IX_ExtractionResults_Tender ON pipeline.ExtractionResults (TenderId, CreatedAt DESC);
CREATE INDEX IX_ExtractionResults_Run ON pipeline.ExtractionResults (RunId);
