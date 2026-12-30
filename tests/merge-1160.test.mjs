import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderPhoneNotes} from '../core/phone-tags.js';
import {phoneContent} from '../core/story-sync.js';
import {COMPANION_ID, COMPANION_DEFAULT_PATH} from '../core/companion.js';
import {applyPronunciation} from '../core/pronunciation.js';
import {activeText, CHAT_TAVERN} from '../core/llm.js';

test('private phone notes only name senders who addressed the current user', () => {
  const controls = {user: '我', token: 'test', known: new Set(['林'])};
  const note = renderPhoneNotes('<phone>林→我：晚安\n凯→林：早安\n我→林：好</phone>', null, controls);
  assert.match(note, /data-myphone-sender="林"/);
  assert.equal((note.match(/<button/g) || []).length, 1);
  assert.doesNotMatch(note, /凯/);
  assert.equal(renderPhoneNotes('<phone>明→凯：你好</phone>', null, controls), '');
});

test('phone timeline ignores reasoning and accepts the iphonie alias', () => {
  const prompt = '<foundation><phone>林→我：错</phone></foundation><think><phone>林→我：错</phone></think>';
  const value = phoneContent(prompt + '<iphonie>林→我：对</iphonie>');
  assert.doesNotMatch(value, /错/);
  assert.match(value, /林→我：对/);
});

test('companion endpoint matches the actual companion plugin id', () => {
  const manifest = JSON.parse(readFileSync(new URL('../companion/manifest.json', import.meta.url),'utf8'));
  assert.equal(COMPANION_ID, manifest.id);
  assert.equal(COMPANION_DEFAULT_PATH, '/api/plugins/' + manifest.id);
});

test('pronunciation respects disabled groups and individual overrides', () => {
  const dict = {groups:[{id:'cities',enabled:false}],entries:[{find:'重庆',replace:'崇庆',group:'cities'}]};
  assert.equal(applyPronunciation('去重庆', dict), '去重庆');
  assert.equal(applyPronunciation('去重庆', dict, {groupOverrides:{cities:'on'}}), '去崇庆');
});

test('chat can use Tavern or a saved preset independently of the default phone model', () => {
  const value = {source:'custom', active:'a', chatPreset:'b',presets:['a','b'].map(id=>({id,url:'https://example.invalid/v1',model:id}))};
  assert.equal(activeText(value, 'chat').model, 'b');
  assert.equal(activeText(value).model, 'a');
  value.chatPreset = CHAT_TAVERN;
  assert.equal(activeText(value, 'chat').source, 'tavern');
  assert.equal(activeText(value).source, 'custom');
});
