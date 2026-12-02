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
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname + '/../..' },
    },
  },
);
