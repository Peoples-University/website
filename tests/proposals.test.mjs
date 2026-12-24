import assert from 'node:assert/strict';
import test from 'node:test';
import worker, { handleProposal } from '../scripts/proposals/worker.mjs';

const env = {
  SITE_ORIGIN: 'https://peoples-university.github.io', TURNSTILE_SECRET: 'secret',
  GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'client-secret',
  GOOGLE_REFRESH_TOKEN: 'refresh', GMAIL_SENDER: 'peoplesuniversity@sfpirg.ca',
};
const answers = { Name: 'Test person', 'Email or phone number': 'test@example.com', 'Topic or subject': 'Collective research' };
const request = (body, origin = env.SITE_ORIGIN) => new Request('https://worker.example/proposals', {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const ok = (body) => new Response(JSON.stringify(body), { status: 200 });

test('Worker entry point uses fetch when Cloudflare supplies an execution context', async (t) => {
  const outbound = t.mock.method(globalThis, 'fetch', async () => ok({ success: false }));
  const response = await worker.fetch(request({ answers, turnstileToken: 'invalid' }), env, { waitUntil() {} });
  assert.equal(response.status, 400);
  assert.equal(outbound.mock.callCount(), 1);
});

test('valid proposal is verified and delivered as one email to both recipients', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push([url, options]);
    if (url.includes('siteverify')) return ok({ success: true, hostname: 'peoples-university.github.io', action: 'proposal' });
    if (url.includes('oauth2')) return ok({ access_token: 'access' });
    return ok({ id: 'gmail-id' });
  };
  const response = await handleProposal(request({ answers: { ...answers }, turnstileToken: 'verified' }), env, fetcher);
  assert.equal(response.status, 200);
  assert.equal(calls.length, 3);
  const raw = JSON.parse(calls[2][1].body).raw;
  const mime = Buffer.from(raw, 'base64url').toString();
  assert.match(mime, /To: peoplesuniversity@sfpirg\.ca, puc-core@sfpirg\.ca/);
  assert.match(mime, /Reply-To: test@example\.com/);
  assert.match(Buffer.from(mime.split('\r\n\r\n')[1], 'base64').toString(), /Collective research/);
});

test('untrusted origin and failed challenge never reach Gmail', async () => {
  let called = 0;
  const fetcher = async () => { called++; return ok({ success: false }); };
  const untrusted = await handleProposal(request({ answers, turnstileToken: 'x' }, 'https://attacker.example'), env, fetcher);
  assert.equal(untrusted.status, 403);
  assert.equal(called, 0);
  const failed = await handleProposal(request({ answers: { ...answers }, turnstileToken: 'x' }), env, fetcher);
  assert.equal(failed.status, 400);
  assert.equal(called, 1);
});
