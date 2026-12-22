/** Browser UI for approved channels. The only external resource is an explicit Twitch link. */
export function register(ui) {
    const { escapeHtml: esc, showToast } = ui.helpers;
    const field = key => document.getElementById('streaming-' + key);
    let revision = 0, pending = false, stop, expiryTimer;
    const expiredText = 'Der letzte Live-Status ist abgelaufen. Bitte aktualisiere die Anzeige.';

    function expire() {
        field('live').replaceChildren();
        field('message').textContent = expiredText;
    }
    function display(snapshot) {
        clearTimeout(expiryTimer);
        const { live, channels, text, subscribed, expiresAt } = snapshot;
        field('message').textContent = text;
        const markup = live.filter(item => /^[a-z0-9_]{1,25}$/.test(item.login)).map(item =>
            '<div class="' + (live.length === 1 ? 'col-12' : 'col-12 col-md-6 col-xl-4') + '">' +
            '<article class="glass-card card-padded text-break h-100"><h3 class="h5">' + esc(item.name) + '</h3>' +
            '<p class="mb-1">' + esc(item.title || 'Live') + '</p><small class="text-secondary">Seit ' +
            esc(new Date(item.startedAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })) + '</small>' +
            '<div class="mt-2"><a class="btn btn-primary" href="https://www.twitch.tv/' + esc(item.login) +
            '" rel="noopener noreferrer" target="_blank">Auf Twitch öffnen <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a></div></article></div>'
        ).join('');
        if (field('live').dataset.markup !== markup || !field('live').childElementCount) {
            field('live').innerHTML = markup;
            field('live').dataset.markup = markup;
        }
        if (live.length) {
            const remaining = Date.parse(expiresAt) - Date.now();
            if (!(remaining > 0)) expire();
            else expiryTimer = setTimeout(expire, Math.min(120000, remaining));
        }
        const list = field('options');
        const key = JSON.stringify(channels);
        if (list.dataset.channels !== key) {
            list.innerHTML = channels.map(item =>
                '<label class="d-flex align-items-center gap-2 text-break"><input type="checkbox" class="form-check-input m-0" ' +
                'data-change="p:streaming:toggle" data-channel="' + esc(item.id) + '">' + esc(item.name) + '</label>').join('');
            list.dataset.channels = key;
        }
        field('alerts').hidden = !channels.length;
        for (const checkbox of list.querySelectorAll('input')) checkbox.checked = subscribed.includes(checkbox.dataset.channel);
    }
    async function refresh() {
        const current = ++revision;
        pending = true;
        try {
            const value = await ui.api.get('/status');
            if (current !== revision) return;
            field('notice').textContent = '';
            display(value);
        } catch {
            if (current === revision) field('notice').textContent = 'Abruf fehlgeschlagen. Bitte versuche es erneut.';
        } finally { if (current === revision) pending = false; }
    }
    async function toggle(input) {
        const current = ++revision;
        const enabled = input.checked;
        input.disabled = pending = true;
        try {
            await ui.api.put('/alerts', { channelId: input.dataset.channel, enabled });
            if (current === revision) showToast(enabled ? 'Live-Hinweis aktiviert.' : 'Live-Hinweis ausgeschaltet.', 'success');
        } catch (error) {
            input.checked = !enabled;
            showToast(error.message, 'danger');
        } finally {
            input.disabled = false;
            if (current === revision) {
                pending = false;
                input.focus({ preventScroll: true });
            }
        }
    }

    ui.actions.register({ refresh, toggle });
    ui.addPage({
        title: 'Livestreams', access: 'member',
        render(container) {
            container.innerHTML = '<div class="d-grid gap-3">' +
                '<div><div class="page-actions justify-content-between"><p class="mb-0 text-secondary" role="status" id="streaming-message">Kanäle werden geprüft …</p>' +
                '<button type="button" class="btn btn-secondary" data-click="p:streaming:refresh">' +
                '<i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Aktualisieren</button></div>' +
                '<div id="streaming-notice" class="text-warning" role="status"></div></div><div class="row g-3" id="streaming-live"></div>' +
                '<section id="streaming-alerts" class="glass-card card-padded" hidden><h3 class="h5">Live-Hinweise</h3>' +
                '<p>Wähle die Kanäle aus, für die du in DEMS einen Hinweis zum Start einer Übertragung möchtest.</p>' +
                '<div class="d-grid gap-2" id="streaming-options"></div></section></div>';
            stop?.();
            stop = ui.api.watch('/status', {
                revision: () => revision, ready: () => !pending, apply: display,
                status: message => { field('notice').textContent = message; }
            });
            return refresh();
        },
        leave() { revision++; stop?.(); clearTimeout(expiryTimer); }
    });
}
