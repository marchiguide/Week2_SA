import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config · ชุดทดสอบกลาง 51 TC จาก egov-brief/TEST-PLAN.md
 *
 * - BASE_URL  : ที่อยู่เว็บ (ค่าเริ่มต้น http://localhost:3000) · เว็บต้องรันด้วย TEST_MODE=1
 * - DB_PATH   : ไฟล์ฐานข้อมูลของเว็บ (ใช้เฉพาะ TC-NFR-04 inspection)
 * - NO_TEST_MODE_URL : (ไม่บังคับ) ที่อยู่ของเว็บอีกตัวที่ไม่ตั้ง TEST_MODE สำหรับ TC-NFR-03 ข้อ "ปิด hook"
 *
 * ทุก TC ใช้ฐานข้อมูล + นาฬิกาเดียวกันของเซิร์ฟเวอร์ จึงต้องรันทีละตัว (workers = 1, ไม่ parallel)
 * ทุก TC เริ่มด้วย POST /api/test/reset แล้วล็อกอินใหม่ (helpers/api.ts)
 */
const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 180_000,
  expect: { timeout: 7_000 },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
  outputDir: 'test-results/artifacts',
  use: {
    baseURL: BASE_URL,
    testIdAttribute: 'data-testid',
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    acceptDownloads: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
});
