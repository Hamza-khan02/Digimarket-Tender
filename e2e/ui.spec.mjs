/**
 * UI contract tests against the fixture API:
 *  - every page renders its heading without console errors,
 *  - no horizontal overflow at six widths (360 -> 1536 px),
 *  - all 7 themes in light and dark mode, with an axe accessibility scan,
 *  - key interactions: command palette, notification center (presence), theme switch.
 * Screenshots land in e2e/test-results/screens for visual review.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { installMockApi } from './fixtures/mock-api.mjs';

const PAGES = [
  ['/', /here is your pipeline today/i],
  ['/tenders', /Tender Registry/],
  ['/validated', /Validated Tenders/],
  ['/tenders/1000', /Supply Of Brake Blocks/],
  ['/tenders/1000?tab=review', /Correct the extracted fields/],
  ['/tenders/1000?tab=attachments', /NIT 04261006/],
  ['/tenders/1000?tab=history', /Revision history/],
  ['/review', /Review Queue/],
  ['/ingestion', /Data Ingestion/],
  ['/ingestion/documents/21', /eu_tedeuropa/],
  ['/pipeline', /Pipeline Runs/],
  ['/pipeline/runs/13', /Run #13/],
  ['/calendar', /Deadline Calendar/],
  ['/watchlist', /Watchlist/],
  ['/sources', /Source Registry/],
  ['/sources/2', /Mahatenders/],
  ['/reports', /Insights & Reports/],
  ['/users', /Identity & Access/],
  ['/settings?tab=system', /System Settings/],
  ['/assistant', /DGMarket AI Assistant/],
];
const WIDTHS = [360, 390, 768, 1024, 1280, 1536];
const THEMES = ['navy', 'ocean', 'emerald', 'violet', 'crimson', 'amber', 'contrast'];

async function setAppearance(page, appearance) {
  await page.addInitScript((a) => localStorage.setItem('prism.appearance', JSON.stringify(a)), appearance);
}

test.beforeEach(async ({ page }) => {
  await installMockApi(page);
});

test.describe('every page renders cleanly at every width', () => {
  for (const [path, heading] of PAGES) {
    test(`${path}`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|404/.test(m.text()) && errors.push(m.text()));
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: width < 768 ? 820 : 900 });
        await page.goto(path);
        await expect(page.locator('main').getByText(heading).first()).toBeVisible({ timeout: 15_000 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `horizontal overflow at ${width}px on ${path}`).toBeLessThanOrEqual(1);
        if ([360, 1280].includes(width)) {
          await page.screenshot({ path: `test-results/screens/${path.replace(/[/?=&]+/g, '_') || 'home'}-${width}.png`, fullPage: width === 1280 });
        }
      }
      expect(errors).toEqual([]);
    });
  }
});

test.describe('themes and accessibility', () => {
  for (const theme of THEMES) {
    for (const mode of ['light', 'dark']) {
      test(`${theme} / ${mode}`, async ({ page }) => {
        const appearance = { theme, mode, density: 'comfortable', textSize: 'M' };
        await page.unroute('**/api/v1/**');
        await installMockApi(page, { preferences: appearance });   // server-side preferences win after sign-in
        await setAppearance(page, appearance);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto('/');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.locator('html')).toHaveClass(mode === 'dark' ? /dark/ : /^(?!.*dark)/);
        await expect(page.getByText(/here is your pipeline today/i)).toBeVisible();
        await page.waitForTimeout(400);
        await page.screenshot({ path: `test-results/screens/theme-${theme}-${mode}.png` });
        const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).disableRules(['region']).analyze();
        const serious = results.violations.filter((v) => ['serious', 'critical'].includes(v.impact));
        expect(serious.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
      });
    }
  }
});

test('the saved theme is applied before the first paint (no flash)', async ({ page }) => {
  await page.unroute('**/api/v1/**');
  await installMockApi(page, { preferences: { theme: 'violet', mode: 'dark', density: 'comfortable', textSize: 'M' } });
  await setAppearance(page, { theme: 'violet', mode: 'dark' });
  await page.goto('/');
  const first = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, dark: document.documentElement.classList.contains('dark') }));
  expect(first).toEqual({ theme: 'violet', dark: true });
});

test('command palette finds tenders with Ctrl+K', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText(/here is your pipeline today/i)).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search' }).fill('brake');
  await expect(page.getByRole('option', { name: /Supply of Brake Blocks/ }).first()).toBeVisible();
});

test('notification center shows alerts and who is on which page', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText(/here is your pipeline today/i)).toBeVisible();
  await page.getByRole('button', { name: /Notifications/ }).click();
  await expect(page.getByText('Run #13 completed')).toBeVisible();
  await page.getByRole('tab', { name: /Active now/ }).click();
  await expect(page.getByText('Rohan Mehta', { exact: true })).toBeVisible();
  await expect(page.getByText(/TND-001000 · Supply of Brake Blocks/)).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/notification-center.png' });
});

test('anonymous visitors are sent to the sign-in page', async ({ page }) => {
  await page.unroute('**/api/v1/**');
  await installMockApi(page, { anonymous: true });
  await page.goto('/tenders');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Sign in to PRISM' })).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/login.png' });
});

test('sign-in page explains a database outage and recovers on its own', async ({ page }) => {
  let down = true;
  await page.unroute('**/api/v1/**');
  await installMockApi(page, {
    anonymous: true,
    outage: () => (down ? { code: 'DATABASE_UNAVAILABLE', detail: 'No SQL Server answering at localhost:1433.' } : null),
  });
  await page.goto('/tenders');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('Database offline')).toBeVisible();
  await expect(page.getByText('No SQL Server answering at localhost:1433.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  down = false;
  await page.getByRole('button', { name: 'Check now' }).click();
  await expect(page.getByText('Database offline')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
});

test('PDF viewer renders an attachment and records a drawing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tenders/1000?tab=attachments');
  await page.getByRole('button', { name: /View & draw/ }).click();
  const dialog = page.getByRole('dialog', { name: /Drawing on/ });
  await expect(dialog.getByText(/Page 1 \/ \d+/)).toBeVisible({ timeout: 20_000 });
  const canvas = dialog.locator('canvas');
  await expect(canvas).toBeVisible();
  const box = await dialog.locator('svg').first().boundingBox();
  await page.mouse.move(box.x + 80, box.y + 120);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) await page.mouse.move(box.x + 80 + i * 20, box.y + 120 + i * 6);
  await page.mouse.up();
  await expect(dialog.getByRole('button', { name: /Save \(1\)/ })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(dialog.getByRole('button', { name: /^Save$/ })).toBeDisabled();
  await page.screenshot({ path: 'test-results/screens/pdf-annotator.png' });
});

test.describe('DGMarket AI assistant', () => {
  test('the topbar button opens the assistant; the five inputs give a validated record', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: 'AI Assistant' }).click();
    const drawer = page.getByRole('dialog', { name: 'DGMarket AI Assistant' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText(/AI via LiteLLM Gateway · dgmarket-default/)).toBeVisible();

    await drawer.getByRole('button', { name: 'Extract tender' }).click();
    await expect(drawer.getByText(/Choose the source and notice type/)).toBeVisible();
    await expect(drawer.getByText(/Paste the notice page/)).toBeVisible();

    await drawer.getByLabel(/script_name/).selectOption('gb_findtenserv_spn');
    await drawer.getByLabel('notice_url').fill('https://www.find-tender.service.gov.uk/Notice/000123-2026');
    await drawer.getByLabel('attachments').fill('not a url');
    await drawer.getByLabel('notice_text').fill('<html><h1>Provision of Cleaning Services</h1></html>');
    await drawer.getByRole('button', { name: 'Extract tender' }).click();
    await expect(drawer.getByText(/is not a URL/)).toBeVisible();
    await drawer.getByLabel('attachments').fill('');
    await drawer.getByRole('button', { name: 'Extract tender' }).click();

    const card = drawer.getByTestId('result-card');
    await expect(card.getByText('Valid', { exact: true })).toBeVisible();
    await expect(card.getByText(/72 fields generated · schema-valid/)).toBeVisible();
    await expect(card.getByTestId('usage-footer')).toContainText('dgmarket-default');
    await card.getByRole('tab', { name: 'Fields' }).click();
    await expect(card.getByText('notice_no')).toBeVisible();
    await page.screenshot({ path: 'test-results/screens/assistant-five-inputs.png' });
    // regression: a long result must not cover the drawer's tab bar
    await drawer.getByRole('tab', { name: 'Chat', exact: true }).click({ timeout: 5000 });
    await expect(drawer.getByTestId('welcome')).toBeVisible();
  });

  test('a scraper file fills all five inputs', async ({ page }) => {
    await page.goto('/assistant');
    await page.getByTestId('scraper-file-input').setInputFiles('samples/gb_findtenserv_spn_sample.json');
    await expect(page.getByText(/Filled from/)).toBeVisible();
    await expect(page.getByLabel(/script_name/)).toHaveValue('gb_findtenserv_spn');
    await expect(page.getByLabel('notice_url')).toHaveValue(/find-tender/);
    await expect(page.getByLabel('notice_text')).not.toHaveValue('');
    await page.getByLabel('Record').selectOption('2');
    await expect(page.getByLabel('notice_url')).toHaveValue(/find-tender/);
  });

  test('the chat streams a reply with a result card and question chips', async ({ page }) => {
    await page.goto('/assistant');
    await page.getByRole('tab', { name: 'Chat' }).click();
    await page.getByLabel('Message').fill('extract this tender https://www.ireps.gov.in/x');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('user-message')).toContainText('extract this tender');
    const reply = page.getByTestId('assistant-message').last();
    await expect(reply).toContainText('Extracted 1 tender');
    await expect(reply.getByTestId('result-card').getByText('Needs review')).toBeVisible();
    await expect(reply.getByRole('button', { name: 'IREPS (India) · tender notice' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Assistant chats' }).getByRole('button', { name: /IREPS brake blocks/ })).toBeVisible();
    await page.screenshot({ path: 'test-results/screens/assistant-chat.png' });
  });

  test('Ctrl+K offers "Ask the AI assistant"', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText(/here is your pipeline today/i)).toBeVisible();
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Search' }).fill('assistant');
    await page.getByText('Ask the AI assistant').click();
    await expect(page.getByRole('dialog', { name: 'DGMarket AI Assistant' })).toBeVisible();
  });

  test('viewers do not get the assistant', async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await installMockApi(page, { role: 'Viewer' });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /here is your pipeline today/i })).toBeVisible();
    await expect(page.getByRole('button', { name: 'AI Assistant' })).toHaveCount(0);
    await page.goto('/assistant');
    await expect(page.getByRole('heading', { name: /don't have access to this page/i })).toBeVisible();
  });
});
