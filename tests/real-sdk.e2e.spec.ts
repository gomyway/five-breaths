// The real app with the real SmartSpectra SDK and key, on frames that contain no person:
// Chromium's synthetic test-pattern camera (--test-camera). Expected: the SDK loads,
// authenticates and runs, reports no valid reading, and the breath count never moves.
// Skipped when SMARTSPECTRA_API_KEY is not set. Writes a run log (status codes and
// counts only) to test-results/real-sdk-run.log.
import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY = process.env.SMARTSPECTRA_API_KEY?.trim();

test('real SDK on a person-free camera: authenticates, no reading, count stays at 0', async () => {
  test.skip(!KEY, 'SMARTSPECTRA_API_KEY not set');
  test.setTimeout(180_000);
  const logPath = path.join(__dirname, '..', 'test-results', 'real-sdk-run.log');
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const lines: string[] = [];
  const note = (l: string) => { lines.push(`${new Date().toISOString()} ${l}`); };

  const args = ['.', '--test-camera'];
  if (process.env.ELECTRON_NO_SANDBOX === '1') args.push('--no-sandbox');
  const app = await electron.launch({
    args,
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, FIVE_BREATHS_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'five-breaths-')) },
  });
  try {
    const page = await app.firstWindow();
    page.on('console', (m) => { if (m.text().startsWith('[five-breaths]')) note(m.text()); });
    const perms = () => app.evaluate(() => (globalThis as any).__fiveBreathsPermissionLog.length as number);

    await expect(page.locator('#sim-banner')).toBeHidden();
    await expect(page.locator('#key-status')).toContainText('SMARTSPECTRA_API_KEY');
    await page.click('#begin');
    await expect(page.locator('#screen-consent')).toBeVisible();
    expect(await perms()).toBe(0);
    note('consent screen shown; camera permission requests so far: 0');
    await page.click('#consent-yes');
    await expect(page.locator('body')).toHaveAttribute('data-camera', 'on');
    note(`camera on after consent; permission requests: ${await perms()}`);

    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(5_000);
      note(`t+${(i + 1) * 5}s screen=${await page.locator('body').getAttribute('data-screen')} count=${await page.locator('body').getAttribute('data-count')} status="${await page.locator('#status').textContent()}" pulse=${await page.locator('#pulse').textContent()} rate=${await page.locator('#rate').textContent()}`);
    }
    const text = lines.join('\n');
    expect(text).toContain('processingStatus 3'); // kRunning: loaded and authenticated
    expect(text).not.toMatch(/error 2 /); // kAuthenticationFailed
    await expect(page.locator('#screen-hold')).toBeVisible();
    expect(await page.locator('body').getAttribute('data-count')).toBe('0');
    expect(await page.locator('body').getAttribute('data-signal')).not.toBe('ok');

    await page.click('#stop');
    await expect(page.locator('body')).toHaveAttribute('data-camera', 'off');
    note('stopped; camera off');
  } finally {
    fs.writeFileSync(logPath, lines.join('\n') + '\n');
    await app.close();
  }
});
