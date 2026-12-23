/** A single private history for website and Discord. Never relay body text into a channel. */
const { randomUUID } = require('node:crypto');

const HOUR = 3600000;
const RETENTION = 30 * 24 * HOUR;
const categories = ['allgemein', 'technik', 'event', 'moderation'];
const warning = 'Die Nachricht wurde intern gespeichert. Ohne bestätigte Kanalrechte oder Bot-Verbindung wurde kein Discord-Hinweis gesendet.';
const unknown = 'Diese Anfrage ist nicht verfügbar.';
const validRequest = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(id);
const validTicket = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
const iso = time => new Date(time).toISOString();
const member = { access: 'member' };

exports.register = function register(ctx, now = Date.now) {
    ctx.surfaces.navigation({ id: 'help', title: 'Support', access: 'member', icon: 'bi-headset' });
    // The creation quota and idempotency checks include concurrent requests from either client.
    let pending = Promise.resolve();
    function serial(work) {
        const result = pending.then(work);
        pending = result.catch(() => {});
        return result;
    }

    function fields(body, keys) {
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !keys.includes(key))) {
            throw ctx.httpError(400, 'Ungültige Eingabefelder.');
        }
    }

    function input(body) {
        if (!validRequest(body.requestId) || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 1400 ||
            (body.internal !== undefined && typeof body.internal !== 'boolean')) {
            throw ctx.httpError(400, 'Schreibe eine Nachricht mit bis zu 1.400 Zeichen.');
        }
        return body.text.trim();
    }
    const expired = ticket => ticket.status === 'closed' && Date.parse(ticket.closedAt) + RETENTION <= now();
    const visible = (ticket, actor) => ticket && !expired(ticket) && (actor.team || actor.id === ticket.userId);
    async function actorFor(id, origin) {
        const rights = await ctx.support.access(id);
        if (rights.member === false || (origin === 'discord' && rights.member !== true)) {
            throw ctx.httpError(403, 'Deine Mitgliedschaft konnte nicht bestätigt werden.');
        }
        return { id, origin, team: rights.team === true && rights.member === true, offline: rights.member === null };
    }
    async function find(actor, id) {
        const ticket = validTicket(id) ? await ctx.data.get('tickets', id) : null;
        if (!visible(ticket, actor)) throw ctx.httpError(404, unknown);
        return ticket;
    }
    function summary(ticket, actor) {
        return {
            id: ticket.id, category: ticket.category, status: ticket.status, createdAt: ticket.createdAt,
            updatedAt: actor.team ? ticket.updatedAt : ticket.publicAt, assigned: !!ticket.assignedTo,
            mine: actor.team && ticket.assignedTo === actor.id, own: ticket.userId === actor.id
        };
    }
    function detail(ticket, actor, latest) {
        const messages = ticket.messages.filter(row => !row.internal || (actor.team && actor.origin === 'web'))
            .map(({ id, text, origin, staff, internal, createdAt }) => ({ id, text, origin, staff, internal, createdAt }));
        return {
            ...summary(ticket, actor), team: actor.team, messages,
            ...(latest?.delivery === 'internal' || latest?.delivery === 'pending' ? { warning } : {})
        };
    }
    async function list(actor) {
        const tickets = actor.team ? await ctx.data.list('tickets') : await ctx.data.where('tickets', 'userId', '==', actor.id);
        return {
            team: actor.team, offline: actor.offline,
            tickets: tickets.filter(ticket => visible(ticket, actor)).map(ticket => summary(ticket, actor))
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        };
    }

    async function deliver(ticket, row, actor) {
        // Persist the source ID before external work. A retry or duplicated modal never sends twice.
        await ctx.data.set('tickets', ticket.id, ticket);
        if (row.internal) return detail(ticket, actor, row);
        if (row.staff && ticket.userId !== actor.id) {
            try {
                await ctx.notifications.send({
                    userId: ticket.userId, sourceId: ticket.id, eventKey: row.id,
                    message: 'Das Supportteam hat deine Anfrage beantwortet.', target: { type: 'plugin' }
                });
            } catch { /* The private history remains the source of truth. */ }
        }
        // A member's modal reply is private, so the team needs a neutral signal too.
        if (row.delivery === 'pending') {
            let post = null;
            try {
                if (!actor.offline) post = await ctx.support.signal(ticket.id, row.id);
            } catch { /* No fallback channel. */ }
            row.delivery = post ? 'sent' : 'internal';
            if (post) row.discordMessageId = post;
            await ctx.data.update('tickets', ticket.id, { messages: ticket.messages });
        }
        return detail(ticket, actor, row);
    }

    function buildMessage(actor, body, staff, text) {
        const internal = body.internal === true;
        return {
            id: randomUUID(), sourceId: body.requestId, authorId: actor.id, origin: actor.origin,
            staff, internal, text, createdAt: iso(now()), delivery: internal ? 'note' : staff && actor.origin === 'discord' ? 'received' : 'pending'
        };
    }
    function duplicate(ticket, actor, body, text) {
        const existing = ticket.messages.find(row => row.origin === actor.origin && row.authorId === actor.id && row.sourceId === body.requestId);
        if (!existing) return null;
        if (existing.text !== text || existing.internal !== (body.internal === true) ||
            (body.category && body.category !== ticket.category)) throw ctx.httpError(409, 'Diese Nachricht wurde bereits verarbeitet.');
        return detail(ticket, actor, existing);
    }
    async function create(actor, body) {
        fields(body, ['category', 'text', 'requestId']);
        if (!categories.includes(body.category)) throw ctx.httpError(400, 'Wähle Allgemein, Technik, Event oder Moderation.');
        const text = input(body);
        const existing = await ctx.data.where('tickets', 'userId', '==', actor.id);
        for (const ticket of existing) {
            if (expired(ticket)) continue;
            const result = duplicate(ticket, actor, body, text);
            if (result) return result;
        }
        if (existing.filter(ticket => Date.parse(ticket.createdAt) > now() - HOUR).length >= 3) {
            throw ctx.httpError(429, 'Du kannst innerhalb einer Stunde höchstens drei Anfragen eröffnen.');
        }
        const row = buildMessage(actor, body, false, text);
        return deliver({
            id: randomUUID(), category: body.category, userId: actor.id, assignedTo: null, status: 'open',
            createdAt: row.createdAt, updatedAt: row.createdAt, publicAt: row.createdAt, messages: [row]
        }, row, actor);
    }
    async function reply(actor, id, body) {
        fields(body, ['text', 'internal', 'requestId']);
        const ticket = await find(actor, id);
        if (body.internal && (!actor.team || actor.origin !== 'web')) throw ctx.httpError(403, 'Notizen sind nur für das Supportteam.');
        const text = input(body);
        const existing = duplicate(ticket, actor, body, text);
        if (existing) return existing;
        if (ticket.status === 'closed') throw ctx.httpError(409, 'Die Anfrage ist geschlossen.');
        if (ticket.messages.length >= 200) throw ctx.httpError(409, 'Der Verlauf ist voll. Eröffne bitte eine neue Anfrage.');
        const row = buildMessage(actor, body, actor.team && (body.internal || actor.id !== ticket.userId), text);
        ticket.messages.push(row);
        ticket.updatedAt = row.createdAt;
        if (!row.internal) ticket.publicAt = row.createdAt;
        if (row.staff) await ctx.audit('reply', actor.id, row.internal ? 'Interne Supportnotiz erstellt' : 'Supportanfrage beantwortet');
        return deliver(ticket, row, actor);
    }
    async function change(actor, id, body) {
        fields(body, ['action']);
        const ticket = await find(actor, id);
        const { action } = body;
        if (action !== 'close' && !actor.team) throw ctx.httpError(403, 'Hierfür ist das Supportteam zuständig.');
        if ((action === 'reopen') !== (ticket.status === 'closed')) throw ctx.httpError(409, 'Der Status hat sich bereits geändert.');
        if (action === 'close') {
            ticket.status = 'closed';
            ticket.closedAt = iso(now());
        } else if (action === 'claim') {
            if (ticket.assignedTo && ticket.assignedTo !== actor.id && (await ctx.support.access(ticket.assignedTo)).team) {
                throw ctx.httpError(409, 'Ein Teammitglied hat die Anfrage bereits übernommen.');
            }
            ticket.status = 'working';
            ticket.assignedTo = actor.id;
        } else if (action === 'reopen' || (action === 'release' && ticket.assignedTo === actor.id)) {
            ticket.status = 'open';
            ticket.assignedTo = null;
            ticket.closedAt = null;
        } else throw ctx.httpError(400, 'Diese Änderung ist nicht möglich.');
        ticket.updatedAt = ticket.publicAt = iso(now());
        await ctx.data.set('tickets', ticket.id, ticket);
        if (actor.team) await ctx.audit(action, actor.id, 'Supportstatus geändert');
        return detail(ticket, actor);
    }

    const asMember = (user, fn) => serial(async () => fn(await actorFor(user.id, 'web')));
    ctx.routes.get('/tickets', member, ({ user }) => asMember(user, list));
    ctx.routes.get('/tickets/:id', member, ({ user, params }) => asMember(user, async actor => detail(await find(actor, params.id), actor)));
    ctx.routes.post('/tickets', member, ({ user, body }) => asMember(user, actor => create(actor, body)));
    ctx.routes.post('/tickets/:id/messages', member, ({ user, params, body }) => asMember(user, actor => reply(actor, params.id, body)));
    ctx.routes.put('/tickets/:id', member, ({ user, params, body }) => asMember(user, actor => change(actor, params.id, body)));
    ctx.support.register(input => serial(async () => {
        const actor = await actorFor(input.userId, 'discord');
        const { action, ticketId } = input;
        if (action === 'list') return list(actor);
        if (action === 'view') return detail(await find(actor, ticketId), actor);
        const body = { requestId: input.messageId, text: input.text };
        if (action === 'create') return create(actor, { ...body, category: input.category });
        if (action === 'reply') return reply(actor, ticketId, body);
        throw ctx.httpError(400, 'Unbekannte Aktion.');
    }));

    ctx.hooks.on('clock.tick', () => serial(async () => {
        for (const ticket of await ctx.data.where('tickets', 'status', '==', 'closed')) {
            if (expired(ticket)) await ctx.data.delete('tickets', ticket.id);
        }
    }));
    ctx.hooks.on('member.deleted', ({ userId }) => serial(async () => {
        for (const ticket of await ctx.data.list('tickets')) {
            if (ticket.userId === userId) { await ctx.data.delete('tickets', ticket.id); continue; }
            const affected = ticket.messages.some(row => row.authorId === userId);
            if (!affected && ticket.assignedTo !== userId) continue;
            if (ticket.assignedTo === userId) {
                ticket.assignedTo = null;
                if (ticket.status === 'working') ticket.status = 'open';
            }
            ticket.messages = ticket.messages.filter(row => row.authorId !== userId);
            await ctx.data.set('tickets', ticket.id, ticket);
        }
    }));
};
