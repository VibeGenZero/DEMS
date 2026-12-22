/** Seed each half so the strongest entries meet as late as possible. */
function bracket(seeds, results) {
    let order = [1, 2];
    while (order.length < seeds.length) {
        const sum = 2 * order.length + 1;
        order = order.flatMap(seed => [seed, sum - seed]);
    }
    const rounds = [];
    let entrants = order.map(seed => seeds[seed - 1]?.id || null);
    while (entrants.length > 1) {
        const round = [];
        for (let i = 0; i < entrants.length; i += 2) {
            const id = (rounds.length + 1) + '-' + (round.length + 1);
            const [a, b] = [entrants[i], entrants[i + 1]];
            // A missing participant after round one is still playing.
            const bye = rounds.length === 0 && (!a || !b);
            const result = results[id];
            const winner = bye ? a || b : a && b && (a === result || b === result) ? result : null;
            round.push({ id, a, b, bye, winner });
        }
        rounds.push(round);
        entrants = round.map(match => match.winner);
    }
    return { rounds, champion: entrants[0] };
}

/** Walk only this match's path to the final, retaining the independent branch. */
function descendants(rounds, id) {
    let [round, index] = id.split('-').map(Number);
    const played = [];
    while (round < rounds.length) {
        index = Math.ceil(index / 2);
        const match = rounds[round][index - 1];
        if (match.winner) played.push(match.id);
        round++;
    }
    return played;
}

module.exports = { bracket, descendants };
