import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const binary = process.env.CHROME_BIN ?? (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const profile = await mkdtemp(join(tmpdir(), 'shopping-ledger-test-'));
const browser = spawn(binary, [
  '--headless', '--disable-background-networking', '--no-first-run', '--no-default-browser-check',
  '--allow-file-access-from-files', '--enable-unsafe-extension-debugging', '--remote-debugging-pipe', `--user-data-dir=${profile}`,
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const pending = new Map();
let sequence = 0;
let buffer = '';
let browserError;

browser.on('error', error => { browserError = error; });
browser.stdio[3].on('error', error => { browserError = error; });
browser.stdio[4].setEncoding('utf8').on('data', chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf('\0')) !== -1) {
    const message = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    const resolve = pending.get(message.id);
    if (resolve) resolve(message);
  }
});

async function command(method, params, sessionId) {
  if (browserError) throw browserError;
  const id = ++sequence;
  const controller = new AbortController();
  try {
    const response = new Promise(resolve => pending.set(id, resolve));
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    const answer = await Promise.race([
      response,
      delay(7000, null, { signal: controller.signal }).then(() => {
        throw browserError ?? new Error(`Chrome did not respond to ${method}`);
      }),
    ]);
    if (answer.error) throw new Error(answer.error.message);
    return answer.result;
  } finally {
    controller.abort();
    pending.delete(id);
  }
}

async function waitForDocument(sessionId, protocol) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const ready = await command('Runtime.evaluate', {
      expression: `location.protocol === ${JSON.stringify(protocol)} && document.readyState === "complete"`,
      returnByValue: true,
    }, sessionId).catch(error => {
      if (!/context was destroyed|Cannot find context/i.test(error.message)) throw error;
    });
    if (ready?.result?.value) return;
    await delay(50);
  }
  throw new Error(`Document at ${protocol} did not finish loading.`);
}

try {
  const url = new URL('./browser.html', import.meta.url).href;
  const { targetId } = await command('Target.createTarget', { url });
  const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
  await waitForDocument(sessionId, 'file:');
  const { result, exceptionDetails } = await command('Runtime.evaluate', {
    expression: `(async () => {
      for (let n = 0; n < 100 && !globalThis.browserTestResult; n++) {
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      return globalThis.browserTestResult;
    })()`,
    awaitPromise: true, returnByValue: true,
  }, sessionId);
  if (!result?.value?.ok) throw new Error(result?.value?.error ?? exceptionDetails?.text ?? 'Browser test did not finish.');
  const { id: extensionId } = await command('Extensions.loadUnpacked', {
    path: fileURLToPath(new URL('../', import.meta.url)),
  });
  const { targetId: popupId } = await command('Target.createTarget', {
    url: `chrome-extension://${extensionId}/src/popup/popup.html`,
  });
  const { sessionId: popupSession } = await command('Target.attachToTarget', { targetId: popupId, flatten: true });
  await waitForDocument(popupSession, 'chrome-extension:');
  const { result: popupResult } = await command('Runtime.evaluate', {
    expression: `(async () => {
      for (let n = 0; n < 100 && !document.querySelector('.big'); n++) {
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      if (!document.querySelector('.big')) return document.body.textContent;
      const key = 'aggregates:flipkart.com';
      const { [key]: agg } = await chrome.storage.local.get(key);
      const waitFor = async predicate => {
        for (let n = 0; n < 50 && !predicate(); n++) await new Promise(resolve => setTimeout(resolve, 30));
        return predicate();
      };
      await import(chrome.runtime.getURL('src/content/overlay.js'));
      agg.lifetime.netSpendPaise = 12345;
      await chrome.storage.local.set({ [key]: agg, overlayEnabled: { 'flipkart.com': true } });
      const updated = await waitFor(() => document.querySelector('.big').textContent === '₹123.45' &&
        document.getElementById('sl-overlay'));
      if (!updated) return 'Popup total or enabled badge did not update';
      await chrome.storage.local.set({ overlayEnabled: { 'flipkart.com': false } });
      return await waitFor(() => !document.getElementById('sl-overlay')) ? '₹123.45' : 'Badge did not hide';
    })()`,
    awaitPromise: true, returnByValue: true,
  }, popupSession);
  if (popupResult?.value !== '₹123.45') throw new Error(`MV3 popup did not reflect the cache: ${popupResult?.value}`);
  console.log('Chrome integration passed: native IndexedDB, scan recovery, MV3 startup, popup and badge synchronization.');
} finally {
  browser.kill();
  await new Promise(resolve => {
    if (browser.exitCode !== null || browser.signalCode !== null || browserError) resolve();
    else browser.once('exit', resolve);
  });
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
