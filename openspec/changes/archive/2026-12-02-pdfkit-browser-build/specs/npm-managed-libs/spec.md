## RENAMED Requirements

- FROM: `### Requirement: pdfkit, blob-stream, and svg-to-pdfkit managed via npm`
- TO: `### Requirement: pdfkit and svg-to-pdfkit managed via npm`

## MODIFIED Requirements

### Requirement: pdfkit and svg-to-pdfkit managed via npm
The packages `pdfkit` and `svg-to-pdfkit` SHALL be listed in `package.json` dependencies. No corresponding files SHALL exist under `public/vendor/pdfkit/`. `src/script/model/export.ts` SHALL import these packages using their npm package names, not the `vendor/` webpack alias, and SHALL use pdfkit's browser build (the package's default export condition) with its `pdfkit/output` helper to collect the PDF, registering the standard fonts the export draws with. The bundle SHALL NOT need Node polyfills (`process`, `buffer`, `stream`, `util`) for the PDF export.

#### Scenario: pdfkit pair present in package.json
- **WHEN** `package.json` is read
- **THEN** `pdfkit` and `svg-to-pdfkit` are listed as dependencies, and `blob-stream` is not

#### Scenario: vendor pdfkit directory absent
- **WHEN** the `public/vendor/` directory is listed
- **THEN** no `pdfkit/` subdirectory exists

#### Scenario: PDF export still works after migration
- **WHEN** the pedigree editor is open and a PDF export is triggered
- **THEN** a valid PDF file is downloaded without errors
