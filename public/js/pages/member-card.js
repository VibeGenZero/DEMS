import { avatar, statusChip } from '../core/components.js';
import { escapeHtml } from '../core/ui.js';

export function communityImage(image) {
    if (!image?.id) return '';
    return `<img class="community-banner" src="/api/site/media/${escapeHtml(image.id)}" alt="${escapeHtml(image.alt)}">`;
}

const tagGroups = { games: 'Spiele', interests: 'Interessen', platforms: 'Plattformen' };

export function renderMemberCard(profile) {
    const tags = Object.entries(tagGroups).filter(([key]) => profile[key]?.length).map(([key, label]) =>
        `<div><dt>${label}</dt><dd class="community-tags">${profile[key].map(item => statusChip(item)).join('')}</dd></div>`);
    if (profile.playTimes) tags.push(`<div><dt>Spielzeiten</dt><dd>${escapeHtml(profile.playTimes)}</dd></div>`);
    if (profile.gamertags) tags.push(`<div><dt>Gamertags</dt><dd>${escapeHtml(profile.gamertags)}</dd></div>`);
    if (profile.badges?.length) {
        const chips = profile.badges.map(badge => statusChip(badge.name, { icon: 'award', tone: 'accent' })).join('');
        tags.push(`<div><dt>Badges</dt><dd class="community-tags">${chips}</dd></div>`);
    }
    return `<article class="glass-card community-card">
        ${communityImage(profile.banner)}
        <div class="d-flex align-items-center gap-3">
            ${avatar({ name: profile.displayName, url: profile.avatar, size: 'lg' })}
            <h3 class="profile-heading mb-0">${escapeHtml(profile.displayName)}</h3>
        </div>
        ${profile.description ? `<p class="community-intro">${escapeHtml(profile.description)}</p>` : ''}
        ${tags.length ? `<dl class="mb-0">${tags.join('')}</dl>` : ''}
        ${!tags.length && !profile.banner && !profile.description ? '<p class="text-secondary mb-0">Keine weiteren Angaben freigegeben.</p>' : ''}
    </article>`;
}
