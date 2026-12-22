// Real mode starts (the SDK's native bridge loads) and asks for a key first.
// No camera is used here and no key is sent anywhere: the test stops at the home screen.
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('real mode without a key shows the first-run key field, and no camera request', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'five-breaths-'));
  const args = ['.'];
  if (process.env.ELECTRON_NO_SANDBOX === '1') args.push('--no-sandbox');
  const app = await electron.launch({
    args,
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, SMARTSPECTRA_API_KEY: '', FIVE_BREATHS_USER_DATA: userData },
  });
  try {
    const page = await app.firstWindow();
    await expect(page.locator('#sim-banner')).toBeHidden();
    await expect(page.locator('#key-box')).toBeVisible();
    await page.click('#begin');
    await expect(page.locator('#home-note')).toContainText('API key first');
    await expect(page.locator('#screen-consent')).toBeHidden();
    await page.fill('#key-input', 'not-a-real-key');
    await page.click('#key-save');
    await expect(page.locator('#key-box')).toBeHidden();
    await expect(page.locator('#key-status')).toBeVisible();
    // the real consent screen tells the user what the SDK sends, before any camera request
    await page.click('#begin');
    await expect(page.locator('#screen-consent')).toBeVisible();
    await expect(page.locator('#consent-network')).toContainText('Anthropic');
    await expect(page.locator('#consent-network')).toContainText('(4.2, 7.1, 7.4)');
    await expect(page.locator('#consent-sim')).toBeHidden();
    await page.click('#consent-no');
    expect(await app.evaluate(() => (globalThis as any).__fiveBreathsPermissionLog.length)).toBe(0);
    const files = fs.readdirSync(userData);
    if (files.includes('smartspectra-key.bin')) {
      // stored encrypted, never as plain text
      expect(fs.readFileSync(path.join(userData, 'smartspectra-key.bin')).includes('not-a-real-key')).toBe(false);
    }
  } finally {
    await app.close();
  }
});
