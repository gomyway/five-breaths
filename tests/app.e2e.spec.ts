// End-to-end test of the whole app in mock mode (SIMULATED SIGNAL).
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let app: ElectronApplication;
let page: Page;

const permissionLog = () => app.evaluate(() => (globalThis as any).__fiveBreathsPermissionLog as Array<{ granted: boolean; consent: boolean }>);
const body = (attr: string) => page.locator('body').getAttribute(`data-${attr}`);

test.beforeEach(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'five-breaths-'));
  const args = ['.', '--mock'];
  if (process.env.ELECTRON_NO_SANDBOX === '1') args.push('--no-sandbox');
  app = await electron.launch({
    args,
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, FIVE_BREATHS_MOCK_RATE: '30', FIVE_BREATHS_MOCK_WARMUP: '2', FIVE_BREATHS_USER_DATA: userData, SMARTSPECTRA_API_KEY: '' },
  });
  page = await app.firstWindow();
  await expect(page.locator('#screen-home')).toBeVisible();
});

test.afterEach(async () => {
  await app?.close();
});

test('mock mode always says SIMULATED SIGNAL', async () => {
  await expect(page.locator('#sim-banner')).toBeVisible();
  await expect(page.locator('#sim-banner')).toContainText('SIMULATED SIGNAL');
  await page.click('#begin');
  await expect(page.locator('#sim-banner')).toBeVisible();
  await page.click('#consent-yes');
  await expect(page.locator('#screen-hold')).toBeVisible();
  await expect(page.locator('#sim-banner')).toBeVisible();
  expect(await page.title()).toContain('Five Breaths');
});

test('no camera request before consent, and declining leaves it off', async () => {
  expect(await permissionLog()).toHaveLength(0);
  await page.click('#begin');
  await expect(page.locator('#screen-consent')).toBeVisible();
  await page.waitForTimeout(500);
  expect(await permissionLog()).toHaveLength(0);
  expect(await body('camera')).toBe('off');

  // the consent screen says what Presage's SDK sends, with its sources
  const consent = page.locator('#consent-network');
  await expect(consent).toContainText('Anthropic');
  await expect(consent).toContainText('Neither this app nor you can turn this off (4.2, 7.1, 7.4)');
  await expect(consent).toContainText('60 days');
  await expect(consent).toContainText('do not say whether');
  await expect(page.locator('#consent-sim')).toBeVisible();

  await page.click('#consent-no');
  await expect(page.locator('#screen-home')).toBeVisible();
  await expect(page.locator('#home-note')).toContainText('camera was not used');
  await page.waitForTimeout(500);
  expect(await permissionLog()).toHaveLength(0);
  expect(await body('camera')).toBe('off');
});

test('a full hold: counts breaths, waits on lost signal, switches sides, ends with the camera off', async () => {
  await page.click('#breaths button[data-value="3"]');
  await page.click('#sides button[data-value="2"]');
  await page.click('#begin');
  expect(await permissionLog()).toHaveLength(0);
  await page.click('#consent-yes');

  await expect(page.locator('body')).toHaveAttribute('data-camera', 'on');
  const log = await permissionLog();
  expect(log.length).toBeGreaterThan(0);
  expect(log.every((e) => e.consent)).toBe(true);
  await expect(page.locator('#side')).toHaveText('side 1 of 2');

  // settles, then counts
  await expect(page.locator('body')).toHaveAttribute('data-count', '1', { timeout: 20_000 });

  // lost signal: the count waits and says why
  await page.evaluate(() => (window as any).fiveBreathsMock.force(1));
  await expect(page.locator('#status')).toContainText('No face found', { timeout: 3_000 });
  await expect(page.locator('body')).toHaveAttribute('data-signal', 'waiting');
  const held = await body('count');
  await page.waitForTimeout(4_000);
  expect(await body('count')).toBe(held);

  await page.keyboard.press('d'); // too dark, via the mock keyboard shortcut
  await expect(page.locator('#status')).toContainText('Too dark');
  await page.keyboard.press('0');
  // signal back: skips ~3 s before counting again
  await expect(page.locator('body')).toHaveAttribute('data-gate', 'resuming', { timeout: 5_000 });
  await expect(page.locator('body')).toHaveAttribute('data-signal', 'ok', { timeout: 10_000 });

  // side 2 starts after side 1's last breath
  await expect(page.locator('#side')).toHaveText('side 2 of 2', { timeout: 20_000 });
  await expect(page.locator('#screen-done')).toBeVisible({ timeout: 40_000 });
  await expect(page.locator('#done-title')).toHaveText('3 breaths each side. Done.');
  await expect(page.locator('body')).toHaveAttribute('data-camera', 'off');
});

