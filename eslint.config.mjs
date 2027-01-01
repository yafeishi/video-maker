import globals from 'globals';
export default [
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: { globals: globals.node },
    rules: {
      'no-undef': 'error',
      'no-duplicate-imports': 'error',
      'no-unreachable': 'error',
      'no-const-assign': 'error',
      'no-dupe-keys': 'error',
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    },
  },
  {
    files: ['core/render/*.mjs', 'studio/remote/download.test.mjs'],
    languageOptions: { globals: { window: 'readonly', document: 'readonly' } },
  },
  { files: ['studio/remote/*.js'], languageOptions: { globals: globals.browser } },
];
