/** Filter existing cards without touching unsaved settings or moving keyboard focus. */
import { toggleElement } from '../core/ui.js';

function matches(view, query, filter) {
    if (filter === 'on' && view.status !== 'on') return false;
    if (filter === 'inactive' && view.status === 'on') return false;
    if (filter === 'check' && view.compatibility === 'supported' &&
        ['off', 'on'].includes(view.status) && !view.permissionCheck?.missing?.length && !view.lastError) return false;
    const labels = [...(view.permissions || []), ...(view.permissionCheck?.missing || [])].map(p => p.key + ' ' + p.label);
    const terms = [view.id, view.name, view.author, view.description, view.version, view.statusText, ...labels];
    return terms.join(' ').toLocaleLowerCase('de-DE').includes(query);
}

export function filterCards(views) {
    const query = document.getElementById('plugin-search').value.trim().toLocaleLowerCase('de-DE');
    const filter = document.getElementById('plugin-filter').value;
    let visible = 0;
    views.forEach((view, index) => {
        const show = matches(view, query, filter);
        toggleElement(document.getElementById(`plugin-slot-${index}`), show);
        if (show) visible++;
    });
    document.getElementById('plugin-count').textContent = visible === 0 && views.length
        ? 'Keine passenden Plugins. Ändere die Suche oder den Status.'
        : `${visible} von ${views.length} Plugins`;
}

export function compatibilityLabel(view) {
    if (view.compatibility === 'incompatible') return 'SDK inkompatibel';
    if (view.compatibility === 'supported' && view.sdk) return `SDK ${view.sdk} kompatibel`;
    return 'SDK-Kompatibilität unbekannt';
}
