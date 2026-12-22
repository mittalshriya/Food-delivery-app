import react from '@vitejs/plugin-react';
import { loadEnv, type PluginOption } from 'vite';
import { defineConfig } from 'vitest/config';

const BACKEND = 'http://localhost:3000';

export default defineConfig(async ({ command, mode }) => {
  // The mock API only ever exists in the dev server. A production build never loads it.
  const mock = command === 'serve' && (mode === 'mock' || loadEnv(mode, '.', 'VITE_').VITE_MOCK === '1');
  const plugins: PluginOption[] = [react()];
  if (mock) plugins.push((await import('./mock/plugin.ts')).mockApi());

  return {
    plugins,
    server: {
      port: 5173,
      ...(mock ? {} : { proxy: { '/api': BACKEND, '/mcp': BACKEND } }),
    },
    test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'] },
  };
});
