import { defineConfig } from '@playwright/test';
// workers: 4
/* workers: 8 */
const single = 1;
const ci = !!process.env.CI;
export default defineConfig({
  testMatch: '**/*.spec.ts',
  metadata: { note: 'workers: 4' },
  workers: 1,
  projects: [
    { name: 'a', workers: process.env.CI ? 1 : undefined },
    { name: 'b', workers: !process.env.CI ? undefined : 1 },
    { name: 'c', workers: Number(process.env.PW_WORKERS ?? 1) },
    { name: 'd', workers: parseInt(process.env.PW_WORKERS || '1', 10) },
    { name: 'e', workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : 1 },
    { name: 'f', workers: single },
    { name: 'h', workers: ci ? 1 : undefined },
    {
      name: 'g',
      workers: process.env.CI
        ? 1
        : undefined,
    },
  ],
});
