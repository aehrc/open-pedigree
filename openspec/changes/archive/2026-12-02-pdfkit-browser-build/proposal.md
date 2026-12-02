## Why

pdfkit 0.21 (Dependabot #143) no longer lets a bundle import `pdfkit/js/pdfkit.standalone`: its
`exports` map only offers a Node build and a browser build (`pdfkit.browser.mjs`). The browser
build has no Node dependencies of its own, comes with an output helper that collects the document
into a Blob, and needs the standard fonts it draws with registered up front.

## What Changes

- `export.ts` imports `PDFDocument` from `pdfkit` (its browser build), registers the twelve
  Helvetica/Times/Courier standard fonts (the legend's Helvetica, and those svg-to-pdfkit maps the
  drawing's text onto), and collects the PDF with `toBlob` from `pdfkit/output`.
- `blob-stream` is dropped. So are the Node polyfills (`process`, `buffer`, `stream-browserify`,
  `util`) and the webpack `ProvidePlugin`/`resolve.fallback` that existed only for it.
- The bundle shrinks from 3.42 MB to 2.55 MB; the PDFs it draws are unchanged.

## Impact

- `src/script/model/export.ts`, `webpack.config.js`, `package.json`/`package-lock.json`
- Spec `npm-managed-libs`: the pdfkit requirement no longer lists `blob-stream`.
