import { defineConfig } from '@playwright/test';
// 줄 끝의 "걸림"이 붙은 줄만 걸려야 한다.
const many = 3;
export default defineConfig({
  workers: 4, // 걸림
  projects: [
    { name: 'a', workers: '50%' }, // 걸림
    { name: 'b', 'workers': undefined }, // 걸림
    { name: 'c', workers: process.env.CI ? 2 : 1 }, // 걸림
    { name: 'd', workers: process.env.CI ? undefined : 1 }, // 걸림
    { name: 'e', workers: process.env.PW_WORKERS }, // 걸림
    { name: 'f', workers: Number(process.env.PW_WORKERS ?? 2) }, // 걸림
    { name: 'g', workers: process.env.PW_WORKERS || '50%' }, // 걸림
    { name: 'h', workers: many }, // 걸림
    { name: 'i', workers: Math.max(1, 2) }, // 걸림
    {
      name: 'j',
      workers: // 걸림
        process.env.CI
          ? 4
          : 1,
    },
  ],
});
