/** Permission prompts may only originate in the explicit profile button. */
import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { toggleElement } from '../core/ui.js';
import { onSessionEnd } from '../core/session.js';

const endpoint = '/api/user/push';
const el = id => document.getElementById('browser-push-' + id);
let registration;
let options;
let generation = 0;
let busy = false;

function describe(message) {
    const blocked = Notification.permission === 'denied';
    el('status').textContent = message || (options.active
        ? 'Push ist für dieses Gerät aktiviert. Es gelten die Web-Kategorien und Ruhezeiten deines Posteingangs.'
        : blocked ? 'Push ist im Browser blockiert. Der Posteingang bleibt verfügbar.'
            : 'Auf diesem Gerät erscheinen neutrale Hinweise. Der Push-Dienst deines Browsers überträgt sie verschlüsselt.');
    el('toggle').textContent = options.active ? 'Push deaktivieren' : 'Push aktivieren';
    el('toggle').setAttribute('aria-disabled', String(busy || (!options.active && blocked)));
}

function applicationKey(value) {
    const bytes = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
    return Uint8Array.from(bytes, c => c.charCodeAt(0));
}

async function change(method, subscription) {
    const response = await fetch(endpoint, {
        method, cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken },
        body: subscription ? JSON.stringify({ subscription: subscription.toJSON() }) : undefined
    });
    if (!response.ok) throw new Error('Push settings unavailable');
    return (await response.json()).active;
}

async function closeNotices(worker) {
    try {
        for (const notice of await worker.getNotifications()) {
            if (notice.tag?.startsWith('dems-notice-')) notice.close();
        }
    } catch { /* Notification management is optional. */ }
}

async function toggle() {
    if (!registration || !options || busy || (!options.active && Notification.permission === 'denied')) return;
    const token = generation;
    const manager = registration.pushManager;
    const worker = registration;
    let subscription;
    let status;
    busy = true;
    describe();
    try {
        if (options.active) {
            await change('DELETE');
            if (generation !== token) return;
            options.active = false;
            await closeNotices(worker);
            await (await manager.getSubscription())?.unsubscribe();
        } else {
            const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
            if (generation !== token || permission !== 'granted') return;
            const key = applicationKey(options.publicKey);
            const previous = await manager.getSubscription();
            if (generation !== token) return;
            if (previous) await previous.unsubscribe();
            if (generation !== token) return;
            subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
            if (generation !== token) return;
            const active = await change('PUT', subscription);
            if (generation === token) options.active = active;
        }
    } catch {
        if (subscription) await subscription.unsubscribe().catch(() => {});
        status = 'Die Push-Einstellung konnte nicht vollständig geändert werden. Prüfe die Verbindung und die Browserfreigabe.';
    } finally {
        if (generation === token) {
            busy = false;
            describe(status);
        }
    }
}

export async function startBrowserPush(worker) {
    if (!worker?.pushManager || !window.PushManager || !window.Notification ||
        typeof Notification.requestPermission !== 'function' || !state.currentUser?.sessionRef) return;
    registration = worker;
    const token = ++generation;
    onSessionEnd(() => {
        generation++;
        options = null;
        registration = null;
        toggleElement(el('options'), false);
        closeNotices(worker);
    });
    try {
        const response = await fetch(endpoint, { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (generation !== token || !data.enabled || !data.publicKey) return;
        // A fresh device has nothing to reconcile. Some WebKit hosts cannot query the push service before consent.
        const subscription = data.active && Notification.permission === 'granted'
            ? await worker.pushManager.getSubscription() : null;
        if (generation !== token) return;
        if (data.active && (!subscription || Notification.permission !== 'granted')) {
            data.active = await change('DELETE');
            if (generation !== token) return;
        }
        options = data;
        describe();
        toggleElement(el('options'), true);
    } catch { /* Inbox and offline dates work independently. */ }
}

registerActions({ toggleBrowserPush: toggle });
