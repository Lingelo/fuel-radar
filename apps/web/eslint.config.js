import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'public/data', '.pipeline'] },
  {
    // Data pipeline (plain Node ESM) and its node:test suite.
    extends: [js.configs.recommended],
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: globals.node,
    },
    rules: {
      // Best-effort cleanup (`try { unlink } catch {}`) is intentional there.
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // DEBT (30/11/2026): eslint-plugin-react-hooks v7 made these two rules
      // errors; 11 pre-existing hits in src/ (8 set-state-in-effect, 3
      // Date.now in render). Lint never ran in CI before ci.yml, so they went
      // unnoticed. Kept visible as warnings until the components are
      // refactored with UI tests — switch back to 'error' then.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/purity': 'warn',
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      // SheetJS (≈ 7 MB) reads the Spanish Geoportal file in the data
      // scripts only; it must never reach the web bundle.
      'no-restricted-imports': ['error', {
        paths: [{ name: 'xlsx', message: 'Data scripts only (scripts/lib/geoportal-xls.mjs), never in the app bundle.' }],
        patterns: [{ group: ['xlsx/*'], message: 'Data scripts only, never in the app bundle.' }],
      }],
    },
  },
);
