// Tavern-side host for the Journal (手账) RPG HUD app.
// Reads MVU variables + prose status blocks + optional Story facts + VN sprites + Wardrobe wears,
// manages per-chat independent manual/extracted entries, jumps to tavern floors, and injects queued actions once.

import { computeChatAnchor, resolveChatId, resolveChatScope } from './core/journal/chat-identity.js';
import {storyHash} from './core/story-sync.js';
import {socialStoryText} from './core/social.js';
import { extractMvuFromChat, parseMvuState } from './core/journal/mvu-parser.js';
import {
  JOURNAL_ACTION_MAX,
  emptyManualStore,
  normalizeManualStore,
  buildJournalView,
  journalActionPrompt,
  buildJournalExtractPrompt,
  parseJournalExtractReply,
} from './core/journal/model.js';

const META_KEY = 'stIphonieJournal';
const clip = (s, max = 100) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const normItemKey = s => String(s || '').trim().toLowerCase().replace(/[\s「」『』“”"'·・,，。.、()（）【】[\]]+/g, '');

export function createJournalHost({
  context,
  settings,
  backend,
  vnHost = () => null,
  notice = () => {},
} = {}) {
  const pendingByChat = new Map();
  let extracting = false;
  let disposed = false;
  const ctxOf = () => { try { return context?.() || null; } catch { return null; } };
  const userName = () => {
    const c = ctxOf();
    return String(c?.name1 || backend?.userName?.() || '我').trim() || '我';
  };
  const cardName = () => {
    const c = ctxOf();
    if (!c) return '';
    if (c.groupId) return String(c.groups?.find?.(g => g.id === c.groupId)?.name || '').trim();
    return String(c.name2 || c.characters?.[c.characterId]?.name || '').trim();
  };
  const chatKey = (c = ctxOf()) => {
    const save = backend.saveKey(), id = resolveChatId(c);
    if (!save || !id || !Array.isArray(c?.chat) || !c.chat.length || !c.chatMetadata) return '';
    return JSON.stringify([save, resolveChatScope(c), id]);
  };
  const emit = (detail = {}) => {
    if (disposed) return;
    try { backend?.emit?.('journal', detail); } catch { /* ignore */ }
  };

  const floorAnchor = (chat, floor) => {
    if (!Array.isArray(chat) || !Number.isInteger(floor) || floor < 0 || floor >= chat.length) return '';
    const m = chat[floor];
    return m && typeof m === 'object' ? computeChatAnchor([null, m]) : '';
  };

  function readManualStore() {
    const c = ctxOf(), key = chatKey(c);
    const raw = c?.chatMetadata?.[META_KEY];
    if (!key || !raw || raw.ownerChatId !== resolveChatId(c) || raw.ownerScope !== resolveChatScope(c)) return emptyManualStore();
    const store = normalizeManualStore(raw);
    const changed = store.extractedFloor >= 0 && (
      store.extractedFloor >= c.chat.length ||
      raw.extractedFloorHash && raw.extractedFloorHash !== storyHash(c.chat[store.extractedFloor]?.mes) ||
      !raw.extractedFloorHash && raw.extractedFloorAnchor && raw.extractedFloorAnchor !== floorAnchor(c.chat, store.extractedFloor)
    );
    if (changed) {
      store.items = store.items.filter(x => x.from === 'manual');
      store.quests = store.quests.filter(x => x.from === 'manual');
      store.places = store.places.filter(x => x.from === 'manual');
      store.notes = Object.fromEntries(Object.entries(store.notes).filter(([, v]) => v?.from === 'manual'));
      store.world = {time:'', weather:'', location:store.places.find(x => x.isCurrent)?.name || ''};
      store.extractedFloor = -1;
    }
    return store;
  }

  function writeManualStore(next) {
    const normalized = normalizeManualStore(next);
    const c = ctxOf();
    if (!chatKey(c)) throw Error('请先打开一个酒馆聊天');
    c.chatMetadata[META_KEY] = {
      ...normalized, ownerScope:resolveChatScope(c), ownerChatId:resolveChatId(c),
      ownerIntegrity:String(c.chatMetadata.integrity || ''), ownerAnchor:computeChatAnchor(c.chat),
      extractedFloorAnchor:floorAnchor(c.chat, normalized.extractedFloor),
      extractedFloorHash:normalized.extractedFloor < 0 ? '' : storyHash(c.chat[normalized.extractedFloor]?.mes),
    };
    (c.saveMetadataDebounced || c.saveChat)?.call(c)?.catch?.(error => backend.reportDiagnostic?.('手账存档', error, 'warn'));
    return normalized;
  }

  function actionsFor(key = chatKey()) {
    return [...(pendingByChat.get(key) || [])];
  }

  async function snapshot() {
    const c = ctxOf(), key = chatKey(c);
    const chat = key ? c.chat : [];
    const spacePending = !!backend?.here?.()?.pending;
    const roles = !key || spacePending ? [] : (backend?.rolesHere?.() || settings?.()?.routes || []);
    const knownNames = [
      key ? cardName() : '',
      ...roles.map(r => r?.name).filter(Boolean),
    ];

    const extracted = extractMvuFromChat(chat, key ? c.chatMetadata : null);
    const mvu = extracted.current
      ? parseMvuState(extracted.current, extracted.previous, {
        knownNames,
        userName: userName(),
        floor: extracted.floor,
        source: extracted.source,
      })
      : null;

    let wears = [];
    try {
      const w = key ? await backend.wardrobe?.() : null;
      if (Array.isArray(w?.wears)) wears = w.wears;
    } catch { /* wardrobe optional */ }

    if (disposed || chatKey() !== key) throw Error('当前聊天已切换，请重试');
    const vn = vnHost?.();
    const recentSlice = chat.slice(-40);
    const recentCorpus = recentSlice.map(m => String(m?.mes || '')).join('\n');
    const chatNames = [];
    const seenChatNames = new Set();
    const pushChatName = raw => {
      const n = String(raw || '').trim();
      if (!n || seenChatNames.has(n)) return;
      seenChatNames.add(n);
      chatNames.push(n);
    };
    for (const msg of recentSlice) {
      if (!msg || msg.is_system || msg.is_user) continue;
      if (msg.name) pushChatName(msg.name);
    }
    for (const r of roles) {
      const rn = String(r?.name || '').trim();
      if (!rn) continue;
      const firstToken = rn.split(/[\s·・•‧\-—_,，/]+/)[0];
      if (recentCorpus.includes(rn) || (firstToken && firstToken.length >= 2 && recentCorpus.includes(firstToken))) {
        pushChatName(rn);
      }
    }

    const view = buildJournalView({
      mvu,
      manual: readManualStore(),
      roles,
      wears,
      chatNames,
      userName: userName(),
      cardName: key ? cardName() : '',
      pendingActions: actionsFor(key),
      totalFloors: chat.length,
      spriteOf: name => vn?.bookSprite?.(name) || '',
    });
    return {...view, extracting, chatKey: key};
  }

  function setItemPhoto(itemName, photoId = '') {
    const key = normItemKey(itemName);
    if (!key) throw Error('请先选择物品');
    const store = readManualStore();
    if (photoId) store.itemPhotos[key] = clip(photoId, 80);
    else delete store.itemPhotos[key];
    store.updatedAt = Date.now();
    writeManualStore(store);
    emit({ kind: 'manual' });
    return snapshot();
  }

  function setAction({ kind, label, note = '', remove = false } = {}) {
    const cleanKind = ['item', 'place', 'quest'].includes(kind) ? kind : '';
    const cleanLabel = clip(label, 80);
    if (!cleanKind || !cleanLabel) return actionsFor();
    const key = chatKey();
    if (!key) throw Error('请先打开一个酒馆聊天');
    const id = `${cleanKind}:${cleanLabel.toLowerCase()}`;
    const current = [...(pendingByChat.get(key) || [])];
    const idx = current.findIndex(a => a.id === id);
    if (remove) {
      if (idx >= 0) current.splice(idx, 1);
    } else if (idx >= 0) {
      current[idx] = { id, kind: cleanKind, label: cleanLabel, note: clip(note, 100), at: Date.now() };
    } else {
      if (current.length >= JOURNAL_ACTION_MAX) current.shift();
      current.push({ id, kind: cleanKind, label: cleanLabel, note: clip(note, 100), at: Date.now() });
    }
    if (current.length) pendingByChat.set(key, current);
    else pendingByChat.delete(key);
    emit({ kind: 'actions' });
    return [...current];
  }

  function clearActions() {
    pendingByChat.delete(chatKey());
    emit({ kind: 'actions' });
    return [];
  }

  /** One-shot injection hook called by index.js inject(type, options, dryRun). */
  function storyPlan(type = '', dryRun = false) {
    const key = chatKey();
    const list = key ? pendingByChat.get(key) || [] : [];
    if (!list.length) return [];
    const text = journalActionPrompt(list, userName());
    if (!text) return [];
    if (type && !['quiet', 'impersonate'].includes(type) && !dryRun) {
      const used = [...list];
      pendingByChat.delete(key);
      const summary = used.map(a => `${a.kind === 'item' ? '出示' : a.kind === 'place' ? '前往' : '推进'}「${a.label}」`).join('、');
      try { notice(`手账行动已带进这次正文：${summary}`); } catch { /* ignore */ }
      emit({ kind: 'actions' });
    }
    return [{ key: 'myphone.entry.journal', text, position: 1, depth: 1, role: 0 }];
  }

  function assertOwner(key) { if (!key || key !== chatKey()) throw Error('当前聊天已切换，请重新打开手账'); }

  function saveManual(payload = {}) {
    const store = readManualStore();
    const kind = payload.kind;
    const now = Date.now();
    const id = clip(payload.id || '', 64) || `jm_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    if (kind === 'item') {
      const name = clip(payload.name, 60);
      if (!name) throw Error('请填写物品名称');
      const entry = {
        id,
        name,
        count: Math.max(1, Math.min(9999, Math.round(Number(payload.count) || 1))),
        owner: clip(payload.owner || 'me', 40) || 'me',
        description: clip(payload.description || '', 240),
        from: 'manual',
        at: now,
      };
      const idx = store.items.findIndex(x => x.id === id);
      if (idx >= 0) store.items[idx] = entry; else store.items.unshift(entry);
    } else if (kind === 'quest') {
      const name = clip(payload.name, 80);
      if (!name) throw Error('请填写任务或线索标题');
      const entry = {
        id,
        name,
        status: ['active', 'done', 'failed'].includes(payload.status) ? payload.status : 'active',
        description: clip(payload.description || '', 260),
        deadline: clip(payload.deadline || '', 40),
        participants: String(payload.participants || '').split(/[、,，;；\s]+/).map(s => s.trim()).filter(Boolean).slice(0, 8),
        from: 'manual',
        at: now,
      };
      const idx = store.quests.findIndex(x => x.id === id);
      if (idx >= 0) store.quests[idx] = entry; else store.quests.unshift(entry);
    } else if (kind === 'place') {
      const name = clip(payload.name, 50);
      if (!name) throw Error('请填写地点名称');
      const isCurrent = !!payload.isCurrent;
      if (isCurrent) {
        for (const p of store.places) p.isCurrent = false;
        store.world.location = name;
      }
      const entry = {
        id,
        name,
        description: clip(payload.description || '', 220),
        isCurrent,
        people: String(payload.people || '').split(/[、,，;；\s]+/).map(s => s.trim()).filter(Boolean).slice(0, 8),
        from: 'manual',
        at: now,
      };
      const idx = store.places.findIndex(x => x.id === id);
      if (idx >= 0) store.places[idx] = entry; else store.places.unshift(entry);
    } else if (kind === 'note') {
      const name = clip(payload.name, 40);
      if (!name) throw Error('请填写角色名');
      store.notes[name] = {
        situation: clip(payload.situation || '', 180),
        attitude: clip(payload.attitude || '', 120),
        goal: clip(payload.goal || '', 140),
        secret: clip(payload.secret || '', 160),
        memo: clip(payload.memo || '', 240),
        from: 'manual',
      };
    } else {
      throw Error('未知的手账记录类型');
    }
    store.updatedAt = now;
    writeManualStore(store);
    emit({ kind: 'manual' });
    return snapshot();
  }

  function deleteManual(kind, id) {
    const store = readManualStore();
    if (kind === 'item') store.items = store.items.filter(x => x.id !== id);
    else if (kind === 'quest') store.quests = store.quests.filter(x => x.id !== id);
    else if (kind === 'place') store.places = store.places.filter(x => x.id !== id);
    else if (kind === 'note') delete store.notes[String(id || '')];
    store.updatedAt = Date.now();
    writeManualStore(store);
    emit({ kind: 'manual' });
    return snapshot();
  }

  async function extractFromStory() {
    if (extracting) throw Error('正在整理手账，请稍候');
    const c = ctxOf(), key = chatKey(c);
    if (!key) throw Error('请先打开一个酒馆聊天');
    const chat = c.chat, lastFloor = chat.length - 1;
    const recentVersion = rows => storyHash(JSON.stringify(rows?.slice(-10).map(m => [m?.mes,m?.is_user,m?.is_system,m?.extra?.isHidden])));
    const version = recentVersion(chat);
    const recent = [];
    for (let i = Math.max(0, chat.length - 10); i < chat.length; i++) {
      const m = chat[i];
      if (!m || m.is_system || m.extra?.isHidden) continue;
      const text = socialStoryText(m.mes).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      recent.push({ floor: i, speaker: m.is_user ? userName() : String(m.name || cardName() || '角色'), text });
    }
    if (!recent.length) throw Error('当前聊天里还没有可供整理的正文');
    extracting = true;
    emit({ kind: 'extracting', extracting: true });
    try {
      const prompt = buildJournalExtractPrompt({ recentMessages: recent.slice(-8), userName: userName(), cardName: cardName() });
      const answer = await backend.generateText(c, { use: 'journal', prompt, trimNames: false, responseLength: 2048 });
      if (disposed || chatKey() !== key || context()?.chat?.length !== lastFloor + 1 || recentVersion(context()?.chat) !== version) throw Error('正文已变化，请重新整理手账');
      const parsed = parseJournalExtractReply(answer);
      const prev = readManualStore();
      // Preserve user-written manual entries while replacing older auto-extracted entries.
      const merged = emptyManualStore();
      merged.updatedAt = Date.now();
      merged.extractedFloor = lastFloor;
      merged.world = {
        time: parsed.world.time || prev.world.time,
        weather: parsed.world.weather || prev.world.weather,
        location: parsed.world.location || prev.world.location,
      };
      merged.items = [...prev.items.filter(x => x.from === 'manual'), ...parsed.items];
      merged.quests = [...prev.quests.filter(x => x.from === 'manual'), ...parsed.quests];
      merged.places = [...prev.places.filter(x => x.from === 'manual'), ...parsed.places];
      merged.notes = { ...parsed.notes };
      merged.itemPhotos = { ...(prev.itemPhotos || {}) };
      for (const [k, v] of Object.entries(prev.notes)) if (v?.from === 'manual') merged.notes[k] = v;
      writeManualStore(merged);
      notice('已根据最近正文更新手账');
      return snapshot();
    } finally {
      extracting = false;
      emit({ kind: 'extracting', extracting: false });
    }
  }

  function jumpFloor(floor) {
    const idx = Number(floor);
    if (!Number.isInteger(idx) || idx < 0) return false;
    try {
      const el = globalThis.document?.querySelector?.(`#chat .mes[mesid="${idx}"]`);
      if (!el) return false;
      el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      if (typeof el.animate === 'function') {
        el.animate([
          { boxShadow: '0 0 0 0 rgba(58,156,240,0)' },
          { boxShadow: '0 0 0 3px rgba(58,156,240,.65)' },
          { boxShadow: '0 0 0 0 rgba(58,156,240,0)' },
        ], { duration: 1400, easing: 'ease-out' });
      }
      return true;
    } catch { return false; }
  }

  function notifyStoryChanged() {
    emit({ kind: 'story' });
  }

  function dispose() {
    disposed = true;
    pendingByChat.clear();
  }

  return {
    snapshot,
    assertOwner,
    setAction,
    clearActions,
    storyPlan,
    saveManual,
    deleteManual,
    setItemPhoto,
    extractFromStory,
    jumpFloor,
    notifyStoryChanged,
    dispose,
  };
}
