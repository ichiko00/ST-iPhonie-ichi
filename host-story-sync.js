import {storySnapshot,hydrateStoryMetadata} from './core/story-sync.js';
import {copiedParts,normalizePhoneParts} from './core/phone-delivery.js';
import {phoneTagSpans} from './core/phone-tags.js';
export function createStorySync({context,backend,deliver,notice=()=>{},persist=async()=>{},busy=()=>false,enabled=()=>true}){
 let queue=Promise.resolve(),timer=null,closed=false,lastWarning='',pendingOptions=null;
 const snapshot=()=>storySnapshot(context());
 function withRecent(view,ref){
  const key=ref?.variants?.find(v=>v.ver===ref.ver)?.phoneKey;
  if(!key)return ref;
  const pos=view.sources.indexOf(ref);
  const reasoning=context()?.powerUserSettings?.reasoning;
  const parts=s=>normalizePhoneParts(phoneTagSpans(s.raw,reasoning).filter(p=>p.text),true);
  const currentParts=parts(ref), recentCopies=[];
  for(const s of view.sources.slice(Math.max(0,pos-4),pos).reverse()){
   const phoneKey=s.variants.find(v=>v.ver===s.ver)?.phoneKey;
   if(!phoneKey)continue;
   const matches=copiedParts(parts(s),currentParts);
   if(matches.length)recentCopies.push({story:s.story,ver:s.ver,phoneKey,matches});
  }
  return recentCopies.length?{...ref,recentCopies}:ref;
 }
 function source(index){const view=snapshot();return withRecent(view,view?.sources.find(s=>s.index===Number(index)))||null;}
 function current(ref){if(!ref)return true;const view=snapshot();return!!view?.sources.some(s=>s.story===ref.story&&s.ver===ref.ver);}
 async function run({allowEmpty=false,requested=null}={}){
  if(closed||!enabled()||busy())return{delivered:0,deferred:true};const ctx=context();if(!ctx?.chatMetadata?.myPhoneTimeline){const docs=await backend.chats.exportStoryArchives?.()||[];hydrateStoryMetadata(ctx,docs);}
  const view=snapshot();if(!view)return{delivered:0};
  if(view.changed){context()?.saveMetadataDebounced?.();await persist().catch(error=>backend.reportDiagnostic?.('楼层标识保存',error,'warn'));}
  if(closed||!enabled()||context()?.chatMetadata?.myPhoneTimeline?.chatUid!==view.chatUid)return{delivered:0};
  const before=new Map((await backend.chats.exportThreads()).map(t=>[t.id,t]));
  // Validate against a single fresh snapshot. Rescanning the entire chat per floor stalls large saves.
  const verified=snapshot();
  if(closed||!enabled()||verified?.chatUid!==view.chatUid)return{delivered:0};
  if(busy()){return{delivered:0,deferred:true};}
  const differs=(a,b)=>a.length!==b.length||a.some((ref,i)=>ref.story!==b[i].story||ref.ver!==b[i].ver||ref.index!==b[i].index);
  if(differs(view.sources,verified.sources)||differs(view.hidden,verified.hidden)){schedule({allowEmpty});return{delivered:0,deferred:true};}
  const result=await backend.chats.syncStory(view,{allowEmpty});
  for(const id of result.changed){const after=await backend.chats.get(id),gone=(before.get(id)?.messages||[]).filter(m=>!(after?.messages||[]).some(n=>n.id===m.id));if(gone.length){backend.noteGone?.('chats',gone.map(m=>`${id}/${m.id}`));await backend.memoryAfterDelete?.(id,before.get(id),after).catch(()=>{});}backend.emit('chat',{threadId:id,storySync:true});}
  const warning=result.warnings.join('；');if(warning&&warning!==lastWarning){notice(warning);lastWarning=warning;}
  let delivered=0;
  const latest=snapshot()?.sources.at(-1),previousLatest=view.sources.at(-1);
  // Existing records can be reconciled on page load. Only a live event on the latest floor can send messages.
  if(requested&&latest&&latest.owner===view.owner&&requested.owner===view.owner&&
     requested.message===context()?.chat?.[latest.index]&&latest.index===requested.floor&&
     result.needsDelivery.includes(latest.story)&&previousLatest?.story===latest.story&&previousLatest.ver===latest.ver&&
     !closed&&enabled()&&!busy()&&backend.settings?.chat?.proactive?.on!==false){
    delivered=await deliver(latest.index,{source:withRecent(view,previousLatest)})||0;
    if(current(latest))await backend.chats.markStoryDelivered(latest);
    else schedule({allowEmpty});
  }
  // Capture exact generated IDs (and edits/media) so returning to a swipe restores the same messages.
  if(enabled()&&delivered&&snapshot()?.chatUid===view.chatUid){
    const prior=new Map((await backend.chats.exportThreads()).map(t=>[t.id,t]));
    const captured=await backend.chats.syncStory(snapshot(),{allowEmpty});
    for(const id of captured.changed){const after=await backend.chats.get(id),gone=(prior.get(id)?.messages||[]).filter(m=>!(after?.messages||[]).some(n=>n.id===m.id));if(gone.length){backend.noteGone?.('chats',gone.map(m=>`${id}/${m.id}`));await backend.memoryAfterDelete?.(id,prior.get(id),after).catch(()=>{});}backend.emit('chat',{threadId:id,storySync:true});}
  }
  if(result.removed.length)notice(`已随正文更新 ${result.removed.length} 条关联消息，独立手机聊天已保留`);
  return{...result,delivered};
 }
 function sync({allowEmpty=false,floor}={}){
  const ctx=context(),message=Number.isInteger(floor)?ctx?.chat?.[floor]:null;
  const owner=String(ctx?.getCurrentChatId?.()||ctx?.chatId||'');
  const requested=message?{message,owner,floor}:null;
  const job=queue.then(()=>run({allowEmpty,requested}));queue=job.catch(error=>backend.reportDiagnostic?.('正文手机同步',error,'warn'));return job;
 }
 function schedule(options={}){if(closed||!enabled())return;pendingOptions={allowEmpty:pendingOptions?.allowEmpty||options.allowEmpty===true};clearTimeout(timer);timer=setTimeout(()=>{const next=pendingOptions;pendingOptions=null;sync(next).catch(error=>notice(error.message));},140);}
 const unsubscribe=backend.subscribe?.(event=>{if(event?.type==='chat'&&!event.storySync&&!('typing' in event))schedule();});
 return{source,current,sync,schedule,dispose:()=>{closed=true;clearTimeout(timer);unsubscribe?.();}};
}
