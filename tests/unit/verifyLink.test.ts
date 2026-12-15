import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type LinkClient, verifySignInLink } from '../../src/lib/verifyLink.ts';

const jim = { id: 'user-1', email: 'jim@example.com' };

function client({ verify, session }: { verify: Awaited<ReturnType<LinkClient['magicLink']['verify']>>; session?: unknown }) {
  const calls = { verify: 0, getSession: 0 };
  const fake: LinkClient = {
    magicLink: {
      verify: async () => {
        calls.verify++;
        return verify;
      },
    },
    getSession: async () => {
      calls.getSession++;
      return { data: session ?? null, error: null };
    },
  };
  return { fake, calls };
}

const used = { data: null, error: { code: 'INVALID_TOKEN', status: 400 } };

test('a good link signs in', async () => {
  const { fake, calls } = client({ verify: { data: { token: 't', user: jim }, error: null } });
  assert.deepEqual(await verifySignInLink(fake, 'token'), { user: jim });
  assert.equal(calls.getSession, 0);
});

test('a link opened again after it signed this device in still counts as signed in', async () => {
  // The first open used the token and left a session on the device; the second open is told
  // the token is invalid. This is what showed "expired or already used" after a good sign-in.
  const { fake } = client({ verify: used, session: { session: { id: 's' }, user: jim } });
  assert.deepEqual(await verifySignInLink(fake, 'token'), { user: jim });
});

test('a used or expired link with no session here fails', async () => {
  const { fake } = client({ verify: used });
  assert.deepEqual(await verifySignInLink(fake, 'token'), { error: used.error });
});

test('other failures stay failures, even with a session', async () => {
  const tooMany = { data: null, error: { status: 429 } };
  const { fake, calls } = client({ verify: tooMany, session: { user: jim } });
  assert.deepEqual(await verifySignInLink(fake, 'token'), { error: tooMany.error });
  assert.equal(calls.getSession, 0);
});
