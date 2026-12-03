/**
 * Full-stack E2E against a running PRISM (API + SQL Server + runtime + console).
 *   $env:E2E_FULLSTACK="1"; $env:E2E_EMAIL="reviewer@..."; $env:E2E_PASSWORD="..."; npm run test:e2e
 * Use a Reviewer account seeded with SEED_SKIP_PASSWORD_CHANGE=true (admins need 2FA).
 * ENGINE_HOME must point at the engine (a few gold sample records are uploaded).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
const engineHome = process.env.ENGINE_HOME;

test.skip(!email || !password || !engineHome, 'E2E_EMAIL, E2E_PASSWORD and ENGINE_HOME are required');
test.setTimeout(300_000);

function sampleExport() {
  const gold = path.join(engineHome, 'data', 'gold', 'input_matchbox_ai');
  const file = fs.readdirSync(gold).find((f) => f.startsWith('gb_findtenserv_spn'));
  const records = JSON.parse(fs.readFileSync(path.join(gold, file), 'utf8')).slice(0, 3)
    .map(({ notice_text, notice_url, attachments, script_name, crawled_at }) => ({ notice_text, notice_url, attachments, script_name, crawled_at }));
  const target = path.join(os.tmpdir(), `gb_findtenserv_spn_e2e_${Date.now()}.json`);
  fs.writeFileSync(target, JSON.stringify(records));
  return target;
}

test('sign in, ingest, run the engine, review and export', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(/here is your pipeline today/i)).toBeVisible();

  await page.goto('/ingestion');
  await page.locator('input[type=file]').setInputFiles(sampleExport());
  await page.getByRole('button', { name: /Upload & start run/ }).click();
  await page.getByRole('button', { name: 'Watch progress' }).click({ timeout: 30_000 });
  await expect(page.getByText(/Every record accounted for/)).toBeVisible({ timeout: 240_000 });
  await expect(page.getByText('Completed', { exact: true }).first()).toBeVisible();

  await page.goto('/tenders?sort=created&order=desc');
  await expect(page.locator('main').getByText(/TND-\d{6}/).first()).toBeVisible();

  const csv = await page.request.get('/api/v1/tenders/export?format=csv');
  expect(csv.status()).toBe(200);
  expect(await csv.text()).toContain('Tender ID');

  await page.goto('/settings?tab=security');
  await expect(page.getByText(/this device/)).toBeVisible();
});
