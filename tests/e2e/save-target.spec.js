import { test, expect } from '@playwright/test';
import { retireAutoCreatedEditor } from './helpers/singleEditor.js';

// Where Save goes when the host gives no patientDataUrl (#157): a host's own backend.save is
// still called, from the Save button too; with no backend there is nowhere to save to, and
// nothing is POSTed (the default save used to POST to fetch(''), the page's own address).

async function editorWith(page, withBackend) {
  page.on('dialog', (dialog) => dialog.dismiss());
  await page.goto('/localEditor.html');
  await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 10000 });
  await retireAutoCreatedEditor(page);
  await page.evaluate((withBackend) => {
    // (the menu bar sits outside #work-area: without removing it the page has two Save buttons,
    // the first still wired to the page's own editor)
    document.querySelectorAll('#work-area, #editor-menu').forEach((el) => el.remove());
    window.savedByHost = [];
    const options = withBackend
      ? { backend: { save: (args) => window.savedByHost.push(args.jsonData), load: () => {} } }
      : {};
    window.editor = window.OpenPedigree.initialiseEditor(options);
    window.editor.getSaveLoadEngine().createGraphFromImportData('fam1 1 0 0 1 1', 'ped', {}, true, true);
  }, withBackend);
}

test('Save calls the host backend.save when there is no patientDataUrl', async ({ page }) => {
  await editorWith(page, true);
  await page.evaluate(() => document.getElementById('action-save').click());
  await expect.poll(() => page.evaluate(() => window.savedByHost.length)).toBe(1);
});

test('Save with no backend and no patientDataUrl POSTs nothing', async ({ page }) => {
  await editorWith(page, false);
  const posts = [];
  page.on('request', (request) => { if (request.method() === 'POST') posts.push(request.url()); });
  const warnings = [];
  page.on('console', (msg) => { if (msg.type() === 'warning') warnings.push(msg.text()); });
  await page.evaluate(() => document.getElementById('action-save').click());
  await expect.poll(() => warnings.some((w) => w.includes('no backend and no patientDataUrl'))).toBe(true);
  expect(posts).toEqual([]);
});
