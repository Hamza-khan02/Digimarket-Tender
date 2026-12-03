/**
 * RunReconciler - the completeness ledger.
 *
 * Invariant for every run:  total = valid + review + failed + duplicate + unchanged + pending
 * Counts come from pipeline.RunItems (one row per input record), so a record can never be
 * "lost" silently. With an expected count or a manifest (IDs/URLs from the portal listing)
 * the reconciler also reports which notices never arrived - challenge #4, missing tenders.
 */
import { db } from '../core/db/database.js';

const normaliseRef = (value) => String(value ?? '').trim().toLowerCase().replace(/\/+$/, '');

export async function reconcileRun(runId) {
  const rows = await db.many(
    'SELECT Outcome, COUNT(*) AS n FROM pipeline.RunItems WHERE RunId = @runId GROUP BY Outcome',
    { runId },
  );
  const counts = { valid: 0, review: 0, failed: 0, duplicate: 0, unchanged: 0, pending: 0 };
  for (const row of rows) counts[row.Outcome] = row.n;
  const total = (await db.one('SELECT TotalRecords, ExpectedRecords FROM pipeline.Runs WHERE Id = @runId', { runId })) ?? {};
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);

  const documents = await db.many(
    `SELECT d.Id, d.ExpectedRecordCount, d.ManifestJson FROM pipeline.RunDocuments rd
       JOIN ingest.Documents d ON d.Id = rd.DocumentId WHERE rd.RunId = @runId`,
    { runId },
  );
  const expectedFromDocs = documents.reduce((acc, d) => acc + (d.ExpectedRecordCount ?? 0), 0) || null;
  const expected = total.ExpectedRecords ?? expectedFromDocs;

  let missing = [];
  let manifestSize = 0;
  const manifest = documents.flatMap((d) => {
    try {
      const parsed = d.ManifestJson ? JSON.parse(d.ManifestJson) : [];
      return Array.isArray(parsed) ? parsed : parsed.items ?? [];
    } catch {
      return [];
    }
  });
  if (manifest.length) {
    manifestSize = manifest.length;
    const received = await db.many(
      `SELECT rr.NoticeUrl, t.NoticeNo FROM pipeline.RunItems ri
         JOIN ingest.RawRecords rr ON rr.Id = ri.RawRecordId
         LEFT JOIN tender.Tenders t ON t.Id = rr.TenderId
        WHERE ri.RunId = @runId`,
      { runId },
    );
    const seen = new Set();
    for (const r of received) {
      if (r.NoticeUrl) seen.add(normaliseRef(r.NoticeUrl));
      if (r.NoticeNo) seen.add(normaliseRef(r.NoticeNo));
    }
    missing = manifest.map((m) => (typeof m === 'object' ? m.id ?? m.url ?? m.notice_no : m))
      .filter((ref) => ref && !seen.has(normaliseRef(ref)));
  }

  const received = total.TotalRecords ?? sum;
  return {
    counts,
    total: received,
    invariantOk: sum === received,
    expected,
    expectedGap: expected !== null && expected !== undefined ? expected - received : null,
    manifestSize,
    missingCount: missing.length,
    missing: missing.slice(0, 500),
    checkedAt: new Date().toISOString(),
  };
}
