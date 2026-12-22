/** Property controls for the selected MiniPage block. Only keys in siteTypes are editable. */
import { escapeHtml } from '../core/ui.js';
import { siteTypes } from './site-blocks.js';
import { editorialTools } from '../admin/editorial.js';

const rowKey = type => type === 'hero' ? 'buttons' : 'items';
const empty = fields => Object.fromEntries((fields || []).map(([key]) => [key, '']));

export function blankBlockData(type) {
    const spec = siteTypes[type];
    const data = empty(spec.main);
    if (spec.limit) data.limit = spec.limit;
    if (spec.fields) data[rowKey(type)] = type === 'hero' ? [] : [empty(spec.fields)];
    return data;
}

function control(data, [key, label, max, rows], index, main) {
    const value = escapeHtml(data[key]);
    const id = main ? 'id="site-field"' : '';
    if (key === 'mediaId') {
        return `<div class="site-stack">${value ? '<span>' + escapeHtml(data.alt) + '</span>' : ''}
            <button type="button" class="btn btn-sm btn-secondary" ${id} data-click="siteFieldMedia" data-index="${index}">
                <i class="bi bi-image me-1" aria-hidden="true"></i>${value ? 'Bild wechseln' : 'Bild auswählen'}</button>
            ${value ? `<button type="button" class="btn btn-sm btn-ghost" data-index="${index}" data-click="siteDetach">Bild lösen</button>` : ''}</div>`;
    }
    const attrs = `class="form-control" ${id} data-input="siteEditText" data-index="${index}" data-key="${key}" maxlength="${max}"`;
    const field = rows ? `<textarea ${attrs} rows="${rows}">${value}</textarea>` :
        `<input type="${key === 'url' ? 'url' : 'text'}" ${attrs} value="${value}">`;
    return `<label class="site-stack">${label}${field}</label>`;
}

function layout(block, prop, label, choices) {
    return `<label class="site-stack">${label}<select class="form-select" data-change="siteLayoutChoice" data-property="${prop}">
        ${Object.entries(choices).map(([key, text]) => `<option value="${key}"${block[prop] === key ? ' selected' : ''}>${text}</option>`).join('')}
        </select></label>`;
}

export function siteFields(block, sources) {
    const spec = siteTypes[block.type];
    const data = block.settings;
    if (!Object.hasOwn(siteTypes, block.type)) {
        return '<p class="text-warning">Unbekannter Baustein. Entferne ihn oder aktiviere die passende Erweiterung.</p>';
    }
    let html = (spec.main || []).map((field, i) => control(data, field, -1, i === 0)).join('');
    if (['title', 'text', 'markdown'].includes(block.type)) html += editorialTools('website', block.type);
    if (block.type === 'plugin') {
        const options = sources?.plugin?.items || [];
        html += `<label class="site-stack">Freigegebener Plugin-Baustein
            <select id="site-field" class="form-select" data-change="sitePluginBlock">
                <option value="">${options.length ? 'Bitte auswählen' : 'Keine Bausteine verfügbar'}</option>
                ${options.map(({ pluginId, blockId, title }, index) => {
                    const selected = data.pluginId === pluginId && data.blockId === blockId;
                    return `<option value="${index}"${selected ? ' selected' : ''}>${escapeHtml(title)} (${escapeHtml(pluginId)})</option>`;
                }).join('')}
            </select></label>`;
    }
    if (spec.live) {
        html += '<small class="text-secondary">' + (spec.members ?
            'Nur für berechtigte Mitglieder. Ohne passende Inhalte bleibt der Baustein unsichtbar.' :
            'Nur ausdrücklich freigegebene Inhalte erscheinen. Ohne Freigaben bleibt der Baustein unsichtbar.') + '</small>';
        if (spec.limit) html += `<label class="site-stack">Maximale Anzahl
            <input id="site-field" type="number" min="1" max="10" class="form-control" data-input="siteLimit" value="${Number(data.limit ?? spec.limit)}"></label>`;
    }
    if (spec.group) {
        const rows = data[rowKey(block.type)] || [];
        html += rows.map((row, i) => `<fieldset class="site-item site-stack">
            <legend>${spec.group} ${i + 1}</legend>
            ${spec.fields.map((field, j) => control(row, field, i, !spec.main && i === 0 && j === 0)).join('')}
            <button type="button" class="btn btn-sm btn-ghost" data-click="siteDeleteItem" data-index="${i}"
                aria-label="${spec.group} ${i + 1} entfernen">Eintrag entfernen</button></fieldset>`).join('');
        html += `<button type="button" class="btn btn-sm btn-secondary" data-click="siteAppendItem" ${rows.length >= spec.max ? 'disabled' : ''}>
            <i class="bi bi-plus-lg me-1" aria-hidden="true"></i>${spec.group} hinzufügen</button>`;
    }
    return html + layout(block, 'align', 'Ausrichtung', { left: 'Links', center: 'Zentriert', right: 'Rechts' }) +
        layout(block, 'spacing', 'Abstand', { normal: 'Normal', compact: 'Kompakt', wide: 'Groß' });
}

export function changeSiteRow(block, index, change) {
    const key = rowKey(block.type);
    const rows = [...(block.settings[key] || [])];
    if (change === 'add') {
        const spec = siteTypes[block.type];
        if (rows.length < spec.max) rows.push(empty(spec.fields));
    } else if (change === 'remove') rows.splice(index, 1);
    else if (index < 0) return { ...block.settings, ...change };
    else rows[index] = { ...rows[index], ...change };
    return { ...block.settings, [key]: rows };
}
