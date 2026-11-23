import base from '/workspace/plans/egov-eservice/app/e2e/playwright.config';
const out = process.env.PW_OUT || '/tmp/b14/out';
const cfg: any = { ...base, testDir: '/workspace/plans/egov-eservice/app/e2e/tests',
  reporter: [['list'], ['json', { outputFile: out + '/results.json' }]], outputDir: out + '/artifacts' };
cfg.projects = [{ name: 'chromium', use: { ...(base.projects as any)[0].use, launchOptions: { executablePath: '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell' } } }];
export default cfg;
