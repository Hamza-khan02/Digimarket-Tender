/* V005 - DGMarket AI assistant: who owns which assistant chat, result and batch.
          The assistant sidecar keeps its own store and has no user accounts; PRISM records the
          owner of every object it hands out and checks it on each proxied request. */
CREATE TABLE workspace.AssistantObjects (
    Kind        NVARCHAR(8)    NOT NULL,
    ExternalId  NVARCHAR(64)   NOT NULL,
    UserId      INT            NOT NULL CONSTRAINT FK_AssistantObjects_Users REFERENCES iam.Users (Id),
    ChatId      NVARCHAR(64)   NULL,
    CreatedAt   DATETIME2(3)   NOT NULL CONSTRAINT DF_AssistantObjects_CreatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_AssistantObjects PRIMARY KEY (Kind, ExternalId),
    CONSTRAINT CK_AssistantObjects_Kind CHECK (Kind IN (N'chat', N'result', N'batch'))
);
CREATE INDEX IX_AssistantObjects_User_Kind ON workspace.AssistantObjects (UserId, Kind, CreatedAt DESC);
CREATE INDEX IX_AssistantObjects_Chat ON workspace.AssistantObjects (ChatId) WHERE ChatId IS NOT NULL;
