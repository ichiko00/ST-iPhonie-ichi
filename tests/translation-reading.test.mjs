import test from 'node:test';import assert from 'node:assert/strict';import {withReadTranslations} from '../core/translation-reading.js';import {defaultNarration,normalizeNarration} from '../core/narration.js';import {DialoguePlayer} from '../core/player.js';import {freshState} from '../core/state.js';
test('Japanese and English original lines are followed by Chinese narrator translations',()=>{const lines=[{role:'A',text:'[chuckling]ありがとう。',translation:'谢谢。',uiIndex:0},{role:'B',text:'Hello.',translation:'你好。',uiIndex:1}],q=withReadTranslations(lines);assert.equal(q.length,4);assert.equal(q[0].text,lines[0].text);assert.equal(q[1].role,'旁白');assert.equal(q[1].text,'谢谢。');assert.equal(q[1].uiIndex,0);assert.equal(q[3].text,'你好。')});
test('Chinese, absent translations and existing narration are not duplicated',()=>{const lines=[{role:'A',text:'你好',translation:'你好'},{role:'A',text:'Hello'},{role:'旁白',narration:true,text:'夜色深沉',translation:'夜色深沉'}];assert.equal(withReadTranslations(lines).length,3);assert.equal(withReadTranslations(withReadTranslations([{role:'A',text:'Hello',translation:'你好'}])).length,2)});
test('translation reading defaults on and can be switched off independently of prose narration',()=>{assert.equal(defaultNarration().readTranslations,true);assert.equal(normalizeNarration({}).readTranslations,true);assert.equal(normalizeNarration({readTranslations:false}).readTranslations,false);assert.equal(withReadTranslations([{role:'A',text:'Hello',translation:'你好'}],{enabled:false}).length,1)});
function fixture(){const settings=freshState();settings.routes=[{name:'A',voice:'v',engine:'fish'}];const said=[],sink={unlock:async()=>{},getVolume:()=>1,stop(){},pause:async()=>{},resume:async()=>{},play:async blob=>said.push('A:'+await blob.text())},speech={prime(){},voices:()=>[],speak:async(text,options)=>said.push('旁白:'+text),stop(){},pause(){},resume(){}};const player=new DialoguePlayer({settings:()=>settings,providers:{},cache:{},sink,speech});player.make=async(line,route)=>({key:line.text,blob:new Blob([line.text]),effective:route,request:{},fromCache:false});return{player,said};}
test('continuous player reads original then Chinese before advancing to next character line',async()=>{const f=fixture();try{await f.player.start(withReadTranslations([{role:'A',text:'ありがとう',translation:'谢谢'},{role:'A',text:'晚安',translation:'晚安'}]));assert.deepEqual(f.said,['A:ありがとう','旁白:谢谢','A:晚安']);}finally{f.player.stop()}});
test('stepwise mode pauses after the translation, never between original and translation',async()=>{const f=fixture();try{const job=f.player.start(withReadTranslations([{role:'A',text:'ありがとう',translation:'谢谢'},{role:'A',text:'晚安',translation:'晚安'}]),()=>true,null,{stepwise:true});await new Promise(r=>setTimeout(r,20));assert.deepEqual(f.said,['A:ありがとう','旁白:谢谢']);assert.equal(f.player.phase,'paused');f.player.toggle();await job;assert.equal(f.said.at(-1),'A:晚安');}finally{f.player.stop()}});

test('translation falls back to system narration when narrator engine has no voice binding',async()=>{const f=fixture();const original=f.player.settings;f.player.settings=()=>({...original(),narration:{...original().narration,voice:'role'}});try{await f.player.start(withReadTranslations([{role:'A',text:'ありがとう',translation:'谢谢'}]));assert.deepEqual(f.said,['A:ありがとう','旁白:谢谢']);}finally{f.player.stop()}});

