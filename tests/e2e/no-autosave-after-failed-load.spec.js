import { test, expect } from '@playwright/test';
import { retireAutoCreatedEditor } from './helpers/singleEditor.js';

// A stored pedigree that can't be drawn leaves the canvas with only a lone placeholder (or empty,
// for a failed import). With autosave on, nothing automatic may save that over the stored pedigree -
// which couldn't be read, but may well be recoverable: not the clear, not an Undo with nothing to
// undo, not Close; an explicit Save asks first. A change the user makes is saved as usual (#169).

const UNDRAWABLE = JSON.stringify({ GG: 'not a graph', ranks: 7 });

async function freshPage(page) {
  await page.goto('/localEditor.html');
  await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 10000 });
  await retireAutoCreatedEditor(page);
  await page.evaluate(() => {
    // (the page's own editor would ask on leaving too)
    window.editor.flagClosing(true);
    // (the menu bar sits outside #work-area: without removing it the page has two of each button)
    document.querySelectorAll('#work-area, #editor-menu').forEach((el) => el.remove());
  });
}

// An editor with autosave on whose host backend hands back `stored`, and records each save.
async function editorLoading(page, stored) {
  await freshPage(page);
  await page.evaluate((stored) => {
    window.savedByHost = [];
    window.editor = window.OpenPedigree.initialiseEditor({
      autosave: true,
      returnUrl: '#stay',
      backend: {
        // (later, as a real backend's fetch: by then the editor's listeners, autosave's too, are up)
        load: (args) => { setTimeout(() => args.onSuccess(stored), 50); },
        save: (args) => { window.savedByHost.push(args.jsonData); }
      }
    });
  }, stored);
}

// The dialogs shown from here on: alerts are acknowledged, the rest answered `answer`.
function recordDialogs(page, answer = 'dismiss') {
  const dialogs = [];
  page.on('dialog', (dialog) => {
    dialogs.push({ type: dialog.type(), message: dialog.message() });
    return dialog.type() === 'alert' || answer === 'accept' ? dialog.accept() : dialog.dismiss();
  });
  return dialogs;
}

const saves = (page) => page.evaluate(() => window.savedByHost.length);
const click = (page, id) => page.evaluate((id) => document.getElementById(id).click(), id);
const probandName = (page) => page.evaluate(() => window.editor.getGraph().getProperties(0).fName || '');

async function failedLoad(page, dialogs) {
  await expect.poll(() => dialogs.map((d) => d.message)).toContain('Error loading the graph');
  // (the clear has happened: the canvas holds the placeholder)
  await expect.poll(() => page.evaluate(() => window.editor.getGraph().getMaxNodeId())).toBe(0);
}

test("a stored pedigree that can't be drawn isn't overwritten by autosave, Undo or Close", async ({ page }) => {
  const dialogs = recordDialogs(page);
  await editorLoading(page, UNDRAWABLE);
  await failedLoad(page, dialogs);
  await page.waitForTimeout(300);
  expect(await saves(page)).toBe(0);

  // An Undo with nothing to undo is no change.
  await click(page, 'action-undo');
  await page.waitForTimeout(300);
  expect(await saves(page)).toBe(0);

  // Close (autosave on) leaves it alone too - and, with nothing to lose, doesn't ask.
  await click(page, 'action-close');
  await page.waitForTimeout(300);
  expect(await saves(page)).toBe(0);
  expect(dialogs.filter((d) => d.type !== 'alert')).toEqual([]);

  // The user's own change is autosaved - and can be undone, back to the placeholder.
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('pedigree:node:setproperty', {
    detail: { nodeID: 0, properties: { setFirstName: 'Mine' } }
  })));
  await expect.poll(() => saves(page)).toBe(1);
  await click(page, 'action-undo');
  await expect.poll(() => probandName(page)).toBe('');
});

