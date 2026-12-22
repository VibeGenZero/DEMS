/** Installation and local date snapshots are independent, optional enhancements. */
import { startBrowserPush } from '../pages/browser-push.js';
import { registerActions } from './actions.js';
import { state } from './state.js';
import { showToast, toggleElement } from './ui.js';
import { forgetOffline, readOffline, renderOffline, storeOffline } from './offline-store.js';
import { onSessionEnd, verifyBrowserSession } from './session.js';

const el = id => document.getElementById('community-app-' + id);
let prompt;
let pendingWorker;
let expiry;
let sequence = 0;
let ready;
let initialized = false;

export function appWorker() {
    return ready || Promise.resolve(null);
}

function showUpdate(worker) {
    if (!worker || !navigator.serviceWorker.controller) return;
    pendingWorker = worker;
    toggleElement(el('update'), true);
}

function watchInstall() {
    window.addEventListener('beforeinstallprompt', event => {
        if (typeof event.prompt !== 'function' || window.matchMedia('(display-mode: standalone)').matches) return;
        event.preventDefault();
        prompt = event;
        toggleElement(el('install'), true);
    });
    window.addEventListener('appinstalled', () => {
        prompt = null;
        toggleElement(el('install'), false);
    });
    ready = navigator.serviceWorker.register('/service-worker.js', { scope: '/', updateViaCache: 'none' }).then(registration => {
        showUpdate(registration.waiting);
        registration.addEventListener('updatefound', () => {
            const worker = registration.installing;
            worker?.addEventListener('statechange', () => {
                if (worker.state === 'installed') showUpdate(worker);
            });
        });
        return navigator.serviceWorker.ready;
    }).catch(() => null);
    return ready;
}

function status() {
    const saved = readOffline();
    const available = Boolean(saved && state.currentUser?.sessionRef === saved.reference);
    el('save').checked = available;
    el('status').textContent = available ? 'Gespeichert bis ' + new Date(saved.expiresAt).toLocaleString('de-DE') + '.' :
        'Auf diesem Gerät ist keine Kopie gespeichert.';
    clearTimeout(expiry);
    if (available) expiry = setTimeout(status, Math.max(100, Date.parse(saved.expiresAt) - Date.now() + 50));
    if (el('dialog').open) renderOffline(el('list'));
}

async function save(explicit) {
    const user = state.currentUser;
    if (!user?.sessionRef || user.privacyRequired) return;
    const token = ++sequence;
    if (explicit) el('save').disabled = true;
    try {
        const response = await fetch('/api/user/offline-events', { cache: 'no-store' });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (token !== sequence || user !== state.currentUser) return;
        if (!storeOffline(user.sessionRef, data)) throw new Error();
    } catch {
        if (explicit && token === sequence) showToast('Deine Termine konnten nicht lokal gespeichert werden. Prüfe Verbindung und Browserspeicher.', 'warning');
    } finally {
        if (token === sequence) {
            el('save').disabled = false;
            status();
        }
    }
}

function removeSnapshot() {
    sequence++;
    clearTimeout(expiry);
    forgetOffline();
    if (el('save')) {
        el('save').disabled = false;
        status();
    }
}

function goOffline() {
    const dialog = el('dialog');
    renderOffline(el('list'));
    if (!dialog.open) dialog.showModal();
}

async function reconnect() {
    await verifyBrowserSession();
    if (!state.currentUser) return;
    if (readOffline()) await save(false);
    el('dialog').close();
}

export function startCommunityApp() {
    if (initialized || !window.isSecureContext || !window.navigator?.serviceWorker) return;
    initialized = true;
    onSessionEnd(removeSnapshot);
    const worker = watchInstall();
    if (!state.currentUser) {
        removeSnapshot();
        return;
    }
    const snapshot = readOffline();
    if (snapshot && snapshot.reference === state.currentUser.sessionRef) save(false);
    status();
    worker.then(registration => {
        if (!registration || !state.currentUser) return;
        toggleElement(el('options'), true);
        startBrowserPush(registration);
    });
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', reconnect);
    window.addEventListener('storage', event => {
        if (event.key === 'dems_offline_v1') {
            sequence++;
            el('save').disabled = false;
            status();
        }
    });
    el('dialog').addEventListener('cancel', event => event.preventDefault());
    if (navigator.onLine === false) goOffline();
}

registerActions({
    saveOffline: input => input.checked ? save(true) : removeSnapshot(),
    installCommunityApp: async () => {
        const offer = prompt;
        prompt = null;
        toggleElement(el('install'), false);
        if (!offer) return;
        try { await offer.prompt(); }
        catch { showToast('Die Installation ist gerade nicht verfügbar.', 'info'); }
    },
    updateCommunityApp: () => {
        pendingWorker?.postMessage({ type: 'DEMS_UPDATE' });
        pendingWorker = null;
        toggleElement(el('update'), false);
        showToast('Das Update gilt beim nächsten Laden. Speichere zuerst deine offenen Eingaben.', 'info');
    }
});
