const previewTargets = new Set(['home.html', 'create.html', 'results.html']);

// Let the exported page validate the click before synchronizing the preview tabs.
document.addEventListener('click', event => {
  if (event.defaultPrevented || window.parent === window) return;
  const link = event.target.closest('a[href]');
  const file = link?.getAttribute('href');
  if (!previewTargets.has(file)) return;

  event.preventDefault();
  window.parent.postMessage({ type: 'stitch-preview:navigate', file }, window.location.origin);
});
