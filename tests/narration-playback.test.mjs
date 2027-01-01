import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {browserSpeech} from '../core/narration.js';
import {DialoguePlayer} from '../core/player.js';
import {freshState} from '../core/state.js';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const intro = {role:'旁白', narration:true, text:'开头旁白', readingIndex:0};
const dialogue = {role:'A', text:'角色台词', uiIndex:0, readingIndex:1};
const middle = {...intro, text:'下面选中的旁白', readingIndex:2};
const queue = [intro, dialogue, middle];

function speechFixture({cancelEvent = false} = {}) {
 const spoken = [], timers = new Map(); let timerId = 0, cancels = 0;
 const synth = {
  paused:false, getVoices:() => [],
  speak(u) { spoken.push(u); },
  cancel() { cancels++; if (cancelEvent) spoken.at(-1)?.onend?.(); },
  pause() { this.paused = true; }, resume() { this.paused = false; },
 };
 const speech = browserSpeech({speechSynthesis:synth, SpeechSynthesisUtterance:class {constructor(text){this.text=text;}},
  setTimeout(fn) { const id=++timerId;timers.set(id,fn);return id; }, clearTimeout(id) { timers.delete(id); }});
 return {speech, synth, spoken, timers, cancels:() => cancels};
}

function playerFixture(speech) {
 const settings = freshState(), played = [];
 settings.routes = [{name:'A', voice:'v', engine:'fish'}];
 const player = new DialoguePlayer({settings:() => settings, providers:{}, cache:{}, speech,
  sink:{unlock:async()=>{}, stop(){}, pause:async()=>{}, resume:async()=>{}, play:async()=>played.push('A')}});
 player.make = async (line, route) => ({key:line.text, blob:new Blob([line.text]), effective:route, request:{}});
 return {player, played, settings};
}

test('live island callbacks use full reading indices, transport and prebuffer-aware entry points', () => {
 const start = source.indexOf('voiceIsland=createVoiceIsland(') + 'voiceIsland='.length;
 const code = source.slice(start, source.indexOf(';vnHost=', start));
 const calls = [], record = name => (...args) => calls.push([name, ...args]);
 const player = {queue, index:2, phase:'playing', line:middle, transport:()=>({system:true}),
  toggle:record('toggle'), seekBy:record('seek'), seekTo:record('seekTo')};
 const deps = {createVoiceIsland:options=>options, settings:{general:{voiceIsland:true}}, voiceOn:()=>true,
  voiceWindowLines:()=>({id:7,lines:queue}), playbackMessage:{id:7}, player,
  playWindowLine:record('row'), playWindowFull:record('full'), switchVoiceMode:record('mode'),
  playMessage:record('old-dialogue-index'), playStepMessage:record('old-step'), panel:null, callIsland:null};
 const ui = Function(...Object.keys(deps), 'return '+code)(...Object.values(deps));
 assert.equal(ui.now().index, 2);
 assert.equal(ui.now().line.text, middle.text);
 assert.equal(ui.now().transport.system, true);
 ui.play(7,2,{stepwise:false}); ui.playAll(7); ui.playStep(7); ui.setMode(7,true);
 assert.deepEqual(calls,[['row',7,2,{stepwise:false}],['full',7],['row',7,0,{stepwise:true}],['mode',7,true]]);
 ui.seek(-15); ui.seekTo(20); ui.startNow();
 assert.equal(player.playNow,true);
 assert.deepEqual(calls.slice(-2),[['seek',-15],['seekTo',20]]);
});

test('selecting a paragraph while paused explicitly resumes that full-queue entry', () => {
 const snap={id:7}, calls=[];
 const player={history:queue, queue, phase:'paused', jump:(...args)=>calls.push(args)};
 const deps={player, voiceUnchanged:()=>true, currentMessage:()=>snap, primeSpokenQueue:()=>{},
  windowQueue:()=>queue, playbackKey:()=>'', settings:{general:{}}};
 const code=source.slice(source.indexOf('function playWindowLine('),source.indexOf('function openVoiceWindow('));
 const play=Function(...Object.keys(deps),'let playbackMessage={id:7},selectedMessage,readingKey,voiceWindowStep;'+code+';return playWindowLine;')(...Object.values(deps));
 play(7,2);
 assert.deepEqual(calls,[[2,0,{resume:true}]]);
});

test('speech stop settles even when the browser sends no cancellation event', async () => {
 const f=speechFixture(); let settled=false;
 const job=f.speech.speak('旁白').catch(error=>{assert.equal(error.name,'AbortError');settled=true;});
 f.speech.stop();await tick();assert.equal(settled,true);await job;
 assert.equal(f.timers.size,0);
});

test('a cancel reported as end still rejects; stale callbacks cannot finish the next paragraph', async () => {
 const f=speechFixture({cancelEvent:true});
 const first=f.speech.speak('第一段'), ended=f.spoken[0].onend;
 const rejected=assert.rejects(first,{name:'AbortError'});f.speech.stop();await rejected;
 let done=false;const second=f.speech.speak('第二段').then(()=>done=true);
 ended();await tick();assert.equal(done,false);f.spoken[1].onend();await second;
});

test('consecutive narration does not cancel each segment, and clears a lingering pause', async () => {
 const f=speechFixture();f.synth.paused=true;
 const first=f.speech.speak('第一段');assert.equal(f.synth.paused,false);
 f.spoken[0].onend();await first;
 const second=f.speech.speak('第二段');f.spoken[1].onend();await second;
 assert.equal(f.cancels(),0);assert.equal(f.timers.size,0);
});

