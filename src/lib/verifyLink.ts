/** The parts of Better Auth's client that checking a sign-in link uses. */
export type LinkClient = {
  magicLink: {
    verify: (args: { query: { token: string; errorCallbackURL: string } }) => Promise<{
      data: unknown;
      error: { code?: string; message?: string; status?: number } | null;
    }>;
  };
  getSession: () => Promise<{ data: unknown; error: unknown }>;
};

export type LinkUser = { id: string; email: string };
export type LinkResult = { user: LinkUser } | { error: { code?: string; message?: string; status?: number } };

function userOf(value: unknown): LinkUser | null {
  const user = (value as { user?: Partial<LinkUser> } | null | undefined)?.user;
  return user?.id && user.email ? { id: user.id, email: user.email } : null;
}

/**
 * Signs in with the token from an emailed link.
 *
 * A link works once. If it's opened again after it already signed this device in (the
 * link tapped twice, the page reloaded, or the email opened again within the session),
 * the server says the token is invalid. This device still holds the session the first
 * open made, though, so that counts as signed in rather than as a failed link.
 */
export async function verifySignInLink(client: LinkClient, token: string): Promise<LinkResult> {
  const { data, error } = await client.magicLink.verify({
    // A failed link reports why as JSON from the server instead of redirecting to a page.
    query: { token, errorCallbackURL: '/api/sign-in-error' },
  });
  const user = userOf(data);
  if (user && !error) return { user };
  if (error?.code === 'INVALID_TOKEN') {
    const session = await client.getSession().catch(() => null);
    const signedIn = userOf(session?.data);
    if (signedIn) return { user: signedIn };
  }
  return { error: error ?? {} };
}
