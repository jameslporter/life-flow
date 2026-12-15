import type { LinkResult, LinkUser } from './verifyLink';

/** How many digits the code in the sign-in email has. */
export const CODE_LENGTH = 6;

/** The part of Better Auth's client that signs in with an emailed code. */
export type CodeClient = {
  signIn: {
    emailOtp: (args: { email: string; otp: string }) => Promise<{
      data: unknown;
      error: { code?: string; message?: string; status?: number } | null;
    }>;
  };
};

/** The digits of a typed or pasted code, so "482 913" and "482-913" both work. */
export function cleanCode(input: string): string {
  return input.replace(/\D/g, '').slice(0, CODE_LENGTH);
}

export const isWholeCode = (input: string) => cleanCode(input).length === CODE_LENGTH;

/**
 * Signs in with the code from the sign-in email. It's for when the email's link opens in
 * a browser instead of the app: the app asks for the code and signs in here.
 */
export async function signInWithCode(client: CodeClient, email: string, code: string): Promise<LinkResult> {
  const { data, error } = await client.signIn.emailOtp({ email: email.trim(), otp: cleanCode(code) });
  const user = (data as { user?: Partial<LinkUser> } | null | undefined)?.user;
  if (!error && user?.id && user.email) return { user: { id: user.id, email: user.email } };
  return { error: error ?? {} };
}
