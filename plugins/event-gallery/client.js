export function register(ui) {
    const { escapeHtml: esc, emptyState, showToast, showConfirmDialog } = ui.helpers;
    const field = id => document.getElementById('gallery-' + id);
    const date = value => new Date(value).toLocaleDateString('de-DE', { dateStyle: 'medium' });
    const participants = 'Nur Teilnehmende';
    const members = 'Alle Mitglieder';
    const albumName = album => esc(album.title) + ' · ' + esc(date(album.startDate));
    let current, busy = false;

    function editor(albums) {
        const choices = albums.filter(album => album.canUpload);
        if (!choices.length) return '';
        return `<section class="glass-card card-padded mb-3">
            <h2 class="h5">Bild einreichen</h2>
            <div class="row g-2">
                <label class="col-12 col-md-6">Termin<select class="form-select mt-1" id="gallery-event">${choices.map(album =>
                    `<option value="${esc(album.eventId)}">${albumName(album)}</option>`).join('')}</select></label>
                <label class="col-12 col-md-6">Sichtbar nach Freigabe für<select class="form-select mt-1" id="gallery-audience">
                    <option value="participants">${participants}</option>
                    <option value="members">${members}</option>
                </select></label>
                <label class="col-12 col-md-6">Bild bis 5 MB<input type="file" id="gallery-file" class="form-control mt-1" accept="image/png,image/jpeg,image/gif,image/webp" required></label>
                <label class="col-12 col-md-6">Alternativtext<input id="gallery-alt" class="form-control mt-1" maxlength="300" required placeholder="Was zeigt das Bild?"></label>
            </div>
            <p class="small text-secondary mt-2">Bis zur Freigabe sehen nur du und die Moderation dein Bild. Reiche nur Bilder ein, die du mit allen ausgewählten Personen teilen darfst.</p>
            <button type="button" class="btn btn-primary" id="gallery-submit" data-click="p:event-gallery:submit">Zur Prüfung einreichen</button>
        </section>`;
    }

    function image(item, queued = false) {
        const id = esc(item.id);
        const preview = esc(ui.api.imageUrl('/images/' + item.id + '/preview'));
        const scope = item.audience === 'members' ? members : participants;
        const state = { approved: 'Freigegeben', pending: 'In Prüfung', rejected: 'Abgelehnt' }[item.status];
        return `<div class="col-12 col-md-6 col-xl-4" data-gallery-image="${id}">
            <figure class="glass-card card-padded text-break">
                ${queued ? `<p class="small">${albumName(item)} · ${esc(item.submitter)}</p>` : ''}
                <img id="gallery-photo-${id}" class="img-fluid rounded" loading="lazy" src="${preview}" alt="${esc(item.alt)}">
                <figcaption class="my-2">${esc(item.alt)}<br><span class="text-secondary small">${state} · ${scope}</span></figcaption>
                <div class="page-actions">
                    <button class="btn btn-sm btn-secondary" type="button" id="gallery-expand-${id}" aria-pressed="false"
                        data-id="${id}" data-click="p:event-gallery:expand">Vergrößern</button>
                    ${queued ? `<button class="btn btn-sm btn-primary" type="button" id="gallery-approve-${id}" data-id="${id}"
                        data-status="approved" data-click="p:event-gallery:review">Freigeben</button>
                        <button class="btn btn-sm btn-secondary" type="button" data-id="${id}"
                        data-status="rejected" data-click="p:event-gallery:review">Ablehnen</button>` : ''}
                    ${item.own || ui.user.isAdmin ? `<button class="btn btn-sm btn-secondary" type="button" data-id="${id}"
                        data-click="p:event-gallery:remove">${item.own ? 'Zurückziehen' : 'Entfernen'}</button>` : ''}
                </div>
            </figure>
        </div>`;
    }

    async function draw(root, focus) {
        const { albums, queue } = await ui.api.get('/albums');
        if (root !== current) return;
        const visible = albums.filter(album => album.images.length);
        const sections = visible.map(album => `<section class="mb-3"><h2 class="h5 text-break">${albumName(album)}</h2>
            <div class="row g-2">${album.images.map(item => image(item)).join('')}</div></section>`).join('');
        root.innerHTML = `${editor(albums)}
            ${queue.length ? `<section class="mb-3"><h2 class="h5">Zur Prüfung (${queue.length})</h2>
                <div class="row g-2">${queue.map(item => image(item, true)).join('')}</div></section>` : ''}
            ${sections || (queue.length ? '' : emptyState({ icon: 'images', title: 'Noch keine Bilder', text: 'Freigegebene Bilder erscheinen hier nach Termin sortiert.' }))}`;
        if (focus) (field(focus) || field('file') || root).focus();
    }

    async function change(action) {
        if (busy) return;
        const root = current;
        busy = true;
        try {
            const focus = await action();
            if (current === root && focus) await draw(root, focus);
        } catch (error) {
            if (root === current) showToast(error.message, 'danger');
        } finally { busy = false; }
    }

    ui.actions.register({
        submit() {
            if (!field('file').reportValidity() || !field('alt').reportValidity()) return;
            return change(async () => {
                const { id } = await ui.api.upload('/albums/' + encodeURIComponent(field('event').value),
                    field('file').files[0], { alt: field('alt').value, audience: field('audience').value });
                return (ui.user.isAdmin ? 'approve-' : 'expand-') + id;
            });
        },
        expand(button) {
            const id = button.dataset.id;
            const large = button.getAttribute('aria-pressed') !== 'true';
            button.setAttribute('aria-pressed', String(large));
            button.textContent = large ? 'Verkleinern' : 'Vergrößern';
            const card = button.closest('[data-gallery-image]');
            card.classList.toggle('col-md-6', !large);
            card.classList.toggle('col-xl-4', !large);
            field('photo-' + id).src = ui.api.imageUrl('/images/' + id + (large ? '' : '/preview'));
        },
        review(button) {
            const { id, status } = button.dataset;
            return change(async () => {
                await ui.api.put('/images/' + encodeURIComponent(id), { status });
                return 'expand-' + id;
            });
        },
        remove(button) {
            const id = button.dataset.id;
            return change(async () => {
                if (!await showConfirmDialog('Bild und Vorschau dauerhaft entfernen?', 'Bild entfernen', { danger: true })) return;
                await ui.api.delete('/images/' + encodeURIComponent(id));
                return 'file';
            });
        }
    });
    ui.addPage({
        access: 'member', title: 'Eventgalerie', tab: { label: 'Galerie', icon: 'bi-images' },
        async render(container) {
            container.innerHTML = '<div id="gallery-root" tabindex="-1" role="region" aria-label="Eventbilder"></div>';
            current = field('root');
            await draw(current);
        },
        leave() { current = null; }
    });
}
