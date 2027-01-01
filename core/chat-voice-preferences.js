function metadataOf(ctx) {
  return ctx?.getCurrentChatId?.() && ctx.chatMetadata ? ctx.chatMetadata : null;
}

/** Existing chat metadata travels with the tavern's own chat save. */
export function chatVoicePreferences(ctx, defaultReadTranslations = true) {
  const meta = metadataOf(ctx);
  return {
    available: !!meta,
    voiceOnly: meta?.myPhoneVoiceOnly === true,
    streamingPlayback: meta?.myPhoneStreamingPlayback === true,
    readTranslations: typeof meta?.myPhoneReadTranslations === 'boolean'
      ? meta.myPhoneReadTranslations
      : defaultReadTranslations !== false,
  };
}

/** Give old and new chats their own initial value when they are opened. */
export function initializeChatReadTranslations(ctx, defaultReadTranslations) {
  const meta = metadataOf(ctx);
  if (!meta || typeof meta.myPhoneReadTranslations === 'boolean') return;
  meta.myPhoneReadTranslations = defaultReadTranslations !== false;
  ctx.saveMetadataDebounced?.();
}

export function saveChatReadTranslations(ctx, enabled) {
  const meta = metadataOf(ctx);
  if (!meta) throw Error('请先打开一个聊天');
  const value = enabled === true;
  if (meta.myPhoneReadTranslations === value) return false;
  meta.myPhoneReadTranslations = value;
  ctx.saveMetadataDebounced?.();
  return true;
}

export function saveChatStreamingPlayback(ctx, enabled) {
  const meta = metadataOf(ctx);
  if (!meta) throw Error('请先打开一个聊天');
  const value = enabled === true;
  if ((meta.myPhoneStreamingPlayback === true) === value) return false;
  meta.myPhoneStreamingPlayback = value;
  ctx.saveMetadataDebounced?.();
  return true;
}
