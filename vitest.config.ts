import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveAlias(target: string) {
  return path.resolve(__dirname, target);
}

export default defineConfig({
  resolve: {
    alias: {
      '@chat-hindsight/core': resolveAlias('packages/core/src'),
      '@chat-hindsight/cli': resolveAlias('packages/cli/src'),
      '@chat-hindsight/vscode-extension': resolveAlias('packages/vscode-extension/src'),
      '@chat-hindsight/insight-engine': resolveAlias('packages/insight-engine/src'),
      '@chat-hindsight/schema-registry': resolveAlias('packages/schema-registry/src'),
    },
  },
  test: {
    include: [
      'packages/**/*.spec.ts',
      'packages/**/*.test.ts',
      'tests/**/*.spec.ts',
      'tests/**/*.test.ts'
    ],
    environment: 'node',
    globals: true,
    coverage: {
      reporter: ['text', 'lcov'],
      include: ['packages/**/*.ts', 'tests/**/*.ts'],
      exclude: ['**/dist/**', '**/node_modules/**']
    }
  }
});
