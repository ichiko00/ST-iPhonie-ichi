import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chatVoicePreferences,initializeChatReadTranslations,saveChatReadTranslations} from '../core/chat-voice-preferences.js';
import {createQuickSwitches,registerQuickSwitchButton,QUICK_SWITCH_BUTTON} from '../host-quick-switches.js';
const source=readFileSync(new URL('../index.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('function switchVoiceMode('),source.indexOf('function playWindowFull('));
const intro={role:'旁白',narration:true,text:'intro',readingIndex:0};
const a={role:'A',text:'one',uiIndex:0,readingIndex:1};
const middle={role:'旁白',narration:true,text:'middle',readingIndex:2};
const b={role:'B',text:'two',uiIndex:1,readingIndex:3};
const full=[intro,a,middle,b],step=[{...a,readingIndex:0},{...b,readingIndex:1}];
function setup(queue,index,{phase='playing',boundary=false}={}){
 const snap={id:1};let calls=[],refreshed=0;
 const player={queue,index,phase,boundary,sessionAudio:new Map(),durations:new Map(),lineId:JSON.stringify,transport:()=>({position:4}),start(lines,valid,settings,options){calls.push({lines,options});this.queue=lines;this.index=options.startIndex;this.phase='generating';this.stepwise=options.stepwise;},toggle(){this.phase='paused';},stop(){this.phase='idle';}};
 const deps={player,currentMessage:()=>snap,voiceUnchanged:()=>true,windowQueue:(snap,isStep)=>isStep?step:full,settings:{general:{wholePrebuffer:true}},playbackKey:()=>'',primeSpokenQueue:()=>{},voiceIsland:{refresh(){refreshed++;}},snap};
 const run=Function(...Object.keys(deps),'let voiceWindowStep=false,selectedMessage,playbackMessage=snap,readingKey;'+code+';return switchVoiceMode;')(...Object.values(deps));
 return {player,calls,run,refreshed:()=>refreshed};
}
test('full narration to step changes actual queue and immediately selects the next character',()=>{
 const f=setup(full,0);f.run(1,true);assert.deepEqual(f.calls[0].lines,step);assert.equal(f.calls[0].options.startIndex,0);assert.equal(f.calls[0].options.offset,0);assert.equal(f.calls[0].options.stepwise,true);assert.equal(f.player.queue[0].role,'A');assert.equal(f.refreshed(),1);
});
test('step to full restores narration and preserves current character audio offset',()=>{
 const f=setup(step,0);const key=JSON.stringify(step[0]);f.player.sessionAudio.set(key,{blob:'cached'});f.player.durations.set(key,10);f.run(1,false);
 const {lines,options}=f.calls[0];assert.deepEqual(lines,full);assert.equal(options.startIndex,1);assert.equal(options.offset,4);assert.equal(options.stepwise,false);assert.equal(options.session.audio.get(JSON.stringify(a)).blob,'cached');
});
test('step boundary to full starts with following narration instead of repeating the line',()=>{
 const f=setup(step,0,{phase:'paused',boundary:true});f.run(1,false);assert.equal(f.calls[0].options.startIndex,2);assert.equal(f.player.queue[2].text,'middle');assert.equal(f.player.phase,'generating');
});
test('manual pause remains paused across content-mode switch',()=>{
 const f=setup(full,1,{phase:'paused'});f.run(1,true);assert.equal(f.player.phase,'paused');assert.equal(f.calls[0].options.startIndex,0);
});
test('repeated switches keep changing queue and preserve the corresponding character',()=>{
 const f=setup(full,3);f.run(1,true);assert.deepEqual(f.player.queue,step);assert.equal(f.player.index,1);f.player.phase='playing';f.run(1,false);assert.deepEqual(f.player.queue,full);assert.equal(f.player.index,3);
});

test('translation preference belongs to the chat and survives a save and a switch',()=>{
 const a={},b={};
 let writes=0,active='A';
 const ctx={getCurrentChatId:()=>active,chatMetadata:a,saveMetadataDebounced:()=>writes++};
 initializeChatReadTranslations(ctx,false);
 saveChatReadTranslations(ctx,true);
 active='B';ctx.chatMetadata=b;
 initializeChatReadTranslations(ctx,false);
 assert.equal(chatVoicePreferences(ctx).readTranslations,false);
 b.myPhoneVoiceOnly=true;
 active='A';ctx.chatMetadata=JSON.parse(JSON.stringify(a));
 assert.deepEqual(chatVoicePreferences(ctx,false),{available:true,voiceOnly:false,readTranslations:true});
 active='B';ctx.chatMetadata=JSON.parse(JSON.stringify(b));
 assert.deepEqual(chatVoicePreferences(ctx,true),{available:true,voiceOnly:true,readTranslations:false});
 assert.equal(writes,3);
 active='';
 assert.equal(chatVoicePreferences(ctx).available,false);
 assert.throws(()=>saveChatReadTranslations(ctx,true),/请先打开一个聊天/);
});

test('QR Assistant registers one MyPhone button and releases only its registration',()=>{
 const other={dom_id:'another-plugin'},win={qrAssistantExtensionApi:[other]};
 const remove=registerQuickSwitchButton(win);
 const duplicate=registerQuickSwitchButton(win);
 assert.deepEqual(win.qrAssistantExtensionApi.map(item=>item.dom_id),['another-plugin',QUICK_SWITCH_BUTTON]);
 duplicate();remove();
 assert.deepEqual(win.qrAssistantExtensionApi,[other]);
});

test('quick popup applies both switches to the shared preferences and refreshes after reopening',()=>{
 const controls=Object.fromEntries(['[data-preference="readTranslations"]','[data-preference="voiceOnly"]','[data-chat-status]','[data-close]'].map(key=>[key,new EventTarget()]));
 const dialog=new EventTarget();
 Object.assign(dialog,{querySelector:key=>controls[key],setAttribute(){},showModal(){this.open=true;},close(){this.open=false;},remove(){}});
 const doc={createElement:()=>dialog,body:{append(){}}};
 let values={available:true,readTranslations:false,voiceOnly:false};
 const popup=createQuickSwitches({doc,preferences:()=>values,setReadTranslations:on=>values.readTranslations=on,setVoiceOnly:on=>values.voiceOnly=on,notice(){}});
 popup.open();
 const translation=controls['[data-preference="readTranslations"]'],voice=controls['[data-preference="voiceOnly"]'];
 assert.equal(translation.checked,false);
 translation.checked=voice.checked=true;
 translation.dispatchEvent(new Event('change'));
 voice.checked=true;voice.dispatchEvent(new Event('change'));
 assert.equal(values.readTranslations,true);assert.equal(values.voiceOnly,true);
 popup.close();values={available:true,readTranslations:false,voiceOnly:false};popup.open();
 assert.equal(translation.checked,false);assert.equal(voice.checked,false);
 popup.dispose();
});
