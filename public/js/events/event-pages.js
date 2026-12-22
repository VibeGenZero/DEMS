/** Follow the existing paginated API. Keep already loaded rows if a later page fails. */
export async function fetchEventPages(url) {
    const data = new Map();
    let timeZone;
    let canManage = false;
    let totalPages = 1;
    let limited = false;
    for (let page = 1; page <= totalPages; page++) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        let res, result;
        try {
            res = await fetch(page === 1 ? url : url + '&page=' + page, { signal: controller.signal });
            result = await res.json();
        } catch { /* The same retry action covers a timeout, network error or incomplete JSON. */ }
        finally { clearTimeout(timeout); }
        if (!res?.ok || !Array.isArray(result?.data)) {
            if (page === 1 || res?.status === 401) throw Object.assign(new Error('Events konnten nicht geladen werden.'), { status: res?.status });
            limited = true;
            break;
        }
        if (page === 1) {
            timeZone = result.meta?.timeZone;
            canManage = Boolean(result.meta?.canManage);
            totalPages = Math.max(1, Number(result.meta?.totalPages) || 1);
        }
        const before = data.size;
        for (const event of result.data) data.set(event.id, event);
        if (data.size === before && page < totalPages) { limited = true; break; }
        if (page === totalPages && data.size < result.meta?.total) limited = true;
    }
    return { data: [...data.values()], timeZone, limited, canManage };
}
