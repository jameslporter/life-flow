import type { DatabaseSync } from 'node:sqlite';

/**
 * Push notifications through Expo's push service (docs.expo.dev/push-notifications).
 *
 * Each phone that signs in sends the server its Expo push token (POST /api/push/register),
 * which is kept here against the account. To notify someone, the server sends one message to
 * each of their devices' tokens through Expo, which passes it on to Apple (APNs) or Google
 * (FCM). Expo holds the Apple and Firebase credentials for the app (set up in EAS), so the
 * server needs none of its own.
 *
 * What a notification says is decided in notifications.ts; this file only stores tokens and
 * delivers messages. The table lives in auth.db and is made on start.
 */

const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';

/** An Expo push token, e.g. ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]. */
const TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{1,200}\]$/;
export const isPushToken = (token: string) => TOKEN.test(token);

/** Expo takes at most 100 messages per request. */
const BATCH = 100;
/** Expo asks for receipts to be checked about 15 minutes after sending. */
const RECEIPT_DELAY_MS = 15 * 60 * 1000;

/** What a notification shows, and what the app gets when it's tapped. */
export type PushMessage = {
  title: string;
  body: string;
  /** Read by the app when the notification is tapped. Always carries the notification's kind. */
  data: { kind: string } & Record<string, string>;
  /** The Android notification channel the app makes for this kind (src/lib/push.ts). */
  channelId?: string;
};

type ExpoMessage = PushMessage & { to: string; sound?: 'default'; priority?: 'default' | 'normal' | 'high' };
type Ticket = { status: 'ok'; id: string } | { status: 'error'; message?: string; details?: { error?: string } };

/** Sends messages to Expo and answers with a ticket for each, in order. Swapped out in tests. */
export type PushTransport = {
  send: (messages: ExpoMessage[]) => Promise<Ticket[]>;
  receipts: (ids: string[]) => Promise<Record<string, Ticket>>;
};

export function expoTransport(accessToken?: string): PushTransport {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'accept-encoding': 'gzip, deflate',
    'content-type': 'application/json',
  };
  // Only needed if "enhanced push security" is turned on for the project on expo.dev.
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;

  async function post(url: string, body: unknown) {
    // Retries a busy or unreachable Expo a couple of times, waiting longer each time.
    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
      } catch (e) {
        if (attempt >= 2) throw e;
      }
      if (res && res.status !== 429 && res.status < 500) {
        const json = (await res.json().catch(() => null)) as { data?: unknown; errors?: { message?: string }[] } | null;
        if (!res.ok) throw new Error(`Expo push ${res.status}: ${json?.errors?.[0]?.message ?? 'request refused'}`);
        return json?.data;
      }
      if (attempt >= 2) throw new Error(`Expo push ${res?.status ?? 'unreachable'}`);
      await new Promise((r) => setTimeout(r, 1000 * 4 ** attempt));
    }
  }

  return {
    send: async (messages) => ((await post(EXPO_SEND_URL, messages)) as Ticket[]) ?? [],
    receipts: async (ids) => ((await post(EXPO_RECEIPTS_URL, { ids })) as Record<string, Ticket>) ?? {},
  };
}

export function createPush(
  db: DatabaseSync,
  { transport, log = console.log, now = Date.now }: { transport: PushTransport; log?: (line: string) => void; now?: () => number }
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_token (
      token TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      platform TEXT NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS push_token_user ON push_token (userId);
  `);

  const timers = new Set<ReturnType<typeof setTimeout>>();

  /** Keeps a device's token for the signed-in person. A token belongs to one account at a time. */
  function register(userId: string, token: string, platform: string) {
    db.prepare('INSERT OR REPLACE INTO push_token (token, userId, platform, updatedAt) VALUES (?, ?, ?, ?)').run(
      token,
      userId,
      platform === 'ios' || platform === 'android' ? platform : 'other',
      now()
    );
  }

  /** Forgets a device's token, e.g. when it signs out. Only its own account can remove it. */
  function unregister(userId: string, token: string) {
    db.prepare('DELETE FROM push_token WHERE token = ? AND userId = ?').run(token, userId);
  }

  const forget = (token: string) => db.prepare('DELETE FROM push_token WHERE token = ?').run(token);

  /** After an account is deleted: its devices get nothing more. */
  function removeUser(userId: string) {
    db.prepare('DELETE FROM push_token WHERE userId = ?').run(userId);
  }

  const tokensOf = (userId: string) =>
    (db.prepare('SELECT token FROM push_token WHERE userId = ?').all(userId) as { token: string }[]).map((r) => r.token);

  /** Handles Expo's answer for one token: a device that can't get pushes anymore is forgotten. */
  function check(token: string, ticket: Ticket | undefined) {
    if (ticket?.status !== 'error') return;
    if (ticket.details?.error === 'DeviceNotRegistered') {
      forget(token);
      log('[push] Forgot a device that no longer takes notifications');
    } else {
      log(`[push] Expo couldn't deliver a notification: ${ticket.details?.error ?? ticket.message ?? 'unknown error'}`);
    }
  }

  /** Later, asks Expo whether Apple and Google took the notifications, and acts on any errors. */
  function checkReceipts(sent: { token: string; id: string }[]) {
    if (sent.length === 0) return;
    const timer = setTimeout(async () => {
      timers.delete(timer);
      try {
        const receipts = await transport.receipts(sent.map((s) => s.id));
        for (const { token, id } of sent) check(token, receipts[id]);
      } catch (e) {
        log(`[push] Checking receipts failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }, RECEIPT_DELAY_MS);
    timer.unref?.();
    timers.add(timer);
  }

  /**
   * Sends a notification to every device the person is signed in on. Never throws: a
   * notification that can't be sent is logged, and whatever caused it carries on.
   */
  async function notify(userId: string, message: PushMessage): Promise<number> {
    const tokens = tokensOf(userId);
    let delivered = 0;
    for (let i = 0; i < tokens.length; i += BATCH) {
      const batch = tokens.slice(i, i + BATCH);
      try {
        const tickets = await transport.send(
          batch.map((to) => ({ ...message, to, sound: 'default' as const, priority: 'high' as const }))
        );
        const sent: { token: string; id: string }[] = [];
        batch.forEach((token, j) => {
          const ticket = tickets[j];
          check(token, ticket);
          if (ticket?.status === 'ok') {
            delivered++;
            sent.push({ token, id: ticket.id });
          }
        });
        checkReceipts(sent);
      } catch (e) {
        log(`[push] Sending failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return delivered;
  }

  function close() {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  }

  return { register, unregister, removeUser, notify, tokensOf, close };
}

export type Push = ReturnType<typeof createPush>;
