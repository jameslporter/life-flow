import nodemailer from 'nodemailer';

import type { MailConfig } from './config.ts';

export type SignInMail = { to: string; link: string; minutes: number };
export type Mailer = { sendSignInLink: (mail: SignInMail) => Promise<void> };

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function signInMessage({ link, minutes }: SignInMail) {
  const subject = 'Your Life flow sign-in link';
  const text = [
    'Tap this link to sign in to Life flow:',
    '',
    link,
    '',
    `It works once, for the next ${minutes} minutes. Open it on the phone or computer you want to sign in on.`,
    '',
    'If you didn’t ask to sign in, you can ignore this email.',
  ].join('\n');
  const html = `<!doctype html>
<html><body style="font-family: -apple-system, system-ui, sans-serif; color: #1d2b28; line-height: 1.5">
<p>Tap the button to sign in to Life flow.</p>
<p><a href="${escapeHtml(link)}" style="display: inline-block; padding: 12px 20px; border-radius: 10px; background: #2F6B5E; color: #ffffff; text-decoration: none; font-weight: 600">Sign in to Life flow</a></p>
<p style="color: #5b6b67">It works once, for the next ${minutes} minutes. Open it on the phone or computer you want to sign in on.</p>
<p style="color: #5b6b67">If you didn’t ask to sign in, you can ignore this email.</p>
</body></html>`;
  return { subject, text, html };
}

/**
 * Sends sign-in emails. Every common sending service (Resend, Postmark, Amazon SES, Brevo,
 * Mailgun, SMTP2GO) offers SMTP, so switching services is a change to SMTP_URL and MAIL_FROM.
 */
export function createMailer(config: MailConfig, log: (line: string) => void = console.log): Mailer {
  if (config.transport === 'log') {
    log('[mail] MAIL_TRANSPORT=log: sign-in links are printed here, not emailed. Use this for local testing only.');
    return {
      async sendSignInLink(mail) {
        log(`[mail] Sign-in link for ${mail.to}: ${mail.link}`);
      },
    };
  }
  const transporter = nodemailer.createTransport(config.smtpUrl);
  return {
    async sendSignInLink(mail) {
      await transporter.sendMail({ from: config.from, to: mail.to, ...signInMessage(mail) });
    },
  };
}