import {parseDialogue,DEFAULT_FORMAT,FREE_FORMAT,renderDialogue,dialogueProblems,promptPlan} from '../core/protocol.js';import {readingPlan,batchNarration} from '../core/narration.js';
test('short narration batches preserve dialogue boundaries and the synthesis length limit',()=>{
 const prose='一'.repeat(190)+'。';
 assert.deepEqual(batchNarration([{narration:'风停了。'},{narration:'雨也停了。'},{line:0},{narration:prose},{narration:'夜'.repeat(80)}]),[
  {narration:'风停了。 雨也停了。'},{line:0},{narration:prose},{narration:'夜'.repeat(80)}
 ]);
});
test('background preparation includes engine narration and skips system narration',async()=>{
 const f=fixture(), settings=f.player.settings(), prepared=[];
 settings.general.cacheEnabled=true;
 settings.narration.voice='role';
 settings.routes.push({name:'旁白',engine:'mimo',voice:'冰糖'});
 const plan=[{role:'旁白',text:'窗外下着雨。',narration:true},{role:'旁白',text:'谢谢。',narration:true,translationRead:true}];
 try{
  assert.equal(await f.player.prepare(plan,{each:l=>prepared.push(l.text)}),2);
  assert.deepEqual(prepared,plan.map(l=>l.text));
  settings.narration.voice='system';
  assert.equal(await f.player.prepare(plan),0);
 }finally{f.player.stop();}
});
const bilingualQuote='「会議が終わっただけです。」 (“只是会议结束了而已。”)<tts>A|embarrassed|[clear throat] 只是会议结束了而已。</tts>';
test('visible Japanese plus Chinese quote corrects Chinese-filled tts and reads each language once',()=>{for(const format of [DEFAULT_FORMAT,FREE_FORMAT]){const lines=parseDialogue(bilingualQuote,format);assert.equal(lines.length,1);assert.equal(lines[0].text,'[clear throat] 会議が終わっただけです。');assert.equal(lines[0].translation,'只是会议结束了而已。');const plan=readingPlan(bilingualQuote,lines,[],[]);assert.deepEqual(plan,[{line:0}]);const queue=withReadTranslations(plan.map(p=>lines[p.line]));assert.deepEqual(queue.map(x=>x.role),['A','旁白']);assert.deepEqual(queue.map(x=>x.text),['[clear throat] 会議が終わっただけです。','只是会议结束了而已。']);const rendered=renderDialogue(bilingualQuote,format,'test');assert.equal(rendered.split('只是会议结束了而已。').length-1,1);}});
test('real prose around the bilingual quote remains narration without consuming the quote again',()=>{const raw='他收起文件。\n'+bilingualQuote+'\n窗外下起雨。',lines=parseDialogue(raw),plan=readingPlan(raw,lines,[],[]);assert.deepEqual(plan,[{narration:'他收起文件。'},{line:0},{narration:'窗外下起雨。'}]);});
test('already-correct original tts preserves Japanese and does not gain repeated Chinese',()=>{const raw='「ありがとう。」（“谢谢。”）<tts>A|calm|[soft tone] ありがとう。</tts>',lines=parseDialogue(raw);assert.equal(lines[0].text,'[soft tone] ありがとう。');assert.equal(lines[0].translation,'谢谢。');assert.deepEqual(readingPlan(raw,lines,[],[]),[{line:0}]);});
test('unrelated nearby bilingual text cannot rewrite a different tts line',()=>{const raw='「ありがとう。」（“谢谢。”）<tts>A|calm|明天再见。</tts>',lines=parseDialogue(raw);assert.equal(lines[0].text,'明天再见。');assert.equal(lines[0].visibleBilingual,undefined)});
test('standard quoted Chinese translation and Japanese tts format is unchanged',()=>{const raw='“谢谢。”<tts>A|calm|ありがとう。</tts>',lines=parseDialogue(raw);assert.equal(lines[0].text,'ありがとう。');assert.equal(lines[0].translation,'谢谢。');assert.equal(withReadTranslations(lines).length,2)});
test('playback of corrected visible bilingual line uses original for character and Chinese for narrator',async()=>{const f=fixture();try{await f.player.start(withReadTranslations(parseDialogue(bilingualQuote)));assert.deepEqual(f.said,['A:[clear throat] 会議が終わっただけです。','旁白:只是会议结束了而已。']);}finally{f.player.stop()}});
import {buildRequest,Providers} from '../core/providers.js';
test('MiMo retries temporary limits once and surfaces authentication errors immediately',async()=>{
 const provider=new Providers(),request={engine:'mimo',format:'wav',body:{}};
 provider.keys.set('mimo','test-key');
 let calls=0;
 provider.post=async()=>++calls===1?new Response(null,{status:429,headers:{'Retry-After':'0'}}):Response.json({choices:[{message:{audio:{data:'AQI='}}}]});
 assert.equal((await provider.synthesize(request)).size,2);
 assert.equal(calls,2);
 calls=0;
 provider.post=async()=>{calls++;return new Response('{}',{status:401});};
 await assert.rejects(provider.synthesize(request),/HTTP 401/);
 assert.equal(calls,1);
});
test('actual TTS request payload contains corrected Japanese instead of the Chinese translation',()=>{const line=parseDialogue(bilingualQuote)[0],settings=freshState();const request=buildRequest('fish',settings.connections.fish,{voice:'test-voice',language:'ja'},line);const payload=JSON.stringify(request);assert.ok(payload.includes('会議が終わっただけです'));assert.ok(!payload.includes('只是会议结束了而已'));});
import {markDialogue,waveMarks,mendLine} from '../core/protocol.js';import {islandDialogueText} from '../voice-island.js';
test('visible bilingual plus an extra quoted Chinese copy renders and speaks Chinese only once',()=>{const raw='他收起文件。\n「会議が終わりました。」（“会议结束了。”） “会议结束了。”<tts>A|calm|[sigh] 会议结束了。</tts>\n窗外下雨。';for(const format of [DEFAULT_FORMAT,FREE_FORMAT]){const lines=parseDialogue(raw,format);assert.equal(lines[0].text,'[sigh] 会議が終わりました。');const rendered=renderDialogue(raw,format,'test');assert.equal(rendered.split('会议结束了。').length-1,1);const marked=waveMarks(markDialogue(raw,format),'test',['A']);assert.equal(marked.split('会议结束了。').length-1,1);const plan=readingPlan(raw,lines,[],[]),queue=withReadTranslations(plan.map(p=>p.line!==undefined?lines[p.line]:{role:'旁白',narration:true,text:p.narration}));assert.equal(queue.filter(l=>l.text.includes('会议结束了。')).length,1);assert.deepEqual(plan,[{narration:'他收起文件。'},{line:0},{narration:'窗外下雨。'}]);}});
test('sidebar hides duplicate Chinese caused only by voice directions and whitespace',()=>{const view=islandDialogueText({text:'[sigh] 晚安。 [break]',translation:'晚安。'});assert.equal(view.primary,'晚安。');assert.equal(view.secondary,'');assert.ok(!JSON.stringify(view).includes('[break]'));});
test('sidebar shows one original and one translation for actual bilingual speech',()=>{const view=islandDialogueText({text:'[clear throat] 会議が終わりました。',translation:'会议结束了。'});assert.deepEqual(view,{primary:'会议结束了。',secondary:'会議が終わりました。'});});
test('parser never concatenates two unrelated Chinese strings into both fields',()=>{const line={text:'晚安。',translation:'你吃了吗？'};assert.deepEqual(mendLine(line),line);});

