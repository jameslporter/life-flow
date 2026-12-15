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
import { CLOSE_ACCOUNT_DELETED } from '../src/sync.ts';

const dataDir = mkdtempSync(join(tmpdir(), 'life-flow-test-'));
const sent: SignInMail[] = [];
const mailer = { sendSignInLink: async (mail: SignInMail) => void sent.push(mail) };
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
  server = await startServer(config, { mailer, log: quiet });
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
