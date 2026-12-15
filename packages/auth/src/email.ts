// Outbound email for sign-in codes.
//
// Env: RESEND_API_KEY, EMAIL_FROM (default 'Backspace <login@backspace.to>').
// Without RESEND_API_KEY: outside production a dev sender prints the code
// to the server log; in production there is no sender (callers answer 503)
// and the code is never logged.

export type EmailMessage = { to: string; subject: string; text: string; html?: string };

export interface EmailSender {
  readonly name: string;
  send(message: EmailMessage): Promise<void>;
}

export const DEFAULT_EMAIL_FROM = 'Backspace <login@backspace.to>';

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number }>;

export class ResendEmailSender implements EmailSender {
  readonly name = 'resend';
  private readonly apiKey: string;
  private readonly from: string;
  private readonly fetchImpl: FetchLike;

  constructor(apiKey: string, from: string = DEFAULT_EMAIL_FROM, fetchImpl?: FetchLike) {
    this.apiKey = apiKey;
    this.from = from;
    this.fetchImpl = fetchImpl ?? ((url, init) => fetch(url, init));
  }

  async send(message: EmailMessage): Promise<void> {
    const response = await this.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, text: message.text, html: message.html }),
    });
    // The body is not read or logged: it could echo the message.
    if (!response.ok) throw new Error(`Email provider rejected the message (HTTP ${response.status}).`);
  }
}

export class DevLogEmailSender implements EmailSender {
  readonly name = 'dev-log';
  constructor(env: Record<string, string | undefined> = process.env) {
    if (env.NODE_ENV === 'production') throw new Error('DevLogEmailSender must not be used in production.');
  }
  async send(message: EmailMessage): Promise<void> {
    // eslint-disable-next-line no-console
    console.info(`[auth:dev-email] to=${message.to} subject="${message.subject}"\n${message.text}`);
  }
}

export function emailSenderFromEnv(env: Record<string, string | undefined> = process.env): EmailSender | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (apiKey) return new ResendEmailSender(apiKey, env.EMAIL_FROM?.trim() || DEFAULT_EMAIL_FROM);
  if (env.NODE_ENV !== 'production') return new DevLogEmailSender(env);
  return null;
}

export function signInCodeEmail(to: string, code: string, ttlMinutes: number): EmailMessage {
  const subject = 'Your Backspace sign-in code';
  const text = [
    `Your Backspace sign-in code is ${code}`,
    '',
    `It expires in ${ttlMinutes} minutes. If you didn't try to sign in, you can ignore this email.`,
  ].join('\n');
  const html = [
    '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#111">',
    '<p style="font-size:16px;margin:0 0 16px">Your Backspace sign-in code is</p>',
    `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:0 0 16px">${code}</p>`,
    `<p style="font-size:14px;color:#555;margin:0">It expires in ${ttlMinutes} minutes. If you didn't try to sign in, you can ignore this email.</p>`,
    '</div>',
  ].join('');
  return { to, subject, text, html };
}
