import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { createMergeableStore, type MergeableStore } from 'tinybase/mergeable-store';
import { createWsSynchronizer } from 'tinybase/synchronizers/synchronizer-ws-client';
import WebSocket from 'ws';

import { readConfig } from '../src/config.ts';
import type { SignInMail } from '../src/mail.ts';
import { startServer } from '../src/server.ts';
import { CLOSE_ACCOUNT_DELETED, CLOSE_SHARE_ENDED } from '../src/sync.ts';

const dataDir = mkdtempSync(join(tmpdir(), 'life-flow-test-'));
const sent: SignInMail[] = [];
const mailer = { sendSignInLink: async (mail: SignInMail) => void sent.push(mail) };
/** Push notifications "sent" to Expo, and which tokens Expo should call unregistered. */
const pushes: { to: string; title: string; body: string; data: Record<string, string> }[] = [];
const goneTokens = new Set<string>();
const pushTransport = {
  send: async (messages: { to: string; title: string; body: string; data: Record<string, string> }[]) =>
    messages.map((m) => {
      pushes.push(m);
      return goneTokens.has(m.to)
        ? { status: 'error' as const, details: { error: 'DeviceNotRegistered' } }
        : { status: 'ok' as const, id: `ticket-${pushes.length}` };
    }),
  receipts: async () => ({}),
};
const config = readConfig({
  PUBLIC_URL: 'http://127.0.0.1',
  PORT: '0',
  DATA_DIR: dataDir,
  BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-123',
  MAIL_TRANSPORT: 'log',
  MAIL_FROM: 'MindAll <sign-in@example.com>',
  APPLE_TEAM_ID: 'ABCDE12345',
  ANDROID_CERT_SHA256: 'AA:BB',
});
let server: Awaited<ReturnType<typeof startServer>>;
let base = '';
const quiet = () => {};

async function start() {
  server = await startServer(config, { mailer, pushTransport, notifyDelayMs: 100, log: quiet });
  base = `http://127.0.0.1:${server.port}`;
}

before(start);
after(async () => {
  await server.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let visitor = 0;
async function signIn(email: string) {
  // Each sign-in from its own address, so the rate limit on sign-in emails doesn't trip.
  const ip = `203.0.113.${++visitor}`;
  const res = await fetch(`${base}/api/auth/sign-in/magic-link`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: config.publicUrl, 'x-forwarded-for': ip },
    body: JSON.stringify({ email }),
  });
  assert.equal(res.status, 200, await res.text());
  const mail = sent.at(-1)!;
  assert.equal(mail.to, email);
  const link = new URL(mail.link);
  assert.equal(link.pathname, '/auth/verify');
  const verify = await fetch(`${base}/api/auth/magic-link/verify?token=${link.searchParams.get('token')}`, {
    headers: { 'x-forwarded-for': ip },
  });
  assert.equal(verify.status, 200);
  const cookie = verify.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const session = await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie } })).json();
  assert.equal(session.user.email, email);
  return { cookie, userId: session.user.id as string, token: link.searchParams.get('token')! };
}

