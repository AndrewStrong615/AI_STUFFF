import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

// Cloud sandboxes ship a preinstalled Chromium; elsewhere Playwright's own download is used.
const sandboxChromium = '/opt/pw-browsers/chromium';
const launchOptions = existsSync(sandboxChromium) && !process.env.PW_OWN_BROWSER
  ? { executablePath: sandboxChromium }
  : {};

export default defineConfig({
  testDir: 'test/e2e',
  timeout: 30000,
  use: { trace: 'off', baseURL: 'http://127.0.0.1:18090', launchOptions },
  webServer: {
    command: 'npm run build -w web && node_modules/.bin/tsx test/e2e/server.ts',
    url: 'http://127.0.0.1:18090/healthz',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
