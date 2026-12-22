// Both first load and dynamic enablement use the exact routes issued by the server.
const stylesheets = new Set();

function isAsset(url, path) {
    return typeof url === 'string' && url.split('?', 1)[0] === path;
}

// The list of GET /api/plugins; null when it could not be fetched
export async function fetchPluginList() {
    try {
        const res = await fetch('/api/plugins');
        if (!res.ok) return null;
        const entries = await res.json();
        return Array.isArray(entries) ? entries : null;
    } catch (err) {
        console.error('Plugins could not be listed:', err);
        return null;
    }
}

// The client of a plugin, only from its own folder; null without one
export async function importClient(entry, importModule) {
    const own = `/plugins/${entry.id}/`;
    if (entry.css) {
        if (!isAsset(entry.css, own + 'client.css')) throw new Error(`stylesheet outside ${own}`);
        addStylesheet(entry.id, entry.css);
    }
    if (!entry.client) return null;
    if (!isAsset(entry.client, own + 'client.js')) throw new Error(`client outside ${own}`);
    return importModule(entry.client);
}

function addStylesheet(pluginId, href) {
    if (stylesheets.has(pluginId)) return;
    stylesheets.add(pluginId);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.querySelector('head').appendChild(link);
}
