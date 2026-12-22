/** A single request at a time for the active page. Explicit validators stay in memory only. */
let current;
const READ_TIMEOUT_MS = 10000;
const MAX_DELAY_MS = 120000;

/** Dispose the route's pending request, timer and browser listeners. */
export function stopLiveRefresh() {
    current?.();
}

/**
 * Poll while this route is visible. Apply only new snapshots of the same view revision.
 * @param {string} url -> Same-origin URL selected by the host.
 * @param {object} options -> apply(data), status(message), optional ready(), revision() and interval in ms.
 * @returns {Function} -> Only stops this subscription.
 */
export function watchLive(url, { apply, status, denied, ready = () => true, revision = () => 0, interval = 20000 }) {
    if (!document.visibilityState || !window.removeEventListener) return () => {};
    stopLiveRefresh();
    const hash = window.location.hash;
    let timer, controller, version;
    let retryAt = 0, failures = 0;
    current = stop;
    const valid = () => current === stop && window.location.hash === hash;
    const visible = () => valid() && document.visibilityState === 'visible';
    const online = () => window.navigator.onLine !== false;
    const listeners = [[document, 'visibilitychange'], [window, 'online'], [window, 'offline'], [window, 'focus']];

    function stop() {
        if (current !== stop) return;
        current = undefined;
        clearTimeout(timer);
        controller?.abort();
        for (const [target, event] of listeners) target.removeEventListener(event, resume);
    }
    function schedule(delay) {
        clearTimeout(timer);
        if (visible() && online()) timer = setTimeout(poll, Math.max(delay, retryAt - Date.now()));
    }
    function resume() {
        clearTimeout(timer);
        if (!valid()) return stop();
        if (!online()) status('Offline. Die Anzeige wird bei Verbindung aktualisiert.');
        if (!visible() || !online()) return controller?.abort();
        if (controller) return;
        if (retryAt > Date.now()) return schedule(0);
        poll();
    }
    async function poll() {
        if (controller || !visible() || !online()) return;
        if (!ready()) return schedule(interval);
        const snapshot = revision();
        controller = new AbortController();
        const { signal } = controller;
        const timeout = setTimeout(() => controller?.abort(), READ_TIMEOUT_MS);
        const headers = version ? { 'If-None-Match': version } : {};
        try {
            const response = await fetch(url, { signal, headers, cache: 'no-store' });
            if (!visible() || signal.aborted || snapshot !== revision() || !ready()) return;
            if ([401, 403, 404].includes(response.status)) {
                denied?.(response.status);
                status(response.status === 401 ? 'Bitte erneut anmelden.' : response.status === 403
                    ? 'Kein Zugriff mehr auf diese Ansicht.' : 'Diese Ansicht ist nicht mehr verfügbar.');
                return stop();
            }
            if (response.status === 429) {
                const delay = Number(response.headers.get('Retry-After')) * 1000;
                retryAt = Date.now() + Math.max(interval, Number.isFinite(delay) ? delay : 0);
                status('Zu viele Anfragen. Die Anzeige wird nach der Wartezeit aktualisiert.');
                return;
            }
            if (response.status !== 304) {
                if (!response.ok) throw new Error();
                const tag = response.headers.get('ETag');
                if (!tag || tag !== version) {
                    const data = await response.json();
                    if (!visible() || signal.aborted || snapshot !== revision() || !ready()) return;
                    apply(data);
                    version = tag;
                }
            }
            failures = retryAt = 0;
            status('');
        } catch {
            if (visible() && online()) {
                failures++;
                status('Aktualisierung fehlgeschlagen. Die letzte Anzeige bleibt sichtbar. Wir versuchen es erneut.');
            }
        } finally {
            clearTimeout(timeout);
            controller = undefined;
            schedule(Math.min(MAX_DELAY_MS, interval * 2 ** Math.min(failures, 4)));
        }
    }

    for (const [target, event] of listeners) target.addEventListener(event, resume);
    if (!online()) resume();
    else schedule(interval);
    return stop;
}
