/* PRISM reference data (idempotent - safe to run repeatedly; applied by `npm run db:migrate`) */
SET NOCOUNT ON;

MERGE iam.Roles AS target
USING (VALUES (1, N'Admin',    N'Full access, including users, sources and system settings'),
              (2, N'Reviewer', N'Ingest data, run extraction, edit, approve and reject tenders'),
              (3, N'Viewer',   N'Read-only access with export')) AS source (Id, Name, Description)
ON target.Id = source.Id
WHEN MATCHED THEN UPDATE SET Name = source.Name, Description = source.Description, UpdatedAt = SYSUTCDATETIME()
WHEN NOT MATCHED THEN INSERT (Id, Name, Description) VALUES (source.Id, source.Name, source.Description);

MERGE ops.Settings AS target
USING (VALUES
    (N'ai.enabled',              N'{"value": false}', N'External AI provider for translation/free-text fields. Requires an approved provider in AI_PROVIDER as well.'),
    (N'ingest.maxUploadMbJson',  N'{"value": 100}',   N'Maximum size of a scraper JSON upload (MB)'),
    (N'ingest.maxUploadMbFile',  N'{"value": 60}',    N'Maximum size of a PDF/ZIP/XLS(X) upload (MB)'),
    (N'ingest.dailyQuotaPerUser',N'{"value": 200}',   N'Maximum uploads per user per day'),
    (N'pipeline.useAttachments', N'{"value": true}',  N'Download and parse IREPS NIT PDFs and Mahatenders BOQ archives'),
    (N'pipeline.workerThreads',  N'{"value": 4}',     N'Parallel download threads per run'),
    (N'health.intervalMinutes',  N'{"value": 360}',   N'Automatic source health check interval (0 = off)'),
    (N'retention.resultsPerTender', N'{"value": 5}',  N'Extraction results kept per tender')
) AS source ([Key], ValueJson, Description)
ON target.[Key] = source.[Key]
WHEN NOT MATCHED THEN INSERT ([Key], ValueJson, Description) VALUES (source.[Key], source.ValueJson, source.Description);

MERGE registry.Sources AS target
USING (VALUES
    (N'gb_findtenserv', N'Find a Tender (UK)',                 'GB', 'GBP', N'EN', N'https://www.find-tender.service.gov.uk', NULL),
    (N'in_mahatenders', N'Mahatenders (Maharashtra, IN)',      'IN', 'INR', N'EN', N'https://mahatenders.gov.in',            N'tender_zip'),
    (N'in_ireps',       N'IREPS - Indian Railways',            'IN', 'INR', N'EN', N'https://www.ireps.gov.in',              N'nit_pdf'),
    (N'eu_tedeuropa',   N'TED - Tenders Electronic Daily (EU)', NULL, NULL, NULL,  N'https://ted.europa.eu',                 NULL),
    (N'fr_marcheson',   N'Marchés Online (FR)',                'FR', 'EUR', N'FR', N'https://www.marchesonline.com',         NULL)
) AS source (Family, DisplayName, CountryCode, DefaultCurrency, DefaultLanguage, BaseUrl, AttachmentRole)
ON target.Family = source.Family
WHEN NOT MATCHED THEN INSERT (Family, DisplayName, CountryCode, DefaultCurrency, DefaultLanguage, BaseUrl, AttachmentRole)
    VALUES (source.Family, source.DisplayName, source.CountryCode, source.DefaultCurrency, source.DefaultLanguage,
            source.BaseUrl, source.AttachmentRole);

MERGE registry.Glossary AS target
USING (VALUES
    (N'FR', N'marché public',        N'public contract',     0, N'Procurement term'),
    (N'FR', N'avis d''appel public à la concurrence', N'contract notice', 0, NULL),
    (N'FR', N'procédure adaptée',    N'adapted procedure (MAPA)', 0, N'French below-threshold procedure'),
    (N'FR', N'lot',                  N'lot',                 0, NULL),
    (N'FR', N'BOAMP',                NULL,                   1, N'Official bulletin name - keep as is'),
    (N'DE', N'Ausschreibung',        N'tender',              0, NULL),
    (N'PL', N'zamówienie publiczne', N'public procurement',  0, NULL),
    (N'ES', N'licitación',           N'tender',              0, NULL)
) AS source (LanguageCode, SourceTerm, EnglishTerm, DoNotTranslate, Note)
ON target.LanguageCode = source.LanguageCode AND target.SourceTerm = source.SourceTerm
WHEN NOT MATCHED THEN INSERT (LanguageCode, SourceTerm, EnglishTerm, DoNotTranslate, Note)
    VALUES (source.LanguageCode, source.SourceTerm, source.EnglishTerm, source.DoNotTranslate, source.Note);
