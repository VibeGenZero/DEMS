'use strict';

/**
 * Parses one SSE block (lines between two blank lines).
 * @returns {{ event: string, data: string } | null} null for comment-only or data-less blocks
 */
function parseBlock(block) {
    let event = 'message';
    const data = [];
    for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        let value = colon === -1 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
    }
    return data.length ? { event, data: data.join('\n') } : null;
}

// A fetch abort after the headers may leave the stream open. Cancel the
// reader directly so a silent provider cannot keep the chat slot occupied.
async function* readChunks(body, signal) {
    const reader = body.getReader();
    let closed = false;
    const cancel = () => {
        if (closed) return;
        closed = true;
        reader.cancel(signal?.reason).catch(() => {});
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
        signal?.throwIfAborted();
        while (!closed) {
            const { value, done } = await reader.read();
            signal?.throwIfAborted();
            closed = done;
            if (!done) yield value;
        }
    } finally {
        signal?.removeEventListener('abort', cancel);
        cancel(); // provider sent its stop event before the end of the body
        reader.releaseLock();
    }
}

/**
 * Reads a fetch Response as server-sent events.
 * @param {Response} response
 * @param {AbortSignal} [signal]
 * @returns {AsyncGenerator<{ event: string, data: string }>}
 */
async function* readServerSentEvents(response, signal) {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of readChunks(response.body, signal)) {
        buffer += decoder.decode(chunk, { stream: true });
        buffer = buffer.replace(/\r\n/g, '\n');
        let end;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
            const parsed = parseBlock(buffer.slice(0, end));
            buffer = buffer.slice(end + 2);
            if (parsed) {
                signal?.throwIfAborted();
                yield parsed;
            }
        }
    }
    signal?.throwIfAborted();
    buffer = (buffer + decoder.decode()).replace(/\r\n/g, '\n');
    const rest = parseBlock(buffer);
    if (rest) yield rest;
    signal?.throwIfAborted();
}

module.exports = { readServerSentEvents };
