/* V001 - identity & access (iam) and the source registry (registry) */
IF SCHEMA_ID(N'iam') IS NULL EXEC (N'CREATE SCHEMA iam AUTHORIZATION dbo');
IF SCHEMA_ID(N'registry') IS NULL EXEC (N'CREATE SCHEMA registry AUTHORIZATION dbo');
IF SCHEMA_ID(N'ingest') IS NULL EXEC (N'CREATE SCHEMA ingest AUTHORIZATION dbo');
IF SCHEMA_ID(N'pipeline') IS NULL EXEC (N'CREATE SCHEMA pipeline AUTHORIZATION dbo');
IF SCHEMA_ID(N'tender') IS NULL EXEC (N'CREATE SCHEMA tender AUTHORIZATION dbo');
IF SCHEMA_ID(N'workspace') IS NULL EXEC (N'CREATE SCHEMA workspace AUTHORIZATION dbo');
IF SCHEMA_ID(N'ops') IS NULL EXEC (N'CREATE SCHEMA ops AUTHORIZATION dbo');
GO

CREATE TABLE iam.Roles (
    Id            TINYINT        NOT NULL CONSTRAINT PK_Roles PRIMARY KEY,
    Name          NVARCHAR(32)   NOT NULL CONSTRAINT UQ_Roles_Name UNIQUE,
    Description   NVARCHAR(200)  NULL,
    CreatedAt     DATETIME2(3)   NOT NULL CONSTRAINT DF_Roles_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt     DATETIME2(3)   NOT NULL CONSTRAINT DF_Roles_UpdatedAt DEFAULT SYSUTCDATETIME()
);

CREATE TABLE iam.Users (
    Id                  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Users PRIMARY KEY,
    Email               NVARCHAR(254)  NOT NULL,
    FullName            NVARCHAR(120)  NOT NULL,
    PasswordHash        NVARCHAR(100)  NOT NULL,
    RoleId              TINYINT        NOT NULL CONSTRAINT FK_Users_Roles REFERENCES iam.Roles (Id),
    IsActive            BIT            NOT NULL CONSTRAINT DF_Users_IsActive DEFAULT 1,
    MustChangePassword  BIT            NOT NULL CONSTRAINT DF_Users_MustChangePassword DEFAULT 0,
    PasswordChangedAt   DATETIME2(3)   NULL,
    FailedLoginCount    INT            NOT NULL CONSTRAINT DF_Users_FailedLoginCount DEFAULT 0,
    LockedUntil         DATETIME2(3)   NULL,
    TokenVersion        INT            NOT NULL CONSTRAINT DF_Users_TokenVersion DEFAULT 0,
    MfaEnabled          BIT            NOT NULL CONSTRAINT DF_Users_MfaEnabled DEFAULT 0,
    MfaSecretEnc        NVARCHAR(400)  NULL,           -- AES-256-GCM (iv.tag.ciphertext, base64url)
    MfaPendingSecretEnc NVARCHAR(400)  NULL,           -- set during enrolment, promoted on verification
    LastLoginAt         DATETIME2(3)   NULL,
    LastLoginIp         NVARCHAR(45)   NULL,
    CreatedAt           DATETIME2(3)   NOT NULL CONSTRAINT DF_Users_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3)   NOT NULL CONSTRAINT DF_Users_UpdatedAt DEFAULT SYSUTCDATETIME()
);
CREATE UNIQUE INDEX UQ_Users_Email ON iam.Users (Email);

