/* V004 - personal workspace (preferences, saved views, watchlist) and operations
          (audit log, notifications, settings) */
CREATE TABLE workspace.UserPreferences (
    UserId            INT            NOT NULL CONSTRAINT PK_UserPreferences PRIMARY KEY
                                     CONSTRAINT FK_UserPreferences_Users REFERENCES iam.Users (Id),
    Mode              NVARCHAR(8)    NOT NULL CONSTRAINT DF_UserPreferences_Mode DEFAULT N'system',
    Theme             NVARCHAR(16)   NOT NULL CONSTRAINT DF_UserPreferences_Theme DEFAULT N'navy',
    Density           NVARCHAR(12)   NOT NULL CONSTRAINT DF_UserPreferences_Density DEFAULT N'comfortable',
    [TextSize]        NVARCHAR(2)    NOT NULL CONSTRAINT DF_UserPreferences_TextSize DEFAULT N'M',
    SidebarCollapsed  BIT            NOT NULL CONSTRAINT DF_UserPreferences_SidebarCollapsed DEFAULT 0,
    AlertPrefsJson    NVARCHAR(MAX)  NULL,
    ClosingSoonDays   INT            NOT NULL CONSTRAINT DF_UserPreferences_ClosingSoonDays DEFAULT 3,
    CreatedAt         DATETIME2(3)   NOT NULL CONSTRAINT DF_UserPreferences_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt         DATETIME2(3)   NOT NULL CONSTRAINT DF_UserPreferences_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_UserPreferences_Mode CHECK (Mode IN (N'light', N'dark', N'system')),
    CONSTRAINT CK_UserPreferences_Density CHECK (Density IN (N'comfortable', N'compact')),
    CONSTRAINT CK_UserPreferences_TextSize CHECK ([TextSize] IN (N'S', N'M', N'L')),
    CONSTRAINT CK_UserPreferences_AlertPrefsJson CHECK (AlertPrefsJson IS NULL OR ISJSON(AlertPrefsJson) = 1),
    CONSTRAINT CK_UserPreferences_ClosingSoonDays CHECK (ClosingSoonDays BETWEEN 1 AND 60)
);

CREATE TABLE workspace.SavedViews (
    Id         INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SavedViews PRIMARY KEY,
    UserId     INT            NOT NULL CONSTRAINT FK_SavedViews_Users REFERENCES iam.Users (Id),
    Page       NVARCHAR(40)   NOT NULL,
    Name       NVARCHAR(80)   NOT NULL,
    StateJson  NVARCHAR(MAX)  NOT NULL,
    IsDefault  BIT            NOT NULL CONSTRAINT DF_SavedViews_IsDefault DEFAULT 0,
    IsShared   BIT            NOT NULL CONSTRAINT DF_SavedViews_IsShared DEFAULT 0,
    CreatedAt  DATETIME2(3)   NOT NULL CONSTRAINT DF_SavedViews_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt  DATETIME2(3)   NOT NULL CONSTRAINT DF_SavedViews_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_SavedViews_StateJson CHECK (ISJSON(StateJson) = 1)
);
CREATE INDEX IX_SavedViews_User_Page ON workspace.SavedViews (UserId, Page);

CREATE TABLE workspace.Watchlist (
    UserId     INT           NOT NULL CONSTRAINT FK_Watchlist_Users REFERENCES iam.Users (Id),
    TenderId   BIGINT        NOT NULL CONSTRAINT FK_Watchlist_Tenders REFERENCES tender.Tenders (Id),
    LastAlertAt DATETIME2(3) NULL,
    CreatedAt  DATETIME2(3)  NOT NULL CONSTRAINT DF_Watchlist_CreatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_Watchlist PRIMARY KEY (UserId, TenderId)
);
CREATE INDEX IX_Watchlist_Tender ON workspace.Watchlist (TenderId);
GO

CREATE TABLE ops.AuditLog (
    Id           BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AuditLog PRIMARY KEY,
    UserId       INT            NULL CONSTRAINT FK_AuditLog_Users REFERENCES iam.Users (Id),
    Action       NVARCHAR(64)   NOT NULL,
    EntityType   NVARCHAR(40)   NULL,
    EntityId     NVARCHAR(64)   NULL,
    Outcome      NVARCHAR(12)   NOT NULL CONSTRAINT DF_AuditLog_Outcome DEFAULT N'success',
    DetailsJson  NVARCHAR(MAX)  NULL,
    Ip           NVARCHAR(45)   NULL,
    UserAgent    NVARCHAR(300)  NULL,
    RequestId    NVARCHAR(64)   NULL,
    CreatedAt    DATETIME2(3)   NOT NULL CONSTRAINT DF_AuditLog_CreatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_AuditLog_DetailsJson CHECK (DetailsJson IS NULL OR ISJSON(DetailsJson) = 1),
    CONSTRAINT CK_AuditLog_Outcome CHECK (Outcome IN (N'success', N'failure', N'denied'))
);
CREATE INDEX IX_AuditLog_CreatedAt ON ops.AuditLog (CreatedAt DESC);
CREATE INDEX IX_AuditLog_User ON ops.AuditLog (UserId, CreatedAt DESC);
CREATE INDEX IX_AuditLog_Action ON ops.AuditLog (Action, CreatedAt DESC);

CREATE TABLE ops.Notifications (
    Id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Notifications PRIMARY KEY,
    UserId     INT            NOT NULL CONSTRAINT FK_Notifications_Users REFERENCES iam.Users (Id),
    Type       NVARCHAR(40)   NOT NULL,
    Severity   NVARCHAR(8)    NOT NULL CONSTRAINT DF_Notifications_Severity DEFAULT N'info',
    Title      NVARCHAR(200)  NOT NULL,
    Message    NVARCHAR(1000) NULL,
    Link       NVARCHAR(400)  NULL,
    IsRead     BIT            NOT NULL CONSTRAINT DF_Notifications_IsRead DEFAULT 0,
    CreatedAt  DATETIME2(3)   NOT NULL CONSTRAINT DF_Notifications_CreatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_Notifications_Severity CHECK (Severity IN (N'info', N'success', N'warning', N'error'))
);
CREATE INDEX IX_Notifications_User ON ops.Notifications (UserId, IsRead, CreatedAt DESC);

CREATE TABLE ops.Settings (
    [Key]        NVARCHAR(64)   NOT NULL CONSTRAINT PK_Settings PRIMARY KEY,
    ValueJson    NVARCHAR(MAX)  NOT NULL,           -- always an object: {"value": ...}
    Description  NVARCHAR(300)  NULL,
    UpdatedBy    INT            NULL CONSTRAINT FK_Settings_Users REFERENCES iam.Users (Id),
    UpdatedAt    DATETIME2(3)   NOT NULL CONSTRAINT DF_Settings_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_Settings_ValueJson CHECK (ISJSON(ValueJson) = 1)
);
