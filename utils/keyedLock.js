/**
 * Serialize async work for each key within DEMS's single process.
 * Each caller gets its own namespace. A lock is not reentrant.
 */
function createKeyedLock() {
    const chains = new Map();
    return function withLock(key, fn) {
        const previous = chains.get(key) || Promise.resolve();
        const result = previous.then(() => fn());
        const tail = result.then(() => undefined, () => undefined);
        chains.set(key, tail);
        tail.then(() => {
            if (chains.get(key) === tail) chains.delete(key);
        });
        return result;
    };
}

module.exports = { createKeyedLock };
