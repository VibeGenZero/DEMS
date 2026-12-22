// Wording shared by the Discord post and the web board, so both read the same.
// Pure: no ctx, no database.

const MAX_FACTS = 3;
// "Modus: Koop" from a preset choice; the name is free text set by admins
const FACT = /^([A-Za-zÄÖÜäöüß][\wÄÖÜäöüß .-]{0,23}): (.+)$/;

/**
 * Split a round's note into the mode, up to three facts and the free comment.
 *
 * @param {{ platform?: string, note?: string }} round -> Stored round.
 * @returns {{ subtitle: string, facts: Array<{ name: string, value: string }>, comment: string }}
 *   -> subtitle "Mode · Platform" (or "Alle Plattformen"), facts in note order, the rest of the note.
 */
function describe(round) {
    let mode = '';
    const facts = [];
    const rest = [];
    for (const part of String(round.note || '').split(' · ').map(p => p.trim()).filter(Boolean)) {
        const fact = FACT.exec(part);
        if (fact && !mode && fact[1].toLowerCase() === 'modus') mode = fact[2];
        else if (fact && facts.length < MAX_FACTS) facts.push({ name: fact[1], value: fact[2] });
        else rest.push(part);
    }
    // Presets repeat the mode in their note, e.g. "Battle Royale – Squad bis zu 4 Spieler."
    const comment = rest
        .map(part => (mode && part.startsWith(mode + ' – ') ? part.slice(mode.length + 3) : part))
        .filter(part => part !== mode)
        .join(' · ');
    return { subtitle: [mode, round.platform, round.language, round.style].filter(Boolean).join(' · ') || 'Alle Plattformen', facts, comment };
}

/**
 * Free seats as a short label.
 *
 * @param {number} count -> Taken seats.
 * @param {number} size -> All seats.
 * @returns {string} -> "3 Plätze frei", "1 Platz frei" or "Voll".
 */
function vacancy(count, size) {
    const free = size - count;
    if (free <= 0) return 'Voll';
    return free + (free === 1 ? ' Platz frei' : ' Plätze frei');
}

// The five gamertag fields of the Discord form and the web profile (a Discord form holds at most five).
const TAG_PLATFORMS = ['Steam', 'Epic Games', 'Battle.net', 'Riot Games', 'Xbox'];

module.exports = { describe, vacancy, TAG_PLATFORMS };
