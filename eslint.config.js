import js from '@eslint/js';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import react from 'eslint-plugin-react';
import globals from 'globals';

const isProd = process.env.NODE_ENV === 'production';

export default [
  { ignores: ['dist/', 'android/', 'ios/', 'node_modules/', 'cypress/'] },
  js.configs.recommended,
  ...tsPlugin.configs['flat/recommended'],
  react.configs.flat.recommended,
  react.configs.flat['jsx-runtime'],
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.es2022, ...globals.node }
    },
    settings: {
      react: { version: 'detect' }
    },
    rules: {
      // props are typed with TypeScript interfaces, the PropTypes check only reports false positives
      'react/prop-types': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-console': isProd ? 'warn' : 'off',
      'no-debugger': isProd ? 'warn' : 'off',
    }
  }
];