CREATE TABLE iam.RefreshTokens (
    Id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_RefreshTokens PRIMARY KEY,
    UserId        INT              NOT NULL CONSTRAINT FK_RefreshTokens_Users REFERENCES iam.Users (Id),
    TokenHash     CHAR(64)         NOT NULL CONSTRAINT UQ_RefreshTokens_TokenHash UNIQUE,
    FamilyId      UNIQUEIDENTIFIER NOT NULL,
    ExpiresAt     DATETIME2(3)     NOT NULL,
    RevokedAt     DATETIME2(3)     NULL,
    RevokedReason NVARCHAR(40)     NULL,
    ReplacedById  BIGINT           NULL CONSTRAINT FK_RefreshTokens_ReplacedBy REFERENCES iam.RefreshTokens (Id),
    UserAgent     NVARCHAR(300)    NULL,
    Ip            NVARCHAR(45)     NULL,
    LastUsedAt    DATETIME2(3)     NULL,
    CreatedAt     DATETIME2(3)     NOT NULL CONSTRAINT DF_RefreshTokens_CreatedAt DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_RefreshTokens_User ON iam.RefreshTokens (UserId, RevokedAt);
CREATE INDEX IX_RefreshTokens_Family ON iam.RefreshTokens (FamilyId);

CREATE TABLE iam.RevokedAccessTokens (
    Jti        NVARCHAR(64)  NOT NULL CONSTRAINT PK_RevokedAccessTokens PRIMARY KEY,
    ExpiresAt  DATETIME2(3)  NOT NULL
);
CREATE INDEX IX_RevokedAccessTokens_Expires ON iam.RevokedAccessTokens (ExpiresAt);

CREATE TABLE iam.MfaRecoveryCodes (
    Id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_MfaRecoveryCodes PRIMARY KEY,
    UserId     INT           NOT NULL CONSTRAINT FK_MfaRecoveryCodes_Users REFERENCES iam.Users (Id),
    CodeHash   CHAR(64)      NOT NULL,
    UsedAt     DATETIME2(3)  NULL,
    CreatedAt  DATETIME2(3)  NOT NULL CONSTRAINT DF_MfaRecoveryCodes_CreatedAt DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_MfaRecoveryCodes_User ON iam.MfaRecoveryCodes (UserId, UsedAt);
GO

CREATE TABLE registry.Sources (
    Id                  SMALLINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Sources PRIMARY KEY,
    Family              NVARCHAR(64)   NOT NULL CONSTRAINT UQ_Sources_Family UNIQUE,
    DisplayName         NVARCHAR(120)  NOT NULL,
    CountryCode         CHAR(2)        NULL,
    DefaultCurrency     CHAR(3)        NULL,
    DefaultLanguage     NVARCHAR(8)    NULL,
    BaseUrl             NVARCHAR(500)  NULL,
    AccessMethod        NVARCHAR(20)   NOT NULL CONSTRAINT DF_Sources_AccessMethod DEFAULT N'scraper_export',
    AttachmentRole      NVARCHAR(20)   NULL,
    HasExtractor        BIT            NOT NULL CONSTRAINT DF_Sources_HasExtractor DEFAULT 1,
    RequiresRegion      NVARCHAR(64)   NULL,
    RateLimitPerMinute  INT            NULL,
    HealthStatus        NVARCHAR(16)   NOT NULL CONSTRAINT DF_Sources_HealthStatus DEFAULT N'unknown',
    LastHealthCheckAt   DATETIME2(3)   NULL,
    LastLatencyMs       INT            NULL,
    IsActive            BIT            NOT NULL CONSTRAINT DF_Sources_IsActive DEFAULT 1,
    Notes               NVARCHAR(1000) NULL,
    CreatedAt           DATETIME2(3)   NOT NULL CONSTRAINT DF_Sources_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3)   NOT NULL CONSTRAINT DF_Sources_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_Sources_AccessMethod CHECK (AccessMethod IN (N'scraper_export', N'official_api', N'rss', N'mirror')),
    CONSTRAINT CK_Sources_HealthStatus CHECK (HealthStatus IN (N'unknown', N'healthy', N'degraded', N'down'))
);

CREATE TABLE registry.SourceHealthChecks (
    Id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SourceHealthChecks PRIMARY KEY,
    SourceId    SMALLINT       NOT NULL CONSTRAINT FK_SourceHealthChecks_Sources REFERENCES registry.Sources (Id),
    CheckedAt   DATETIME2(3)   NOT NULL CONSTRAINT DF_SourceHealthChecks_CheckedAt DEFAULT SYSUTCDATETIME(),
    Ok          BIT            NOT NULL,
    HttpStatus  INT            NULL,
    LatencyMs   INT            NULL,
    Error       NVARCHAR(500)  NULL,
    CheckedBy   INT            NULL CONSTRAINT FK_SourceHealthChecks_Users REFERENCES iam.Users (Id)
);
CREATE INDEX IX_SourceHealthChecks_Source ON registry.SourceHealthChecks (SourceId, CheckedAt DESC);

CREATE TABLE registry.Glossary (
    Id             INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Glossary PRIMARY KEY,
    LanguageCode   NVARCHAR(8)    NOT NULL,
    SourceTerm     NVARCHAR(200)  NOT NULL,
    EnglishTerm    NVARCHAR(200)  NULL,
    DoNotTranslate BIT            NOT NULL CONSTRAINT DF_Glossary_DoNotTranslate DEFAULT 0,
    Note           NVARCHAR(500)  NULL,
    CreatedBy      INT            NULL CONSTRAINT FK_Glossary_Users REFERENCES iam.Users (Id),
    CreatedAt      DATETIME2(3)   NOT NULL CONSTRAINT DF_Glossary_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt      DATETIME2(3)   NOT NULL CONSTRAINT DF_Glossary_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Glossary_Language_Term UNIQUE (LanguageCode, SourceTerm)
);