test('adjacent identical Chinese quotes are rendered and read once by the character', () => {
 const said = '这里挺好的。城里天天堵车，我不喜欢。';
 const raw = '她摇了摇头。' + '“' + said + '”' + '“' + said + '”<tts>A|calm|[soft tone] ' + said + '</tts>窗外下雨。';
 for (const format of [DEFAULT_FORMAT, FREE_FORMAT]) {
  const lines = parseDialogue(raw, format);
  const plan = readingPlan(raw, lines, [], []);
  assert.deepEqual(plan, [{narration:'她摇了摇头。'}, {line:0}, {narration:'窗外下雨。'}]);
  assert.deepEqual(withReadTranslations(lines).map(line => line.role), ['A']);
  assert.equal(renderDialogue(raw, format, 'test').split(said).length - 1, 1);
  assert.equal(waveMarks(markDialogue(raw, format), 'test', ['A']).split(said).length - 1, 1);
 }
});
test('whole reading includes tagged theater outside the body while still skipping status and hidden content', () => {
 const raw = '<content>正文。<状态栏>数值。</状态栏></content>\n<theater>雨停了。 “走吧。”<tts>A|calm|走吧。</tts><think>隐藏。</think></theater>\n<状态栏>结束。</状态栏>';
 const lines = parseDialogue(raw);
 const old = normalizeNarration({skip:['theater','小剧场','状态栏','details']});
 assert.deepEqual(old.skip, ['状态栏','details']);
 assert.deepEqual(readingPlan(raw, lines, ['theater','状态栏']), [{narration:'正文。'}, {narration:'雨停了。'}, {line:0}]);
 assert.deepEqual(readingPlan('<正文>开场。</正文>\n<小剧场>尾声。</小剧场>', []), [{narration:'开场。'}, {narration:'尾声。'}]);
});

