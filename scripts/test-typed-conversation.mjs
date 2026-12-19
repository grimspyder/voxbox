// Run against the local app: node scripts/test-typed-conversation.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const url = process.env.APP_URL ?? 'http://localhost:3267';
const messages = [
  ['hello', 'How may I assist you?'],
  ['who are you?', 'I do try not to let it go to my head.'],
];

for (const scenario of ['denied', 'missing']) {
  const browser = await chromium.launch({
    channel: 'chromium', // Full Chromium supports permission overrides; headless shell does not.
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    // Make sure a real Chromium permission denial isn't masked by no hardware.
    args: scenario === 'denied' ? ['--use-fake-device-for-media-stream'] : [],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    if (scenario === 'denied') {
      const cdp = await context.newCDPSession(page);
      const { targetInfo } = await cdp.send('Target.getTargetInfo');
      await cdp.send('Browser.setPermission', {
        permission: { name: 'microphone' }, setting: 'denied',
        origin: new URL(url).origin, browserContextId: targetInfo.browserContextId,
      });
    }
    await page.addInitScript(({ missing }) => {
      window.micRequests = [];
      window.systemFault = false;
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const request = {};
        window.micRequests.push(request);
        try {
          // Inject no hardware at the media API boundary, independent of the host.
          if (missing) throw new DOMException('Requested device not found', 'NotFoundError');
          return await original(constraints);
        } catch (error) {
          request.error = error.name;
          throw error;
        }
      };
      new MutationObserver(() => {
        if (document.querySelector('.kitt-side')?.textContent.includes('SYSTEM FAULT')) window.systemFault = true;
      }).observe(document, { subtree: true, childList: true, characterData: true });
    }, { missing: scenario === 'missing' });
    await page.goto(url);
    if (scenario === 'denied') {
      assert.equal(await page.evaluate(async () => (await navigator.permissions.query({ name: 'microphone' })).state), 'denied');
    }
    await page.getByRole('button', { name: /TRY VOX NOW/ }).click();
    const input = page.getByRole('textbox', { name: 'Message Vox by text' });
    const alert = page.locator('.kitt-side').getByRole('alert');
    for (const [message, reply] of messages) {
      await input.fill(message);
      await page.getByRole('button', { name: 'SEND', exact: true }).click();
      // Fail promptly on the baseline fault instead of waiting only for a reply.
      const response = page.getByRole('region', { name: 'Conversation transcript' }).locator(':scope > div').filter({
        hasText: reply,
        has: page.getByRole('button', { name: 'Report this response', exact: true }),
      });
      await response.or(alert).first().waitFor();
      const observed = await page.evaluate(() => ({ calls: window.micRequests, fault: window.systemFault }));
      assert.deepEqual(observed, { calls: [], fault: false }, `${scenario} during ${message}: ${await alert.allTextContents()}`);
      assert.ok(await response.isVisible(), `${scenario}: missing readable reply to ${message}`);
      await page.getByRole('button', { name: /START VOICE/ }).waitFor({ state: 'visible' });
    }
    await page.getByRole('button', { name: /START VOICE/ }).click();
    const guidance = scenario === 'denied'
      ? /Microphone permission was blocked.*settings.*Retry/i
      : /No microphone found.*Connect.*Retry/i;
    const retry = alert.getByRole('button', { name: 'RETRY', exact: true });
    await retry.waitFor();
    assert.match(await alert.innerText(), guidance);
    await retry.click();
    await retry.waitFor();
    assert.match(await alert.innerText(), guidance);
    assert.match(await page.getByRole('region', { name: 'Conversation transcript' }).innerText(), /How may I assist you\?/);
    const rejection = scenario === 'denied' ? 'NotAllowedError' : 'NotFoundError';
    assert.deepEqual(await page.evaluate(() => window.micRequests), [{ error: rejection }, { error: rejection }]);
    assert.equal(await page.evaluate(() => window.systemFault), false);
    assert.deepEqual(pageErrors, []);
    console.log(`PASS Chromium ${browser.version()} ${scenario}: two readable replies, zero typed mic calls, voice start and retry → ${rejection}, no SYSTEM FAULT`);
  } finally {
    await browser.close();
  }
}
