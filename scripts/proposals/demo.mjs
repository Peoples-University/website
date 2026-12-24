import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleProposal } from '../../supabase/functions/_shared/proposal.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const origin = 'http://127.0.0.1:4001';
const recipient = 'vivekpsuresh@gmail.com';
const sender = 'peoplesuniversity@sfpirg.ca';
const config = JSON.parse(readFileSync(join(root, '.promotion/config.json'), 'utf8')).gmail;
const state = JSON.parse(readFileSync(join(root, '.promotion/state.json'), 'utf8')).gmail;

if (config.sender !== sender || state.email !== sender ||
    !config.clientId || !config.clientSecret || !state.refresh_token) {
  throw new Error('Connect the PUC Gmail account before running the demo.');
}

const settings = {
  SITE_ORIGIN: origin,
  GMAIL_SENDER: sender,
  GOOGLE_CLIENT_ID: config.clientId,
  GOOGLE_CLIENT_SECRET: config.clientSecret,
  GOOGLE_REFRESH_TOKEN: state.refresh_token,
  TURNSTILE_SECRET: '1x0000000000000000000000000000000AA',
};

// Use curl so the demo also works on hosts where Node fetch cannot use the
// system network proxy. Pass credentials over stdin, never command arguments.
async function demoFetch(url, options) {
  if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify' &&
      options.body.get('response') !== 'XXXX.DUMMY.TOKEN.XXXX') {
    return Response.json({ success: false });
  }
  const headers = new Headers(options.headers);
  if (options.body instanceof URLSearchParams) {
    headers.set('Content-Type', 'application/x-www-form-urlencoded');
  }
  const args = [
    'silent', 'show-error', 'max-time = 30',
    'url = ' + JSON.stringify(url),
    'request = ' + JSON.stringify(options.method),
    ...Array.from(headers, ([name, value]) => 'header = ' + JSON.stringify(name + ': ' + value)),
    'data-binary = ' + JSON.stringify(String(options.body)),
    'write-out = "\\n%{http_code}"',
  ];
  const response = await new Promise((resolve, reject) => {
    const curl = spawn('curl', ['--config', '-'], { stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '';
    curl.stdout.setEncoding('utf8');
    curl.stdout.on('data', (chunk) => { output += chunk; });
    curl.on('error', reject);
    curl.on('close', (code) => {
      if (code !== 0) return reject(new Error('Demo network request failed'));
      const split = output.lastIndexOf('\n');
      resolve(new Response(output.slice(0, split), { status: Number(output.slice(split + 1)) }));
    });
    curl.stdin.end(args.join('\n') + '\n');
  });

  if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify' && response.ok) {
    const verified = await response.json();
    // Cloudflare's official test key returns example.com and omits action.
    // Adapt only that successful test response in this loopback-only demo.
    if (verified.success && verified.hostname === 'example.com') {
      verified.hostname = '127.0.0.1';
      verified.action = 'proposal';
    }
    return Response.json(verified);
  }
  return response;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin);
    if (url.pathname !== '/proposals') {
      if (!['GET', 'HEAD'].includes(req.method) || !url.pathname.startsWith('/website/')) {
        res.writeHead(404).end();
        return;
      }
      let path = resolve(siteDirectory, '.' + decodeURIComponent(url.pathname.slice('/website'.length)));
      if (path !== siteDirectory && !path.startsWith(siteDirectory + '/')) {
        res.writeHead(404).end();
        return;
      }
      if ((await stat(path)).isDirectory()) path = join(path, 'index.html');
      const types = {
        '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
        '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
        '.woff': 'font/woff', '.woff2': 'font/woff2', '.pdf': 'application/pdf',
      };
      const contents = await readFile(path);
      res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream' });
      res.end(req.method === 'HEAD' ? undefined : contents);
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 20000) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks),
    });
    const result = await handleProposal(request, settings, demoFetch, recipient);
    res.writeHead(result.status, Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' ? 404 : 500).end('Demo request failed');
  }
});

const temporary = mkdtempSync(join(tmpdir(), 'puc-proposal-demo-'));
const override = join(temporary, 'demo.yml');
const siteDirectory = join(temporary, 'site');
writeFileSync(override, [
  'proposal_demo: true',
  'proposal_endpoint: "http://127.0.0.1:4001/proposals"',
  'proposal_turnstile_sitekey: "1x00000000000000000000AA"',
  '',
].join('\n'));

let jekyll;
function stop() {
  jekyll?.kill('SIGTERM');
  server.close();
  rmSync(temporary, { recursive: true, force: true });
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('error', (error) => {
  console.error(error.message);
  stop();
  process.exitCode = 1;
});
const ruby = ['/opt/homebrew/opt/ruby/bin', '/usr/local/opt/ruby/bin']
  .find((path) => existsSync(join(path, 'ruby')));
jekyll = spawn('bundle', [
  'exec', 'jekyll', 'build', '--config', `_config.yml,${override}`,
  '--destination', siteDirectory,
], {
  cwd: root, stdio: 'inherit',
  env: {
    ...process.env,
    PATH: ruby ? ruby + ':' + process.env.PATH : process.env.PATH,
    BUNDLE_GEMFILE: join(root, 'Gemfile.preview'),
    BUNDLE_PATH: join(root, 'vendor/preview'),
    BUNDLE_APP_CONFIG: join(root, '.bundle/preview'),
  },
});
jekyll.on('exit', (code) => {
  jekyll = undefined;
  if (code !== 0) { stop(); process.exitCode = code || 1; return; }
  server.listen(4001, '127.0.0.1', () => {
    console.log(`Demo recipients: ${recipient}`);
    console.log(`Open ${origin}/website/proposals/`);
  });
});
jekyll.on('error', (error) => { console.error(error.message); stop(); process.exitCode = 1; });
