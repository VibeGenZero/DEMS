import { registerActions } from '../core/actions.js';
import { toggleElement } from '../core/ui.js';

const byId = id => document.getElementById('event-publish-' + id);

export function publicationLabel(event) {
    const plan = event.publication;
    if (!plan) return '';
    if (plan.state === 'scheduled') return 'Freigabe geplant · ' + new Date(plan.at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
    if (plan.state === 'cancelled') return 'Freigabe zurückgenommen';
    if (plan.state === 'missed') return 'Zeitpunkt verpasst · Entwurf prüfen';
    const states = {
        sending: 'Ankündigung wird gesendet', sent: 'Ankündigung gesendet', failed: 'Versand fehlgeschlagen',
        unknown: 'Versand unklar · Kanal prüfen', none: 'Automatisch veröffentlicht'
    };
    return states[event.releaseDelivery?.state] || '';
}

function togglePublicationFields() {
    const enabled = byId('later').checked;
    byId('at').disabled = !enabled;
    byId('announce').disabled = !enabled;
    toggleElement(byId('fields'), enabled);
}

export function fillPublication(event = {}) {
    const plan = event.publication;
    const planned = Boolean(plan && (!plan.state || plan.state === 'scheduled'));
    byId('later').checked = planned;
    byId('announce').checked = Boolean(planned && plan.announce);
    const date = planned ? new Date(plan.at) : null;
    byId('at').value = date && Number.isFinite(date.getTime())
        ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
    byId('zone').textContent = Intl.DateTimeFormat().resolvedOptions().timeZone;
    byId('state').textContent = publicationLabel(event);
    togglePublicationFields();
}

export function readPublication() {
    if (!byId('later').checked) return null;
    const local = byId('at').value;
    const date = new Date(local);
    const wall = Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
    const announce = Boolean(byId('announce').checked);
    return {
        at: wall && wall === local ? date.toISOString() : '', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        announce, channelId: announce ? document.getElementById('event-announce-channel').value : ''
    };
}

registerActions({ togglePublicationFields });
