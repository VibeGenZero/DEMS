const { randomUUID } = require('node:crypto');

// An approved image cannot override explicit privacy on an imported event.
const validEvent = (event, user) => event && !['draft', 'cancelled'].includes(event.status)
    && (user.isAdmin || !(event.private || event.isPrivate || event.hidden || event.visibility === 'private'));
const participant = registration => registration.status === 'accepted';

function canSee(image, user, joined) {
    return image.userId === user.id || user.isAdmin
        || (image.status === 'approved' && (image.audience === 'members' || joined));
}

function register(ctx) {
    // All visibility changes, including withdrawal during moderation, share this queue.
    let pending = Promise.resolve();
    function serialize(work) {
        const result = pending.then(work);
        pending = result.catch(() => {});
        return result;
    }

    async function joined(userId, eventId) {
        return (await ctx.registrations.list({ eventId, userId })).some(participant);
    }
    const missing = () => ctx.httpError(404, 'Bild nicht gefunden.');

    async function albums({ user }) {
        const [events, registrations, images] = await Promise.all([
            ctx.events.list(), ctx.registrations.list({ userId: user.id }), ctx.data.list('images')
        ]);
        const accepted = new Set(registrations.filter(participant).map(r => r.eventId));
        const list = new Map(events.filter(event => validEvent(event, user)).map(event => [event.id, {
            eventId: event.id, title: event.title, startDate: event.startDate,
            canUpload: accepted.has(event.id), images: []
        }]));
        const queue = [];
        for (const image of images.sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
            const album = list.get(image.eventId);
            if (!album || !canSee(image, user, album.canUpload)) continue;
            const { id, status, audience, width, height, alt } = image;
            const own = image.userId === user.id;
            const item = { id, status, audience, width, height, alt, own };
            if (user.isAdmin && status === 'pending') {
                queue.push({ ...item, title: album.title, startDate: album.startDate, submitter: image.name });
            } else {
                album.images.push(item);
            }
        }
        return { albums: [...list.values()].filter(album => album.canUpload || album.images.length), queue };
    }

    async function requireParticipant(user, eventId) {
        if (!validEvent(await ctx.events.get(eventId), user) || !await joined(user.id, eventId))
            throw ctx.httpError(403, 'Nur bestätigte Teilnehmende können Bilder einreichen.');
    }

    async function submit({ user, params, body }) {
        const { eventId } = params;
        const { audience } = body;
        const alt = body.alt?.trim();
        if (!alt || alt.length > 300) throw ctx.httpError(400, 'Bitte gib einen Alternativtext mit höchstens 300 Zeichen ein.');
        if (!['participants', 'members'].includes(audience)) throw ctx.httpError(400, 'Unbekannte Zielgruppe.');
        await requireParticipant(user, eventId);
        const { data, preview, width, height } = await ctx.media.prepare(body.bytes);
        return serialize(async () => {
            await requireParticipant(user, eventId);
            const submitted = await ctx.data.where('images', 'userId', '==', user.id);
            if (submitted.filter(image => image.eventId === eventId).length >= 12)
                throw ctx.httpError(409, 'Pro Event kannst du bis zu zwölf Bilder einreichen.');
            const id = randomUUID();
            // The catalogue is the access gate. Both records use the owner key for host-side account deletion.
            await ctx.data.set('files', id, { userId: user.id, data, preview });
            try {
                await ctx.data.set('images', id, { eventId, userId: user.id, name: user.name, status: 'pending',
                    createdAt: new Date().toISOString(), alt, audience, width, height });
            } catch (error) {
                await ctx.data.delete('files', id);
                throw error;
            }
            return { id };
        });
    }

    function read(preview) {
        return async ({ user, params }) => {
            const image = await ctx.data.get('images', params.id);
            if (!image || !validEvent(await ctx.events.get(image.eventId), user)) throw missing();
            if (!canSee(image, user, await joined(user.id, image.eventId))) throw missing();
            const file = await ctx.data.get('files', image.id);
            if (!file) throw missing();
            return preview ? file.preview : file.data;
        };
    }

    async function decide({ user, params, body }) {
        const image = await ctx.data.get('images', params.id);
        if (!image || !validEvent(await ctx.events.get(image.eventId), user)) throw missing();
        if (!['approved', 'rejected'].includes(body.status)) throw ctx.httpError(400, 'Bitte freigeben oder ablehnen.');
        if (image.status !== 'pending') throw ctx.httpError(409, 'Das Bild wurde bereits geprüft.');
        await ctx.data.update('images', image.id, { status: body.status, reviewedAt: new Date().toISOString() });
        await ctx.audit('image.reviewed', user.id, body.status === 'approved' ? 'Bild freigegeben' : 'Bild abgelehnt', image.id);
        return { ok: true };
    }

    async function remove(id) {
        await ctx.data.delete('images', id);
        await ctx.data.delete('files', id);
    }
    async function revoke({ user, params }) {
        const image = await ctx.data.get('images', params.id);
        if (!image) throw missing();
        if (!user.isAdmin && image.userId !== user.id) {
            if (!validEvent(await ctx.events.get(image.eventId), user)) throw missing();
            throw ctx.httpError(403, 'Du kannst nur eigene Bilder zurückziehen.');
        }
        await remove(image.id);
        if (user.isAdmin) await ctx.audit('image.removed', user.id, 'Bild aus der Galerie entfernt', image.id);
        return { ok: true };
    }

    ctx.routes.get('/albums', { access: 'member' }, albums);
    ctx.routes.post('/albums/:eventId', { access: 'member', image: true }, submit);
    ctx.routes.get('/images/:id', { access: 'member', image: true }, read(false));
    ctx.routes.get('/images/:id/preview', { access: 'member', image: true }, read(true));
    ctx.routes.put('/images/:id', { access: 'admin' }, input => serialize(() => decide(input)));
    ctx.routes.delete('/images/:id', { access: 'member' }, input => serialize(() => revoke(input)));
    ctx.hooks.on('event.deleted', ({ eventId }) => serialize(async () => {
        for (const image of await ctx.data.where('images', 'eventId', '==', eventId)) await remove(image.id);
    }));
}

module.exports = { register };
