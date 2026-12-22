import js from '@eslint/js';
import ts from 'typescript-eslint';

export default ts.config(
  { ignores: ['dist', 'release', 'node_modules'] },
  js.configs.recommended,
  ts.configs.recommended,
);
