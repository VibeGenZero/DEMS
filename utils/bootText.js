/**
 * Text the dots of the boot screen form (design 2026-12-01): `DEM_SYSTEM`, the
 * Discord server name or an own text, chosen by an admin in System › Server.
 *
 * One document `appearance/config`: `{ mode, customText, updatedAt, updatedBy }`.
 * The own text is kept when another mode is chosen, so switching back keeps it.
 * The cached copy is exact because DEMS runs as one process.
 */
const { db, doc, getDoc, setDoc } = require('../firebaseAdmin');

const SETTINGS_DOC = ['appearance', 'config'];
const BOOT_TEXT_DEFAULT = 'DEM_SYSTEM';
const BOOT_TEXT_MAX_LENGTH = 24;
const BOOT_TEXT_MODES = ['dems', 'server', 'custom'];

let cached;

/** Error of saveBootSettings: `code` is `invalid_mode`, `empty_text` or `too_long`. */
class BootTextError extends Error {
    constructor(code) {
        super(code);
        this.code = code;
    }
}

/**
 * The stored choice with defaults.
 *
 * @returns {Promise<{ mode: string, customText: string }>}
 */
async function getBootSettings() {
    if (cached === undefined) {
        const snap = await getDoc(doc(db, ...SETTINGS_DOC));
        const stored = snap.exists() ? snap.data() : {};
        cached = {
            mode: BOOT_TEXT_MODES.includes(stored.mode) ? stored.mode : 'dems',
            customText: typeof stored.customText === 'string' ? stored.customText : ''
        };
    }
    return { ...cached };
}

/**
 * Store the choice of an admin.
 *
 * @param {{ mode: string, customText?: string }} input -> Submitted choice.
 * @param {string} by -> User id of the admin.
 * @returns {Promise<{ mode: string, customText: string }>} -> The stored choice (text trimmed).
 * @throws {BootTextError} -> `invalid_mode`, `empty_text` (own text chosen but empty) or `too_long`.
 */
async function saveBootSettings(input, by) {
    const { mode, customText } = input || {};
    if (!BOOT_TEXT_MODES.includes(mode)) throw new BootTextError('invalid_mode');
    const text = typeof customText === 'string' ? customText.trim() : '';
    if (mode === 'custom' && !text) throw new BootTextError('empty_text');
    if (text.length > BOOT_TEXT_MAX_LENGTH) throw new BootTextError('too_long');

    await setDoc(doc(db, ...SETTINGS_DOC), { mode, customText: text, updatedAt: new Date().toISOString(), updatedBy: by || null });
    cached = { mode, customText: text };
    return { ...cached };
}

/**
 * The text the dots form.
 *
 * @param {{ mode?: string, customText?: string }} settings -> getBootSettings().
 * @param {string} serverName -> Resolved server name (utils/serverName.js).
 * @returns {string} -> Never empty; DEM_SYSTEM when the chosen source is empty.
 */
function resolveBootText(settings, serverName) {
    const mode = settings && settings.mode;
    if (mode === 'server') return String(serverName || '').trim() || BOOT_TEXT_DEFAULT;
    if (mode === 'custom') return String(settings.customText || '').trim() || BOOT_TEXT_DEFAULT;
    return BOOT_TEXT_DEFAULT;
}

/** Drop the cache, so the next read goes to the database (tests). */
function forgetBootSettings() {
    cached = undefined;
}

module.exports = {
    BOOT_TEXT_DEFAULT,
    BOOT_TEXT_MAX_LENGTH,
    BOOT_TEXT_MODES,
    BootTextError,
    getBootSettings,
    saveBootSettings,
    resolveBootText,
    forgetBootSettings
};
