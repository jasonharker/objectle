// ESLint for tools/lint.sh, per the THALES Static Analysis Standard. It lives
// here rather than at the root so `typescript-eslint` resolves from this package.
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { basePath: '../..' },
  { ignores: ['**/dist/', 'content/'] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['tools/lint/eslint.config.js'] },
        tsconfigRootDir: `${import.meta.dirname}/../..`,
      },
    },
    rules: {
      // Numbers stringify the same everywhere; the recommendedTypeChecked default.
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['packages/*/test/**'],
    rules: {
      // A wrong assertion throws and fails the test, which is what a test wants.
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
);
