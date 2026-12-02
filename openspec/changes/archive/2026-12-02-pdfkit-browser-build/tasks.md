## 1. Migrate

- [x] 1.1 pdfkit 0.21; `export.ts` on the browser build, standard fonts registered, `toBlob` output
- [x] 1.2 Remove `blob-stream`, the Node polyfills and their webpack config

## 2. Verify

- [x] 2.1 Build, lint, unit tests, `examples:check`, audit check, full e2e suite
- [x] 2.2 PDF exports of two examples (colour and patterns) render pixel-identical to pdfkit 0.18's
