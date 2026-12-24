// ESLint flat config (ESLint 10 + typescript-eslint). Rules are tuned so the existing prototype
// passes: real bugs are errors, style/legacy patterns are warnings to burn down over time.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

// Phase 11 §9: texts of the insights screens come from src/i18n/en.p11.ts (prefix `insights.`), never from the code.
// The files that W2 to W7 replace or remove (BUILD inventory) are left out until then.
const INSIGHTS_LEGACY = ['RangePicker.tsx', 'ReportRunner.tsx', 'cells.tsx', 'dashboard.tsx', 'datasets.ts', 'export.ts', 'presets.ts', 'query.ts', 'range.ts', 'regenerate.ts', 'savedView.ts'].map((f) => `src/features/insights/${f}`);
const TEXT_ATTRS = '/^(title|alt|placeholder|label|aria-label|aria-description|description|hint|emptyTitle)$/';
const NO_LITERAL_TEXT = [
  { selector: 'JSXText[value=/[A-Za-z]/]', message: 'Insights texts come from en.p11.ts (insights.*) through t() — Phase 11 §9.' },
  { selector: `JSXAttribute[name.name=${TEXT_ATTRS}] > Literal[value=/[A-Za-z]/]`, message: 'Insights texts come from en.p11.ts (insights.*) through t() — Phase 11 §9.' },
  { selector: `JSXAttribute[name.name=${TEXT_ATTRS}] > JSXExpressionContainer > Literal[value=/[A-Za-z]/]`, message: 'Insights texts come from en.p11.ts (insights.*) through t() — Phase 11 §9.' },
];
// Phase 11 §2.2a: a figure stays a decimal string on its way to the tile — never a binary number.
const NO_FLOAT_FIGURES = [
  { selector: "CallExpression[callee.name=/^(Number|parseFloat|parseInt)$/]", message: 'Figures are decimal strings (§2.2a): use decimal.ts, never Number/parseFloat.' },
  { selector: "CallExpression[callee.property.name=/^(toFixed|toPrecision|format)$/]", message: 'Figures are decimal strings (§2.2a): use decimal.ts / kpiFormat.ts, never toFixed or Intl format on a number.' },
  { selector: "MemberExpression[object.name='Math'][property.name=/^(round|floor|ceil|trunc)$/]", message: 'Figures are decimal strings (§2.2a): round with shorten() in decimal.ts.' },
];
const INSIGHTS_FIGURE_FILES = ['decimal.ts', 'kpiFormat.ts', 'KpiTile.tsx'].map((f) => `src/features/insights/${f}`);

export default tseslint.config(
  { ignores: ['dist', 'dist-e2e', 'coverage', 'node_modules', 'playwright-report', 'test-results', 'src/api/generated', 'src/generated'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-explicit-any': 'error',
      // `cond && doThing()` / ternaries are an existing idiom in event handlers; comma sequences warn.
      '@typescript-eslint/no-unused-expressions': ['warn', { allowShortCircuit: true, allowTernary: true }],
      'no-useless-assignment': 'warn',
      // React Compiler advisories from eslint-plugin-react-hooks v7. The app does not use the
      // compiler yet; keep them visible as warnings and burn them down screen by screen.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/static-components': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/use-memo': 'warn',
      'react-hooks/immutability': 'warn',
    },
  },
  {
    files: ['*.config.{ts,js,mjs}', 'scripts/**/*.{js,mjs}', 'e2e/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // Every spec gets its `test` (and `page`) from e2e/fixtures.ts, which carries the one narrow load recovery.
    files: ['e2e/**/*.ts'],
    ignores: ['e2e/fixtures.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: '@playwright/test', message: "Import from e2e/fixtures.ts ('./fixtures'): it adds the network-change load recovery to every page." }] }],
    },
  },
  {
    files: ['scripts/**/*.{js,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['src/features/insights/**/*.{ts,tsx}'],
    ignores: [...INSIGHTS_LEGACY, 'src/features/insights/**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['error', ...NO_LITERAL_TEXT] },
  },
  {
    files: INSIGHTS_FIGURE_FILES,
    rules: { 'no-restricted-syntax': ['error', ...NO_LITERAL_TEXT, ...NO_FLOAT_FIGURES] },
  },
);
