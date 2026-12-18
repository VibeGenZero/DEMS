// Discord preview of a new round: kept in memory for five minutes after the
// last change, private to its author, consumed once by "Veröffentlichen".
const { randomUUID } = require('node:crypto');
const { clean, startTime, validate } = require('./game');
const { describe, vacancy } = require('./labels');

const LIFETIME = 300000;
const MAX_AHEAD = 30 * 24 * 3600000;
const OFFSETS = [['+15m', 'in 15 Min.'], ['+30m', 'in 30 Min.'], ['+1h', 'in 1 Std.'], ['+2h', 'in 2 Std.']];
const CLOCKS = ['18:00', '19:00', '20:00', '21:00'];
const LENGTHS = { '10m': '10 Min.', '20m': '20 Min.', '30m': '30 Min.', '1h': '1 Std.', '3h': '3 Std.', '24h': '24 Std.' };
const ACTIONS = new Set(['confirm', 'cancel', 'choice', 'capacity', 'startAt', 'length', 'detailsForm', 'detailsSave']);

function drafts({ check, active, avatar }) {
    const pending = new Map();
    const format = (time, timezone, options) => new Intl.DateTimeFormat('de-DE', { timeZone: timezone, ...options }).format(time);

    // Next start choices in the server time zone; a typed start that is not in the list comes last.
    function startOptions(current, timezone, now) {
        const day = (time) => format(time, timezone, { dateStyle: 'short' });
        const list = [
            { value: 'now', label: 'Sofort' },
            ...OFFSETS.map(([value, label]) => ({ value, label })),
            ...CLOCKS.map((clock) => ({
                value: clock,
                label: (day(startTime(clock, now, timezone)) === day(now) ? 'heute ' : 'morgen ') + clock + ' Uhr'
            }))
        ];
        if (current && !list.some((item) => item.value === current)) {
            const time = startTime(current, now, timezone);
            const label = format(time, timezone, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            list.push({ value: current, label: label + ' Uhr' });
        }
        return list;
    }

    function checkStart(start, timezone, now = Date.now()) {
        if (!start || start === 'now') return undefined;
        const time = startTime(start, now, timezone);
        check(
            Number.isFinite(time) && time >= now - 60000 && time <= now + MAX_AHEAD,
            'Startzeit bitte als 20:00, +2h oder Datum in den nächsten 30 Tagen angeben.'
        );
        return start;
    }

    const note = (draft) =>
        [draft.game.note, ...Object.entries(draft.selection).map(([key, value]) => key + ': ' + value)].filter(Boolean).join(' · ');

    function render(token, draft) {
        const now = Date.now();
        const { game } = draft;
        const begin = draft.start ? startTime(draft.start, now, draft.timezone) : now;
        return {
            preview: true,
            id: token,
            round: {
                game: game.game,
                platform: game.platform,
                shop: game.shop,
                size: game.size,
                ...describe({ platform: game.platform, note: note(draft) }),
                vacancy: vacancy(1, game.size),
                scheduled: begin > now + 60000,
                start: new Date(begin).toISOString(),
                length: LENGTHS[game.duration],
                hostAvatar: draft.avatar
            },
            options: (game.options || []).slice(0, 3).map((o) => ({ name: o.name, choices: o.choices, value: draft.selection[o.name] })),
            seats: game.size,
            start: draft.start || 'now',
            starts: startOptions(draft.start, draft.timezone, now),
            duration: game.duration,
            durations: Object.entries(LENGTHS).map(([value, label]) => ({ value, label }))
        };
    }

    /**
     * Start a preview for a game (preset, own game or slash command).
     *
     * @returns {Promise<Object>} -> Preview result for the bot (`preview: true`).
     */
    async function open(userId, game, start, timezone) {
        for (const [id, row] of pending) if (row.until < Date.now() || row.userId === userId) pending.delete(id);
        const draft = { userId, game, selection: {}, timezone, start: checkStart(start, timezone), until: Date.now() + LIFETIME };
        draft.avatar = await avatar(userId);
        const token = randomUUID();
        pending.set(token, draft);
        return render(token, draft);
    }

    /**
     * Handle a preview action; undefined for anything else.
     *
     * @param {Object} input -> Provider input.
     * @param {Function} play -> Runs a member action as the input's user.
     * @returns {Promise<Object|string|undefined>}
     */
    async function handle(input, play) {
        const { action, id, userId } = input;
        if (!ACTIONS.has(action)) return undefined;
        const draft = pending.get(id);
        check(draft?.userId === userId && draft.until > Date.now(), 'Vorschau abgelaufen. Bitte wähle das Spiel erneut.');
        draft.until = Date.now() + LIFETIME;
        const change = (patch) => ({ ...draft.game, ...validate({ ...draft.game, ...patch }, check) });
        switch (action) {
            case 'cancel':
                pending.delete(id);
                return 'Abgebrochen. Die Runde wurde nicht veröffentlicht.';
            case 'detailsForm':
                return { platform: draft.game.platform || '', note: draft.game.note || '', shop: draft.game.shop || '', start: draft.start || '' };
            case 'confirm': {
                pending.delete(id);
                await play('create', { ...draft.game, note: note(draft), start: draft.start, timezone: draft.timezone });
                const round = (await active()).find((g) => g.host === userId);
                return { published: round?.id, scheduled: Date.parse(round?.start) > Date.now() };
            }
            case 'choice': {
                const option = draft.game.options?.[Number(input.target)];
                check(option?.choices.includes(input.value), 'Ungültige Auswahl.');
                draft.selection[option.name] = input.value;
                break;
            }
            case 'capacity':
                draft.game = change({ size: Number(input.value) });
                break;
            case 'length':
                draft.game = change({ duration: input.value });
                break;
            case 'startAt':
                draft.start = checkStart(input.value, draft.timezone);
                break;
            case 'detailsSave': {
                const fields = input.fields || {};
                const game = change({ platform: fields.platform, note: fields.note, shop: fields.shop });
                draft.start = checkStart(clean(fields.start), draft.timezone);
                draft.game = game;
                break;
            }
        }
        return render(id, draft);
    }

    return { open, handle };
}

module.exports = { drafts };
