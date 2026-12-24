// Public intake only. Keep OAuth credentials and Turnstile secret in Worker secrets.
const fields = [
  'Name', 'Email or phone number', 'Topic or subject', 'Why this topic',
  'Texts to research', 'Assistance requested', 'Interested in an event',
  'Group or collaborators', 'Other information',
];
const choices = new Set(['Yes, public', 'Yes, invite-only', 'Maybe', 'No']);

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': origin,
      'Vary': 'Origin',
    },
  });
}

function base64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function emailMessage(sender, answers, recipients) {
  const text = fields.map((field) => `${field}:\n${answers[field] || '(not provided)'}`).join('\n\n');
  const topic = answers['Topic or subject'].replace(/[\r\n]+/g, ' ').slice(0, 80);
  const subject = base64(new TextEncoder().encode(`Political education proposal: ${topic}`));
  const contact = answers['Email or phone number'];
  const replyTo = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) ? `Reply-To: ${contact}\r\n` : '';
  const mime = `From: ${sender}\r\nTo: ${recipients}\r\n${replyTo}Subject: =?UTF-8?B?${subject}?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64(new TextEncoder().encode(text))}`;
  return base64(new TextEncoder().encode(mime)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function handleProposal(request, env, fetcher = fetch, recipients = 'peoplesuniversity@sfpirg.ca, puc-core@sfpirg.ca') {
  const allowed = env.SITE_ORIGIN || 'https://peoples-university.github.io';
  const origin = request.headers.get('Origin');
  if (origin !== allowed) return new Response('Forbidden', { status: 403 });
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Origin': allowed,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    } });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, allowed);
  if (!['/proposals', '/gmail', '/functions/v1/gmail'].includes(new URL(request.url).pathname)) return json({ error: 'Not found' }, 404, allowed);
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) return json({ error: 'Expected JSON' }, 415, allowed);
  if (Number(request.headers.get('Content-Length') || 0) > 20000) return json({ error: 'Request too large' }, 413, allowed);
  if (!env.TURNSTILE_SECRET || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REFRESH_TOKEN || !env.GMAIL_SENDER) return json({ error: 'Submission service is not configured' }, 503, allowed);

  let input;
  try {
    const raw = await request.text();
    if (raw.length > 20000) return json({ error: 'Request too large' }, 413, allowed);
    input = JSON.parse(raw);
  } catch { return json({ error: 'Invalid JSON' }, 400, allowed); }
  const answers = input?.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return json({ error: 'Invalid answers' }, 400, allowed);
  if (typeof input.turnstileToken !== 'string' || input.turnstileToken.length > 2048) return json({ error: 'Complete verification' }, 400, allowed);
  for (const field of fields) {
    if (answers[field] != null && (typeof answers[field] !== 'string' || answers[field].length > 3000)) return json({ error: 'An answer is too long' }, 400, allowed);
    answers[field] = (answers[field] || '').trim();
  }
  if (!answers.Name || !answers['Email or phone number'] || !answers['Topic or subject']) return json({ error: 'Complete the required fields' }, 400, allowed);
  if (answers['Interested in an event'] && !choices.has(answers['Interested in an event'])) return json({ error: 'Invalid event choice' }, 400, allowed);

  try {
    const challenge = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: input.turnstileToken, remoteip: request.headers.get('CF-Connecting-IP') || '' }),
    });
    if (!challenge.ok) throw new Error('Turnstile unavailable');
    const verification = await challenge.json();
    if (!verification.success || verification.action !== 'proposal' || verification.hostname !== new URL(allowed).hostname) return json({ error: 'Verification failed; please complete it again' }, 400, allowed);

    const tokenResponse = await fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST', body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        refresh_token: env.GOOGLE_REFRESH_TOKEN, grant_type: 'refresh_token',
      }),
    });
    if (!tokenResponse.ok) throw new Error('Gmail connection unavailable');
    const token = await tokenResponse.json();
    if (!token.access_token) throw new Error('Gmail connection unavailable');
    // One message addressed to both recipients, with no automatic retry on uncertain delivery.
    const sent = await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST', headers: { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: emailMessage(env.GMAIL_SENDER, answers, recipients) }),
    });
    if (!sent.ok) throw new Error('Gmail did not confirm delivery');
    return json({ submitted: true }, 200, allowed);
  } catch (error) {
    console.error('Proposal delivery was not confirmed:', error);
    return json({ error: 'Delivery could not be confirmed. Contact PUC before submitting again.' }, 502, allowed);
  }
}
