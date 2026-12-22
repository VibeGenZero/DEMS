import { renderOffline } from './js/core/offline-store.js';

if (window.matchMedia('(prefers-color-scheme: light)').matches) document.documentElement.dataset.bsTheme = 'light';
const render = () => renderOffline(document.getElementById('offline-list'));
render();
window.addEventListener('storage', render);
window.addEventListener('pageshow', render);
window.setInterval(render, 30000);
window.addEventListener('online', async () => {
    try {
        const response = await fetch('/auth/session', { cache: 'no-store' });
        if (!response.ok) return;
        // A fragment-only navigation would leave the fallback document in place.
        if (window.location.pathname === '/offline.html') window.location.replace('/');
        else window.location.reload();
    } catch { /* A network can come back before the server. Keep the offline view. */ }
});
