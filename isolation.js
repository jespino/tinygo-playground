// The simulator needs a cross-origin isolated page. Not all web servers can
// send the headers for that (GitHub Pages can't), so add them in the browser.
// See https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated
if (!window.crossOriginIsolated && window.isSecureContext && navigator.serviceWorker) {
  navigator.serviceWorker.register('isolation-worker.js').then(async () => {
    await navigator.serviceWorker.ready;
    if (!sessionStorage.isolationReload) {
      sessionStorage.isolationReload = 'true'; // only try once
      location.reload();
    }
  }).catch(e => console.error('could not isolate this page:', e));
} else {
  delete sessionStorage.isolationReload;
}
