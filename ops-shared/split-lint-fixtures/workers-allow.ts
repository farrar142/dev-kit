import { defineConfig } from '@playwright/test';
export default defineConfig({
  // allow-split: 대표 승인한 야간 벤치
  workers: process.env.BENCH_WORKERS,
  projects: [{ name: 'a', workers: 4 }], // allow-split: 대표 승인
});
