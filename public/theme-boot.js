/**
 * Sets the appearance before the first paint, so a light choice never
 * flashes dark or a compact page jumps. ES modules run too late.
 * Same rules as resolveTheme() in js/core/theme.js (test/theme.test.js
 * keeps both equal): 'light' or 'dark' as stored, anything else follows
 * the system.
 */
(function () {
    function read(key) {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    }
    var stored = read('dems_theme');
    var prefersLight = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches;
    var picked = stored === 'light' || stored === 'dark' ? stored : (prefersLight ? 'light' : 'dark');
    document.documentElement.setAttribute('data-bs-theme', picked);
    document.documentElement.setAttribute('data-density', read('dems_density') === 'compact' ? 'compact' : 'comfortable');
    document.documentElement.setAttribute('data-motion', read('dems_motion') === 'reduce' ? 'reduce' : 'system');
})();
