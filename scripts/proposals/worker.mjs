import { handleProposal } from '../../supabase/functions/_shared/proposal.mjs';
export { handleProposal };

export default {
  fetch(request, env) {
    return handleProposal(request, env);
  },
};
