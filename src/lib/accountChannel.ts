/**
 * Web: lets open tabs tell each other that someone signed in or out, so they reload and
 * open the same copy of the tasks.
 *
 * A BroadcastChannel message reaches every other channel object with the same name, in
 * this tab too. So the page keeps one object and both listens and posts on it: a channel
 * never receives its own messages, which keeps a tab from reloading itself. (A tab that
 * reloaded itself in the middle of signing in reopened the sign-in link, which was used
 * by then, and showed "expired or already used".)
 */
export const ACCOUNT_CHANNEL = 'life-flow/account';

let channel: BroadcastChannel | null = null;
const listeners = new Set<() => void>();

function shared(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(ACCOUNT_CHANNEL);
    channel.onmessage = () => listeners.forEach((listener) => listener());
  }
  return channel;
}

/** Runs `onChange` when another tab signs in or out. Returns a function that stops listening. */
export function onOtherTabAccountChange(onChange: () => void): () => void {
  if (!shared()) return () => {};
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0 && channel) {
      channel.close();
      channel = null;
    }
  };
}

/** Tells the other open tabs (not this one) that someone signed in or out. */
export function tellOtherTabs() {
  shared()?.postMessage('changed');
}
