const { createKeyedLock } = require('./keyedLock');

// Serialise changes of a page and the media it references in the same process.
const withSiteLock = createKeyedLock();

class SitePageError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function validate(condition, message) {
    if (!condition) throw new SitePageError(400, message);
}

module.exports = { withSiteLock, SitePageError, validate };
