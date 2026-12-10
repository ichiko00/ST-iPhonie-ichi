function fnv1a(text) {
    const source = String(text || '');
    let hash = 2166136261;
    for (let i = 0; i < source.length; i++) {
        hash ^= source.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

export function resolveChatId(context) {
    if (!context || typeof context !== 'object') return '';
    if (typeof context.getCurrentChatId === 'function') {
        try {
            const live = String(context.getCurrentChatId() ?? '').trim();
            if (live) return live;
        } catch { /* fall back to property */ }
    }
    return String(context.chatId ?? context.chat_id ?? '').trim();
}

export function resolveChatScope(context) {
    if (!context || typeof context !== 'object') return '';
    if (context.groupId !== undefined && context.groupId !== null && context.groupId !== '') {
        return `group:${context.groupId}`;
    }
    const charStable = context.characters?.[context.characterId]?.avatar
        || context.character?.avatar
        || context.name2
        || (context.characterId !== undefined && context.characterId !== null ? String(context.characterId) : '');
    return charStable ? `character:${charStable}` : '';
}

function anchorEntry(chat, i) {
    const m = chat?.[i];
    if (!m || typeof m !== 'object') return null;
    return [
        i,
        !!m.is_user,
        String(m.name || '').trim(),
        String(m.send_date || '').trim(),
        String(m.mes || '').slice(0, 160),
    ];
}

/** Stable fingerprint of the first post-greeting turn (floor 1).
 * Two saves of the same character share floor 0 (greeting) but diverge at floor 1;
 * using only floor 1 keeps the anchor invariant as a brand-new chat grows from 2 → 3 → N floors. */
export function computeChatAnchor(chat) {
    if (!Array.isArray(chat) || chat.length < 2) return '';
    const first = anchorEntry(chat, 1);
    return first ? fnv1a(JSON.stringify([first])) : '';
}
