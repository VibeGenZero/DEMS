/**
 * Client side of the official plugin „Event einreichen“.
 *
 * Members submit event ideas and see their own list; admins review all
 * submissions, take one over into the event editor or reject it with an
 * optional reason. Markup lives in `assets/view.js`; everything else comes
 * through `ui`.
 */
import {
    CATEGORIES,
    renderAdminList,
    renderAdminTabs,
    renderOwnList,
    renderSubmitForm
} from './assets/view.js';

/**
 * @param {object} ui -> Plugin UI API of the host (`public/js/core/plugins.js`).
 * @returns {void}
 */
export function register(ui) {
    const isAdmin = ui.user.isAdmin;
    const view = {
        shown: false,
        tab: isAdmin ? 'admin' : 'submit',
        filter: 'open',
        openCount: 0,
        ownItems: [],
        adminItems: [],
        rejectingId: '',
        source: null,
        generation: 0,
        busy: false
    };

    const toastError = (err) => ui.helpers.showToast(err.message, 'danger');

    const fieldValue = (id) => {
        const element = document.getElementById(id);
        return element ? String(element.value || '') : '';
    };

    // Admins only: open count for the tab badge and the „Alle Vorschläge“ pill
    async function refreshCounts() {
        if (!isAdmin) return;
        const counts = await ui.api.get('/counts');
        view.openCount = Number(counts && counts.open) || 0;
        ui.setTabBadge(view.openCount);
    }

    async function loadData() {
        if (isAdmin && view.tab === 'admin') {
            const [items] = await Promise.all([ui.api.get(`/?status=${encodeURIComponent(view.filter)}`), refreshCounts()]);
            view.adminItems = Array.isArray(items) ? items : [];
        } else {
            const [own] = await Promise.all([ui.api.get('/mine'), refreshCounts()]);
            view.ownItems = Array.isArray(own) ? own : [];
        }
    }

    // Draws into #es-page, the element render() put into the container of the host
    function draw() {
        const page = view.shown ? document.getElementById('es-page') : null;
        if (!page) return;
        const tabsHtml = isAdmin ? renderAdminTabs({ tab: view.tab, openCount: view.openCount }) : '';
        const bodyHtml = isAdmin && view.tab === 'admin'
            ? renderAdminList(view.adminItems, { filter: view.filter, rejectingId: view.rejectingId }, ui.helpers)
            : renderSubmitForm(CATEGORIES, ui.helpers) + renderOwnList(view.ownItems, ui.helpers);
        page.innerHTML = tabsHtml + bodyHtml;
        if (view.source && view.tab === 'submit') {
            const { prefill } = view.source;
            const title = document.getElementById('es-title');
            title.value = prefill.title;
            document.getElementById('es-description').value = prefill.description;
            document.getElementById('es-category').value = prefill.category;
            const start = new Date(prefill.startDate);
            if (start > new Date()) document.getElementById('es-wished-date').value = prefill.startDate.slice(0, 10);
            const note = document.createElement('p');
            note.className = 'text-secondary';
            note.textContent = 'Aus der Spielersuche · ' + prefill.maxParticipants + ' Plätze · ' + start.toLocaleString('de-DE') +
                (prefill.bannerUrl ? ' · Mit freigegebenem Banner' : '') + '. Es werden keine Anmeldungen übernommen.';
            page.querySelector('.es-form-fields').before(note);
            title.focus();
        }
    }

    async function reload(sourceId) {
        const generation = view.generation;
        try {
            if (sourceId) {
                const draft = await ui.api.get('/game/' + encodeURIComponent(sourceId));
                if (generation !== view.generation) return;
                view.source = draft;
            }
            await loadData();
            if (generation === view.generation) draw();
        } catch (err) {
            if (generation === view.generation) {
                toastError(err);
                if (sourceId) document.getElementById('es-page').innerHTML =
                    '<p role="alert">Diese Spielrunde ist nicht verfügbar.</p><a href="#p/spielesuche">Zur Spielersuche</a>';
            }
        }
    }

    // One request at a time: a double click must not send the same action twice
    async function once(work) {
        if (view.busy) return;
        view.busy = true;
        try {
            await work();
        } catch (err) {
            toastError(err);
        } finally {
            view.busy = false;
        }
    }

    function submit() {
        return once(async () => {
            await ui.api.post('/', {
                title: fieldValue('es-title'),
                description: fieldValue('es-description'),
                wishedDate: fieldValue('es-wished-date'),
                ...(view.source && { gameRef: view.source.ref }),
                category: fieldValue('es-category')
            });
            ui.helpers.showToast('Danke! Dein Vorschlag ist eingereicht.', 'success');
            if (view.source) {
                view.source = null;
                return ui.navigate();
            }
            await reload();
        });
    }

    function withdraw(element) {
        const id = element?.dataset?.id;
        if (!id) return undefined;
        return once(async () => {
            await ui.api.delete(`/${encodeURIComponent(id)}`);
            ui.helpers.showToast('Vorschlag zurückgezogen.', 'success');
            await reload();
        });
    }

    function filter(element) {
        const next = element?.dataset?.filter;
        if (!next) return undefined;
        view.filter = next;
        view.rejectingId = '';
        return reload();
    }

    function showTab(element) {
        const next = element?.dataset?.tab;
        if (next !== 'admin' && next !== 'submit') return undefined;
        view.tab = next;
        view.rejectingId = '';
        return reload();
    }

    function takeOver(element) {
        const item = view.adminItems.find(entry => entry.id === element?.dataset?.id);
        if (!item) return undefined;
        const game = item.gameFields;
        const keepTime = game && (!item.wishedDate || item.wishedDate === game.startDate.slice(0, 10));
        return ui.openEventEditor({
            prefill: {
                title: item.title || '',
                description: item.description || '',
                category: item.category || '',
                ...(game ? { status: 'draft', bannerUrl: game.bannerUrl, maxParticipants: game.maxParticipants,
                    endDate: keepTime ? game.endDate : '' } : {}),
                startDate: keepTime ? game.startDate : item.wishedDate ? item.wishedDate + 'T19:00' : ''
            },
            ref: item.id
        });
    }

    function askReject(element) {
        const id = element?.dataset?.id;
        if (!id) return;
        view.rejectingId = id;
        draw();
    }

    function cancelReject() {
        view.rejectingId = '';
        draw();
    }

    function reject(element) {
        const id = element?.dataset?.id;
        if (!id) return undefined;
        return once(async () => {
            await ui.api.post(`/${encodeURIComponent(id)}/reject`, { reason: fieldValue('es-reject-reason') });
            view.rejectingId = '';
            ui.helpers.showToast('Vorschlag abgelehnt.', 'success');
            await reload();
        });
    }

    ui.actions.register({ submit, withdraw, filter, showTab, takeOver, askReject, reject, cancelReject });

    ui.addPage({
        access: 'member',
        title: 'Event einreichen',
        tab: { label: 'Event einreichen', icon: 'bi-lightbulb' },
        render(container, param) {
            view.generation++;
            view.source = null;
            container.innerHTML = '<div id="es-page" class="es-page"></div>';
            view.shown = true;
            view.rejectingId = '';
            const sourceId = /^spiel-[a-zA-Z0-9_-]+$/.test(param || '') ? param.slice(6) : '';
            if (sourceId) view.tab = 'submit';
            return reload(sourceId);
        },
        leave() {
            view.generation++;
            view.source = null;
            view.shown = false;
            view.rejectingId = '';
        }
    });

    // Badge right after the login, before the tab is opened
    if (isAdmin) refreshCounts().catch(toastError);
}
