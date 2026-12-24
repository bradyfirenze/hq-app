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
// opened from the strip over a chat in HQ (#strip): no second heading, and tell HQ how tall the page is so it opens at its own height
if (parent !== window && location.hash === '#strip') {
  document.documentElement.classList.add('hqstrip');
  const m = document.querySelector('main') || document.body, tell = () => parent.postMessage({ hqPageHeight: Math.ceil(m.getBoundingClientRect().bottom + scrollY) }, '*');
  new ResizeObserver(tell).observe(m); tell();
}
