// HQ page kit: any element with data-copy="text" copies that text when tapped.
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  e.preventDefault();
  const text = b.getAttribute('data-copy');
  try { await navigator.clipboard.writeText(text); }
  catch { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
  const was = b.textContent; b.textContent = 'Copied ✓'; setTimeout(() => { b.textContent = was; }, 1400);
});