test('a shoulder-turn spike and a dropout pause the count and say why', async () => {
  await page.click('#breaths button[data-value="10"]');
  await page.click('#sides button[data-value="1"]');
  await page.click('#begin');
  await page.click('#consent-yes');
  await expect(page.locator('body')).toHaveAttribute('data-count', '1', { timeout: 20_000 });

  await page.keyboard.press('s'); // simulated shoulder turn
  await expect(page.locator('#status')).toContainText('Big movement', { timeout: 3_000 });
  const held = await body('count');
  await expect(page.locator('body')).toHaveAttribute('data-gate', 'resuming', { timeout: 5_000 });
  expect(await body('count')).toBe(held);
  await expect(page.locator('body')).toHaveAttribute('data-gate', 'counting', { timeout: 6_000 });

  await page.keyboard.press('g'); // simulated 2 s dropout
  await expect(page.locator('#status')).toContainText('No breathing reading', { timeout: 3_000 });
  const held2 = await body('count');
  await expect(page.locator('body')).toHaveAttribute('data-gate', 'resuming', { timeout: 5_000 });
  expect(await body('count')).toBe(held2);
  await expect(page.locator('body')).toHaveAttribute('data-gate', 'counting', { timeout: 6_000 });
  await page.click('#stop');
  await expect(page.locator('body')).toHaveAttribute('data-camera', 'off');
});

test('stop ends the stream', async () => {
  await page.click('#begin');
  await page.click('#consent-yes');
  await expect(page.locator('body')).toHaveAttribute('data-camera', 'on');
  const live = await page.evaluate(() => {
    const s = (document.getElementById('preview') as HTMLVideoElement).srcObject as MediaStream;
    return s.getVideoTracks().map((t) => t.readyState);
  });
  expect(live).toEqual(['live']);
  await page.click('#stop');
  await expect(page.locator('#screen-done')).toBeVisible();
  await expect(page.locator('#done-title')).toHaveText('Stopped.');
  await expect(page.locator('body')).toHaveAttribute('data-camera', 'off');
  expect(await page.evaluate(() => (document.getElementById('preview') as HTMLVideoElement).srcObject)).toBeNull();
  expect(await page.evaluate(() => (window as any).fiveBreathsMock)).toBeUndefined();
});

test('a used-up allowance (SDK error 4, simulated) gives a clear message and turns the camera off', async () => {
  await page.click('#begin');
  await page.click('#consent-yes');
  await expect(page.locator('body')).toHaveAttribute('data-camera', 'on');
  await page.evaluate(() => (window as any).fiveBreathsMock.fail(4, 'credits exhausted'));
  await expect(page.locator('#screen-done')).toBeVisible();
  await expect(page.locator('#done-note')).toContainText('allowance is used up');
  await expect(page.locator('body')).toHaveAttribute('data-camera', 'off');
});

test('an SDK stop after a "retryable" error (14, low frame rate, simulated) ends the session with a clear message', async () => {
  await page.click('#begin');
  await page.click('#consent-yes');
  await expect(page.locator('body')).toHaveAttribute('data-camera', 'on');
  await page.evaluate(() => { const m = (window as any).fiveBreathsMock; m.fail(14, 'frame rate too low', true); m.status(5); });
  await expect(page.locator('#screen-done')).toBeVisible();
  await expect(page.locator('#done-note')).toContainText('frame rate stayed too low');
  await expect(page.locator('body')).toHaveAttribute('data-camera', 'off');
});
