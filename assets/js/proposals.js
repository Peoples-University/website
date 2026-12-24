const proposalForm = document.querySelector('#proposal-form');

proposalForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!proposalForm.reportValidity()) return;

  const data = new FormData(proposalForm);
  const answers = [...data.entries()]
    .filter(([, value]) => String(value).trim())
    .map(([question, answer]) => `${question}:\n${String(answer).trim()}`)
    .join('\n\n');
  const subject = `Political education proposal: ${String(data.get('Topic or subject')).trim().slice(0, 80)}`;
  const endpoint = proposalForm.dataset.endpoint;
  if (!endpoint) {
    window.location.href = `mailto:peoplesuniversity@sfpirg.ca,puc-core@sfpirg.ca?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(answers)}`;
    return;
  }

  const status = document.querySelector('#proposal-status');
  const button = proposalForm.querySelector('button[type="submit"]');
  const turnstileToken = data.get('cf-turnstile-response');
  if (!turnstileToken) {
    status.textContent = 'Please complete the verification before submitting.';
    return;
  }
  button.disabled = true;
  status.textContent = 'Sending your proposal…';
  try {
    data.delete('cf-turnstile-response');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers: Object.fromEntries(data), turnstileToken }),
    });
    if (!response.ok) throw new Error('The submission could not be confirmed. Please contact PUC before trying again.');
    proposalForm.reset();
    window.turnstile?.reset();
    status.textContent = 'Your proposal was submitted. Thank you!';
  } catch (error) {
    status.textContent = error.message || 'The submission could not be confirmed. Please contact PUC before trying again.';
  } finally {
    button.disabled = false;
  }
});