async function connect(store: MergeableStore, path: string, cookie?: string) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/${path}`, { headers: cookie ? { cookie } : {} });
  const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
  await new Promise((resolve, reject) => {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
  const synchronizer = await createWsSynchronizer(store, ws, 1);
  await synchronizer.startSync();
  return { ws, synchronizer, closed };
}

test('serves the app link files', async () => {
  const apple = await (await fetch(`${base}/.well-known/apple-app-site-association`)).json();
  assert.deepEqual(apple.applinks.details[0].appIDs, ['ABCDE12345.com.hackerswagger.lifeflow']);
  assert.equal(apple.applinks.details[0].components[0]['/'], '/auth/verify*');
  const android = await (await fetch(`${base}/.well-known/assetlinks.json`)).json();
  assert.equal(android[0].target.package_name, 'com.hackerswagger.lifeflow');
  assert.deepEqual(android[0].target.sha256_cert_fingerprints, ['AA:BB']);
});

test('a sign-in link works once', async () => {
  const { token } = await signIn('once@example.com');
  // The app asks for errors to come back as JSON from /api/sign-in-error.
  const again = await fetch(
    `${base}/api/auth/magic-link/verify?token=${token}&errorCallbackURL=${encodeURIComponent('/api/sign-in-error')}`,
    { redirect: 'manual' }
  );
  assert.equal(again.status, 302);
  const location = new URL(again.headers.get('location')!);
  assert.equal(location.pathname, '/api/sign-in-error');
  const error = await fetch(`${base}${location.pathname}${location.search}`);
  assert.equal(error.status, 400);
  assert.equal((await error.json()).code, 'INVALID_TOKEN');
});

async function askForEmail(email: string, ip: string) {
  const res = await fetch(`${base}/api/auth/sign-in/magic-link`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: config.publicUrl, 'x-forwarded-for': ip },
    body: JSON.stringify({ email }),
  });
  assert.equal(res.status, 200, await res.text());
  const mail = sent.at(-1)!;
  assert.equal(mail.to, email);
  return mail;
}

async function signInWithCode(email: string, otp: string, ip: string) {
  return fetch(`${base}/api/auth/sign-in/email-otp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: config.publicUrl, 'x-forwarded-for': ip },
    body: JSON.stringify({ email, otp }),
  });
}

test('the sign-in email’s code signs in too, once', async () => {
  const email = 'code@example.com';
  const ip = `203.0.113.${++visitor}`;
  const mail = await askForEmail(email, ip);
  assert.match(mail.code, /^\d{6}$/);

  const res = await signInWithCode(email, mail.code, ip);
  assert.equal(res.status, 200, await res.clone().text());
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const session = await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie } })).json();
  assert.equal(session.user.email, email);

  const again = await signInWithCode(email, mail.code, ip);
  assert.equal(again.status, 400);
  assert.equal((await again.json()).code, 'INVALID_OTP');
});

test('a code stops working after three wrong tries', async () => {
  const email = 'guess@example.com';
  const ip = `203.0.113.${++visitor}`;
  const mail = await askForEmail(email, ip);
  const wrong = mail.code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 3; i++) assert.equal((await signInWithCode(email, wrong, ip)).status, 400);
  // The same address is slowed down too, so the last try comes from another one.
  assert.equal((await signInWithCode(email, mail.code, ip)).status, 429);
  const right = await signInWithCode(email, mail.code, `203.0.113.${++visitor}`);
  assert.equal(right.status, 403);
  assert.equal((await right.json()).code, 'TOO_MANY_ATTEMPTS');
});

test('a code from one email doesn’t sign in another', async () => {
  const ip = `203.0.113.${++visitor}`;
  const mail = await askForEmail('owner@example.com', ip);
  const res = await signInWithCode('intruder@example.com', mail.code, ip);
  assert.equal(res.status, 400);
});