test('whole reading recognizes titled small_theater blocks and folded HTML in saved replies', () => {
 const raw = '<content>开场。</content>\n<details>状态摘要。</details>\n<small_theater:大脑内部紧急会议><section><details><summary>幕后。</summary><style>样式规则。</style><p>雨停了。</p>\n“走吧。”<tts>A|calm|走吧。</tts></details></section></small_theater:大脑内部紧急会议>\n<状态栏>数值。</状态栏>';
 const expected = [{narration:'开场。'}, {narration:'幕后。 雨停了。'}, {line:0}];
 assert.deepEqual(readingPlan(raw, parseDialogue(raw)), expected);
 assert.deepEqual(readingPlan(raw, parseDialogue(raw), ['状态栏'], ['content','small_theather']), expected);
});

test('theater aliases and title separators work without reading hidden examples or unrelated folded extras', () => {
 const raw = '<think><small_theather:示例>隐藏示例。</small_theather:示例></think>\n<content>正文。</content>\n<details><small_theather：花絮>尾声。</small_theather>其他折叠内容。</details>\n<small_theatre>彩蛋。</small_theatre>\n<details>其他摘要。</details>';
 const old = normalizeNarration({skip:['small_theater','small_theather','状态栏','details']});
 assert.deepEqual(old.skip, ['状态栏','details']);
 assert.deepEqual(readingPlan(raw, [], old.skip, ['content','small_theater']), [{narration:'正文。'},{narration:'尾声。'},{narration:'彩蛋。'}]);
});

test('unclosed titled theater reads its complete HTML panel without swallowing the following status or summary', () => {
 const raw = '<content>正文。</content>\n<small_theater:幕间><section><details><p>花絮。</p></details></section>\n后续元数据。<details>总结。</details>\n<theater>第二幕。</theater>';
 assert.deepEqual(readingPlan(raw, [], undefined, ['content','small_theater']), [{narration:'正文。'},{narration:'花絮。'},{narration:'第二幕。'}]);
});

test('a phone tag mentioned in foundation reasoning cannot hide the following story', () => {
 const raw = '<foundation>准备输出 `<phone>`。</foundation>\n<content>他抬起头。\n“早。”<tts>A|calm|早。</tts></content>\n<phone>A：早</phone>\n<snow>小剧场。</snow>';
 assert.deepEqual(readingPlan(raw, parseDialogue(raw), [], ['content','snow']), [
  {narration:'他抬起头。'}, {line:0}, {narration:'小剧场。'}
 ]);
});


