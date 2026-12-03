/**
 * Versioned migration runner (as prism_migrator).
 *
 *   npm run db:migrate                      # Prism
 *   npm run db:migrate -- --database Prism_Test
 *
 * * Applies database/migrations/V###__name.sql in order, each in one transaction.
 * * `GO` lines split batches (the mssql driver does not understand GO).
 * * A SHA-256 checksum per migration detects edits to already-applied files (drift).
 * * database/seed.sql (idempotent MERGEs) runs after every migration pass.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sql from 'mssql';
import { connectionConfig } from '../src/core/db/database.js';
import { env } from '../src/core/config/env.js';

const DATABASE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../database');
const args = process.argv.slice(2);
const database = args.includes('--database') ? args[args.indexOf('--database') + 1] : env.DB_NAME;

const batches = (text) => text.split(/^\s*GO\s*;?\s*$/gim).map((b) => b.trim()).filter(Boolean);
const checksum = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

async function main() {
  const user = env.DB_MIGRATOR_USER || env.DB_USER;
  const password = env.DB_MIGRATOR_PASSWORD || env.DB_PASSWORD;
  const pool = await new sql.ConnectionPool(connectionConfig({ user, password, database })).connect();
  console.log(`connected to ${database} on ${env.DB_SERVER} as ${user}`);
  try {
    await pool.request().batch(`
      IF SCHEMA_ID(N'ops') IS NULL EXEC (N'CREATE SCHEMA ops AUTHORIZATION dbo');`);
    await pool.request().batch(`
      IF OBJECT_ID(N'ops.SchemaMigrations', N'U') IS NULL
      CREATE TABLE ops.SchemaMigrations (
        Version   NVARCHAR(20)  NOT NULL CONSTRAINT PK_SchemaMigrations PRIMARY KEY,
        Name      NVARCHAR(200) NOT NULL,
        Checksum  CHAR(64)      NOT NULL,
        AppliedAt DATETIME2(3)  NOT NULL CONSTRAINT DF_SchemaMigrations_AppliedAt DEFAULT SYSUTCDATETIME(),
        AppliedBy NVARCHAR(128) NOT NULL CONSTRAINT DF_SchemaMigrations_AppliedBy DEFAULT SUSER_SNAME()
      );`);
    const applied = new Map((await pool.request().query('SELECT Version, Checksum FROM ops.SchemaMigrations')).recordset
      .map((r) => [r.Version, r.Checksum]));
    const files = (await fs.readdir(path.join(DATABASE_DIR, 'migrations'))).filter((f) => /^V\d{3}__.+\.sql$/.test(f)).sort();
    let count = 0;
    for (const file of files) {
      const version = file.slice(0, 4);
      const text = await fs.readFile(path.join(DATABASE_DIR, 'migrations', file), 'utf8');
      const sum = checksum(text);
      if (applied.has(version)) {
        if (applied.get(version) !== sum) throw new Error(`${file} was modified after it was applied (checksum drift). Add a new migration instead.`);
        continue;
      }
      const transaction = new sql.Transaction(pool);
      await transaction.begin();
      try {
        for (const batch of batches(text)) await new sql.Request(transaction).batch(batch);
        await new sql.Request(transaction)
          .input('version', version).input('name', file).input('checksum', sum)
          .query('INSERT INTO ops.SchemaMigrations (Version, Name, Checksum) VALUES (@version, @name, @checksum)');
        await transaction.commit();
        console.log(`applied ${file}`);
        count += 1;
      } catch (err) {
        await transaction.rollback();
        throw new Error(`${file} failed: ${err.message}`);
      }
    }
    for (const batch of batches(await fs.readFile(path.join(DATABASE_DIR, 'seed.sql'), 'utf8'))) await pool.request().batch(batch);
    console.log(`${count} migration(s) applied; reference data seeded. Database ${database} is up to date.`);
  } finally {
    await pool.close();
  }
}

main().catch((err) => {
  console.error(`migration failed: ${err.message}`);
  process.exit(1);
});
