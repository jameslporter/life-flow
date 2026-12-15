import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ACCOUNT_CHANNEL, onOtherTabAccountChange, tellOtherTabs } from '../../src/lib/accountChannel.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

// Node's BroadcastChannel delivers like a browser's: to every other channel object with
// the same name, in the same page too. Another tab is stood in for by its own object.
test('a tab that signs in tells other tabs, but not itself', async () => {
  let reloads = 0;
  const stop = onOtherTabAccountChange(() => reloads++);
  const otherTab = new BroadcastChannel(ACCOUNT_CHANNEL);
  const otherTabGot: unknown[] = [];
  otherTab.onmessage = (event) => otherTabGot.push(event.data);

  tellOtherTabs();
  await tick();
  // The signing-in tab reloading itself is what reopened the used sign-in link.
  assert.equal(reloads, 0);
  assert.deepEqual(otherTabGot, ['changed']);

  otherTab.close();
  stop();
});

test('a tab reloads when another tab signs in or out', async () => {
  let reloads = 0;
  const stop = onOtherTabAccountChange(() => reloads++);
  const otherTab = new BroadcastChannel(ACCOUNT_CHANNEL);
  otherTab.postMessage('changed');
  await tick();
  assert.equal(reloads, 1);

  stop();
  otherTab.postMessage('changed');
  await tick();
  assert.equal(reloads, 1, 'no longer listening once stopped');
  otherTab.close();
});
