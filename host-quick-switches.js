export const QUICK_SWITCH_BUTTON = 'myphone-qr-switches';

/** QR Assistant discovers registered buttons by their DOM IDs and forwards clicks. */
export function registerQuickSwitchButton(win) {
  if (!Array.isArray(win.qrAssistantExtensionApi)) {
    if (win.qrAssistantExtensionApi != null) return () => {};
    win.qrAssistantExtensionApi = [];
  }
  const registry = win.qrAssistantExtensionApi;
  const existing = registry.find(item => item.dom_id === QUICK_SWITCH_BUTTON);
  if (existing) return () => {};
  const entry = {dom_id: QUICK_SWITCH_BUTTON, group_name: 'MyPhone', button_name: 'MyPhone 开关'};
  registry.push(entry);
  return () => {
    const index = registry.indexOf(entry);
    if (index >= 0) registry.splice(index, 1);
  };
}

export function createQuickSwitches({doc = document, preferences, setReadTranslations, setVoiceOnly, setStreamingPlayback, notice}) {
  const dialog = doc.createElement('dialog');
  dialog.id = 'myphone-quick-switches';
  dialog.setAttribute('aria-labelledby', 'myphone-quick-switch-title');
  dialog.innerHTML = `
    <header>
      <div><strong id="myphone-quick-switch-title">MyPhone 开关</strong><small data-chat-status>当前聊天</small></div>
      <button type="button" data-close aria-label="关闭">×</button>
    </header>
    <label class="myphone-quick-row">
      <span>外语后朗读中文译文</span>
      <input type="checkbox" role="switch" data-preference="readTranslations">
    </label>
    <label class="myphone-quick-row" title="正文生成完毕后自动全文朗读，先缓存约 3 段语音，再边播边加载。默认关闭，按当前聊天保存。">
      <span>流式播放</span>
      <input type="checkbox" role="switch" data-preference="streamingPlayback">
    </label>
    <label class="myphone-quick-row">
      <span>仅语音模式</span>
      <input type="checkbox" role="switch" data-preference="voiceOnly">
    </label>`;
  const translation = dialog.querySelector('[data-preference="readTranslations"]');
  const voice = dialog.querySelector('[data-preference="voiceOnly"]');
  const streaming = dialog.querySelector('[data-preference="streamingPlayback"]');
  const status = dialog.querySelector('[data-chat-status]');

  function refresh() {
    const value = preferences();
    translation.checked = value.readTranslations;
    voice.checked = value.voiceOnly;
    streaming.checked = value.streamingPlayback === true;
    translation.disabled = voice.disabled = streaming.disabled = !value.available;
    status.textContent = value.available ? '当前聊天 · 自动保存' : '请先打开一个聊天';
  }
  function change(set, input) {
    try { set(input.checked); }
    catch (error) { notice(error.message || String(error)); }
    refresh();
  }
  translation.addEventListener('change', () => change(setReadTranslations, translation));
  voice.addEventListener('change', () => change(setVoiceOnly, voice));
  streaming.addEventListener('change', () => change(setStreamingPlayback, streaming));
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  doc.body.append(dialog);
  refresh();
  return {
    open() { refresh(); if (!dialog.open) dialog.showModal(); },
    refresh,
    close() { if (dialog.open) dialog.close(); },
    dispose() { if (dialog.open) dialog.close(); dialog.remove(); },
  };
}