test('a code can’t be asked for on its own', async () => {
  const res = await fetch(`${base}/api/auth/email-otp/send-verification-otp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: config.publicUrl, 'x-forwarded-for': `203.0.113.${++visitor}` },
    body: JSON.stringify({ email: 'alone@example.com', type: 'sign-in' }),
  });
  assert.equal(res.status, 404);
});

test('a person’s devices sync through their own list, and nobody else can open it', async () => {
  const jim = await signIn('jim@example.com');
  const path = `sync/${jim.userId}/personal`;

  const phone = createMergeableStore();
  phone.setRow('tasks', 't1', { title: 'From the phone' });
  const web = createMergeableStore();
  web.setRow('tasks', 't2', { title: 'From the web' });
  const a = await connect(phone, path, jim.cookie);
  const b = await connect(web, path, jim.cookie);
  await wait(300);
  assert.deepEqual(Object.keys(phone.getTable('tasks')).sort(), ['t1', 't2']);
  assert.deepEqual(Object.keys(web.getTable('tasks')).sort(), ['t1', 't2']);

  web.setCell('tasks', 't1', 'title', 'Edited on the web');
  await wait(300);
  assert.equal(phone.getCell('tasks', 't1', 'title'), 'Edited on the web');

  // No session, someone else's session, or a malformed path: closed without any data.
  const other = await signIn('someone@example.com');
  for (const [p, cookie] of [
    [path, undefined],
    [path, other.cookie],
    [`sync/${jim.userId}/Personal!`, jim.cookie],
    [`sync/${jim.userId}`, jim.cookie],
  ] as const) {
    const stranger = createMergeableStore();
    const c = await connect(stranger, p, cookie).catch(() => null);
    if (c) assert.equal(await c.closed, 1008);
    assert.equal(Object.keys(stranger.getTable('tasks')).length, 0, `${p} with ${cookie ? 'a cookie' : 'no cookie'}`);
  }

  a.ws.close();
  b.ws.close();
  await wait(200);

  // Saved on the server: a new device gets the list after a restart.
  await server.close();
  await start();
  const laptop = createMergeableStore();
  const c = await connect(laptop, path, jim.cookie);
  await wait(300);
  assert.equal(laptop.getCell('tasks', 't1', 'title'), 'Edited on the web');
  assert.equal(laptop.getCell('tasks', 't2', 'title'), 'From the web');
  c.ws.close();
});

test('deleting an account disconnects its devices and removes its lists', async () => {
  const pat = await signIn('pat@example.com');
  const path = `sync/${pat.userId}/personal`;
  const phone = createMergeableStore();
  phone.setRow('tasks', 't1', { title: 'Mine' });
  const c = await connect(phone, path, pat.cookie);
  await wait(300);

  const res = await fetch(`${base}/api/auth/delete-user`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: config.publicUrl, cookie: pat.cookie },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200, await res.text());
  assert.equal(await c.closed, CLOSE_ACCOUNT_DELETED);

  const session = await (await fetch(`${base}/api/auth/get-session`, { headers: { cookie: pat.cookie } })).json();
  assert.equal(session, null);

  // Signing up again with the same email starts with an empty list.
  const again = await signIn('pat@example.com');
  const fresh = createMergeableStore();
  const d = await connect(fresh, `sync/${again.userId}/personal`, again.cookie);
  await wait(300);
  assert.equal(Object.keys(fresh.getTable('tasks')).length, 0);
  d.ws.close();
});

async function sharingCall(cookie: string, action = '', body?: object, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}/api/sharing${action ? `/${action}` : ''}`, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, ...(body ? { 'content-type': 'application/json', origin: config.publicUrl } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

test('two people link up by invite and share one list that only they can open', async () => {
  const ann = await signIn('ann@example.com');
  const ben = await signIn('ben@example.com');
  const cy = await signIn('cy@example.com');

  // Not signed in, or a change from another site: refused.
  assert.equal((await fetch(`${base}/api/sharing`)).status, 401);
  const crossSite = await sharingCall(ann.cookie, 'invite', { email: 'ben@example.com' }, { origin: 'https://evil.example' });
  assert.equal(crossSite.status, 403);

  assert.equal((await sharingCall(ann.cookie, 'invite', { email: 'ANN@example.com' })).body.code, 'SELF');
  assert.equal((await sharingCall(ann.cookie, 'invite', { email: 'not an email' })).body.code, 'INVALID_EMAIL');

  const sent = await sharingCall(ann.cookie, 'invite', { email: ' Ben@Example.com ' });
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.body.sent, { email: 'ben@example.com' });
  assert.equal(sent.body.partner, null);

  // Only the invited address sees it, and nobody else can accept it.
  assert.equal((await sharingCall(cy.cookie)).body.received.length, 0);
  const forBen = (await sharingCall(ben.cookie)).body;
  assert.equal(forBen.received.length, 1);
  assert.equal(forBen.received[0].from.email, 'ann@example.com');
  const inviteId = forBen.received[0].id;
  assert.equal((await sharingCall(cy.cookie, 'accept', { id: inviteId })).body.code, 'NO_INVITE');

  const accepted = await sharingCall(ben.cookie, 'accept', { id: inviteId });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.partner.email, 'ann@example.com');
  const listId = accepted.body.listId;
  assert.match(listId, /^[a-f0-9]{32}$/);
  const annNow = (await sharingCall(ann.cookie)).body;
  assert.equal(annNow.partner.email, 'ben@example.com');
  assert.equal(annNow.listId, listId);
  assert.equal(annNow.sent, null);

  // One person at a time.
  assert.equal((await sharingCall(ann.cookie, 'invite', { email: 'cy@example.com' })).body.code, 'ALREADY_SHARING');

  const path = `sync/shared/${listId}`;
  const annPhone = createMergeableStore();
  annPhone.setRow('tasks', 't1', { title: 'Take out the bins', assignee: ben.userId });
  const benPhone = createMergeableStore();
  const a = await connect(annPhone, path, ann.cookie);
  const b = await connect(benPhone, path, ben.cookie);
  await wait(300);
  assert.equal(benPhone.getCell('tasks', 't1', 'assignee'), ben.userId);
  benPhone.setRow('checks', 't1|2026-12-15', { taskId: 't1', day: '2026-12-15', state: 'done', by: ben.userId });
  await wait(300);
  assert.equal(annPhone.getCell('checks', 't1|2026-12-15', 'by'), ben.userId);

  // Anyone else, or no session: closed without any data.
  for (const cookie of [cy.cookie, undefined]) {
    const stranger = createMergeableStore();
    const c = await connect(stranger, path, cookie).catch(() => null);
    if (c) assert.equal(await c.closed, 1008);
    assert.equal(Object.keys(stranger.getTable('tasks')).length, 0);
  }

  // Stopping disconnects both and deletes the list.
  const stopped = await sharingCall(ben.cookie, 'stop', {});
  assert.equal(stopped.body.partner, null);
  assert.equal(await a.closed, CLOSE_SHARE_ENDED);
  assert.equal(await b.closed, CLOSE_SHARE_ENDED);
  assert.equal((await sharingCall(ann.cookie)).body.listId, null);
  const after = createMergeableStore();
  const c = await connect(after, path, ann.cookie).catch(() => null);
  if (c) assert.equal(await c.closed, 1008);
  assert.equal(Object.keys(after.getTable('tasks')).length, 0);
});

test('an invite can be taken back or turned down', async () => {
  const dee = await signIn('dee@example.com');
  const eve = await signIn('eve@example.com');
  await sharingCall(dee.cookie, 'invite', { email: 'eve@example.com' });
  await sharingCall(dee.cookie, 'cancel', {});
  assert.equal((await sharingCall(eve.cookie)).body.received.length, 0);

  await sharingCall(dee.cookie, 'invite', { email: 'eve@example.com' });
  const id = (await sharingCall(eve.cookie)).body.received[0].id;
  await sharingCall(eve.cookie, 'decline', { id });
  assert.equal((await sharingCall(eve.cookie)).body.received.length, 0);
  assert.equal((await sharingCall(dee.cookie)).body.sent, null);
});

test('deleting an account ends its sharing and deletes the shared list', async () => {
  const fay = await signIn('fay@example.com');
  const gus = await signIn('gus@example.com');
  await sharingCall(fay.cookie, 'invite', { email: 'gus@example.com' });
  const id = (await sharingCall(gus.cookie)).body.received[0].id;
  const { listId } = (await sharingCall(gus.cookie, 'accept', { id })).body;
  const gusPhone = createMergeableStore();
  const c = await connect(gusPhone, `sync/shared/${listId}`, gus.cookie);

  const res = await fetch(`${base}/api/auth/delete-user`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: config.publicUrl, cookie: fay.cookie },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200, await res.text());
  assert.equal(await c.closed, CLOSE_SHARE_ENDED);
  const left = (await sharingCall(gus.cookie)).body;
  assert.equal(left.partner, null);
  assert.equal(left.listId, null);
});

async function pushCall(cookie: string | undefined, action: string, body: object, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}/api/push/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const pushesTo = (token: string) => pushes.filter((p) => p.to === token);

test('a phone registers for push, and only with its own session', async () => {
  const hal = await signIn('hal@example.com');
  const token = 'ExponentPushToken[hal-phone-1]';
  assert.equal((await pushCall(undefined, 'register', { token, platform: 'ios' })).status, 401);
  assert.equal((await pushCall(hal.cookie, 'register', { token: 'not a token' })).status, 400);
  assert.equal((await pushCall(hal.cookie, 'register', { token }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await pushCall(hal.cookie, 'register', { token, platform: 'ios' })).status, 200);
  assert.deepEqual(server.push.tokensOf(hal.userId), [token]);
  assert.equal((await pushCall(hal.cookie, 'unregister', { token })).status, 200);
  assert.deepEqual(server.push.tokensOf(hal.userId), []);
});

test('an invite and tasks shared or given to someone notify their phones', async () => {
  const ivy = await signIn('ivy@example.com');
  const jon = await signIn('jon@example.com');
  const ivyToken = 'ExponentPushToken[ivy-phone]';
  const jonToken = 'ExpoPushToken[jon-phone]';
  await pushCall(ivy.cookie, 'register', { token: ivyToken, platform: 'android' });
  await pushCall(jon.cookie, 'register', { token: jonToken, platform: 'ios' });

  await sharingCall(ivy.cookie, 'invite', { email: 'jon@example.com' });
  assert.equal(pushesTo(jonToken).length, 1);
  assert.equal(pushesTo(jonToken)[0].data.kind, 'share-invite');
  assert.match(pushesTo(jonToken)[0].title, /^ivy wants to share tasks/);
  // Sending it again straight away doesn't notify twice.
  await sharingCall(ivy.cookie, 'invite', { email: 'jon@example.com' });
  assert.equal(pushesTo(jonToken).length, 1);

  const id = (await sharingCall(jon.cookie)).body.received[0].id;
  const { listId } = (await sharingCall(jon.cookie, 'accept', { id })).body;
  const ivyPhone = createMergeableStore();
  const a = await connect(ivyPhone, `sync/shared/${listId}`, ivy.cookie);

  // A task for Jon alone, one for both, and one Ivy keeps: Jon hears about the first two at once.
  ivyPhone.transaction(() => {
    ivyPhone.setRow('tasks', 'g1', { title: 'Mow the lawn', assignee: jon.userId });
    ivyPhone.setRow('tasks', 'g2', { title: 'Plan the trip' });
    ivyPhone.setRow('tasks', 'g3', { title: 'Call the bank', assignee: ivy.userId });
  });
  await wait(500);
  const jonGot = pushesTo(jonToken).slice(1);
  assert.equal(jonGot.length, 1);
  assert.equal(jonGot[0].title, 'ivy shared 2 tasks with you');
  assert.equal(jonGot[0].body, 'Mow the lawn, Plan the trip');
  assert.equal(jonGot[0].data.kind, 'shared-tasks');
  assert.equal(pushesTo(ivyToken).length, 0);

  // Editing a task that's already his, or giving him the shared one, says nothing new.
  ivyPhone.setCell('tasks', 'g1', 'title', 'Mow the back lawn');
  ivyPhone.setCell('tasks', 'g2', 'assignee', jon.userId);
  await wait(500);
  assert.equal(pushesTo(jonToken).length, 2);

  // Moving Ivy's own task over to him does.
  ivyPhone.setCell('tasks', 'g3', 'assignee', jon.userId);
  await wait(500);
  const moved = pushesTo(jonToken).at(-1)!;
  assert.equal(moved.title, 'ivy gave you a task');
  assert.equal(moved.body, 'Call the bank');
  assert.equal(moved.data.taskId, 'g3');

  // A device Expo calls unregistered is forgotten after the first try.
  goneTokens.add(jonToken);
  ivyPhone.setRow('tasks', 'g4', { title: 'Water plants', assignee: jon.userId });
  await wait(500);
  assert.deepEqual(server.push.tokensOf(jon.userId), []);
  a.ws.close();
});

test('deleting an account forgets its phones', async () => {
  const kim = await signIn('kim@example.com');
  await pushCall(kim.cookie, 'register', { token: 'ExponentPushToken[kim-phone]', platform: 'ios' });
  const res = await fetch(`${base}/api/auth/delete-user`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: config.publicUrl, cookie: kim.cookie },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(server.push.tokensOf(kim.userId), []);
});
