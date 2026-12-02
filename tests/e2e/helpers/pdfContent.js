// What a downloaded PDF holds, read back with pdf.js: its pages' sizes, each page's text items
// (string, position from the page's top-left corner, font) and how many paths it draws.
// (pdf.js runs in the test process, not the page: it only reads the bytes)
export async function pdfContent(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { width, height } = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const text = content.items.filter((item) => item.str.trim() !== '').map((item) => ({
      str: item.str,
      x: item.transform[4],
      y: height - item.transform[5],
      font: content.styles[item.fontName],
    }));
    const operators = await page.getOperatorList();
    const paths = operators.fnArray.filter((fn) => fn === pdfjs.OPS.constructPath).length;
    pages.push({ width, height, text, paths });
  }
  await task.destroy();
  return { header: Buffer.from(bytes.subarray(0, 8)).toString('latin1'), pages };
}
