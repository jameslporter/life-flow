import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';

import { readConfig } from '../src/config.ts';
import { createMailer } from '../src/mail.ts';

// A stand-in for Resend's API that records what it was sent.
type Received = { path: string; auth: string | undefined; body: Record<string, unknown> };
const received: Received[] = [];
let reply: { status: number; body: unknown } = { status: 200, body: { id: 'email_1' } };
const fake = createServer(async (req: IncomingMessage, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  received.push({ path: req.url ?? '', auth: req.headers.authorization, body: JSON.parse(raw) });
  res.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(reply.body));
});
let baseUrl = '';
before(async () => {
  await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
});
after(() => fake.close());

const env = {
  PUBLIC_URL: 'https://life-flow.example.com',
  BETTER_AUTH_SECRET: 'a'.repeat(32),
  MAIL_FROM: 'MindAll <sign-in@mail.example.com>',
};
const mail = { to: 'jim@example.com', link: 'https://life-flow.example.com/auth/verify?token=abc', code: '482913', minutes: 10 };

test('Resend is the default and needs an API key', () => {
  assert.throws(() => readConfig({ ...env }), /RESEND_API_KEY is not set/);
  assert.throws(() => readConfig({ ...env, RESEND_API_KEY: 'nope' }), /should start with re_/);
  const config = readConfig({ ...env, RESEND_API_KEY: 're_test_123' });
  assert.equal(config.mail.transport, 'resend');
});

test('sign-in emails go to Resend with the link and the code', async () => {
  const config = readConfig({ ...env, RESEND_API_KEY: 're_test_123', RESEND_BASE_URL: baseUrl });
  await createMailer(config.mail, () => {}).sendSignInLink(mail);
  const sent = received.at(-1)!;
  assert.equal(sent.path, '/emails');
  assert.equal(sent.auth, 'Bearer re_test_123');
  assert.equal(sent.body.from, 'MindAll <sign-in@mail.example.com>');
  assert.equal(sent.body.to, 'jim@example.com');
  assert.equal(sent.body.subject, 'Your MindAll sign-in link');
  assert.match(String(sent.body.text), /token=abc/);
  assert.match(String(sent.body.html), /token=abc/);
  assert.match(String(sent.body.text), /482913/);
  assert.match(String(sent.body.html), /482913/);
});

test('a refused email throws and logs the reason, not the link', async () => {
  reply = { status: 403, body: { name: 'validation_error', message: 'The mail.example.com domain is not verified.' } };
  const lines: string[] = [];
  const config = readConfig({ ...env, RESEND_API_KEY: 're_test_123', RESEND_BASE_URL: baseUrl });
  await assert.rejects(createMailer(config.mail, (l) => lines.push(l)).sendSignInLink(mail), /could not be sent/);
  assert.match(lines.join('\n'), /domain is not verified/);
  assert.doesNotMatch(lines.join('\n'), /token=abc/);
  assert.doesNotMatch(lines.join('\n'), /482913/);
});
