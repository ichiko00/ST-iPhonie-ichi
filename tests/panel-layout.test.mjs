import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const layout = host.slice(host.indexOf('const PANEL_KEY='), host.indexOf('function panelResized()'));

function makePanel({platform, ua='Windows NT 10.0', touch=10, coarse=false}={}) {
 const classes = new Set(), style = {};
 const panel = {
  open:true, dataset:{}, style,
  classList:{toggle:(k,on)=>on?classes.add(k):classes.delete(k), contains:k=>classes.has(k)},
  getBoundingClientRect(){
   const left=parseFloat(style.left), top=parseFloat(style.top);
   return {left,top,right:left+parseFloat(style.width),bottom:top+parseFloat(style.height)};
  }
 };
 const env = {
  window:{}, document:{}, __TAURITAVERN_HOST__:{platform},
  navigator:{platform:ua,userAgent:ua,maxTouchPoints:touch},
  matchMedia:q=>({matches:q.includes('pointer: coarse') && (
   q.includes('max-width') ? env.innerWidth<=(coarse?540:360) :
   q.includes('max-height') ? env.innerHeight<=(coarse?540:360) : coarse
  )}),
  panel, frame:{style:{removeProperty(k){delete this[k];}}}
 };
 const api = runInNewContext(layout+'\n;({placePanel,panelSize,panelFull,panelDrag})', env);
 function resize(w,h) {
  env.innerWidth=w; env.innerHeight=h;
  env.window.screen={width:w,height:h};
  api.placePanel();
  return classes.has('floating');
 }
 return {...api, resize, style, rect:()=>panel.getBoundingClientRect()};
}

test('Windows stays floating with a mouse and touch points, in touch mode, and on short windows',()=>{
 for (const args of [{platform:'windows',ua:''},{},{coarse:true},{touch:0}]) {
  const p=makePanel(args);
  assert.equal(p.resize(470,679),true);
  assert.equal(p.style.width,'255px');
  assert.equal(p.style.height,'564px');
  const before={...p.style};
  assert.equal(p.resize(0,0),true);
  assert.deepEqual(p.style,before);
  assert.equal(p.resize(760,403),true);
  assert.ok(p.rect().bottom<=395);
 }
});

test('all desktop sizes and dragging stay inside narrow windows, including after resize',()=>{
 const p=makePanel();
 p.resize(1440,900);
 p.panelDrag('start',0,0);
 p.panelDrag('move',3000,3000);
 p.panelDrag('end');
 assert.equal(p.resize(340,1000),true);
 for (const size of ['大','小','中']) {
  assert.equal(p.panelSize(),size);
  const r=p.rect();
  assert.ok(r.left>=8 && r.top>=8 && r.right<=332 && r.bottom<=992);
 }
});

test('explicit desktop image and drawing expansion restore the floating position',()=>{
 const p=makePanel({platform:'windows'});
 p.resize(470,679);
 const original=p.rect();
 for (const source of ['image','paint']) {
  assert.equal(p.panelFull(true,source),true);
  assert.deepEqual(p.rect(),{left:0,top:0,right:470,bottom:679});
  p.panelFull(false,source);
  assert.deepEqual(p.rect(),original);
 }
});

test('phone portrait and landscape remain fullscreen on iOS and Android',()=>{
 for (const args of [{platform:'ios',ua:'iPhone'}, {ua:'MacIntel'}, {platform:'android',ua:'Linux Android Mobile'}]) {
  const p=makePanel({...args,coarse:true});
  for (const [w,h] of [[390,844],[844,390]]) {
   assert.equal(p.resize(w,h),false);
   assert.deepEqual(p.rect(),{left:0,top:0,right:w,bottom:h});
  }
 }
});
