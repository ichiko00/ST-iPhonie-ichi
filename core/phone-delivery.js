import {cleanPhoneLine} from './phone-tags.js';
import {sha256Plain} from './hash.js';

// A receipt prefix includes the complete prose version. Only its suffix identifies
// a parsed item, including the block and the occurrence of identical items in it.
export function receiptSlot(receipt) {
  return typeof receipt === 'string' && /^phone:[a-f0-9]{64}\|(\d+:[a-f0-9]{64}:\d+)$/.exec(receipt)?.[1] || '';
}

export function normalizePhoneParts(parts, clean = false) {
  return parts.map(({group, text}) => ({group, text: text.split(/\r?\n/)
    .map(line => line.trim()).filter(Boolean).map(line => clean ? cleanPhoneLine(line) : line).join('\n')}));
}

// Only match a complete, distinctive exchange in the same destination. A new
// image or extra lines may precede/follow it. A slot still needs a live receipt.
export function copiedParts(older, current) {
  const matches = [];
  const distinctive = lines => new Set(lines).size >= 2 ||
    lines.some(line => line.replace(/^[^:：]*[:：]/, '').trim().length >= 24);
  const whole = older.length === current.length && older.every((p, i) =>
    p.group === current[i].group && p.text === current[i].text);
  if (whole && distinctive(older.flatMap(p => p.text.split('\n')))) {
    return older.map((_, i) => [i, i]);
  }
  // A later reply may regroup the same consecutive lines into separate tags.
  // Require the complete sequence, with the destination on every line.
  if (older.length > 1 || current.length > 1) {
    const flatten = parts => parts.flatMap(({group, text}, block) =>
      text.split('\n').map(line => ({group, line, block})));
    const a = flatten(older), b = flatten(current);
    if (a.length > 1 && distinctive(a.map(x => x.line))) {
      const start = b.findIndex((_, k) => k + a.length <= b.length &&
        a.every((x, i) => x.group === b[k+i].group && x.line === b[k+i].line));
      if (start >= 0) {
        const pairs = [];
        for (const [i, x] of a.entries()) {
          const y = b[start+i];
          if (pairs.at(-1)?.[0] !== x.block || pairs.at(-1)?.[1] !== y.block)
            pairs.push([x.block, y.block]);
        }
        return pairs;
      }
    }
  }
  const used = new Set();
  for (const [i, part] of older.entries()) {
    if (!distinctive(part.text.split('\n'))) continue;
    const j = current.findIndex((p, k) => !used.has(k) && p.group === part.group &&
      ('\n' + p.text + '\n').includes('\n' + part.text + '\n'));
    if (j >= 0) { used.add(j); matches.push([i, j]); }
  }
  return matches;
}

// A fresh device may have the old portable thread but no local swipe archive.
// Verify the original receipt against today's phone blocks and the OLD prose version.
export function legacyReceiptMatches(row, message, parts, cache) {
  const receipts = receiptSlot(message.storyReceipt) ? [message.storyReceipt] : row.phoneReceipts;
  if (!receipts?.length) return false;
  const header = [row.space || '', row.save || '', message.story, message.storyVer];
  const key = JSON.stringify(header);
  if (!cache.has(key)) {
    const raw = parts.map(({group, text}) => ({group, text}));
    const normal = normalizePhoneParts(raw);
    const variants = JSON.stringify(normal) === JSON.stringify(raw) ? [raw] : [normal, raw];
    const prefixes = variants.map(value => {
      const bytes = new TextEncoder().encode(JSON.stringify([...header, value]));
      return 'phone:' + Array.from(sha256Plain(bytes), b => b.toString(16).padStart(2, '0')).join('') + '|';
    });
    cache.set(key, prefixes);
  }
  return receipts.some(value => receiptSlot(value) && cache.get(key).some(prefix => value.startsWith(prefix)));
}

// Two devices can assign different UUIDs to one delivery. Never equate untagged
// messages by text, or fold different floors, senders, versions or repetitions.
export function uniqueDeliveries(messages, read) {
  const slots = new Map(), keep = new Set();
  // A device on the previous version may know the prose version only.
  const known = new Map();
  for (const m of messages) if (m.storyPhone && m.storyVer) known.set(m.story + '|' + m.storyVer, m.storyPhone);
  for (const m of messages) {
    const slot = typeof m.story === 'string' && m.story.startsWith('mp2:') && receiptSlot(m.storyReceipt);
    if (!slot || !m.storyVer || m.kind === 'recall') { keep.add(m.id); continue; }
    const key = JSON.stringify([m.story, m.storyPhone || known.get(m.story + '|' + m.storyVer) || m.storyVer, slot, m.from, m.kind]);
    const prior = slots.get(key);
    if (!prior) { slots.set(key, m); keep.add(m.id); continue; }
    const rank = x => [Number(!!x.photoId), x.updatedAt || 0, -(x.at || 0), x.id];
    const a = rank(prior), b = rank(m), i = a.findIndex((v, n) => v !== b[n]);
    const winner = i >= 0 && b[i] > a[i] ? m : prior;
    if (read.has(prior.id) || read.has(m.id)) read.add(winner.id);
    keep.delete(prior.id);
    keep.add(winner.id);
    slots.set(key, winner);
  }
  return keep.size === messages.length ? messages : messages.filter(m => keep.has(m.id));
}

export function uniqueThread(row) {
  if (!Array.isArray(row.messages) || !row.messages.some(m=>m.storyReceipt)) return row;
  const incoming = list => list.filter(m => m.from !== 'me' && !['system','notice','recall'].includes(m.kind));
  const read = new Set(row.readMessages || []);
  const received = incoming(row.messages);
  for (const m of received.slice(0, Math.max(0, received.length - (row.unread || 0)))) read.add(m.id);
  const messages = uniqueDeliveries(row.messages,read);
  if (messages === row.messages) return row;
  return {...row,messages,readMessages:messages.filter(m=>read.has(m.id)).map(m=>m.id),
    unread:incoming(messages).filter(m=>!read.has(m.id)).length};
}
