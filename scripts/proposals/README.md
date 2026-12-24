# Public proposal submissions

The website is static. This separate Cloudflare Worker receives a proposal,
verifies a Turnstile challenge, and sends one Gmail message addressed to
`peoplesuniversity@sfpirg.ca` and `puc-core@sfpirg.ca`. It reuses the Gmail
OAuth client and refresh-token approach from `codex/cms-promotion-instagram`;
it does not expose that service's admin token or its private state to visitors.

## Deployment

1. In Cloudflare, create a Turnstile widget for `peoples-university.github.io`.
   Keep its secret key private. Install Wrangler from the official npm package
   and authenticate to the Cloudflare account.
2. In `scripts/proposals/`, set these Worker secrets with `npx wrangler secret put NAME`:
   `TURNSTILE_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
   `GOOGLE_REFRESH_TOKEN`, and `GMAIL_SENDER`. Use
   `peoplesuniversity@sfpirg.ca` for the sender. The refresh token must be
   authorized for that account with `gmail.send`. You can use the existing
   promotion service's OAuth connection, but transfer the refresh token
   privately; never put it in Git, the website config, or the browser.
3. Run `npx wrangler deploy` from `scripts/proposals/`. Note the deployed
   HTTPS URL and use its `/proposals` path. Set the production domain in
   `SITE_ORIGIN` if the site moves from `peoples-university.github.io`.
4. In the website `_config.yml`, set `proposal_endpoint` to that HTTPS URL
   plus `/proposals`, and `proposal_turnstile_sitekey` to the public widget
   site key. Build and publish the Jekyll site. Until both values are set,
   the page opens a prefilled email draft instead of claiming to submit.
5. Submit one test proposal, then check Gmail Sent and receipt at both
   addresses. The endpoint considers Gmail's accepted response a success;
   it cannot guarantee inbox delivery.

The endpoint accepts POSTs only from the configured website Origin. Origin
checks are not authentication: Turnstile's single-use token is verified on
the server, including its hostname and action. Configure Cloudflare rate
limiting for `/proposals` before public launch. If sending times out after
Gmail accepts a message, the result is uncertain; the Worker never retries
automatically. Check Sent before submitting again.

The local promotion server on port 8082 is for admin review and test sends;
it is not the public endpoint and does not need to be exposed. For unattended
operation, the Google OAuth app needs a production-ready consent status and
refresh-token lifecycle; tokens issued while an external app is in Testing
may expire after seven days. Keep all secrets in the Worker environment.
