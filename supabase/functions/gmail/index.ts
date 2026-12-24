import { handleProposal } from '../_shared/proposal.mjs';

const settings = {
  SITE_ORIGIN: 'https://peoples-university.github.io',
  GMAIL_SENDER: 'peoplesuniversity@sfpirg.ca',
  GOOGLE_CLIENT_ID: Deno.env.get('PROPOSALS_GOOGLE_CLIENT_ID'),
  GOOGLE_CLIENT_SECRET: Deno.env.get('PROPOSALS_GOOGLE_CLIENT_SECRET'),
  GOOGLE_REFRESH_TOKEN: Deno.env.get('PROPOSALS_GOOGLE_REFRESH_TOKEN'),
  TURNSTILE_SECRET: Deno.env.get('PROPOSALS_TURNSTILE_SECRET'),
};

Deno.serve((request) => handleProposal(request, settings));
