/* =====================================================================================
   PRISM - database bootstrap (run ONCE in SSMS as a sysadmin, e.g. "sa")
   -------------------------------------------------------------------------------------
   Creates:
     * databases  Prism (application) and Prism_Test (integration tests)
     * logins     prism_migrator  - owns schema changes (db_owner), used by `npm run db:migrate`
                  prism_app       - least privilege: data only (SELECT/INSERT/UPDATE/DELETE)
     * schemas    iam, registry, ingest, pipeline, tender, workspace, ops (bounded contexts)

   BEFORE RUNNING: replace the two passwords below. Use the same values in
   apps/api/.env (DB_MIGRATOR_PASSWORD, DB_PASSWORD). Never commit real passwords.
   ===================================================================================== */
SET NOCOUNT ON;
DECLARE @MigratorPassword NVARCHAR(128) = N'Change-Me-Migrator-#2026';
DECLARE @AppPassword      NVARCHAR(128) = N'Change-Me-App-#2026';
DECLARE @sql NVARCHAR(MAX);

IF @MigratorPassword LIKE N'Change-Me%' OR @AppPassword LIKE N'Change-Me%'
    PRINT N'WARNING: default bootstrap passwords are still in use - change them for anything but a local demo.';

/* ---- logins (server level) ---------------------------------------------------------- */
IF SUSER_ID(N'prism_migrator') IS NULL
BEGIN
    SET @sql = N'CREATE LOGIN prism_migrator WITH PASSWORD = ' + QUOTENAME(@MigratorPassword, '''')
             + N', CHECK_POLICY = ON, DEFAULT_DATABASE = [master];';
    EXEC (@sql);
END
IF SUSER_ID(N'prism_app') IS NULL
BEGIN
    SET @sql = N'CREATE LOGIN prism_app WITH PASSWORD = ' + QUOTENAME(@AppPassword, '''')
             + N', CHECK_POLICY = ON, DEFAULT_DATABASE = [master];';
    EXEC (@sql);
END

/* ---- databases, users, schemas, grants (for both Prism and Prism_Test) ------------- */
DECLARE @db SYSNAME;
DECLARE dbs CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM (VALUES (N'Prism'), (N'Prism_Test')) AS d(name);
OPEN dbs;
FETCH NEXT FROM dbs INTO @db;
WHILE @@FETCH_STATUS = 0
BEGIN
    IF DB_ID(@db) IS NULL
    BEGIN
        SET @sql = N'CREATE DATABASE ' + QUOTENAME(@db) + N';';
        EXEC (@sql);
        SET @sql = N'ALTER DATABASE ' + QUOTENAME(@db) + N' SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;';
        EXEC (@sql);
    END

    SET @sql = N'USE ' + QUOTENAME(@db) + N';
    IF USER_ID(N''prism_migrator'') IS NULL CREATE USER prism_migrator FOR LOGIN prism_migrator;
    IF USER_ID(N''prism_app'')      IS NULL CREATE USER prism_app      FOR LOGIN prism_app;
    ALTER ROLE db_owner ADD MEMBER prism_migrator;

    DECLARE @s SYSNAME, @x NVARCHAR(400);
    DECLARE sc CURSOR LOCAL FAST_FORWARD FOR
        SELECT v FROM (VALUES (N''iam''),(N''registry''),(N''ingest''),(N''pipeline''),(N''tender''),(N''workspace''),(N''ops'')) t(v);
    OPEN sc; FETCH NEXT FROM sc INTO @s;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        IF SCHEMA_ID(@s) IS NULL EXEC (N''CREATE SCHEMA '' + @s + N'' AUTHORIZATION dbo;'');
        SET @x = N''GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::'' + QUOTENAME(@s) + N'' TO prism_app;'';
        EXEC (@x);
        FETCH NEXT FROM sc INTO @s;
    END
    CLOSE sc; DEALLOCATE sc;
    -- prism_app receives data rights only: it cannot CREATE/ALTER/DROP anything.';
    EXEC (@sql);
    PRINT N'ready: ' + @db;
    FETCH NEXT FROM dbs INTO @db;
END
CLOSE dbs;
DEALLOCATE dbs;
PRINT N'PRISM bootstrap complete. Next: set apps/api/.env and run `npm run db:migrate`.';