test('reasoning and examples never produce a missing-voice warning or a wave', () => {
 const example = '标签融合：谢谢哥请使用<tts>这个标签。<tts>标签：规则。\n“示例。”<tts>示例|calm|这不是台词。</tts>';
 const hidden = [
  '<foundation>'+example+'</foundation>', '<THINK>'+example+'</THINK>',
  '<blend>'+example+'</blend>', '<!-- '+example+' -->',
  '```html\n'+example+'\n```', '<script>'+example+'</script>',
 ].join('\n');
 const actual = '“我回来了。”<tts>方|calm|我回来了。</tts>';
 for (const format of [DEFAULT_FORMAT,FREE_FORMAT]) {
  const raw = hidden+'\n<content>'+actual+'</content>';
  const lines = parseDialogue(raw,format);
  assert.deepEqual(lines.map(l=>l.role),['方']);
  assert.equal(lines[0].start >= hidden.length,true);
  assert.deepEqual(dialogueProblems(raw,lines),[]);
 }
});

test('a genuine missing closing tag still reports its original floor offset', () => {
 const sample = '<foundation>举例：<tts>格式说明</foundation>\n';
 const actual = '<content>“我回来了。”<tts>方|calm|我回来了。</content>';
 const raw = sample+actual;
 const problems = dialogueProblems(raw,parseDialogue(raw,DEFAULT_FORMAT));
 assert.equal(problems.length,1);
 assert.equal(problems[0].at,sample.length+actual.indexOf('<tts>'));
 assert.equal(problems[0].role,'方');
 assert.match(problems[0].reason,/少了 <\/tts>/);
});


test('a Cantonese tl pair renders and reads each language once, with engine cues preserved', () => {
 const cantonese='Daddy，企喺嗰度做咩呀，过嚟啦。', chinese='Daddy，站在那里干什么呀，过来啦。';
 const tagged='<tl>「'+cantonese+'」|「'+chinese+'」</tl>';
 const spoken='Daddy，企喺嗰度做咩呀，[laughing] 过嚟啦。';
 const raw='他招了招手。\n'+tagged+'<tts>A|活泼|'+spoken+'</tts>\n风停了。';
 for (const format of [DEFAULT_FORMAT,FREE_FORMAT]) {
  const lines=parseDialogue(raw,format);
  assert.equal(lines.length,1);
  assert.equal(lines[0].text,spoken);
  assert.equal(lines[0].translation,chinese);
  const plan=readingPlan(raw,lines,[],[]);
  assert.deepEqual(plan,[{narration:'他招了招手。'},{line:0},{narration:'风停了。'}]);
  for (const html of [renderDialogue(raw,format,'x'),waveMarks(markDialogue(raw,format),'x',['A'])]) {
   assert.ok(html.includes(tagged));
   assert.equal(html.split(cantonese).length-1,1);
   assert.equal(html.split(chinese).length-1,1);
   assert.equal(html.split('data-myphone-action="line"').length-1,1);
  }
  const queue=withReadTranslations(lines);
  assert.deepEqual(queue.map(l=>[l.role,l.text]),[['A',spoken],['旁白',chinese]]);
  assert.equal(withReadTranslations(lines,{enabled:false}).length,1);
  const island=islandDialogueText(lines[0]);
  assert.equal(island.primary,chinese);
  assert.equal(island.secondary.replace(/\s+/g,''),cantonese.replace(/\s+/g,''));
 }
});

test('a tl pair only overrides the audio when the tag matches one of its two texts', () => {
 const pair='<tl>「我返嚟啦。」｜「我回来了。」</tl>';
 const corrected=parseDialogue(pair+'<tts>A|warm|[soft tone] 我回来了。</tts>');
 assert.equal(corrected[0].text,'[soft tone] 我返嚟啦。');
 assert.equal(corrected[0].translation,'我回来了。');
 const unrelated=parseDialogue(pair+'<tts>A|warm|今晚吃饭吗？</tts>');
 assert.equal(unrelated[0].text,'今晚吃饭吗？');
 assert.equal(unrelated[0].explicitTranslation,undefined);
 const identical=parseDialogue('<tl>晚安。|晚安！</tl><tts>A|calm|晚安。</tts>');
 assert.equal(withReadTranslations(identical).length,1);
});

