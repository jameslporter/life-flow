import { Resend } from 'resend';

import type { MailConfig } from './config.ts';

export type SignInMail = { to: string; link: string; code: string; minutes: number };
export type Mailer = { sendSignInLink: (mail: SignInMail) => Promise<void> };

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function signInMessage({ link, code, minutes }: SignInMail) {
  const subject = 'Your MindAll sign-in link';
  const text = [
    'Tap this link to sign in to MindAll:',
    '',
    link,
    '',
    `Or type this code in the app: ${code}`,
    '',
    `They work once, for the next ${minutes} minutes. Open the link on the phone or computer you want to sign in on.`,
    '',
    'If you didn’t ask to sign in, you can ignore this email.',
  ].join('\n');
  const html = `<!doctype html>
<html><body style="font-family: -apple-system, system-ui, sans-serif; color: #1d2b28; line-height: 1.5">
<p>Tap the button to sign in to MindAll.</p>
<p><a href="${escapeHtml(link)}" style="display: inline-block; padding: 12px 20px; border-radius: 10px; background: #2F6B5E; color: #ffffff; text-decoration: none; font-weight: 600">Sign in to MindAll</a></p>
<p>Or type this code in the app:</p>
<p style="font-size: 28px; font-weight: 700; letter-spacing: 4px; font-family: ui-monospace, Menlo, monospace">${escapeHtml(code)}</p>
<p style="color: #5b6b67">They work once, for the next ${minutes} minutes. Open the link on the phone or computer you want to sign in on.</p>
<p style="color: #5b6b67">If you didn’t ask to sign in, you can ignore this email.</p>
</body></html>`;
  return { subject, text, html };
}

/**
 * Sends sign-in emails through Resend's API (resend.com), or prints the links to the log
 * for local testing. Better Auth hands the server the link; this is the only code that
 * knows about the email service.
 */
export function createMailer(config: MailConfig, log: (line: string) => void = console.log): Mailer {
  if (config.transport === 'log') {
    log('[mail] MAIL_TRANSPORT=log: sign-in links and codes are printed here, not emailed. Use this for local testing only.');
    return {
      async sendSignInLink(mail) {
        log(`[mail] Sign-in link for ${mail.to}: ${mail.link} (code ${mail.code})`);
      },
    };
  }
  const resend = new Resend(config.apiKey, config.baseUrl ? { baseUrl: config.baseUrl } : undefined);
  return {
    async sendSignInLink(mail) {
      const { error } = await resend.emails.send({ from: config.from, to: mail.to, ...signInMessage(mail) });
      // The SDK returns errors instead of throwing. Throwing makes the app show that the
      // email couldn't be sent, and the reason goes to the server's log (never the link or code).
      if (error) {
        log(`[mail] Resend refused the sign-in email: ${error.name}: ${error.message}`);
        throw new Error('The sign-in email could not be sent');
      }
    },
  };
}
