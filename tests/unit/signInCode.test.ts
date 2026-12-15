import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type CodeClient, cleanCode, isWholeCode, signInWithCode } from '../../src/lib/signInCode.ts';

const jim = { id: 'user-1', email: 'jim@example.com' };

function client(reply: Awaited<ReturnType<CodeClient['signIn']['emailOtp']>>) {
  const calls: { email: string; otp: string }[] = [];
  const fake: CodeClient = {
    signIn: {
      emailOtp: async (args) => {
        calls.push(args);
        return reply;
      },
    },
  };
  return { fake, calls };
}

test('a pasted code keeps only its digits', () => {
  assert.equal(cleanCode(' 482 913 '), '482913');
  assert.equal(cleanCode('482-913'), '482913');
  assert.equal(cleanCode('4829131'), '482913');
  assert.equal(isWholeCode('48291'), false);
  assert.equal(isWholeCode('482 913'), true);
});

test('a right code signs in', async () => {
  const { fake, calls } = client({ data: { token: 't', user: jim }, error: null });
  assert.deepEqual(await signInWithCode(fake, ' jim@example.com ', '482 913'), { user: jim });
  assert.deepEqual(calls, [{ email: 'jim@example.com', otp: '482913' }]);
});

test('a wrong code passes on why', async () => {
  const error = { code: 'INVALID_OTP', status: 400 };
  const { fake } = client({ data: null, error });
  assert.deepEqual(await signInWithCode(fake, 'jim@example.com', '000000'), { error });
});