test("Save over a stored pedigree that couldn't be drawn asks first", async ({ page }) => {
  const dialogs = recordDialogs(page, 'dismiss');
  await editorLoading(page, UNDRAWABLE);
  await failedLoad(page, dialogs);

  await click(page, 'action-save');
  await expect.poll(() => dialogs.filter((d) => d.type === 'confirm').length).toBe(1);
  expect(dialogs.find((d) => d.type === 'confirm').message).toContain("couldn't be loaded");
  await page.waitForTimeout(300);
  expect(await saves(page)).toBe(0);
});

test("Save with nowhere to save to doesn't ask, after a stored pedigree that couldn't be drawn", async ({ page }) => {
  const dialogs = recordDialogs(page, 'dismiss');
  await freshPage(page);
  await page.evaluate((stored) => {
    // (a host that loads but can't save, and no patientDataUrl)
    window.editor = window.OpenPedigree.initialiseEditor({
      backend: { load: (args) => { setTimeout(() => args.onSuccess(stored), 50); } }
    });
  }, UNDRAWABLE);
  await failedLoad(page, dialogs);

  await click(page, 'action-save');
  await page.waitForTimeout(300);
  expect(dialogs.filter((d) => d.type === 'confirm')).toEqual([]);
});

test("a stored GA4GH pedigree that can't be imported isn't overwritten by Close (transport backend)", async ({ page }) => {
  const dialogs = recordDialogs(page);
  await freshPage(page);
  await page.evaluate(() => {
    localStorage.setItem('broken-pedigree', JSON.stringify({ value: 'not GA4GH at all' }));
    window.editor = window.OpenPedigree.initialiseEditor({
      autosave: true,
      returnUrl: '#stay',
      backend: window.OpenPedigree.localStorageBackend,
      patientDataUrl: 'local:broken-pedigree?format=GA4GH'
    });
  });
  await expect.poll(() => dialogs.some((d) => d.type === 'alert' && d.message.includes('Error importing pedigree'))).toBe(true);
  await expect.poll(() => page.evaluate(() => window.editor.getSaveLoadEngine().unchangedSinceFailedLoad())).toBe(true);

  await click(page, 'action-close');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('broken-pedigree')).value)).toBe('not GA4GH at all');
});

// #175: after a failed import the canvas is empty; Clear (to get a person to draw from) isn't the
// user's work, so autosave still holds - until their first real edit.
test("Clear after a stored GA4GH pedigree that can't be imported doesn't autosave over it; the first edit does", async ({ page }) => {
  const dialogs = recordDialogs(page);
  await freshPage(page);
  await page.evaluate(() => {
    localStorage.setItem('broken-pedigree', JSON.stringify({ value: 'not GA4GH at all' }));
    window.editor = window.OpenPedigree.initialiseEditor({
      autosave: true,
      returnUrl: '#stay',
      backend: window.OpenPedigree.localStorageBackend,
      patientDataUrl: 'local:broken-pedigree?format=GA4GH'
    });
  });
  await expect.poll(() => dialogs.some((d) => d.type === 'alert' && d.message.includes('Error importing pedigree'))).toBe(true);
  await expect.poll(() => page.evaluate(() => window.editor.getSaveLoadEngine().unchangedSinceFailedLoad())).toBe(true);
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('broken-pedigree')).value);

  await click(page, 'action-clear');
  expect(await page.evaluate(() => window.editor.getGraph().getMaxNodeId())).toBe(0);
  await page.waitForTimeout(500);
  expect(await stored()).toBe('not GA4GH at all');
  // (Undo: nothing before the Clear to go back to - the failed import is no step - so no change)
  await click(page, 'action-undo');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.editor.getGraph().getMaxNodeId())).toBe(0);
  expect(await stored()).toBe('not GA4GH at all');

  await page.evaluate(() => document.dispatchEvent(new CustomEvent('pedigree:node:setproperty', {
    detail: { nodeID: 0, properties: { setFirstName: 'Mine' } }
  })));
  await expect.poll(stored).not.toBe('not GA4GH at all');
});
