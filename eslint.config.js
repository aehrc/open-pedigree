const js = require('@eslint/js');
const tseslint = require('typescript-eslint');
const globals = require('globals');

// src/ has been all TypeScript since the 2026-05 migration. ESLint 9 only picks up .js/.mjs/.cjs
// on its own, so without the `files` pattern and typescript-eslint parser below `npx eslint src/`
// linted nothing at all ("all of the files matching the glob pattern are ignored").
module.exports = tseslint.config(
  {
    files: ['src/**/*.ts'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        // Project globals
        editor: 'writable',
        Raphael: 'readonly',
        OpenPedigree: 'writable',
      },
    },
    rules: {
      // Style, as before the TypeScript migration.
      'brace-style': ['warn', '1tbs'],
      'curly': ['warn'],
      'indent': ['warn', 2],
      'linebreak-style': ['warn', 'unix'],
      'quotes': ['warn', 'single'],
      'semi': ['warn', 'always'],
      'no-console': 'off',

      // Off: patterns carried over wholesale from the PhenoTips/PrototypeJS code by the TypeScript
      // migration, thousands of hits each (var 3.2k, explicit any 2.5k). Turn back on when that code
      // is modernised, rather than drowning real findings in them now.
      'no-var': 'off',
      'prefer-const': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-this-alias': 'off',
      'no-prototype-builtins': 'off',

      // Kept on, minus the idioms the legacy code uses on purpose: `a && a.b()` as a statement,
      // and empty catch blocks. Anything else they flag is worth a look.
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],

      // Warnings: worth tidying, not wrong.
      'no-redeclare': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      // ESLint 10 added this to recommended: mostly initialisers overwritten before use (`let x = null`).
      'no-useless-assignment': 'warn',
      '@typescript-eslint/no-unsafe-function-type': 'warn',
      'prefer-spread': 'warn',
      'prefer-rest-params': 'warn',
      'no-useless-escape': 'warn',
      // export.ts strips XML-invalid control characters on purpose.
      'no-control-regex': 'warn',
    },
  },
);
