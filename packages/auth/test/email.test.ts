import assert from 'node:assert/strict';
import test from 'node:test';
import { DevLogEmailSender, emailSenderFromEnv, ResendEmailSender, signInCodeEmail } from '../src';

test('sender selection: Resend with a key, dev log only outside production, none in production', () => {
  assert.equal(emailSenderFromEnv({ RESEND_API_KEY: 're_x', NODE_ENV: 'production' })?.name, 'resend');
  assert.equal(emailSenderFromEnv({ NODE_ENV: 'development' })?.name, 'dev-log');
  assert.equal(emailSenderFromEnv({ NODE_ENV: 'production' }), null);
  assert.throws(() => new DevLogEmailSender({ NODE_ENV: 'production' }));
});

test('Resend request shape and copy', async () => {
  const calls: { url: string; init: { headers: Record<string, string>; body: string } }[] = [];
  const sender = new ResendEmailSender('re_key', 'Backspace <login@backspace.to>', async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; });
  const message = signInCodeEmail('a@b.co', '123456', 10);
  assert.equal(message.subject, 'Your Backspace sign-in code');
  assert.match(message.text, /123456/);
  assert.match(message.text, /10 minutes/);
  assert.doesNotMatch(message.text + message.html, /trad|market|predict/i);
  await sender.send(message);
  assert.equal(calls[0]!.url, 'https://api.resend.com/emails');
  assert.equal(calls[0]!.init.headers.Authorization, 'Bearer re_key');
  const body = JSON.parse(calls[0]!.init.body);
  assert.deepEqual(body.to, ['a@b.co']);
  assert.equal(body.from, 'Backspace <login@backspace.to>');
  const failing = new ResendEmailSender('k', undefined, async () => ({ ok: false, status: 422 }));
  await assert.rejects(failing.send(message), /HTTP 422/);
});
