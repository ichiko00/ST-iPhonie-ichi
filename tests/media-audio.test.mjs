import test from 'node:test';import assert from 'node:assert/strict';import {MediaElementAudio,prefersMediaAudio} from '../core/media-audio.js';
function fixture(){const actions=new Map(),revoked=[],elements=[];class Audio extends EventTarget{constructor(){super();this.style={};this.src='';this.currentTime=0;this.paused=true;this.volume=1;}setAttribute(){}removeAttribute(key){if(key==='src')this.src='';}play(){this.paused=false;return Promise.resolve();}pause(){this.paused=true;}load(){}remove(){this.removed=true;}}
 const nav={audioSession:{type:'auto'},mediaSession:{setActionHandler:(a,f)=>actions.set(a,f)}};const doc={body:{append:a=>elements.push(a)}};const urls={createObjectURL:()=> 'blob:'+Math.random(),revokeObjectURL:u=>revoked.push(u)};const sink=new MediaElementAudio({doc,nav,urls,create:()=>new Audio()});return{sink,nav,actions,revoked,elements};}
test('iPhone and touch iPad use media audio, ordinary desktop stays on Web Audio',()=>{assert.equal(prefersMediaAudio({userAgent:'iPhone',platform:'iPhone'}),true);assert.equal(prefersMediaAudio({platform:'MacIntel',maxTouchPoints:5}),true);assert.equal(prefersMediaAudio({userAgent:'Windows',platform:'Win32'}),false)});
test('native audio element is reused for each line and resolves only when audio ends',async()=>{const f=fixture();await f.sink.unlock();assert.equal(f.nav.audioSession.type,'playback');let done=false;const job=f.sink.play(new Blob(['audio'])).then(()=>done=true);await Promise.resolve();assert.equal(done,false);f.sink.audio.dispatchEvent(new Event('ended'));await job;assert.equal(done,true);const next=f.sink.play(new Blob(['next']));f.sink.audio.dispatchEvent(new Event('ended'));await next;assert.equal(f.elements.length,1);await f.sink.close();assert.equal(f.nav.audioSession.type,'auto')});
test('pause and resume preserve the current audio position',async()=>{const f=fixture();const job=f.sink.play(new Blob(['audio']));f.sink.audio.currentTime=2.5;await f.sink.pause();assert.equal(f.sink.audio.paused,true);await f.sink.resume();assert.equal(f.sink.audio.currentTime,2.5);assert.equal(f.sink.audio.paused,false);f.sink.audio.dispatchEvent(new Event('ended'));await job;await f.sink.close()});
test('abort rejects pending audio and cleans up its URL',async()=>{const f=fixture(),c=new AbortController();const job=f.sink.play(new Blob(['audio']),c.signal);c.abort();await assert.rejects(job,{name:'AbortError'});assert.equal(f.sink.audio.src,'');assert.equal(f.revoked.length,1);await f.sink.close()});
test('system media controls are attached during playback and released after stop',async()=>{const f=fixture();let plays=0;f.sink.controls({play:()=>plays++});f.sink.state('playing',{role:'A'});f.actions.get('play')();assert.equal(plays,1);assert.equal(f.nav.mediaSession.playbackState,'playing');f.sink.state('paused');assert.equal(f.nav.mediaSession.playbackState,'paused');f.sink.state('idle');assert.equal(f.actions.get('play'),null);await f.sink.close()});
test('pausing a still-loading native play request does not discard the line',async()=>{const f=fixture();let rejectPlay;f.sink.audio.play=function(){this.paused=false;return new Promise((_,reject)=>rejectPlay=reject)};const job=f.sink.play(new Blob(['audio']));await f.sink.pause();rejectPlay(new DOMException('play interrupted by pause','AbortError'));await Promise.resolve();await Promise.resolve();assert.ok(f.sink.finish);f.sink.audio.play=function(){this.paused=false;return Promise.resolve()};await f.sink.resume();f.sink.audio.dispatchEvent(new Event('ended'));await job;await f.sink.close()});
test('unexpected native start interruption retries the same line instead of hanging', async () => {
 const {sink}=fixture();
 let attempts=0;
 sink.audio.play=async()=>{if(++attempts===1)throw new DOMException('start interrupted','AbortError');};
 const job=sink.play(new Blob(['audio']));
 await Promise.resolve();
 assert.equal(attempts,2);
 sink.audio.dispatchEvent(new Event('ended'));
 await job;
 await sink.close();
});