test('silent speech startup timeout rejects instead of hanging or advancing', async () => {
 const f=speechFixture();const job=f.speech.speak('不启动的旁白');
 const rejected=assert.rejects(job,{code:'SPEECH_STALLED'});
 assert.equal(f.timers.size,1);[...f.timers.values()][0]();await rejected;
 assert.equal(f.timers.size,0);
});

test('manual pause on a browser without cancel events resumes the same narration before dialogue', async () => {
 const f=speechFixture(),{player,played}=playerFixture(f.speech);
 const job=player.start([intro,dialogue]);await tick();
 player.toggle();await tick();assert.equal(player.phase,'paused');assert.deepEqual(played,[]);
 await player.toggle();await tick();
 assert.equal(f.spoken.filter(u=>u.text===intro.text).length,2);
 f.spoken.at(-1).onend();await job;assert.deepEqual(played,['A']);
});

test('unexpected system interruption pauses without skipping to the character, then retries on continue', async () => {
 const f=speechFixture(),{player,played}=playerFixture(f.speech);
 const job=player.start([intro,dialogue]);await tick();
 f.spoken.at(-1).onerror({error:'interrupted'});await tick();
 assert.equal(player.phase,'paused');assert.equal(player.index,0);assert.deepEqual(played,[]);
 await player.toggle();await tick();assert.equal(f.spoken.at(-1).text,intro.text);
 f.spoken.at(-1).onend();await job;assert.deepEqual(played,['A']);
});

test('turning narration off deliberately advances, but stopping never starts later dialogue', async () => {
 for(const action of ['dropNarration','stop']){
  const f=speechFixture(),{player,played}=playerFixture(f.speech);
  const job=player.start([intro,dialogue]);await tick();player[action]();await job;
  assert.deepEqual(played,action==='dropNarration'?['A']:[]);
 }
});

test('full playback resumes the full queue and respects the existing prebuffer preference', () => {
 const code=source.slice(source.indexOf('function playWindowFull('),source.indexOf('function playWindowLine('));
 for(const preference of [undefined,false]){
  const snap={id:7}, starts=[], primed=[], settings={general:{wholePrebuffer:preference}};
  const deps={currentMessage:()=>snap, windowQueue:()=>queue, playbackKey:()=> 'reply',
   readingProgress:()=>2, primeSpokenQueue:q=>primed.push(q), voiceUnchanged:()=>true,
   settings, player:{start:(...args)=>starts.push(args)}};
  const play=Function(...Object.keys(deps),'let voiceWindowStep,selectedMessage,playbackMessage,readingKey;'+code+';return playWindowFull;')(...Object.values(deps));
  play(7);play(7,true);
  assert.deepEqual(starts.map(args=>args[3]),[
   {ahead:true,prebuffer:preference!==false,retainOnFailure:true,startIndex:2},
   {ahead:true,prebuffer:preference!==false,retainOnFailure:true,startIndex:0},
  ]);
  assert.ok(starts.every(args=>args[0]===queue&&args[1]()));assert.deepEqual(primed,[queue,queue]);
 }
});

test('selecting later narration after interruption starts that paragraph without playing intervening dialogue', async () => {
 const f=speechFixture(),{player,played}=playerFixture(f.speech);
 const old=player.start(queue);await tick();f.spoken.at(-1).onerror({error:'interrupted'});await tick();
 const next=player.jump(2,0,{resume:true});await old;await tick();
 assert.equal(player.phase,'playing');assert.equal(player.index,2);
 assert.equal(f.spoken.at(-1).text,middle.text);assert.deepEqual(played,[]);
 f.spoken.at(-1).onend();await next;assert.equal(player.phase,'idle');
});

test('explicit paused-row playback reuses prepared engine narration without resynthesizing', async () => {
 const {player,settings}=playerFixture(null), made=[], heard=[];
 settings.narration.voice='role';settings.routes.push({name:intro.role,voice:'narrator',engine:'fish'});
 player.make=async(line,route)=>{made.push(line.text);return {key:line.text,blob:new Blob([line.text]),effective:route,request:{}};};
 player.sink.play=async blob=>heard.push(await blob.text());
 await player.start(queue,()=>true,null,{ahead:true,prebuffer:true});
 assert.deepEqual(heard,queue.map(l=>l.text));assert.equal(made.length,3);
 player.phase='paused';await player.jump(2,0,{resume:true});
 assert.equal(player.phase,'idle');assert.deepEqual(heard.slice(3),[middle.text]);assert.equal(made.length,3);
});

test('speech watchdog covers a missing end event but is suspended during an intentional pause', async () => {
 const f=speechFixture();const job=f.speech.speak('没有结束回调的旁白');
 const rejected=assert.rejects(job,{code:'SPEECH_STALLED'});
 f.spoken[0].onstart();f.spoken[0].onboundary();assert.equal(f.timers.size,1);
 f.speech.pause();assert.equal(f.timers.size,0);
 f.speech.resume();assert.equal(f.timers.size,1);
 [...f.timers.values()][0]();await rejected;assert.equal(f.timers.size,0);
});

test('aborting a narration session settles without native events and clears its watchdog', async () => {
 const f=speechFixture(),controller=new AbortController();
 const job=f.speech.speak('切换楼层前的旁白',{},controller.signal);
 const rejected=assert.rejects(job,{name:'AbortError'});controller.abort();await rejected;
 assert.equal(f.timers.size,0);assert.equal(f.cancels(),1);assert.equal(f.spoken[0].onend,null);
});
