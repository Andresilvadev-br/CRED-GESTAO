import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = process.env.E2E_DIR ?? join(tmpdir(), 'cred-e2e-' + Date.now()); process.env.E2E_DIR = dir;
export default defineConfig({
  testDir: '.', timeout: 90_000, workers: 1, retries: process.env.CI ? 1 : 0, reporter: 'list', expect: { timeout: 10_000 },
  use: { baseURL: 'http://127.0.0.1:8799', locale: 'pt-BR', timezoneId: 'America/Recife', viewport: { width: 1360, height: 860 }, trace: 'retain-on-failure', launchOptions: process.env.CHROME ? { executablePath: process.env.CHROME } : {} },
  webServer: { command: `cd ../apps/api && npx wrangler d1 migrations apply cred-gestao --local --persist-to ${dir} && npx wrangler dev --port 8799 --ip 127.0.0.1 --persist-to ${dir} --log-level error`, url: 'http://127.0.0.1:8799/api/health', timeout: 90_000, env: { CI: '1', WRANGLER_SEND_METRICS: 'false' } },
});
