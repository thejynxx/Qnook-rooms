import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/.next/**', '**/.wrangler/**', '**/dist/**', '**/next-env.d.ts', '**/worker-configuration.d.ts', 'playwright-report/**', 'test-results/**'],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      // Trusted-content rule from the plan: no raw HTML anywhere.
      'no-restricted-properties': [
        'error',
        { property: 'innerHTML', message: 'Build DOM safely; raw HTML is not allowed.' },
        { property: 'outerHTML', message: 'Build DOM safely; raw HTML is not allowed.' },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'Raw HTML is not allowed.' },
      ],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
);
