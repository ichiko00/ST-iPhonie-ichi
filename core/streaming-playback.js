const chatOf = ctx => String(ctx?.getCurrentChatId?.() ?? ctx?.chatId ?? '').replace(/\.jsonl$/i, '');
const reply = message => message && !message.is_user && !message.is_system && typeof message.mes === 'string' && message.mes.trim();
const rewrites = new Set(['swipe', 'regenerate', 'continue']);

/** Only a completed generation may start automatic reading. Render/sync events never create a turn. */
export function createStreamingPlayback({context, enabled, busy = () => false, activity = () => 0,
  play, error = () => {}, delay = 180, maxChecks = 700, schedule = setTimeout, unschedule = clearTimeout}) {
  let turn = null, timer = null, closed = false;
  function cancel() {
    if (timer !== null) unschedule(timer);
    timer = null;
    turn = null;
  }
  function current(value) { return !closed && turn === value && value.chat === chatOf(context()); }
  function candidate(value) {
    const messages = context()?.chat || [], id = messages.length - 1, message = messages[id];
    if (!reply(message)) return null;
    const changed = message !== value.message || message.mes !== value.raw || message.swipe_id !== value.swipe;
    if (id < value.length && !(id === value.length - 1 && changed &&
      (value.user || !String(value.raw || '').trim() || rewrites.has(value.type)))) return null;
    return {id, message, raw: message.mes, swipe: message.swipe_id};
  }
  function queue(value) {
    if (!current(value) || !value.ended || value.played || timer !== null) return;
    timer = schedule(() => {
      timer = null;
      if (!current(value) || !enabled() || value.activity !== activity()) return;
      const next = candidate(value);
      if (busy() || value.pending.size || !next) value.previous = null;
      else if (value.previous && value.previous.id === next.id && value.previous.raw === next.raw &&
        value.previous.swipe === next.swipe && (value.previous.message === next.message ||
          !!next.message.send_date && next.message.send_date === value.previous.message.send_date && next.message.name === value.previous.message.name)) {
        value.played = true;
        try { Promise.resolve(play(next.id)).catch(error); } catch (err) { error(err); }
        return;
      } else value.previous = next;
      if (++value.checks < maxChecks) queue(value);
    }, delay);
  }
  return {
    started(type, _options, dryRun) {
      if (closed || dryRun || type === 'quiet' || type === 'impersonate') return;
      cancel();
      const ctx = context(), messages = ctx?.chat || [], message = messages.at(-1), chat = chatOf(ctx);
      if (!chat) return;
      turn = {chat, type, length: messages.length, message, raw: message?.mes, swipe: message?.swipe_id,
        user: !!message?.is_user, pending: new Set(), checks: 0, ended: false, played: false};
    },
    ended(stopped = false) {
      if (stopped) { cancel(); return; }
      if (!turn || turn.ended) return;
      turn.ended = true;
      turn.activity = activity();
      if (enabled()) queue(turn);
    },
    // Wait for work already requested by the existing reply pipeline; never request extra text/tag generation.
    waitFor(id, job) {
      const value = turn;
      if (!value || !current(value) || value.played || !job || Number(id) !== (context()?.chat?.length || 0) - 1) return;
      value.pending.add(job);
      const done = () => { value.pending.delete(job); };
      Promise.resolve(job).then(done, done);
    },
    changed(event, id) {
      if (event === 'CHAT_CHANGED' || turn?.ended && (event === 'MESSAGE_DELETED' ||
        event === 'MESSAGE_SWIPED' && (id == null || !Number.isInteger(Number(id)) || Number(id) >= turn.length - 1))) cancel();
    },
    cancel,
    dispose() { closed = true; cancel(); },
  };
}
