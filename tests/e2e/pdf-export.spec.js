import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { pdfContent } from './helpers/pdfContent';

// The PDF export (pdfkit's browser build, the drawing by svg-to-pdfkit), read back with pdf.js:
// one page of the chosen size, the legend where it was asked for, and the drawing with every
// person's label - text that's missing when the standard fonts aren't registered.

const NAME = 'hearing-loss-study';
const EXAMPLE = path.join(__dirname, '..', '..', 'examples', NAME);
const LABELS = JSON.parse(fs.readFileSync(path.join(EXAMPLE, 'example.json'), 'utf8')).people.map((p) => p.name);

async function open(page) {
  page.on('dialog', (dialog) => dialog.dismiss());
  // no terminology server: the file carries its terms' names
  await page.route(/ontoserver|\/fhir\//, (route) => route.abort());
  const value = fs.readFileSync(path.join(EXAMPLE, 'pedigree.json'), 'utf8');
  await page.addInitScript(({ key, stored }) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem(key, JSON.stringify({ value: stored }));
    }
  }, { key: 'example-' + NAME, stored: value });
  await page.goto('/localEditor.html?example=' + NAME);
  await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 10000 });
  await expect.poll(() => page.evaluate(() => window.editor && !window.editor.isAwaitingFirstLoad())).toBe(true);
}

// Exports a PDF through the dialog with the given select values; resolves to what it holds.
async function exportPDF(page, selects = {}) {
  await page.evaluate(() => window.editor.getExportSelector().show());
  await page.locator('input[name="export-type"][value="pdf"]').check();
  for (const [name, value] of Object.entries(selects)) {
    await page.locator(`select[name="${name}"]`).selectOption(value);
  }
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export_button').click()]);
  expect(download.suggestedFilename()).toBe('open-pedigree.pdf');
  return pdfContent(fs.readFileSync(await download.path()));
}

// The legend's lines as the editor's legend boxes show them: each shown box's heading, then its
// entries as "name (n cases)".
const legendLines = (page) => page.evaluate(() => {
  const lines = [];
  document.querySelectorAll('#legend-container > div').forEach((box) => {
    if (box.style.display === 'none') {
      return;
    }
    lines.push(box.querySelector('h2').textContent);
    box.querySelectorAll('li').forEach((li) => lines.push(li.querySelector('.disorder-name').textContent
      + ' (' + li.querySelector('.disorder-cases').textContent + ')'));
  });
  // (the legend writes "n&nbsp;cases", which the PDF keeps)
  return lines.map((line) => line.replace(/\u00a0/g, ' '));
});

test('a PDF export is one A4 landscape page: the legend top right, and the drawing with every label', async ({ page }) => {
  await open(page);
  const pdf = await exportPDF(page);
  expect(pdf.header).toMatch(/^%PDF-1\.\d/);
  expect(pdf.pages).toHaveLength(1);
  const [{ width, height, text, paths }] = pdf.pages;
  expect([Math.round(width), Math.round(height)]).toEqual([842, 595]);
  const strings = text.map((t) => t.str.replace(/\u00a0/g, ' '));

  const legend = await legendLines(page);
  expect(legend).toEqual(expect.arrayContaining(['Disorders', 'Conductive hearing loss (1 case)']));
  for (const line of legend) {
    expect(strings, line).toContain(line);
  }
  // top right: the heading in the page's right half, near the top
  const heading = text.find((t) => t.str === legend[0]);
  expect(heading.x).toBeGreaterThan(width / 2);
  expect(heading.y).toBeLessThan(height / 4);

  for (const label of LABELS) {
    expect(strings, label).toContain(label);
  }
  // the legend and the labels in Helvetica (the legend's own font, and svg-to-pdfkit's for the
  // drawing's sans-serif text): pdf.js reports its ascent
  for (const t of text.filter((item) => legend.includes(item.str.replace(/\u00a0/g, ' ')) || LABELS.includes(item.str))) {
    expect(t.font.ascent, t.str).toBeCloseTo(0.718, 3);
  }
  // and the drawing's shapes, not just its text: the symbols, lines and swatches
  expect(paths).toBeGreaterThan(LABELS.length);
});

test('a PDF export takes its page size, orientation and legend position from the dialog', async ({ page }) => {
  await open(page);
  const pdf = await exportPDF(page, { 'pdf-page-size': 'LETTER', 'pdf-page-orientation': 'portrait', 'pdf-legend-pos': 'BottomLeft' });
  const [{ width, height, text }] = pdf.pages;
  expect([Math.round(width), Math.round(height)]).toEqual([612, 792]);
  const legend = await legendLines(page);
  const heading = text.find((t) => t.str === legend[0]);
  expect(heading.x).toBeLessThan(width / 4);
  expect(heading.y).toBeGreaterThan(height / 2);
  for (const label of LABELS) {
    expect(text.map((t) => t.str), label).toContain(label);
  }
});
