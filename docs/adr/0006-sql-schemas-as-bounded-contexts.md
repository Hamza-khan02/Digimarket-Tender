# ADR-0006 · SQL schemas as bounded contexts, least-privilege logins

**Status:** accepted · **Date:** 2026-11-25

## Decision
- **Seven schemas, one per domain area:** `iam`, `registry`, `ingest`, `pipeline`, `tender`, `workspace`, `ops`.
- **Two logins:**
  - `prism_migrator` (db_owner) runs migrations.
  - `prism_app` has `SELECT, INSERT, UPDATE, DELETE` on the schemas and nothing else: it cannot create, alter or drop objects.
- **Naming conventions:** `PK_`, `FK_Child_Parent`, `UQ_`, `IX_`, `CK_` and `DF_` prefixes.
- **Foreign keys:** NO ACTION, to avoid multiple-cascade-path errors. Deletes are soft and audited.
- **JSON columns:** guarded by `ISJSON` check constraints. Bulk loads use `checkConstraints: true`, so the constraints stay trusted.
- **Index-key limit:** the engine dedup key embeds a URL of up to 2,000 characters. The table stores its SHA-256 (`BINARY(32)`) under a filtered unique index (`WHERE DedupKeyHash IS NOT NULL`), so manual tenders without a key can coexist.
- **Migrations:** versioned `V###__name.sql` files, checksummed in `ops.SchemaMigrations`. Editing an applied migration is rejected as drift.
