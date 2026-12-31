import {phoneTagSpans} from './phone-tags.js';
import {legacyReceiptMatches,normalizePhoneParts} from './phone-delivery.js';
// Stable floor identifiers live in tavern message metadata; portable message fields remain story/storyVer.
export function storyHash(value){let a=2166136261,b=2246822507;for(const c of String(value??'')){a=Math.imul(a^c.charCodeAt(0),16777619);b=Math.imul(b^c.charCodeAt(0),3266489909);}return(a>>>0).toString(36)+'-'+(b>>>0).toString(36);}
export function legacyPhoneHash(value){let h=0;for(const c of String(value))h=(h*31+c.codePointAt(0))|0;return(h>>>0).toString(36);}
export function phoneContent(value,reasoning){
 return phoneTagSpans(String(value??''),reasoning).filter(p=>p.text).map(p=>p.group+'|'+p.text.trim()).join('\n');
}
const uuid=()=>crypto.randomUUID();
export function storySnapshot(ctx,{makeId=uuid}={}){
 const owner=String(ctx?.getCurrentChatId?.()||ctx?.chatId||'');if(!owner||!Array.isArray(ctx?.chat))return null;
 const meta=ctx.chatMetadata||(ctx.chatMetadata={});let state=meta.myPhoneTimeline,changed=false;
 if(!state||state.format!==1||state.owner!==owner||!/^[-\w]{1,80}$/.test(state.chatUid||'')){state={format:1,owner,chatUid:makeId(),floors:{}};meta.myPhoneTimeline=state;changed=true;}
 state.floors ||= {};const used=new Set(),sources=[],hidden=[];
 // Hidden floors keep prior links. Never parse their text for delivery or assign system prompts new IDs.
 let knownBySignature;
 for(let index=0;index<ctx.chat.length;index++){
  const m=ctx.chat[index];if(!m||m.is_user||typeof m.mes!=='string')continue;
  const stamp=String(m.send_date||''),signature=JSON.stringify([m.name||'',stamp]);
  let id=m.myPhoneFloorId||m.extra?.myPhoneFloorId;
  if(m.is_system){
   if(!/^[-\w]{1,80}$/.test(id||'')){
    // Some hosts strip extra fields on export. Require a unique match by speaker, time and body.
    if(!knownBySignature){
     knownBySignature=new Map();
     for(const [key,f] of Object.entries(state.floors)){
      if(!knownBySignature.has(f.signature))knownBySignature.set(f.signature,[]);
      knownBySignature.get(f.signature).push(key);
     }
    }
    const keys=knownBySignature.get(signature);
    if(!keys)continue;
    const hash=storyHash(m.mes),matches=keys.filter(key=>!used.has(key)&&state.floors[key].hashes?.includes(hash));
    if(matches.length!==1)continue;
    id=matches[0];
   }
   if(!used.has(id)){used.add(id);hidden.push({story:'mp2:'+state.chatUid+'/'+id,index});}
   continue;
  }
  const variants=[...new Set([m.mes,...(Array.isArray(m.swipes)?m.swipes.filter(x=>typeof x==='string'):[])])];
  const hashes=variants.map(storyHash);
  if(!/^[-\w]{1,80}$/.test(id||'')||used.has(id)){
   const matches=Object.entries(state.floors).filter(([key,f])=>!used.has(key)&&(stamp&&f.stamp?f.signature===signature:(f.hashes||[]).some(h=>hashes.includes(h))));
   id=matches.length===1?matches[0][0]:makeId();changed=true;
  }
  used.add(id);
  if(m.myPhoneFloorId!==id||m.extra?.myPhoneFloorId!==id){m.myPhoneFloorId=id;m.extra={...(m.extra&&typeof m.extra==='object'?m.extra:{}),myPhoneFloorId:id};changed=true;}
  const prior=state.floors[id],orderAt=prior?.orderAt||Date.parse(m.gen_finished)||Date.parse(stamp)||0;
  const record={signature,stamp,hashes:[...new Set([...(prior?.hashes||[]),...hashes])].slice(-80),index,...(orderAt>0?{orderAt}:{})};
  if(JSON.stringify(prior)!==JSON.stringify(record)){state.floors[id]=record;changed=true;}
  sources.push({story:`mp2:${state.chatUid}/${id}`,chatUid:state.chatUid,floorUid:id,owner,index,ver:hashes[0],raw:m.mes,signature,orderAt,
   variants:variants.map((text,i)=>{
    const parts=phoneTagSpans(text,ctx.powerUserSettings?.reasoning).filter(p=>p.text);
    const phone=parts.map(p=>p.group+'|'+p.text.trim()).join('\n');
    const normalized=phone && normalizePhoneParts(parts,true);
    const phoneKey=phone?storyHash(JSON.stringify(normalized)):'';
    return {ver:hashes[i],legacyVer:legacyPhoneHash(phone),hasPhone:!!phone,phoneVer:phone?storyHash(phone):'',phoneKey,
     ...(phone?{phoneSize:[normalized.length,normalized.at(-1).text.length]}:{})};
   })});
 }
 return{chatUid:state.chatUid,owner,sources,hidden,changed};
}
const same=(a,b)=>a.length===b.length&&a.every(n=>b.includes(n));
const belongs=(row,ref)=>(row.windowOf||row.id)===ref.root&&(row.space||'')===(ref.space||'')&&(row.save||'')===(ref.save||'');
const phoneMessage=message=>!['call','system'].includes(message.kind);
function placePhoneMessages(row,phoneFloors,now){
 const offsets=new Map();
 let moved=false;
 for(const message of row.messages){
  const source=phoneFloors.get(message.story);
  if(!source||source.ver!==message.storyVer||!phoneMessage(message))continue;
  const offset=offsets.get(message.story)||0;
  offsets.set(message.story,offset+1);
  const at=source.orderAt+offset;
  if(!Number.isFinite(message.at)||at>=message.at)continue;
  message.updatedAt=Math.max(now,(message.updatedAt||message.at)+1);
  message.at=at;
  moved=true;
 }
 if(moved)row.messages.sort((a,b)=>a.at-b.at);
}
function samePhoneContents(before,after){
 if(!before?.hasPhone||!after?.hasPhone)return false;
 if(before.phoneKey&&after.phoneKey)return before.phoneKey===after.phoneKey;
 return before.phoneVer&&after.phoneVer?before.phoneVer===after.phoneVer:before.legacyVer===after.legacyVer;
}
// Some renderers finish a block in two events. Reuse its messages only
// if the old version is an exact prefix ending at a line or tag boundary.
function extendedPhone(before,after,source) {
 if(!before?.phoneKey || !after?.phoneKey || !Array.isArray(before.phoneSize))return false;
 const [count,length]=before.phoneSize;
 if(!(count>0&&length>0))return false;
 const parts=normalizePhoneParts(phoneTagSpans(source.raw).filter(p=>p.text),true);
 if(parts.length<count || storyHash(JSON.stringify(parts))!==after.phoneKey)return false;
 const prefix=parts.slice(0,count),last=prefix.at(-1);
 if(last.text.length===length ? parts.length===count : last.text[length]!=='\n')return false;
 last.text=last.text.slice(0,length);
 return storyHash(JSON.stringify(prefix))===before.phoneKey;
}
export function reconcileStoryRows(input,archiveInput,snapshot,{allowEmpty=false,makeId=uuid}={}){
 const rows=structuredClone(input),archives=structuredClone(archiveInput),sources=snapshot.sources,bySource=new Map(sources.map(s=>[s.story,s])),prefix=`mp2:${snapshot.chatUid}/`,warnings=[];
 const hidden=snapshot.hidden||[],retained=new Set(hidden.map(h=>h.story));
 if(!sources.length&&!allowEmpty)return{rows,archives,changed:[],removed:[],needsDelivery:[],warnings:hidden.length?[]:['正文暂未加载，未清理关联消息']};
 let uncertain=0;
 // Migrate legacy chat|index links only if a phone-content version identifies exactly one current floor.
 for(const row of rows)for(const m of row.messages||[]){
  if(!m.story||m.story.startsWith('mp2:'))continue;
  const at=m.story.lastIndexOf('|');if(m.story.slice(0,at)!==snapshot.owner)continue;
  const candidates=sources.flatMap(s=>s.variants.filter(v=>v.hasPhone&&v.legacyVer===m.storyVer).map(v=>({s,v})));
  const unique=[...new Map(candidates.map(x=>[x.s.story+'|'+x.v.ver,x])).values()];
  if(unique.length===1){m.story=unique[0].s.story;m.storyVer=unique[0].v.ver;}else uncertain++;
 }
 if(uncertain)warnings.push(`${uncertain} 条旧手机消息无法可靠确认来源楼层，已保留，未猜测删除`);
 const activeOrder=new Map(archives.map(d=>[d.story,d.source?.index??-1]));
 const docs=new Map(archives.filter(d=>d.story?.startsWith(prefix)).map(d=>[d.story,d]));
 const activePhone=new Map([...docs.values()].map(doc=>[doc.story,doc.source?.variants?.find(v=>v.ver===doc.activeVer)]));
 // The portable record can be newer than (or independent of) this device's archive.
 // Reattach a proven match before the obsolete-version pass can issue a deletion.
 const receipts=new Map(),partsByStory=new Map();
 for(const row of rows){
  const reattach=m=>{
   if(!m.story||!phoneMessage(m))return;
   const source=bySource.get(m.story),active=source?.variants.find(v=>v.ver===source.ver);
   if(!active?.phoneKey)return;
   if(m.storyVer===source.ver){m.storyPhone=active.phoneKey;return;}
   if(m.storyVer===docs.get(m.story)?.activeVer&&samePhoneContents(activePhone.get(m.story),active))return;
   let matches=m.storyPhone===active.phoneKey;
   if(!matches&&!m.storyPhone&&(m.storyReceipt||row.phoneReceipts?.length)){
    if(!partsByStory.has(m.story))partsByStory.set(m.story,phoneTagSpans(source.raw).filter(p=>p.text));
    matches=legacyReceiptMatches(row,m,partsByStory.get(m.story),receipts);
   }
   if(matches){m.storyVer=source.ver;m.storyPhone=active.phoneKey;}
  };
  for(const m of row.messages||[])reattach(m);
  for(const list of row.alts?.versions||[])for(const m of list)reattach(m);
 }
 for(const source of sources){let doc=docs.get(source.story);if(!doc){doc={id:source.story,story:source.story,kind:'storyArchive',chatUid:snapshot.chatUid,source:{},activeVer:null,versions:{}};archives.push(doc);docs.set(source.story,doc);}doc.source={owner:source.owner,index:source.index,floorUid:source.floorUid,signature:source.signature,orderAt:source.orderAt,variants:source.variants};}
 for(const row of rows)for(const m of row.messages||[])if(m.story?.startsWith(prefix)&&!retained.has(m.story)&&!docs.has(m.story)){const doc={id:m.story,story:m.story,kind:'storyArchive',chatUid:snapshot.chatUid,source:{index:-1},activeVer:m.storyVer,versions:{}};archives.push(doc);docs.set(m.story,doc);}
 // Capture the complete currently displayed source messages before any removal, including local edits.
 for(const doc of docs.values()){
  if(retained.has(doc.story))continue;
  doc.versions ||= {};const versions=new Set([...(doc.activeVer?[doc.activeVer]:[]),...rows.flatMap(r=>(r.messages||[]).filter(m=>m.story===doc.story).map(m=>m.storyVer))]);
  for(const ver of versions){if(!ver)continue;const pack=doc.versions[ver]||{delivered:false,groups:[]};pack.messages=rows.flatMap(r=>(r.messages||[]).map((message,index)=>({threadId:r.id,message,index})).filter(x=>x.message.story===doc.story&&x.message.storyVer===ver));if(pack.messages.length)pack.delivered=true;doc.versions[ver]=pack;}
  const target=bySource.get(doc.story)?.ver||null;if(target&&!doc.versions[target])doc.versions[target]={delivered:false,messages:[],groups:[]};
  const previous=doc.versions[doc.activeVer],next=doc.versions[target];
  const nextPhone=bySource.get(doc.story)?.variants.find(v=>v.ver===target);
  if(nextPhone?.phoneKey)next.phoneKey=nextPhone.phoneKey;
  if(previous&&activePhone.get(doc.story)?.phoneKey)previous.phoneKey=activePhone.get(doc.story).phoneKey;
  // A prose edit can change the floor version without changing what it sent to the phone.
  const changing=target&&target!==doc.activeVer&&previous?.delivered;
  const identical=changing&&samePhoneContents(activePhone.get(doc.story),nextPhone);
  const extended=changing&&!identical&&!next.delivered&&extendedPhone(activePhone.get(doc.story),nextPhone,bySource.get(doc.story));
  if(identical||extended){
   const isPrevious=message=>message.story===doc.story&&message.storyVer===doc.activeVer&&phoneMessage(message);
   const keep=message=>isPrevious(message)?{...message,storyVer:target,...(nextPhone.phoneKey?{storyPhone:nextPhone.phoneKey}:{})}:message;
   for(const row of rows){
    row.messages=(row.messages||[]).map(keep);
    if(row.alts?.versions)row.alts.versions=row.alts.versions.map(list=>list.map(keep));
   }
   next.messages=[
    ...(next.messages||[]).filter(entry=>!phoneMessage(entry.message)),
    ...(previous.messages||[]).filter(entry=>phoneMessage(entry.message)).map(entry=>({...entry,message:keep(entry.message)})),
   ];
   next.delivered=!extended;
   if(extended)next.pendingTail=true;
  }else if(next?.phoneKey&&!next.delivered){
   // A renderer can temporarily remove the tag, then put it back in a new
   // prose revision. Restore the previous copy silently, including local edits.
   const prior=Object.values(doc.versions).reverse().find(p=>p.delivered&&p.phoneKey===next.phoneKey);
   if(prior){
    next.messages=(prior.messages||[]).filter(e=>phoneMessage(e.message)).map(e=>({...e,message:{...e.message,storyVer:target,storyPhone:next.phoneKey}}));
    next.delivered=true;
   }
  }
  if(Object.keys(doc.versions).length>80)throw Error('一个正文楼层的归档版本超过80个，请先导出备份后整理；本次未删除消息');
 }
 const switched=[...docs.values()].some(doc=>!retained.has(doc.story)&&doc.activeVer!==(bySource.get(doc.story)?.ver||null));
 const allowedGroups=new Set();
 if(switched){
  const activeEffects=[...docs.values()].sort((a,b)=>(activeOrder.get(a.story)??a.source.index??-1)-(activeOrder.get(b.story)??b.source.index??-1)).flatMap(doc=>(doc.versions[doc.activeVer]?.groups||[]));
  const ordered=[...sources,...hidden].sort((a,b)=>a.index-b.index);
  const wantedEffects=ordered.flatMap(s=>{const doc=docs.get(s.story);return doc?.versions?.[s.ver??doc.activeVer]?.groups||[];}),keys=new Map();
  for(const effect of [...activeEffects,...wantedEffects])keys.set(JSON.stringify([effect.root,effect.space||'',effect.save||'']),effect);
  for(const [key,ref]of keys){
   const previous=activeEffects.filter(e=>belongs({id:e.root,space:e.space,save:e.save},ref)),wanted=wantedEffects.filter(e=>belongs({id:e.root,space:e.space,save:e.save},ref)),windows=rows.filter(r=>r.type==='group'&&belongs(r,ref));
   if(!windows.length)continue;const baseline=(previous[0]||wanted[0]).before,expected=previous.at(-1)?.after||baseline;
   if(windows.some(r=>!same(r.members,expected))){warnings.push(`「${windows[0].name}」成员曾被独立修改，保留当前名单，未强行回滚`);continue;}
   let next=[...baseline];for(const e of wanted){next=next.filter(n=>!e.removed.includes(n));for(const n of e.added)if(!next.includes(n))next.push(n);}
   if(!next.length||next.length>20){warnings.push(`「${windows[0].name}」的剧情变更产生不完整名单，已保留当前成员`);continue;}
   for(const r of windows)r.members=[...next];allowedGroups.add(key);
  }
 }
 const obsolete=m=>m.story?.startsWith(prefix)&&!retained.has(m.story)&&bySource.get(m.story)?.ver!==m.storyVer;
 const removed=[];
 for(const row of rows){const before=row.messages||[];row.messages=before.filter(m=>!obsolete(m));removed.push(...before.filter(m=>!row.messages.includes(m)).map(message=>({threadId:row.id,message})));if(row.alts?.versions){row.alts.versions=row.alts.versions.map(v=>v.filter(m=>!obsolete(m)));if(row.alts.versions.filter(v=>v.length).length<2)delete row.alts;}row.unread=Math.max(0,(row.unread||0)-before.filter(m=>!row.messages.includes(m)&&m.from!=='me'&&!['system','notice'].includes(m.kind)).length);}
 for(const source of sources){const doc=docs.get(source.story),pack=doc.versions[source.ver];
  const forbidden=new Set((pack.groups||[]).filter(e=>switched&&!allowedGroups.has(JSON.stringify([e.root,e.space||'',e.save||'']))).flatMap(e=>e.messageIds||[]));
  const remap=new Map();
  for(const entry of pack.messages||[]){const row=rows.find(r=>r.id===entry.threadId);if(!row||row.messages.some(m=>m.id===entry.message.id)||forbidden.has(entry.message.id))continue;
    const oldId=entry.message.id,newId=makeId();remap.set(oldId,newId);entry.message={...entry.message,id:newId,updatedAt:Date.now()};
    row.messages.push(structuredClone(entry.message));row.messages.sort((a,b)=>(a.at||0)-(b.at||0));}
  for(const effect of pack.groups||[])effect.messageIds=(effect.messageIds||[]).map(id=>remap.get(id)||id);
  if(remap.size)for(const row of rows)for(const list of row.alts?.versions||[])for(const m of list)if(remap.has(m.id))m.id=remap.get(m.id);
 }
 const needsDelivery=[];
 for(const doc of docs.values()){
  if(retained.has(doc.story))continue;
  doc.activeVer=bySource.get(doc.story)?.ver||null;doc.updatedAt=Date.now();
  const active=doc.versions[doc.activeVer];
  if(doc.activeVer&&(!active.delivered||active.pendingTail)&&bySource.get(doc.story).variants.some(v=>v.ver===doc.activeVer&&v.hasPhone))needsDelivery.push(doc.story);
 }
 const phoneFloors=new Map(sources.filter(s=>s.orderAt>0&&s.variants.some(v=>v.ver===s.ver&&v.hasPhone)).map(s=>[s.story,s]));
 const now=Date.now();
 for(const row of rows)placePhoneMessages(row,phoneFloors,now);
 const changed=rows.filter((r,i)=>JSON.stringify(r)!==JSON.stringify(input[i]));for(const row of changed)row.updatedAt=Math.max(Date.now(),(row.updatedAt||0)+1);
 return{rows,archives,changed,removed,needsDelivery,warnings};
}
export function validateStoryArchives(values){
 if(!Array.isArray(values)||values.length>20000)throw Error('楼层关联归档格式无效');
 return values.map(d=>{if(!d||typeof d.id!=='string'||d.id!==d.story||!/^mp2:[\w-]+\/[\w-]+$/.test(d.story)||!d.versions||typeof d.versions!=='object'||Object.keys(d.versions).length>80)throw Error('楼层关联归档损坏');for(const[ver,pack]of Object.entries(d.versions)){if(['__proto__','constructor','prototype'].includes(ver)||!/^[\w-]{1,40}$/.test(ver)||!Array.isArray(pack.messages)||!Array.isArray(pack.groups))throw Error('楼层关联版本损坏');for(const g of pack.groups)if(!g||typeof g.root!=='string'||![g.before,g.after,g.added,g.removed,g.messageIds].every(Array.isArray))throw Error('群成员关联归档损坏');for(const e of pack.messages)if(!e?.message?.id||e.message.story!==d.story||e.message.storyVer!==ver||typeof e.threadId!=='string')throw Error('楼层关联消息不匹配');}return structuredClone(d);});
}

