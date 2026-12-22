/** Personal scores never leave the server. All progress is community-wide or per event. */
export function register(ui) {
    const { escapeHtml: esc, emptyState, showToast } = ui.helpers;
    const element = id => document.getElementById('goal-' + id);
    let current, busy = false;

    function editor({ events, zone, channel }, date) {
        const options = events.map(event =>
            `<option value="${esc(event.id)}">${esc(event.title)} · ${esc(date(event.startDate))}</option>`).join('');
        return `<section class="glass-card card-padded mb-3">
            <h2 class="h5">Ziel anlegen</h2>
            <div class="row g-2">
                <label class="col-12 col-md-6">Titel<input id="goal-title" class="form-control mt-1" maxlength="80" required></label>
                <label class="col-12 col-sm-6 col-md-3">Zielwert<input id="goal-target" class="form-control mt-1" type="number" min="1" max="1000000" value="100" required></label>
                <label class="col-12 col-sm-6 col-md-3">Zieltyp<select id="goal-type" class="form-select mt-1"><option value="checkins">Check-ins</option><option value="participations">Teilnahmen</option></select></label>
                <label class="col-12 col-md-6">Start (${esc(zone)})<input id="goal-start" class="form-control mt-1" type="datetime-local" required></label>
                <label class="col-12 col-md-6">Ende (${esc(zone)})<input id="goal-end" class="form-control mt-1" type="datetime-local" required></label>
                <label class="col-12">Zielgruppe<select id="goal-event" class="form-select mt-1" data-change="p:challenges:audience">
                    <option value="">Gesamte Community</option><optgroup label="Nur Teilnehmende dieses Termins">${options}</optgroup>
                </select></label>
            </div>
            <p class="small text-secondary mt-2">Das Ende zählt nicht mit. Teilnahmen zählen nach Abschluss eines Events, bei aktiviertem Check-in nur mit Bestätigung.</p>
            <div class="d-flex flex-wrap gap-3 mb-3">
                <label><input id="goal-active" type="checkbox" class="form-check-input" checked> Aktiv</label>
                ${channel ? '<label><input id="goal-notify" type="checkbox" class="form-check-input"> Erfolg in Discord melden (nur Community)</label>' : ''}
            </div>
            <button type="button" class="btn btn-primary" id="goal-create" data-click="p:challenges:create">Ziel anlegen</button>
        </section>`;
    }
    function card(item, date) {
        const id = esc(item.id);
        const hours = Math.max(1, Math.ceil((Date.parse(item.end) - Date.now()) / 3600000));
        const remaining = hours > 24 ? Math.ceil(hours / 24) + ' Tage' : hours + ' Std.';
        const state = item.active === false ? 'Pausiert' : item.phase === 'upcoming' ? 'Geplant'
            : item.phase === 'ended' ? 'Beendet' : 'Noch ' + remaining;
        const audience = item.audience === 'community' ? 'Community' : 'Teilnehmende' + (item.eventTitle ? ' · ' + item.eventTitle : '');
        const label = item.type === 'checkins' ? 'Check-ins' : 'Teilnahmen';
        return `<article class="glass-card card-padded text-break" data-goal="${id}">
            <div class="d-flex flex-wrap gap-2 justify-content-between align-items-center">
                <h3 id="goal-name-${id}" class="h5 m-0">${esc(item.title)}</h3><span class="chip">${esc(state)}</span>
            </div>
            <p class="small text-secondary mt-2">${esc(audience)} · ${esc(date(item.start))} bis ${esc(date(item.end))}</p>
            <strong>${item.count} von ${item.target} ${label}${item.count >= item.target ? ' · Geschafft!' : ''}</strong>
            <progress class="w-100" aria-labelledby="goal-name-${id}" max="${item.target}" value="${Math.min(item.target, item.count)}"></progress>
            ${ui.user.isAdmin ? `<button type="button" class="btn btn-sm btn-secondary mt-2" data-click="p:challenges:toggle"
                data-id="${id}" id="goal-switch-${id}" data-next="${!item.active}">${item.active ? 'Pausieren' : 'Aktivieren'}</button>` : ''}
        </article>`;
    }

    async function draw(root, focus) {
        const data = await ui.api.get('/goals');
        if (root !== current) return;
        const date = value => new Date(value).toLocaleString('de-DE', { timeZone: data.zone, dateStyle: 'medium', timeStyle: 'short' });
        const cards = data.goals.map(goal => card(goal, date)).join('');
        root.innerHTML = `<p class="text-secondary">Wir zählen gemeinsam. Einzelne Beiträge bleiben privat.</p>
            ${ui.user.isAdmin ? editor(data, date) : ''}
            <div class="d-grid gap-3">${cards || emptyState({ icon: 'flag', title: 'Noch keine Ziele', text: 'Sobald ein Ziel veröffentlicht wird, siehst du hier den Fortschritt.' })}</div>`;
        if (focus) element('switch-' + focus)?.focus();
    }
    async function change(action) {
        if (busy) return;
        busy = true;
        const root = current;
        try {
            const id = await action();
            if (root === current) await draw(root, id);
        } catch (error) {
            if (root === current) showToast(error.message, 'danger');
        } finally { busy = false; }
    }
    ui.actions.register({
        audience(field) {
            const notify = element('notify');
            if (!notify) return;
            notify.disabled = !!field.value;
            if (notify.disabled) notify.checked = false;
        },
        create() {
            if (Array.from(current.querySelectorAll('input[required]')).some(field => !field.reportValidity())) return;
            const eventId = element('event').value;
            return change(async () => (await ui.api.post('/goals', {
                title: element('title').value, target: Number(element('target').value), type: element('type').value,
                start: element('start').value, end: element('end').value, active: element('active').checked,
                eventId, audience: eventId ? 'participants' : 'community', notify: !!element('notify')?.checked
            })).id);
        },
        toggle(button) {
            const id = button.dataset.id;
            return change(async () => {
                await ui.api.put('/goals/' + encodeURIComponent(id), { active: button.dataset.next === 'true' });
                return id;
            });
        }
    });
    ui.addPage({
        access: 'member', title: 'Gemeinsame Ziele', tab: { label: 'Ziele', icon: 'bi-flag' },
        async render(container) {
            container.innerHTML = '<div id="goal-root"></div>';
            current = element('root');
            await draw(current);
        },
        leave() { current = null; }
    });
}
