/** Mouse coordinates relative to the stationary link. Limit depth on wide list rows. */
export function cardPose({ left, top, width, height }, { clientX, clientY }) {
    if (!width || !height) return null;
    const x = Math.max(0, Math.min(clientX - left, width));
    const y = Math.max(0, Math.min(clientY - top, height));
    return {
        x, y,
        pitch: (1 - 2 * y / height) * Math.min(2.5, 600 / height),
        yaw: (2 * x / width - 1) * Math.min(2.5, 850 / width)
    };
}

/** One delegated handler for both overview layouts. Flight copies and previews stay level. */
export function initCardTilt(root) {
    const grid = root.getElementById('events-grid');
    if (!grid || !window.matchMedia || typeof MutationObserver !== 'function') return;
    const mouse = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    let link, face, box, point, frame;

    function clear() {
        if (!link) return;
        if (frame != null) cancelAnimationFrame(frame);
        face.classList.remove('is-tilted');
        for (const name of ['--card-x', '--card-y', '--card-tilt']) face.style.removeProperty(name);
        link = face = box = point = frame = null;
    }

    function paint() {
        frame = null;
        // Only the child moves. Its transform cannot change these coordinates.
        box ??= link.getBoundingClientRect();
        const pose = cardPose(box, point);
        if (!pose) return clear();
        face.style.setProperty('--card-x', `${pose.x}px`);
        face.style.setProperty('--card-y', `${pose.y}px`);
        face.style.setProperty('--card-tilt', `rotateX(${pose.pitch}deg) rotateY(${pose.yaw}deg)`);
        face.classList.add('is-tilted');
    }

    grid.addEventListener('pointermove', event => {
        if (event.pointerType !== 'mouse' || !event.isTrusted || event.buttons || !mouse.matches
            || root.documentElement.dataset.motion === 'reduce') return clear();
        const next = event.target.closest('a.event-card[data-event-id]:not(.is-flying)');
        if (next !== link) clear();
        if (!next) return;
        link = next;
        face ??= link.querySelector('.event-card-surface');
        point = event;
        frame ??= requestAnimationFrame(paint);
    }, { passive: true });
    grid.addEventListener('pointerout', event => {
        if (link && !link.contains(event.relatedTarget)) clear();
    });

    // Capture before the card flight measures the banner or clones the face.
    for (const event of ['pointerdown', 'pointercancel', 'click', 'keydown', 'focusin', 'visibilitychange', 'scroll']) {
        root.addEventListener(event, clear, { capture: true, passive: true });
    }
    for (const event of ['blur', 'resize', 'hashchange', 'pagehide']) window.addEventListener(event, clear);
    mouse.addEventListener('change', () => { if (!mouse.matches) clear(); });
    const changes = new MutationObserver(clear);
    changes.observe(root.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
    changes.observe(grid, { childList: true, attributes: true, attributeFilter: ['class', 'style'] });
}