test('saved Cantonese dialogue in the regular format shows both texts and reads Mandarin once', () => {
 const settings = freshState();
 settings.routes = [{name:'阿朗', aliases:['朗哥'], language:'粤语'}];
 const original = '你喺度做乜嘢呀？', translation = '你在这里做什么？';
 const raw = `他回头。 “${translation}”<tts>朗哥|好奇|[soft tone] ${original}</tts> 门关上了。`;
 const lines = parseDialogue(raw, DEFAULT_FORMAT, settings);
 assert.deepEqual(readingPlan(raw, lines, [], []), [{narration:'他回头。'},{line:0},{narration:'门关上了。'}]);
 assert.deepEqual(withReadTranslations(lines).map(l=>[l.role,l.text]), [['朗哥','[soft tone] '+original],['旁白',translation]]);
 assert.deepEqual(islandDialogueText(lines[0]), {primary:translation, secondary:original});
 for (const html of [renderDialogue(raw,DEFAULT_FORMAT,'x',[],lines), waveMarks(markDialogue(raw,DEFAULT_FORMAT,[],lines),'x',['朗哥'])]) {
  assert.equal(html.split(original).length-1,1);
  assert.equal(html.split(translation).length-1,1);
  assert.ok(!html.includes('[soft tone]'));
 }
 assert.equal(withReadTranslations(parseDialogue(raw)).length,1);
 assert.equal(withReadTranslations(lines,{enabled:false}).length,1);
});

test('a Cantonese speaker can switch to Mandarin without repeating the line', () => {
 const settings = freshState();
 settings.routes = [{name:'阿朗', language:'yue-HK'}];
 const raws = [
  '「我先回家啦。」<tts>阿朗|calm|我先回家啦。</tts>',
  '「谢谢。」（谢谢！）<tts>阿朗|calm|谢谢。</tts>',
  '“我冇办法。”<tts>阿朗|calm|[soft tone] 我冇办法。</tts>',
  '“这像什么样子？”<tts>阿朗|calm|这样成何体统？</tts>',
  '“这是两回事。”<tts>阿朗|calm|這兩件事沒有關係。</tts>',
 ];
 for (const raw of raws) {
  assert.deepEqual(withReadTranslations(parseDialogue(raw,DEFAULT_FORMAT,settings)).map(l=>l.role), ['阿朗']);
 }
 const parenthetical = '「我返嚟喇。」（我回来了。）<tts>阿朗|calm|我返嚟喇。</tts>';
 assert.deepEqual(withReadTranslations(parseDialogue(parenthetical,FREE_FORMAT,settings)).map(l=>l.text), ['我返嚟喇。','我回来了。']);
 const quoted = '“他是你爸爸。”<tts>阿朗|calm|他係你老窦。</tts>';
 for (const format of [FREE_FORMAT,DEFAULT_FORMAT]){
  assert.deepEqual(withReadTranslations(parseDialogue(quoted,format,settings)).map(l=>l.text), ['他係你老窦。','他是你爸爸。']);
 }
});

test('story prompt explicitly requests a Mandarin translation when Cantonese is configured', () => {
 const settings = freshState();
 settings.routes = [{name:'阿朗', language:'粤语'},{name:'小林', language:'zh'}];
 const withCantonese = promptPlan(settings,'', ['阿朗']).map(entry=>entry.text).join('\n');
 assert.match(withCantonese, /阿朗设为粤语/);
 assert.match(withCantonese, /<tl>「你喺度做乜嘢呀？」\|「你在这里做什么？」<\/tl><tts>阿朗\|好奇\|你喺度做乜嘢呀？<\/tts>/);
 assert.doesNotMatch(promptPlan(settings,'', ['小林']).map(entry=>entry.text).join('\n'), /【粤语对白】/);
});
