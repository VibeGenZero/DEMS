import { state } from '../core/state.js';

export async function communityRequest(url, method = 'GET', body, signal) {
    const options = { method, signal, cache: 'no-store' };
    if (method !== 'GET') {
        options.headers = { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': state.csrfToken };
        options.body = JSON.stringify(body || {});
    }
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok) {
        const error = new Error(data.error || 'Die Anfrage ist fehlgeschlagen.');
        error.status = response.status;
        throw error;
    }
    return data;
}
