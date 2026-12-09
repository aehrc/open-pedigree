import { test, expect } from '@playwright/test';
import { retireAutoCreatedEditor } from './helpers/singleEditor.js';

// Close with autosave on but nowhere to save to (no backend.save, no patientDataUrl): the editor
// says the changes will be lost and asks first, rather than leaving it to the browser's generic
// "leave site?" - and doesn't ask again on the way out (#167).

const RETURN_URL = '/localEditor.html?closed';

async function editorWith(page, options) {
  await page.goto('/localEditor.html');
  await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 10000 });
  await retireAutoCreatedEditor(page);
  await page.evaluate((options) => {
    // (the page's own editor would ask on leaving too)
    window.editor.flagClosing(true);
    // (the menu bar sits outside #work-area: without removing it the page has two Close buttons)
    document.querySelectorAll('#work-area, #editor-menu').forEach((el) => el.remove());
    window.savedByHost = 0;
    const backend = options.withBackend ? { save: () => { window.savedByHost += 1; }, load: () => {} } : undefined;
    window.editor = window.OpenPedigree.initialiseEditor({ autosave: true, returnUrl: options.returnUrl, backend });
    window.editor.getSaveLoadEngine().createGraphFromImportData('fam1 1 0 0 1 1', 'ped', {}, true, true);
  }, options);
}

// The dialogs shown from here on, each answered `answer` (accept or dismiss).
function recordDialogs(page, answer) {
  const dialogs = [];
  page.on('dialog', (dialog) => {
    dialogs.push({ type: dialog.type(), message: dialog.message() });
    return answer === 'accept' ? dialog.accept() : dialog.dismiss();
  });
  return dialogs;
}

test('Close with nowhere to save asks first; declining stays on the page', async ({ page }) => {
  await editorWith(page, { returnUrl: RETURN_URL });
  const dialogs = recordDialogs(page, 'dismiss');
  await page.evaluate(() => document.getElementById('action-close').click());
  await expect.poll(() => dialogs.length).toBe(1);
  expect(dialogs[0].type).toBe('confirm');
  expect(dialogs[0].message).toContain("can't be saved here");
  // (a little longer than a navigation takes to start)
  await page.waitForTimeout(500);
  expect(page.url()).not.toContain('?closed');
  expect(await page.evaluate(() => window.editor._closing)).toBe(false);
  expect(await page.evaluate(() => window.editor.getView().getNodeMap()[0] !== undefined)).toBe(true);
});

test("Close that agrees but doesn't leave turns the leave-page warning back on", async ({ page }) => {
  // (a returnUrl that's only a #hash never unloads the page; a refused window.close() is the same)
  await editorWith(page, { returnUrl: '#stay' });
  const dialogs = recordDialogs(page, 'accept');
  await page.evaluate(() => document.getElementById('action-close').click());
  await expect.poll(() => dialogs.length).toBe(1);
  expect(await page.evaluate(() => window.editor._closing)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.editor._closing), { timeout: 5000 }).toBe(false);
});

test('Close with nowhere to save, once agreed, leaves without a second prompt', async ({ page }) => {
  await editorWith(page, { returnUrl: RETURN_URL });
  const dialogs = recordDialogs(page, 'accept');
  await page.evaluate(() => document.getElementById('action-close').click());
  await page.waitForURL('**/localEditor.html?closed');
  expect(dialogs.map((d) => d.type)).toEqual(['confirm']);
});

test('Close with a host backend saves and leaves without asking', async ({ page }) => {
  await editorWith(page, { returnUrl: '#stay', withBackend: true });
  const dialogs = recordDialogs(page, 'dismiss');
  await page.evaluate(() => document.getElementById('action-close').click());
  await expect.poll(() => page.evaluate(() => window.savedByHost)).toBe(1);
  expect(dialogs).toEqual([]);
});