/** Reconnect portable archives to the same tavern chat after an app-only backup round trip. Ambiguity stays unlinked. */
export function hydrateStoryMetadata(ctx,archives){
 const owner=String(ctx?.getCurrentChatId?.()||ctx?.chatId||'');if(!owner||ctx.chatMetadata?.myPhoneTimeline)return false;
 const messages=(ctx.chat||[]).filter(m=>m&&!m.is_user&&!m.is_system&&typeof m.mes==='string'),hashes=new Set(messages.flatMap(m=>[m.mes,...(m.swipes||[]).filter(x=>typeof x==='string')].map(storyHash)));
 const eligible=archives.filter(d=>d.source?.owner===owner&&(d.source.variants||[]).some(v=>hashes.has(v.ver))),uids=[...new Set(eligible.map(d=>d.chatUid))];
 if(uids.length!==1)return false;
 const floors={};for(const d of archives.filter(d=>d.chatUid===uids[0]&&d.source?.owner===owner)){const id=d.source.floorUid||d.story.split('/').at(-1);let stamp='';try{stamp=JSON.parse(d.source.signature||'[]')[1]||'';}catch{}floors[id]={signature:d.source.signature||'',stamp,hashes:(d.source.variants||[]).map(v=>v.ver),index:d.source.index,...(d.source.orderAt>0?{orderAt:d.source.orderAt}:{})};}
 ctx.chatMetadata ||= {};ctx.chatMetadata.myPhoneTimeline={format:1,owner,chatUid:uids[0],floors};return true;
}
